"use client";

import { useQuery } from "@tanstack/react-query";
import {
  Bell,
  Briefcase,
  Clock,
  Contact,
  CornerDownLeft,
  FileSignature,
  FileText,
  LibraryBig,
  PanelsTopLeft,
  Plus,
  Search,
} from "lucide-react";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { FormEvent, KeyboardEvent } from "react";
import { toast } from "sonner";

import { Input } from "@/components/ui/Input";
import { isApiErrorShape } from "@/lib/api/config";
import { listClients } from "@/lib/api/endpoints-clients";
import { listContracts } from "@/lib/api/endpoints-contracts";
import { listMatters } from "@/lib/api/endpoints-matters";
import { searchAuthorities } from "@/lib/api/endpoints-research";
import { listNotices } from "@/lib/api/notices";
import { searchAssistantScopes } from "@/lib/api/workspace-assistant";
import { type Capability, can, useCapability, useResolvedCapabilities, useRole } from "@/lib/capabilities";
import { cn } from "@/lib/cn";
import { NEW_MATTER_LINK } from "@/lib/new-matter-link";
import { PRODUCT_GUIDE_CATALOG } from "@/lib/product-guide";
import { internalAppHref } from "@/lib/safe-href";
import { useSession } from "@/lib/use-session";

// One box for finding things in the workspace: an action, a page, a matter, a
// contract, a document, a client, a notice, or an indexed authority. Each list
// reads the same tenant-scoped endpoint its own module uses, so a person sees
// only what their permissions allow.
//
// BUG-106: Pressing Enter opens the highlighted option, or when nothing is
// explicitly highlighted, opens the top matching record for the current query.
// Research is opened only when explicitly selected or when no workspace record
// matches.
const MIN_CHARS = 2;
const PER_GROUP = 5;
const CLIENT_SEARCH_LIMIT = 10;
const RESEARCH = "research";

type Result = {
  id: string;
  group:
    | "Actions"
    | "Pages"
    | "Matters"
    | "Contracts"
    | "Documents"
    | "Clients"
    | "Notices"
    | "Authorities";
  label: string;
  detail: string;
  href: string;
};

const GROUPS = [
  "Actions",
  "Pages",
  "Matters",
  "Contracts",
  "Documents",
  "Clients",
  "Notices",
  "Authorities",
] as const;

const GROUP_ICON = {
  Actions: Plus,
  Pages: PanelsTopLeft,
  Matters: Briefcase,
  Contracts: FileSignature,
  Documents: FileText,
  Clients: Contact,
  Notices: Bell,
  Authorities: LibraryBig,
} as const;

export const SEARCH_RECENTS_KEY_PREFIX = "caseops.search.recents.v1:";
const MAX_RECENTS = 6;

type RecentEntry = {
  id: string;
  group: Result["group"];
  label: string;
  detail: string;
  href: string;
};

const VALID_GROUPS = new Set<string>(GROUPS);

function recentsStorageKey(
  companyId: string | undefined,
  userId: string | undefined,
): string | null {
  if (!companyId || !userId) return null;
  return `${SEARCH_RECENTS_KEY_PREFIX}${companyId}:${userId}`;
}

function readStoredRecents(storageKey: string | null): RecentEntry[] {
  if (!storageKey || typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const entries: RecentEntry[] = [];
    const seen = new Set<string>();
    for (const item of parsed) {
      if (entries.length >= MAX_RECENTS) break;
      if (!item || typeof item !== "object") continue;
      const record = item as Record<string, unknown>;
      if (typeof record.label !== "string" || !record.label.trim()) continue;
      if (typeof record.href !== "string") continue;
      const safeHref = internalAppHref(record.href);
      if (!safeHref || seen.has(safeHref)) continue;
      const group =
        typeof record.group === "string" && VALID_GROUPS.has(record.group)
          ? (record.group as Result["group"])
          : "Pages";
      const detail = typeof record.detail === "string" ? record.detail : "";
      seen.add(safeHref);
      entries.push({
        id: `recent-${entries.length}-${safeHref}`,
        group,
        label: record.label,
        detail,
        href: safeHref,
      });
    }
    return entries;
  } catch {
    return [];
  }
}

function saveStoredRecent(
  storageKey: string | null,
  current: RecentEntry[],
  selected: Pick<Result, "group" | "label" | "detail" | "href">,
): RecentEntry[] {
  const safeHref = internalAppHref(selected.href);
  if (!storageKey || !safeHref) return current;
  const next: RecentEntry[] = [
    {
      id: `recent-0-${safeHref}`,
      group: selected.group,
      label: selected.label,
      detail: selected.detail,
      href: safeHref,
    },
  ];
  for (const item of current) {
    if (next.length >= MAX_RECENTS) break;
    if (item.href === safeHref) continue;
    next.push({ ...item, id: `recent-${next.length}-${item.href}` });
  }
  try {
    window.localStorage.setItem(
      storageKey,
      JSON.stringify(
        next.map(({ group, label, detail, href }) => ({ group, label, detail, href })),
      ),
    );
  } catch {
    // Private browsing or quota errors must never block navigation.
  }
  return next;
}

// Things to do, as distinct from places to go. Each action is gated by its
// required capability and uses strict word-prefix matching so fragments inside
// unrelated words (such as "ter") never trigger an action match.
const ACTIONS: readonly {
  id: string;
  label: string;
  detail: string;
  href: string;
  words: string;
  capability: Capability | null;
}[] = [
  {
    id: "new-matter",
    label: "New matter",
    detail: "Open the New matter form",
    href: NEW_MATTER_LINK,
    words: "new matter create add open start case file",
    capability: "matters:create",
  },
  {
    id: "new-notice",
    label: "New notice",
    detail: "Open the New notice form",
    href: "/app/notices?new=1",
    words: "new notice create add record log",
    capability: "documents:upload",
  },
  {
    id: "new-contract",
    label: "New contract",
    detail: "Open the New contract form",
    href: "/app/contracts?new=1",
    words: "new contract create add agreement",
    capability: "contracts:create",
  },
  {
    id: "new-client",
    label: "New client",
    detail: "Open the New client form",
    href: "/app/clients?new=1",
    words: "new client create add company contact",
    capability: "clients:create",
  },
  {
    id: "ask-workspace",
    label: "Ask Workspace",
    detail: "Ask questions grounded in permitted records",
    href: "/app/assistant",
    words: "ask workspace assistant chat question ai",
    capability: "ai:generate",
  },
  {
    id: "opposing-brief-audit",
    label: "Opposing brief audit",
    detail: "Audit citations and propositions in an opposing brief",
    href: "/app/research/brief-analysis",
    words: "opposing brief audit analysis citation check",
    capability: "authorities:search",
  },
  {
    id: "diligence-vaults",
    label: "Diligence vaults",
    detail: "Open bulk diligence vaults and review matrices",
    href: "/app/vaults",
    words: "diligence vaults data room review extraction",
    capability: null,
  },
  {
    id: "agentic-workflows",
    label: "Agentic workflows",
    detail: "Run multi-step legal workflow agents",
    href: "/app/workflows",
    words: "agentic workflows builder run automation",
    capability: "ai:generate",
  },
];

/**
 * An action answers only words it was plainly asked by: each typed word must
 * begin one of its words. Matching inside a word, as pages do, would put
 * "New matter" above the results for "at" or "ter".
 */
function asksFor(action: (typeof ACTIONS)[number], words: string[]): boolean {
  const known = action.words.split(" ");
  return words.length > 0 && words.every((word) => known.some((entry) => entry.startsWith(word)));
}

function useDebounced(value: string, delayMs: number): string {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(value), delayMs);
    return () => window.clearTimeout(timer);
  }, [value, delayMs]);
  return debounced;
}

function matches(text: string | null | undefined, words: string[]): boolean {
  const haystack = (text ?? "").toLowerCase();
  return words.every((word) => haystack.includes(word));
}

/** Lower is better: the page's own name before a word in its name before a keyword. */
function pageRank(label: string, keywords: readonly string[], query: string, words: string[]): number | null {
  const name = label.toLowerCase();
  if (name === query) return 0;
  if (name.startsWith(query)) return 1;
  if (matches(name, words)) return 2;
  if (matches(`${name} ${keywords.join(" ")}`, words)) return 3;
  return null;
}

/** Every page a person may open that matches the words, best match first. */
export function matchingPages(query: string, allows: (capability: Capability) => boolean) {
  const lowered = query.trim().toLowerCase();
  const words = lowered.split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  return PRODUCT_GUIDE_CATALOG.commands
    .filter((command) => command.required_capabilities.every(allows))
    .map((command) => ({ command, rank: pageRank(command.label, command.keywords, lowered, words) }))
    .filter((entry): entry is typeof entry & { rank: number } => entry.rank !== null)
    .sort((a, b) => a.rank - b.rank)
    .map(({ command }) => command);
}

function documentResultHref(scopeType: string, rawHref: string): string {
  const safe = internalAppHref(rawHref);
  if (scopeType === "matter_document") {
    if (safe && /^\/app\/matters\/[^/?#]+$/.test(safe)) {
      return `${safe}/documents`;
    }
    return safe ?? "/app/matters";
  }
  return safe ?? "/app/ip/documents";
}

export function WorkspaceSearch() {
  const router = useRouter();
  const pathname = usePathname();
  const listId = `workspace-search${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const containerRef = useRef<HTMLFormElement>(null);
  const pointerInsideRef = useRef(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const [value, setValue] = useState("");
  const [open, setOpen] = useState(false);
  // The picked result is remembered by its own id, never by its position:
  // matters arrive after pages and clients and are listed above clients, so a
  // position would point at a different row once they land.
  const [picked, setPicked] = useState<string | null>(null);
  const [shortcut, setShortcut] = useState("Ctrl K");

  const typed = value.trim();
  const query = useDebounced(typed, 200);
  // The list follows the box a fifth of a second behind, so it does not
  // flicker on every key. Whatever was picked is dropped on each change.
  const searching = open && typed.length >= MIN_CHARS && query.length >= MIN_CHARS;
  const words = useMemo(() => query.toLowerCase().split(/\s+/).filter(Boolean), [query]);

  const { context } = useSession();
  const storageKey = recentsStorageKey(context?.company?.id, context?.user?.id);
  const [recents, setRecents] = useState<RecentEntry[]>(() => readStoredRecents(storageKey));

  useEffect(() => {
    setRecents(readStoredRecents(storageKey));
  }, [storageKey]);

  const role = useRole();
  const resolved = useResolvedCapabilities();
  const canSeeClients = useCapability("clients:view");
  const canSearchAuthorities = useCapability("authorities:search");
  const canSearchDocuments = useCapability("ai:generate");

  const mattersQuery = useQuery({
    queryKey: ["workspace-search", "matters", query],
    queryFn: ({ signal }) => listMatters({ q: query, limit: PER_GROUP }, { signal }),
    enabled: searching,
    staleTime: 30_000,
  });
  const contractsQuery = useQuery({
    queryKey: ["workspace-search", "contracts", query],
    queryFn: ({ signal }) => listContracts({ q: query, limit: PER_GROUP }, { signal }),
    enabled: searching,
    staleTime: 30_000,
  });
  const documentsQuery = useQuery({
    queryKey: ["workspace-search", "documents", query],
    queryFn: async ({ signal }) => {
      try {
        return await searchAssistantScopes(query, PER_GROUP * 2, { signal });
      } catch (err) {
        // Workspaces with assistant disabled return 403/503; treat as no document
        // matches rather than flagging an unrelated search failure.
        if (isApiErrorShape(err) && (err.status === 403 || err.status === 404 || err.status === 503)) {
          return { query, items: [], truncated: false };
        }
        throw err;
      }
    },
    enabled: searching && canSearchDocuments,
    staleTime: 30_000,
  });
  const clientsQuery = useQuery({
    queryKey: ["workspace-search", "clients", query],
    queryFn: ({ signal }) => listClients({ q: query, limit: CLIENT_SEARCH_LIMIT, signal }),
    enabled: searching && canSeeClients,
    staleTime: 60_000,
  });
  // The Notices page shows this person the same register, and needs no
  // capability to open.
  const noticesQuery = useQuery({
    queryKey: ["workspace-search", "notices", query],
    queryFn: ({ signal }) => listNotices({ query, limit: PER_GROUP }, { signal }),
    enabled: searching,
    staleTime: 30_000,
  });
  const authoritiesQuery = useQuery({
    queryKey: ["workspace-search", "authorities", query],
    queryFn: ({ signal }) => searchAuthorities({ query, mode: "keyword", limit: PER_GROUP }, { signal }),
    enabled: searching && canSearchAuthorities,
    staleTime: 60_000,
  });

  const quickActions = useMemo<Result[]>(() => {
    const allows = (capability: Capability) =>
      resolved ? resolved.includes(capability) : can(role, capability);
    return ACTIONS.filter(
      (action) => action.capability === null || allows(action.capability),
    ).map((action) => ({
      id: `quick-action-${action.id}`,
      group: "Actions" as const,
      label: action.label,
      detail: action.detail,
      href: action.href,
    }));
  }, [resolved, role]);

  // Each group shows its first five and says so when there are more, so a
  // short list is never mistaken for the whole answer.
  const { results, resultsByGroup, capNote, optionIds } = useMemo(() => {
    const allows = (capability: Capability) =>
      resolved ? resolved.includes(capability) : can(role, capability);
    const pageMatches = searching ? matchingPages(query, allows) : [];
    const actions: Result[] = searching
      ? ACTIONS.filter(
          (action) =>
            (action.capability === null || allows(action.capability)) && asksFor(action, words),
        ).map((action) => ({
          id: `action-${action.id}`,
          group: "Actions" as const,
          label: action.label,
          detail: action.detail,
          href: action.href,
        }))
      : [];
    const shownPages = pageMatches.slice(0, PER_GROUP);
    const pages: Result[] = shownPages.map((command) => ({
      id: `page-${command.id}`,
      group: "Pages" as const,
      label: command.label,
      detail: command.summary,
      href: command.href,
    }));
    // The server returns at most five matters and a cursor when more match.
    const matterMatches = searching ? (mattersQuery.data?.matters ?? []) : [];
    const matters: Result[] = matterMatches.map((matter) => ({
      id: `matter-${matter.id}`,
      group: "Matters" as const,
      label: matter.title,
      detail: [matter.matter_code, matter.client_name].filter(Boolean).join(" · "),
      href: `/app/matters/${matter.id}`,
    }));
    const contractMatches = searching ? (contractsQuery.data?.contracts ?? []) : [];
    const contracts: Result[] = contractMatches.map((contract) => ({
      id: `contract-${contract.id}`,
      group: "Contracts" as const,
      label: contract.title,
      detail: [contract.contract_code, contract.counterparty_name].filter(Boolean).join(" · "),
      href: `/app/contracts/${encodeURIComponent(contract.id)}`,
    }));
    const documentItems = searching && canSearchDocuments ? (documentsQuery.data?.items ?? []) : [];
    const documents: Result[] = [];
    let totalDocumentMatches = 0;
    for (const item of documentItems) {
      if (item.scope_type !== "matter_document" && item.scope_type !== "ip_document") continue;
      totalDocumentMatches += 1;
      if (documents.length < PER_GROUP) {
        documents.push({
          id: `document-${item.scope_type}-${item.scope_id}`,
          group: "Documents" as const,
          label: item.label,
          detail: item.scope_type === "matter_document" ? "Matter document" : "IP document",
          href: documentResultHref(item.scope_type, item.href),
        });
      }
    }
    const clientMatches =
      searching && canSeeClients
        ? (clientsQuery.data?.clients ?? []).filter((client) =>
            matches(
              [
                client.name,
                client.primary_contact_name,
                client.primary_contact_email,
                client.primary_contact_phone,
                client.city,
              ]
                .filter(Boolean)
                .join(" "),
              words,
            ),
          )
        : [];
    const shownClients = clientMatches.slice(0, PER_GROUP);
    const clients: Result[] = shownClients.map((client) => ({
      id: `client-${client.id}`,
      group: "Clients" as const,
      label: client.name,
      detail: client.primary_contact_name ?? "",
      href: `/app/clients/${client.id}`,
    }));
    // The server returns at most five notices and the number that match.
    const noticeMatches = searching ? (noticesQuery.data?.notices ?? []) : [];
    const notices: Result[] = noticeMatches.map((notice) => ({
      id: `notice-${notice.id}`,
      group: "Notices" as const,
      label: notice.subject,
      detail: [notice.direction === "sent" ? "Sent" : "Received", notice.matter_links[0]?.matter_code]
        .filter(Boolean)
        .join(" · "),
      // By its id, never its words: a subject does not belong in an address.
      href: `/app/notices?find=${encodeURIComponent(notice.id)}`,
    }));
    const authorityMatches =
      searching && canSearchAuthorities ? (authoritiesQuery.data?.results ?? []) : [];
    const authorities: Result[] = authorityMatches.map((authority) => ({
      id: `authority-${authority.authority_document_id}`,
      group: "Authorities" as const,
      label: authority.title,
      detail: [authority.court_name, authority.neutral_citation ?? authority.case_reference]
        .filter(Boolean)
        .join(" · "),
      href: `/app/research/authorities/${encodeURIComponent(authority.authority_document_id)}`,
    }));
    const firstOf = (shown: number, total: number) =>
      total > shown ? `First ${shown} of ${total} shown` : null;
    const nextCapNote: Record<Result["group"], string | null> = {
      Actions: null,
      Pages: firstOf(shownPages.length, pageMatches.length),
      Matters:
        searching && mattersQuery.data?.next_cursor ? `First ${matters.length} shown` : null,
      Contracts:
        searching && contractsQuery.data?.next_cursor ? `First ${contracts.length} shown` : null,
      Documents:
        searching && (documentsQuery.data?.truncated || totalDocumentMatches > documents.length)
          ? `First ${documents.length} shown`
          : null,
      Clients:
        searching && clientsQuery.data?.next_cursor
          ? `First ${shownClients.length} shown`
          : firstOf(shownClients.length, clientMatches.length),
      Notices: firstOf(notices.length, searching ? (noticesQuery.data?.total ?? 0) : 0),
      Authorities: firstOf(
        authorities.length,
        searching && canSearchAuthorities ? (authoritiesQuery.data?.total_after_filter ?? 0) : 0,
      ),
    };
    const byGroup: Record<Result["group"], Result[]> = {
      Actions: actions,
      Pages: pages,
      Matters: matters,
      Contracts: contracts,
      Documents: documents,
      Clients: clients,
      Notices: notices,
      Authorities: authorities,
    };
    const merged = [
      ...actions,
      ...pages,
      ...matters,
      ...contracts,
      ...documents,
      ...clients,
      ...notices,
      ...authorities,
    ];
    return {
      results: merged,
      resultsByGroup: byGroup,
      capNote: nextCapNote,
      // The last option is always Research for explicit full-text research.
      optionIds: [...merged.map((result) => result.id), RESEARCH],
    };
  }, [
    authoritiesQuery.data,
    canSearchAuthorities,
    canSearchDocuments,
    canSeeClients,
    clientsQuery.data,
    contractsQuery.data,
    documentsQuery.data,
    mattersQuery.data,
    noticesQuery.data,
    query,
    resolved,
    role,
    searching,
    words,
  ]);
  const loading =
    searching &&
    (mattersQuery.isFetching ||
      contractsQuery.isFetching ||
      noticesQuery.isFetching ||
      (canSeeClients && clientsQuery.isFetching) ||
      (canSearchDocuments && documentsQuery.isFetching) ||
      (canSearchAuthorities && authoritiesQuery.isFetching));
  const failed = [
    mattersQuery.isError ? "matters" : null,
    contractsQuery.isError ? "contracts" : null,
    canSearchDocuments && documentsQuery.isError ? "documents" : null,
    canSeeClients && clientsQuery.isError ? "clients" : null,
    noticesQuery.isError ? "notices" : null,
    canSearchAuthorities && authoritiesQuery.isError ? "authorities" : null,
  ].filter((name): name is string => name !== null);
  const failedList =
    failed.length > 2 ? `${failed.slice(0, -1).join(", ")} or ${failed[failed.length - 1]}` : failed.join(" or ");
  const searchableLists = [
    "matters",
    "contracts",
    canSearchDocuments ? "documents" : null,
    canSeeClients ? "clients" : null,
    "notices",
    canSearchAuthorities ? "authorities" : null,
  ].filter((name): name is string => name !== null);
  const lists =
    searchableLists.length > 2
      ? `${searchableLists.slice(0, -1).join(", ")} and ${searchableLists[searchableLists.length - 1]}`
      : searchableLists.join(" and ");

  const emptyOptions = useMemo<Result[]>(
    () => [...recents, ...quickActions],
    [quickActions, recents],
  );
  const emptyOptionIds = useMemo(
    () => emptyOptions.map((entry) => entry.id),
    [emptyOptions],
  );
  const emptyPanelOpen = open && typed.length === 0 && emptyOptions.length > 0;

  const domId = (id: string) => `${listId}-${id}`;
  const pickedShown = searching && picked !== null && optionIds.includes(picked) ? picked : null;
  const pickedEmpty =
    emptyPanelOpen && picked !== null && emptyOptionIds.includes(picked) ? picked : null;
  const activeOptionId = searching ? pickedShown : pickedEmpty;
  const topWorkspaceResult = results.find((entry) => entry.group !== "Authorities");
  const topAutoResultId =
    searching && query === typed && pickedShown === null && topWorkspaceResult
      ? topWorkspaceResult.id
      : null;

  useEffect(() => {
    if (!activeOptionId) return;
    // Keep the picked row in view while arrowing through a list that scrolls.
    document.getElementById(`${listId}-${activeOptionId}`)?.scrollIntoView?.({ block: "nearest" });
  }, [activeOptionId, listId]);

  useEffect(() => {
    if (!open) {
      pointerInsideRef.current = false;
      return;
    }
    function handlePointerDown(event: PointerEvent) {
      if (!containerRef.current?.contains(event.target as Node)) {
        pointerInsideRef.current = false;
        setOpen(false);
      }
    }
    function handlePointerEnd() {
      pointerInsideRef.current = false;
    }
    document.addEventListener("pointerdown", handlePointerDown);
    window.addEventListener("pointerup", handlePointerEnd);
    window.addEventListener("pointercancel", handlePointerEnd);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      window.removeEventListener("pointerup", handlePointerEnd);
      window.removeEventListener("pointercancel", handlePointerEnd);
    };
  }, [open]);

  useEffect(() => {
    if (/Mac|iPhone|iPad/.test(window.navigator.platform)) setShortcut("⌘K");
    function onKeyDown(event: globalThis.KeyboardEvent) {
      // Autofill can send a keydown with no key at all.
      if (typeof event.key !== "string" || event.key.toLowerCase() !== "k") return;
      if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
      event.preventDefault();
      const input = inputRef.current;
      input?.focus();
      // An open dialog keeps focus inside itself; then there is nothing to open.
      if (!input || document.activeElement !== input) return;
      input.select();
      setOpen(true);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  function openResearch() {
    if (typed.length < MIN_CHARS) {
      toast.error("Type at least two characters to search.");
      return;
    }
    setOpen(false);
    setPicked(null);
    router.push(`/app/research?q=${encodeURIComponent(typed)}`);
  }

  function go(result: Result) {
    const safeHref = internalAppHref(result.href);
    if (!safeHref) return;
    setRecents((current) =>
      saveStoredRecent(storageKey, current, {
        group: result.group,
        label: result.label,
        detail: result.detail,
        href: safeHref,
      }),
    );
    setOpen(false);
    setPicked(null);
    setValue("");
    if (safeHref.split(/[?#]/)[0] === pathname && safeHref !== pathname) router.replace(safeHref);
    else router.push(safeHref);
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (emptyPanelOpen && pickedEmpty) {
      const pickedEmptyResult = emptyOptions.find((entry) => entry.id === pickedEmpty);
      if (pickedEmptyResult) {
        go(pickedEmptyResult);
        return;
      }
    }
    if (typed.length < MIN_CHARS) {
      toast.error("Type at least two characters to search.");
      return;
    }
    if (pickedShown === RESEARCH) {
      openResearch();
      return;
    }
    const pickedResult = pickedShown
      ? results.find((entry) => entry.id === pickedShown)
      : undefined;
    if (pickedResult) {
      go(pickedResult);
      return;
    }
    // BUG-106: navigate directly to the top matching workspace record (Matter,
    // Contract, Document, Client, Notice, Page, Action) when present; pure legal
    // queries with only Authority matches still open Research on Enter unless
    // an individual authority row is explicitly highlighted or clicked.
    if (searching && query === typed && topWorkspaceResult) {
      go(topWorkspaceResult);
      return;
    }
    openResearch();
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    // Arrow keys belong to the input method while it is composing a character.
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Escape" && open) {
      event.preventDefault();
      setOpen(false);
      return;
    }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    if (typed.length === 0 && emptyOptions.length > 0) {
      event.preventDefault();
      setOpen(true);
      const at = pickedEmpty ? emptyOptionIds.indexOf(pickedEmpty) : -1;
      const next =
        event.key === "ArrowDown"
          ? (at + 1) % emptyOptionIds.length
          : (at <= 0 ? emptyOptionIds.length : at) - 1;
      setPicked(emptyOptionIds[next]);
      return;
    }
    if (typed.length < MIN_CHARS) return;
    event.preventDefault();
    setOpen(true);
    if (!searching) return;
    const at = pickedShown ? optionIds.indexOf(pickedShown) : -1;
    const next =
      event.key === "ArrowDown"
        ? (at + 1) % optionIds.length
        : (at <= 0 ? optionIds.length : at) - 1;
    setPicked(optionIds[next]);
  }

  return (
    <form
      ref={containerRef}
      onSubmit={handleSubmit}
      className="flex-1 max-w-md md:relative"
      role="search"
      aria-label="Workspace search"
      onPointerDownCapture={() => {
        pointerInsideRef.current = true;
      }}
      onBlur={(event) => {
        if (pointerInsideRef.current) return;
        if (
          event.relatedTarget !== null &&
          !event.currentTarget.contains(event.relatedTarget as Node)
        ) {
          setOpen(false);
        }
      }}
    >
      <div className="relative">
        <Search
          className="absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--color-mute-2)]"
          aria-hidden
        />
        <Input
          ref={inputRef}
          value={value}
          onChange={(event) => {
            setValue(event.target.value);
            setPicked(null);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onKeyDown={handleKeyDown}
          placeholder="Search matters, contracts, documents, clients, notices, pages and authorities"
          className="pl-8 md:pr-16"
          aria-label="Search the workspace"
          type="search"
          role="combobox"
          aria-expanded={searching || emptyPanelOpen}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={activeOptionId ? domId(activeOptionId) : undefined}
          autoComplete="off"
          data-testid="workspace-search-input"
        />
        <kbd
          aria-hidden
          className="pointer-events-none absolute right-2 top-1/2 hidden -translate-y-1/2 rounded border border-[var(--color-line)] bg-[var(--color-bg-2)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--color-mute)] md:block"
        >
          {shortcut}
        </kbd>
      </div>
      {emptyPanelOpen ? (
        <div
          data-testid="workspace-search-empty-panel"
          tabIndex={-1}
          className="absolute inset-x-3 top-full z-40 max-h-[45vh] overflow-y-auto rounded-lg border border-[var(--color-line)] bg-white p-1 shadow-[var(--shadow-raised)] focus:outline-none md:inset-x-auto md:left-0 md:mt-1 md:max-h-[70vh] md:w-[30rem] md:max-w-[calc(100vw-20rem)]"
        >
          <div id={listId} role="listbox" aria-label="Recent and quick actions">
            {recents.length > 0 ? (
              <div role="group" aria-label="Recent" className="pb-1">
                <div
                  aria-hidden
                  className="px-2.5 pb-1 pt-2 text-[10px] font-semibold uppercase tracking-[0.16em] text-[var(--color-mute)]"
                >
                  Recent
                </div>
                {recents.map((entry) => (
                  <div
                    key={entry.id}
                    id={domId(entry.id)}
                    role="option"
                    aria-selected={pickedEmpty === entry.id}
                    onClick={() => go(entry)}
                    className={cn(
                      "flex min-h-11 cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-1.5 hover:bg-[var(--color-bg-2)] md:min-h-10",
                      pickedEmpty === entry.id && "bg-[var(--color-bg-2)]",
                    )}
                  >
                    <Clock className="h-4 w-4 shrink-0 text-[var(--color-mute)]" aria-hidden />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium text-[var(--color-ink)]">
                        {entry.label}
                      </span>
                      {entry.detail ? (
                        <span className="block truncate text-xs text-[var(--color-mute)]">
                          {entry.detail}
                        </span>
                      ) : null}
                    </span>
                  </div>
                ))}
              </div>
            ) : null}
            {quickActions.length > 0 ? (
              <div role="group" aria-label="Quick actions" className="pb-1">
                <div
                  aria-hidden
                  className="px-2.5 pb-1 pt-2 text-[10px] font-semibold uppercase tracking-[0.16em] text-[var(--color-mute)]"
                >
                  Quick actions
                </div>
                {quickActions.map((action) => (
                  <div
                    key={action.id}
                    id={domId(action.id)}
                    role="option"
                    aria-selected={pickedEmpty === action.id}
                    onClick={() => go(action)}
                    className={cn(
                      "flex min-h-11 cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-1.5 hover:bg-[var(--color-bg-2)] md:min-h-10",
                      pickedEmpty === action.id && "bg-[var(--color-bg-2)]",
                    )}
                  >
                    <Plus className="h-4 w-4 shrink-0 text-[var(--color-mute)]" aria-hidden />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium text-[var(--color-ink)]">
                        {action.label}
                      </span>
                      {action.detail ? (
                        <span className="block truncate text-xs text-[var(--color-mute)]">
                          {action.detail}
                        </span>
                      ) : null}
                    </span>
                  </div>
                ))}
              </div>
            ) : null}
          </div>
        </div>
      ) : null}
      {searching ? (
        // On a phone the panel hangs from the top bar across the screen, and
        // stays short enough to clear the on-screen keyboard; from a tablet up
        // it hangs from the box.
        <div
          data-testid="workspace-search-results"
          data-query={query}
          aria-busy={loading}
          tabIndex={-1}
          className="absolute inset-x-3 top-full z-40 max-h-[45vh] overflow-y-auto rounded-lg border border-[var(--color-line)] bg-white p-1 shadow-[var(--shadow-raised)] focus:outline-none md:inset-x-auto md:left-0 md:mt-1 md:max-h-[70vh] md:w-[30rem] md:max-w-[calc(100vw-20rem)]"
        >
          <div id={listId} role="listbox" aria-label="Search results">
            {GROUPS.map((group) => {
              const rows = resultsByGroup[group];
              if (rows.length === 0) return null;
              const Icon = GROUP_ICON[group];
              const note = capNote[group];
              return (
                <div
                  key={group}
                  role="group"
                  aria-label={note ? `${group}. ${note}; type more to narrow.` : group}
                  className="pb-1"
                >
                  <div
                    aria-hidden
                    className="flex items-baseline justify-between gap-3 px-2.5 pb-1 pt-2 text-[10px] font-semibold uppercase tracking-[0.16em] text-[var(--color-mute)]"
                  >
                    <span>{group}</span>
                    {note ? (
                      <span className="font-medium normal-case tracking-normal" data-testid={`workspace-search-more-${group.toLowerCase()}`}>
                        {note}. Type more to narrow.
                      </span>
                    ) : null}
                  </div>
                  {rows.map((result) => (
                    <div
                      key={result.id}
                      id={domId(result.id)}
                      role="option"
                      aria-selected={pickedShown === result.id}
                      onClick={() => go(result)}
                      className={cn(
                        "flex min-h-11 cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-1.5 hover:bg-[var(--color-bg-2)] md:min-h-10",
                        pickedShown === result.id && "bg-[var(--color-bg-2)]",
                      )}
                    >
                      <Icon className="h-4 w-4 shrink-0 text-[var(--color-mute)]" aria-hidden />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium text-[var(--color-ink)]">
                          {result.label}
                        </span>
                        {result.detail ? (
                          <span className="block truncate text-xs text-[var(--color-mute)]">
                            {result.detail}
                          </span>
                        ) : null}
                      </span>
                      {topAutoResultId === result.id ? (
                        <span className="inline-flex shrink-0 items-center gap-1 text-[10px] font-medium text-[var(--color-mute)]">
                          <CornerDownLeft className="h-3 w-3" aria-hidden />
                          Enter
                        </span>
                      ) : null}
                    </div>
                  ))}
                </div>
              );
            })}
            <div
              id={domId(RESEARCH)}
              role="option"
              aria-selected={pickedShown === RESEARCH}
              onClick={openResearch}
              data-testid="workspace-search-research"
              className={cn(
                "flex min-h-11 cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-2 hover:bg-[var(--color-bg-2)] md:min-h-10",
                pickedShown === RESEARCH && "bg-[var(--color-bg-2)]",
              )}
            >
              <LibraryBig className="h-4 w-4 shrink-0 text-[var(--color-mute)]" aria-hidden />
              <span className="min-w-0 flex-1 truncate text-sm text-[var(--color-ink)]">
                Search judgments and statutes for “{typed}”
              </span>
              {!topWorkspaceResult ? (
                <span className="inline-flex shrink-0 items-center gap-1 text-[10px] font-medium text-[var(--color-mute)]">
                  <CornerDownLeft className="h-3 w-3" aria-hidden />
                  Enter
                </span>
              ) : null}
            </div>
          </div>
          {/* Said to a screen reader as they change; kept outside the list,
              which may hold only its options. */}
          <p role="status" className="border-t border-[var(--color-line)] px-2.5 py-2 text-xs text-[var(--color-mute)] empty:hidden">
            {loading
              ? `Searching ${lists}…`
              : failed.length === 0 && results.length === 0
                ? `No matching records found for “${query}”.`
                : ""}
          </p>
          {failed.length > 0 ? (
            <p role="alert" className="px-2.5 py-2 text-xs text-[var(--color-danger-700)]">
              Could not search {failedList}. Try again in a moment.
            </p>
          ) : null}
        </div>
      ) : null}
    </form>
  );
}
