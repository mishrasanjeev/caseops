"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, ChevronDown, Loader2, Plus, Search, X } from "lucide-react";
import { useSearchParams } from "next/navigation";
import {
  Suspense,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { Controller, useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";

import { filterForumCatalogEntries } from "@/components/matters/court-combobox-search";
import type {
  ForumCategory,
  ForumSelection,
} from "@/components/matters/ForumSelector";
import { Button } from "@/components/ui/Button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/Dialog";
import { DisabledReason } from "@/components/ui/DisabledReason";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/DropdownMenu";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/Select";
import { Textarea } from "@/components/ui/Textarea";
import { Tooltip } from "@/components/ui/Tooltip";
import { apiErrorMessage } from "@/lib/api/config";
import {
  createMatter,
  fetchForumCatalog,
  listClients,
  lookupMatterDetailsFromEcourts,
  type ClientRecord,
} from "@/lib/api/endpoints";
import { fetchMatterTagsSafe, kycStatusLabel } from "@/lib/api/matters-ext";
import type { ForumCatalogEntry } from "@/lib/api/schemas";
import { useCapability } from "@/lib/capabilities";
import { cn } from "@/lib/cn";
import {
  caseNumberError,
  cnrError,
  meaningfulTextError,
  personOrOrgNameError,
  placeNameError,
  validCalendarDateError,
} from "@/lib/field-validation";
import { CLAIM_CURRENCIES, parseClaimAmountInput } from "@/lib/matter-claim";
import {
  MATTER_CODE_MESSAGE,
  normalizeMatterCodeInput,
} from "@/lib/matter-code";

const EMPTY_FORUM_SELECTION: ForumSelection = {
  forum_category: "high_court",
  forum_level: "high_court",
  court_id: null,
  court_name: null,
  forum_catalog_entry_id: null,
  forum_state: null,
  forum_district: null,
  forum_city: null,
  forum_consumer_level: null,
};

const LEGACY_FORUM_LEVELS = [
  { value: "high_court", label: "High Court" },
  { value: "lower_court", label: "Lower court" },
  { value: "supreme_court", label: "Supreme Court" },
  { value: "tribunal", label: "Tribunal" },
  { value: "arbitration", label: "Arbitration" },
  { value: "advisory", label: "Advisory" },
] as const;

function isLegacyForumSelection(value: ForumSelection): boolean {
  return (
    value.forum_category === "legacy" ||
    (value.forum_category === undefined &&
      !value.forum_catalog_entry_id &&
      !value.court_id &&
      Boolean(value.court_name?.trim()))
  );
}

function categoryFromEntry(entry: ForumCatalogEntry): ForumCategory {
  if (entry.forum_type !== "consumer_forum") {
    return entry.forum_type as ForumCategory;
  }
  if (entry.consumer_level === "national") return "ncdrc";
  if (entry.consumer_level === "state") return "state_commission";
  return "district_commission";
}

function forumSelectionFromEntry(entry: ForumCatalogEntry): ForumSelection {
  return {
    forum_category: categoryFromEntry(entry),
    forum_level: entry.forum_level,
    court_id: entry.court_id ?? null,
    court_name: entry.name,
    forum_catalog_entry_id: entry.id,
    forum_state: entry.state ?? null,
    forum_district: entry.district ?? null,
    forum_city: entry.city ?? null,
    forum_consumer_level: entry.consumer_level ?? null,
  };
}

function clientMatchesQuery(client: ClientRecord, needle: string): boolean {
  if (!needle) return true;
  const hay = [
    client.name,
    client.primary_contact_name,
    client.primary_contact_email,
    client.pan,
    client.gstin,
    client.city,
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
  return hay.includes(needle);
}

const schema = z.object({
  title: z
    .string()
    .min(3, "At least 3 characters.")
    .superRefine((value, ctx) => {
      const err = meaningfulTextError(value, "Title", {
        required: true,
        minLength: 3,
        maxLength: 255,
      });
      if (err) ctx.addIssue({ code: "custom", message: err });
    }),
  matter_code: z
    .string()
    .transform((value) => normalizeMatterCodeInput(value))
    .pipe(
      z
        .string()
        .min(2, "At least 2 characters.")
        .max(40, "Keep it short and unique.")
        .refine(
          (value) => !value.includes("--"),
          "Matter code cannot contain consecutive hyphens ('--').",
        )
        .regex(/^[A-Z0-9](?:[A-Z0-9-]*[A-Z0-9])$/, MATTER_CODE_MESSAGE),
    ),
  practice_area: z
    .string()
    .min(2, "Practice area helps classify the work.")
    .superRefine((value, ctx) => {
      const err = meaningfulTextError(value, "Practice area", {
        required: true,
        minLength: 2,
        maxLength: 120,
      });
      if (err) ctx.addIssue({ code: "custom", message: err });
    }),
  client_name: z
    .string()
    .optional()
    .superRefine((value, ctx) => {
      if (!value?.trim()) return;
      const err = personOrOrgNameError(value, "Client name", {
        minLength: 2,
        maxLength: 255,
      });
      if (err) ctx.addIssue({ code: "custom", message: err });
    }),
  opposing_party: z
    .string()
    .optional()
    .superRefine((value, ctx) => {
      if (!value?.trim()) return;
      const err = personOrOrgNameError(value, "Opposing party", {
        minLength: 2,
        maxLength: 255,
      });
      if (err) ctx.addIssue({ code: "custom", message: err });
    }),
  case_number: z
    .string()
    .max(120, "Case number is too long.")
    .optional()
    .superRefine((value, ctx) => {
      const err = caseNumberError(value, "Case number");
      if (err) ctx.addIssue({ code: "custom", message: err });
    }),
  temporary_e_case_number: z
    .string()
    .max(120, "Temporary E-Case number is too long.")
    .optional()
    .superRefine((value, ctx) => {
      const err = caseNumberError(value, "Temporary E-Case number");
      if (err) ctx.addIssue({ code: "custom", message: err });
    }),
  cnr_number: z
    .string()
    .max(32, "CNR number is too long.")
    .optional()
    .superRefine((value, ctx) => {
      const err = cnrError(value);
      if (err) ctx.addIssue({ code: "custom", message: err });
    }),
  filing_number: z.string().max(120, "Filing number is too long.").optional(),
  next_hearing_on: z
    .string()
    .optional()
    .superRefine((value, ctx) => {
      const err = validCalendarDateError(value, "Next hearing date");
      if (err) ctx.addIssue({ code: "custom", message: err });
    }),
  filing_date: z
    .string()
    .optional()
    .superRefine((value, ctx) => {
      const err = validCalendarDateError(value, "Date of filing");
      if (err) ctx.addIssue({ code: "custom", message: err });
    }),
  court_forum_number: z.string().max(120, "Court number is too long.").optional(),
  item_number: z.string().max(80, "Item number is too long.").optional(),
  judge_name: z.string().max(255, "Judge name is too long.").optional(),
  claim_amount: z.string().superRefine((value, ctx) => {
    const parsed = parseClaimAmountInput(value);
    if (!parsed.ok) ctx.addIssue({ code: "custom", message: parsed.error });
  }),
  claim_currency: z.string().regex(/^[A-Z]{3}$/, "Choose a currency."),
  status: z.enum(["intake", "active", "on_hold"]),
  description: z
    .string()
    .max(4000)
    .optional()
    .superRefine((value, ctx) => {
      if (!value?.trim()) return;
      const err = meaningfulTextError(value, "Description", {
        minLength: 2,
        maxLength: 4000,
        allowMultiline: true,
      });
      if (err) ctx.addIssue({ code: "custom", message: err });
    }),
});

type FormValues = z.infer<typeof schema>;

/** The claim part of the create payload; nothing when no amount was typed. */
function claimPayload(values: FormValues): {
  claim_amount_minor?: number;
  claim_currency?: string;
} {
  const parsed = parseClaimAmountInput(values.claim_amount);
  if (!parsed.ok || parsed.minor === null) return {};
  return { claim_amount_minor: parsed.minor, claim_currency: values.claim_currency };
}

const STATUSES: { value: FormValues["status"]; label: string }[] = [
  { value: "active", label: "Active" },
  { value: "intake", label: "Intake" },
  { value: "on_hold", label: "On hold" },
];

/** The optional fields kept under "More details". */
const DETAIL_FIELDS = [
  "opposing_party",
  "temporary_e_case_number",
  "case_number",
  "cnr_number",
  "filing_number",
  "filing_date",
  "court_forum_number",
  "item_number",
  "judge_name",
  "next_hearing_on",
  "claim_amount",
  "claim_currency",
  "status",
  "description",
] as const satisfies readonly (keyof FormValues)[];

/**
 * Arriving by the New matter link opens the form once. The marker is then
 * taken out of the address, so a reload or the back button does not open the
 * form again on someone who has closed it.
 */
function OpenFromLink({ onOpen }: { onOpen: () => void }) {
  const marker = useSearchParams()?.get("new") ?? null;
  useEffect(() => {
    const address = new URL(window.location.href);
    if (address.searchParams.get("new") !== "1") return;
    address.searchParams.delete("new");
    window.history.replaceState(
      null,
      "",
      `${address.pathname}${address.search}${address.hash}`,
    );
    onOpen();
  }, [marker, onOpen]);
  return null;
}

export function NewMatterDialog({ opensFromLink = false }: { opensFromLink?: boolean }) {
  const [open, setOpen] = useState(false);
  const openFromLink = useCallback(() => setOpen(true), []);
  const [forumSelection, setForumSelection] = useState<ForumSelection>(
    EMPTY_FORUM_SELECTION,
  );
  const [courtQuery, setCourtQuery] = useState("");
  const [courtDefaultApplied, setCourtDefaultApplied] = useState(false);
  const [courtListOpen, setCourtListOpen] = useState(false);
  const [clientListOpen, setClientListOpen] = useState(false);
  const [linkClientId, setLinkClientId] = useState("");
  const [linkClientName, setLinkClientName] = useState("");
  const [linkClientKycStatus, setLinkClientKycStatus] = useState<string | null>(null);
  const canLinkClients = useCapability("clients:edit");
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [selectedTagIds, setSelectedTagIds] = useState<string[]>([]);
  const [otherTagChecked, setOtherTagChecked] = useState(false);
  const [customTagInput, setCustomTagInput] = useState("");
  const [customTagError, setCustomTagError] = useState<string | null>(null);
  const [customTags, setCustomTags] = useState<string[]>([]);
  const courtManuallySelectedRef = useRef(false);
  const lastAutoLookupKeyRef = useRef<string | null>(null);
  const baseId = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const detailsId = `new-matter-details-${baseId}`;
  const clientListId = `new-matter-client-list-${baseId}`;
  const courtListId = `new-matter-court-list-${baseId}`;
  const createReasonId = `new-matter-create-why-${baseId}`;
  const courtInputRef = useRef<HTMLInputElement>(null);
  const queryClient = useQueryClient();

  const forumCatalogQuery = useQuery({
    queryKey: ["courts", "forum-catalog"],
    queryFn: fetchForumCatalog,
    enabled: open,
  });
  const clientsQuery = useQuery({
    queryKey: ["clients", "list"],
    queryFn: () => listClients(),
    enabled: open && canLinkClients,
  });
  const tagsQuery = useQuery({
    queryKey: ["matter-tags"],
    queryFn: fetchMatterTagsSafe,
    enabled: open,
    staleTime: 5 * 60_000,
    retry: false,
  });
  const availableTags = tagsQuery.data?.tags ?? [];

  const form = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      title: "",
      matter_code: "",
      client_name: "",
      opposing_party: "",
      case_number: "",
      temporary_e_case_number: "",
      cnr_number: "",
      filing_number: "",
      filing_date: "",
      court_forum_number: "",
      item_number: "",
      judge_name: "",
      next_hearing_on: "",
      claim_amount: "",
      claim_currency: "INR",
      practice_area: "",
      status: "active",
      description: "",
    },
  });

  const forumCatalogEntries = useMemo(
    () => forumCatalogQuery.data?.entries ?? [],
    [forumCatalogQuery.data?.entries],
  );
  const forumCatalogEmpty =
    forumCatalogQuery.isSuccess && forumCatalogEntries.length === 0;
  const forumCatalogFailed = forumCatalogQuery.isError;
  const forumCatalogUnavailable = forumCatalogFailed || forumCatalogEmpty;
  const legacyFallbackSelected = isLegacyForumSelection(forumSelection);
  const legacyFallbackIncomplete =
    legacyFallbackSelected && !forumSelection.court_name?.trim();
  const catalogEntryMissing =
    !forumCatalogQuery.isPending &&
    !forumCatalogUnavailable &&
    !legacyFallbackSelected &&
    !forumSelection.forum_catalog_entry_id &&
    !forumSelection.court_id;
  const unverifiedLinkedClient = Boolean(
    linkClientId && linkClientKycStatus && linkClientKycStatus !== "verified",
  );
  const forumFallbackInvalid = Boolean(
    placeNameError(forumSelection.forum_state, "State", {
      minLength: 2,
      maxLength: 120,
    }) ||
      placeNameError(forumSelection.forum_district, "District", {
        minLength: 2,
        maxLength: 120,
      }) ||
      placeNameError(forumSelection.forum_city, "City", {
        minLength: 2,
        maxLength: 120,
      }) ||
      meaningfulTextError(forumSelection.court_name, "Court / forum name", {
        minLength: 2,
        maxLength: 255,
      }),
  );

  const forumSubmissionBlocked =
    forumCatalogQuery.isPending ||
    (forumCatalogUnavailable && !legacyFallbackSelected) ||
    legacyFallbackIncomplete ||
    catalogEntryMissing ||
    forumFallbackInvalid;

  const createDisabledReason = useMemo(() => {
    if (forumCatalogQuery.isPending) return "Loading courts…";
    if (forumCatalogFailed && !legacyFallbackSelected) {
      return "Court list could not be loaded. Choose Other / uncatalogued court and type a court name.";
    }
    if (forumCatalogEmpty && !legacyFallbackSelected) {
      return "No catalogued courts available. Choose Other / uncatalogued court and type a court name.";
    }
    if (legacyFallbackIncomplete) {
      return "Enter a court or forum name to continue.";
    }
    if (catalogEntryMissing) {
      return "Pick a court from the list or choose Other / uncatalogued court.";
    }
    if (forumFallbackInvalid) {
      return "Enter a valid court or forum name to continue.";
    }
    return null;
  }, [
    catalogEntryMissing,
    forumCatalogEmpty,
    forumCatalogFailed,
    forumCatalogQuery.isPending,
    forumFallbackInvalid,
    legacyFallbackIncomplete,
    legacyFallbackSelected,
  ]);

  const shouldApplyDefaultForumSelection =
    forumSelection.forum_category === "high_court" &&
    forumSelection.forum_level === "high_court" &&
    !forumSelection.forum_catalog_entry_id &&
    !forumSelection.court_id &&
    !forumSelection.court_name &&
    !forumSelection.forum_state &&
    !forumSelection.forum_district &&
    !forumSelection.forum_city &&
    !forumSelection.forum_consumer_level;

  useEffect(() => {
    if (!open || courtDefaultApplied || !shouldApplyDefaultForumSelection) return;
    const defaultEntry =
      forumCatalogEntries.find((entry) => entry.id === "hc:delhi") ??
      forumCatalogEntries.find((entry) => entry.forum_type === "high_court") ??
      forumCatalogEntries[0];
    if (defaultEntry) {
      setCourtDefaultApplied(true);
      setForumSelection(forumSelectionFromEntry(defaultEntry));
      setCourtQuery(defaultEntry.name);
    }
  }, [courtDefaultApplied, forumCatalogEntries, open, shouldApplyDefaultForumSelection]);

  const activeClients = useMemo(
    () => (clientsQuery.data?.clients ?? []).filter((client) => client.is_active),
    [clientsQuery.data?.clients],
  );
  const typedClientName = form.watch("client_name") ?? "";
  const matchingClients = useMemo(() => {
    const needle = typedClientName.trim().toLowerCase();
    return activeClients
      .filter((client) => clientMatchesQuery(client, needle))
      .slice(0, 30);
  }, [activeClients, typedClientName]);
  const showClientListbox =
    canLinkClients &&
    clientListOpen &&
    (clientsQuery.isPending || clientsQuery.isError || matchingClients.length > 0);

  const matchingCourts = useMemo(
    () =>
      filterForumCatalogEntries(
        forumCatalogEntries,
        forumSelection.court_name &&
          courtQuery.trim() === forumSelection.court_name.trim()
          ? ""
          : courtQuery,
        30,
      ),
    [courtQuery, forumCatalogEntries, forumSelection.court_name],
  );

  const getValues = form.getValues;
  useEffect(() => {
    if (!open) return;
    const starting = form.formState.defaultValues ?? {};
    setDetailsOpen(
      DETAIL_FIELDS.some((field) => getValues(field) !== (starting[field] ?? "")) ||
        selectedTagIds.length > 0 ||
        customTags.length > 0 ||
        otherTagChecked,
    );
  }, [open, getValues, selectedTagIds.length, customTags.length, otherTagChecked]);

  const [focusDetail, setFocusDetail] = useState<(typeof DETAIL_FIELDS)[number] | null>(
    null,
  );
  const setFocus = form.setFocus;
  useEffect(() => {
    if (!focusDetail || !detailsOpen) return;
    setFocus(focusDetail);
    setFocusDetail(null);
  }, [focusDetail, detailsOpen, setFocus]);

  function resetDialogState() {
    form.reset();
    setLinkClientId("");
    setLinkClientName("");
    setLinkClientKycStatus(null);
    setClientListOpen(false);
    setCourtListOpen(false);
    setCourtDefaultApplied(false);
    courtManuallySelectedRef.current = false;
    lastAutoLookupKeyRef.current = null;
    setCourtQuery("");
    setSelectedTagIds([]);
    setOtherTagChecked(false);
    setCustomTagInput("");
    setCustomTagError(null);
    setCustomTags([]);
    setForumSelection(EMPTY_FORUM_SELECTION);
  }

  function selectCatalogCourt(entry: ForumCatalogEntry) {
    courtManuallySelectedRef.current = true;
    setForumSelection(forumSelectionFromEntry(entry));
    setCourtQuery(entry.name);
    setCourtListOpen(false);
  }

  function selectUncataloguedCourt(initialName?: string) {
    courtManuallySelectedRef.current = true;
    const name = (initialName ?? courtQuery).trim();
    setForumSelection({
      ...EMPTY_FORUM_SELECTION,
      forum_category: "legacy",
      forum_level: forumSelection.forum_level || "high_court",
      court_name: name || null,
    });
    setCourtQuery(name);
    setCourtListOpen(false);
  }

  function addCustomTag() {
    const trimmed = customTagInput.trim();
    const err = meaningfulTextError(trimmed, "Custom tag", {
      required: true,
      minLength: 2,
      maxLength: 120,
    });
    if (err) {
      setCustomTagError(err);
      return;
    }
    const existingMatch = availableTags.find(
      (tag) => tag.name.trim().toLowerCase() === trimmed.toLowerCase(),
    );
    if (existingMatch) {
      setSelectedTagIds((prev) =>
        prev.includes(existingMatch.id) ? prev : [...prev, existingMatch.id],
      );
    } else if (!customTags.some((tag) => tag.toLowerCase() === trimmed.toLowerCase())) {
      setCustomTags((prev) => [...prev, trimmed]);
    }
    setCustomTagInput("");
    setCustomTagError(null);
  }

  const totalSelectedTags = selectedTagIds.length + customTags.length;
  const tagTriggerLabel =
    totalSelectedTags === 0
      ? "Select tags"
      : totalSelectedTags === 1
        ? (availableTags.find((tag) => tag.id === selectedTagIds[0])?.name ??
            customTags[0] ??
            "1 tag")
        : `${totalSelectedTags} tags selected`;

  const ecourtsLookupMutation = useMutation({
    mutationFn: (opts?: { silent?: boolean }) => {
      const cnr = form.getValues("cnr_number")?.trim() || null;
      const caseNo = form.getValues("case_number")?.trim() || null;
      const partyName =
        !cnr && !caseNo
          ? form.getValues("client_name")?.trim() || form.getValues("title")?.trim() || null
          : null;
      return lookupMatterDetailsFromEcourts({
        cnr_number: cnr,
        case_number: caseNo,
        court_name: forumSelection.court_name?.trim() || null,
        party_name: partyName,
      }).then((result) => ({ result, silent: Boolean(opts?.silent) }));
    },
    onSuccess: ({ result, silent }) => {
      if (!result.found) {
        if (!silent) {
          toast.info(result.message || "No eCourts match found; enter matter details manually.");
        }
        return;
      }
      if (result.title && !form.getValues("title")?.trim()) {
        form.setValue("title", result.title, { shouldValidate: true });
      }
      if (result.client_name && !linkClientId && !form.getValues("client_name")?.trim()) {
        form.setValue("client_name", result.client_name, { shouldValidate: true });
      }
      if (result.opposing_party && !form.getValues("opposing_party")?.trim()) {
        form.setValue("opposing_party", result.opposing_party, { shouldValidate: true });
      }
      if (result.practice_area && !form.getValues("practice_area")?.trim()) {
        form.setValue("practice_area", result.practice_area, { shouldValidate: true });
      }
      if (result.court_name && !courtManuallySelectedRef.current) {
        const normReturned = result.court_name.trim().toLowerCase();
        const matchedEntry = forumCatalogEntries.find(
          (entry) =>
            entry.name.trim().toLowerCase() === normReturned ||
            entry.name.trim().toLowerCase().includes(normReturned) ||
            normReturned.includes(entry.name.trim().toLowerCase()),
        );
        if (matchedEntry) {
          setForumSelection(forumSelectionFromEntry(matchedEntry));
          setCourtQuery(matchedEntry.name);
        } else {
          setForumSelection({
            ...EMPTY_FORUM_SELECTION,
            forum_category: "legacy",
            forum_level: /high court/i.test(result.court_name)
              ? "high_court"
              : /supreme court/i.test(result.court_name)
                ? "supreme_court"
                : /tribunal|nclt|nclat|drt|itat|sat|cat|ngt/i.test(result.court_name)
                  ? "tribunal"
                  : "lower_court",
            court_name: result.court_name.trim(),
          });
          setCourtQuery(result.court_name.trim());
        }
      }
      if (result.judge_name && !form.getValues("judge_name")?.trim()) {
        form.setValue("judge_name", result.judge_name, { shouldValidate: true });
      }
      if (result.court_forum_number && !form.getValues("court_forum_number")?.trim()) {
        form.setValue("court_forum_number", result.court_forum_number, {
          shouldValidate: true,
        });
      }
      if (result.item_number && !form.getValues("item_number")?.trim()) {
        form.setValue("item_number", result.item_number, { shouldValidate: true });
      }
      if (result.cnr_number && !form.getValues("cnr_number")?.trim()) {
        form.setValue("cnr_number", result.cnr_number, { shouldValidate: true });
      }
      if (result.case_number && !form.getValues("case_number")?.trim()) {
        form.setValue("case_number", result.case_number, { shouldValidate: true });
      }
      if (result.filing_number && !form.getValues("filing_number")?.trim()) {
        form.setValue("filing_number", result.filing_number, { shouldValidate: true });
      }
      if (result.filing_date && !form.getValues("filing_date")?.trim()) {
        form.setValue("filing_date", result.filing_date, { shouldValidate: true });
      }
      if (result.next_hearing_on && !form.getValues("next_hearing_on")?.trim()) {
        form.setValue("next_hearing_on", result.next_hearing_on, { shouldValidate: true });
      }
      setDetailsOpen(true);
      toast.success(result.message || "Populated matter details from eCourts.");
    },
    onError: (err, opts) => {
      if (!opts?.silent) {
        toast.error(apiErrorMessage(err, "Could not fetch case details from eCourts."));
      }
    },
  });

  function maybeAutoLookupOnCnrBlur(rawValue: string) {
    const normalized = rawValue.replace(/[^A-Za-z0-9]/g, "").toUpperCase();
    if (!/^[A-Z]{4}\d{12}$/.test(normalized)) return;
    if (ecourtsLookupMutation.isPending || lastAutoLookupKeyRef.current === normalized) return;
    lastAutoLookupKeyRef.current = normalized;
    ecourtsLookupMutation.mutate({ silent: true });
  }

  const mutation = useMutation({
    mutationFn: (values: FormValues) => {
      const payload = {
        title: values.title.trim(),
        matter_code: normalizeMatterCodeInput(values.matter_code),
        ...(linkClientId
          ? { client_id: linkClientId }
          : { client_name: values.client_name?.trim() || undefined }),
        opposing_party: values.opposing_party?.trim() || undefined,
        case_number: values.case_number?.trim() || undefined,
        temporary_e_case_number:
          values.temporary_e_case_number?.trim() || undefined,
        cnr_number: values.cnr_number?.trim() || undefined,
        ...(values.filing_number?.trim()
          ? { filing_number: values.filing_number.trim() }
          : {}),
        filing_date: values.filing_date || undefined,
        court_forum_number: values.court_forum_number?.trim() || undefined,
        item_number: values.item_number?.trim() || undefined,
        judge_name: values.judge_name?.trim() || undefined,
        next_hearing_on: values.next_hearing_on || undefined,
        ...claimPayload(values),
        practice_area: values.practice_area?.trim() || undefined,
        description: values.description?.trim() || undefined,
        forum_level: forumSelection.forum_level,
        court_id: forumSelection.court_id,
        court_name: forumSelection.court_name || undefined,
        forum_catalog_entry_id: forumSelection.forum_catalog_entry_id,
        forum_state: forumSelection.forum_state,
        forum_district: forumSelection.forum_district,
        forum_city: forumSelection.forum_city,
        forum_consumer_level: forumSelection.forum_consumer_level,
        status: values.status,
        ...(selectedTagIds.length > 0 ? { tag_ids: selectedTagIds } : {}),
        ...(customTags.length > 0 ? { tag_names: customTags } : {}),
      };
      return createMatter(payload as Parameters<typeof createMatter>[0]);
    },
    onSuccess: (created) => {
      const wasPlacedOnHold =
        created &&
        typeof created === "object" &&
        created.status === "on_hold" &&
        form.getValues("status") !== "on_hold";
      if (wasPlacedOnHold) {
        toast.success(
          "Matter created and placed on conflict hold pending Partner/Admin/Owner review.",
        );
      } else {
        toast.success("Matter created");
      }
      const hadLinkedClient = Boolean(linkClientId);
      const hadCustomTags = customTags.length > 0;
      resetDialogState();
      setOpen(false);
      void queryClient.invalidateQueries({ queryKey: ["matters"] });
      if (hadCustomTags) void queryClient.invalidateQueries({ queryKey: ["matter-tags"] });
      if (hadLinkedClient) void queryClient.invalidateQueries({ queryKey: ["clients"] });
    },
    onError: (err) => {
      const message = apiErrorMessage(err, "Could not create matter.");
      toast.error(message);
    },
  });

  const clientField = form.register("client_name");

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      {opensFromLink ? (
        <Suspense fallback={null}>
          <OpenFromLink onOpen={openFromLink} />
        </Suspense>
      ) : null}
      <DialogTrigger asChild>
        <Button size="md" data-testid="new-matter-trigger">
          <Plus className="h-4 w-4" aria-hidden /> New matter
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>New matter</DialogTitle>
          <DialogDescription>
            Enter the essentials now. Parties, case numbers, hearings and tags can
            be added under More details or later on the matter.
          </DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-x-4 gap-y-3 md:grid-cols-2"
          onSubmit={form.handleSubmit(
            (values) => {
              if (forumSubmissionBlocked) return;
              mutation.mutate(values);
            },
            (errors) => {
              const first = DETAIL_FIELDS.find((field) => errors[field]);
              if (!first) return;
              setDetailsOpen(true);
              setFocusDetail(first);
            },
          )}
          noValidate
        >
          {/* 1. Title (required) */}
          <Field
            label="Title"
            required
            error={form.formState.errors.title?.message}
            className="md:col-span-2"
          >
            {({ fieldId, errorId, invalid }) => (
              <Input
                id={fieldId}
                required
                aria-required="true"
                aria-invalid={invalid || undefined}
                aria-describedby={errorId}
                placeholder="State v. Rao — Bail Appeal"
                autoFocus
                {...form.register("title")}
              />
            )}
          </Field>

          {/* 2. Matter code (required) */}
          <Field
            label="Matter code"
            required
            error={form.formState.errors.matter_code?.message}
          >
            {({ fieldId, errorId, invalid }) => (
              <Input
                id={fieldId}
                required
                aria-required="true"
                aria-invalid={invalid || undefined}
                aria-describedby={errorId}
                placeholder="BLR-2026-001"
                {...form.register("matter_code")}
              />
            )}
          </Field>

          {/* 3. Practice area (required) */}
          <Field
            label="Practice area"
            required
            error={form.formState.errors.practice_area?.message}
          >
            {({ fieldId, errorId, invalid }) => (
              <Input
                id={fieldId}
                required
                aria-required="true"
                aria-invalid={invalid || undefined}
                aria-describedby={errorId}
                placeholder="Criminal / Commercial"
                {...form.register("practice_area")}
              />
            )}
          </Field>

          {/* 4. Client (single combobox: find existing verified client or type a new name) */}
          <Field
            label="Client"
            error={form.formState.errors.client_name?.message}
          >
            {({ fieldId, errorId, invalid }) => (
              <div className="relative flex flex-col gap-1">
                <div className="relative flex items-center">
                  <Input
                    id={fieldId}
                    role={canLinkClients ? "combobox" : undefined}
                    aria-expanded={canLinkClients ? showClientListbox : undefined}
                    aria-controls={canLinkClients ? clientListId : undefined}
                    aria-autocomplete={canLinkClients ? "list" : undefined}
                    aria-invalid={invalid || undefined}
                    aria-describedby={errorId}
                    autoComplete="off"
                    placeholder={
                      canLinkClients
                        ? "Find a client or type a new name"
                        : "Rao Family Office"
                    }
                    data-testid="new-matter-client-name"
                    name={clientField.name}
                    ref={clientField.ref}
                    value={typedClientName}
                    onFocus={() => {
                      if (canLinkClients) setClientListOpen(true);
                    }}
                    onBlur={(event) => {
                      clientField.onBlur(event);
                      window.setTimeout(() => setClientListOpen(false), 120);
                    }}
                    onChange={(event) => {
                      if (linkClientId) {
                        setLinkClientId("");
                        setLinkClientName("");
                        setLinkClientKycStatus(null);
                      }
                      void clientField.onChange(event);
                      if (canLinkClients) setClientListOpen(true);
                    }}
                    onKeyDown={(event: KeyboardEvent<HTMLInputElement>) => {
                      if (event.key === "Escape") {
                        setClientListOpen(false);
                      }
                    }}
                    className={linkClientId ? "pr-8" : undefined}
                  />
                  {linkClientId ? (
                    <Tooltip label="Clear linked client">
                      <button
                        type="button"
                        aria-label="Clear linked client"
                        onClick={() => {
                          setLinkClientId("");
                          setLinkClientName("");
                          setLinkClientKycStatus(null);
                          form.setValue("client_name", "", { shouldValidate: true });
                        }}
                        className="absolute right-2 inline-flex h-6 w-6 items-center justify-center rounded-sm text-[var(--color-mute)] hover:bg-[var(--color-bg-2)] hover:text-[var(--color-ink)]"
                      >
                        <X className="h-3.5 w-3.5" aria-hidden />
                      </button>
                    </Tooltip>
                  ) : null}
                </div>
                {showClientListbox ? (
                  <div
                    id={clientListId}
                    role="listbox"
                    aria-label="Clients"
                    data-testid="new-matter-client-listbox"
                    className="absolute left-0 right-0 top-full z-50 mt-1 max-h-56 overflow-y-auto rounded-md border border-[var(--color-line)] bg-white p-1 shadow-[var(--shadow-raised)]"
                  >
                    {clientsQuery.isPending ? (
                      <div className="px-2 py-1.5 text-xs text-[var(--color-mute)]">
                        Loading clients…
                      </div>
                    ) : clientsQuery.isError ? (
                      <div className="px-2 py-1.5 text-xs text-[var(--color-mute)]">
                        Existing clients unavailable — keep typing to use the client
                        name.
                      </div>
                    ) : (
                      <>
                        {matchingClients.map((client) => {
                          const needsKyc = client.kyc_status !== "verified";
                          const isSelected = linkClientId === client.id;
                          const kycHint = needsKyc
                            ? `KYC: ${kycStatusLabel(client.kyc_status)}`
                            : null;
                          return (
                            <button
                              key={client.id}
                              type="button"
                              role="option"
                              aria-selected={isSelected}
                              onMouseDown={(event) => event.preventDefault()}
                              onClick={() => {
                                setLinkClientId(client.id);
                                setLinkClientName(client.name);
                                setLinkClientKycStatus(client.kyc_status);
                                form.setValue("client_name", client.name, {
                                  shouldValidate: true,
                                });
                                setClientListOpen(false);
                              }}
                              className="flex w-full items-start justify-between gap-2 rounded-sm px-2 py-1.5 text-left text-sm text-[var(--color-ink)] hover:bg-[var(--color-bg-2)]"
                            >
                              <span className="min-w-0 flex-1">
                                <span
                                  title={client.name}
                                  className="block truncate font-medium"
                                >
                                  {client.name}
                                </span>
                                <span
                                  title={[
                                    client.client_type,
                                    client.city,
                                    kycHint,
                                  ]
                                    .filter(Boolean)
                                    .join(" · ")}
                                  className="block truncate text-xs text-[var(--color-mute)]"
                                >
                                  {[
                                    client.client_type,
                                    client.city,
                                    kycHint,
                                  ]
                                    .filter(Boolean)
                                    .join(" · ")}
                                </span>
                              </span>
                              {isSelected ? (
                                <Check
                                  className="mt-0.5 h-4 w-4 shrink-0 text-[var(--color-brand-700)]"
                                  aria-hidden
                                />
                              ) : null}
                            </button>
                          );
                        })}
                        {typedClientName.trim() ? (
                          <button
                            type="button"
                            role="option"
                            aria-selected={!linkClientId}
                            onMouseDown={(event) => event.preventDefault()}
                            onClick={() => {
                              setLinkClientId("");
                              setLinkClientName("");
                              setLinkClientKycStatus(null);
                              setClientListOpen(false);
                            }}
                            className="flex w-full items-center gap-2 rounded-sm border-t border-[var(--color-line-2)] px-2 py-1.5 text-left text-xs font-medium text-[var(--color-brand-700)] hover:bg-[var(--color-bg-2)]"
                          >
                            Use &ldquo;{typedClientName.trim()}&rdquo; as a new client
                            name
                          </button>
                        ) : matchingClients.length === 0 ? (
                          <div className="px-2 py-1.5 text-xs text-[var(--color-mute)]">
                            No saved clients yet — type a client name.
                          </div>
                        ) : null}
                      </>
                    )}
                  </div>
                ) : null}
                {linkClientId ? (
                  <div className="flex flex-col gap-0.5">
                    <p
                      className="break-words text-xs text-[var(--color-mute)]"
                      data-testid="new-matter-client-link-caption"
                    >
                      Linked to {linkClientName} as primary client.
                    </p>
                    {unverifiedLinkedClient ? (
                      <p
                        className="break-words text-xs text-[var(--color-mute)]"
                        data-testid="new-matter-client-kyc-notice"
                      >
                        KYC status: {kycStatusLabel(linkClientKycStatus)}. You can complete KYC anytime on the client profile.
                      </p>
                    ) : null}
                  </div>
                ) : null}
              </div>
            )}
          </Field>

          {/* 5. Court (single combobox: type "Delhi HC", "Bombay HC", "NCDRC", etc.) */}
          <Field label="Court">
            {({ fieldId }) => (
              <div className="relative flex flex-col gap-1.5">
                <Input
                  id={fieldId}
                  ref={courtInputRef}
                  role="combobox"
                  aria-expanded={courtListOpen}
                  aria-controls={courtListId}
                  aria-autocomplete="list"
                  autoComplete="off"
                  placeholder="Type a court, e.g. Delhi HC, Supreme Court, NCLT"
                  value={courtQuery}
                  data-testid="new-matter-court-combobox"
                  onFocus={() => setCourtListOpen(true)}
                  onBlur={() => {
                    window.setTimeout(() => setCourtListOpen(false), 120);
                  }}
                  onChange={(event) => {
                    const next = event.target.value;
                    setCourtQuery(next);
                    setCourtListOpen(true);
                    if (legacyFallbackSelected) {
                      setForumSelection((prev) => ({
                        ...prev,
                        court_name: next.trim() || null,
                      }));
                    } else if (
                      forumSelection.court_name &&
                      next.trim() !== forumSelection.court_name.trim()
                    ) {
                      setForumSelection(EMPTY_FORUM_SELECTION);
                    }
                  }}
                  onKeyDown={(event: KeyboardEvent<HTMLInputElement>) => {
                    if (event.key === "Escape") {
                      setCourtListOpen(false);
                    } else if (event.key === "Enter" && courtListOpen) {
                      event.preventDefault();
                      if (matchingCourts.length > 0) {
                        selectCatalogCourt(matchingCourts[0]);
                      } else if (courtQuery.trim()) {
                        selectUncataloguedCourt(courtQuery);
                      }
                    }
                  }}
                />
                {courtListOpen ? (
                  <div
                    id={courtListId}
                    role="listbox"
                    aria-label="Courts"
                    data-testid="new-matter-court-listbox"
                    className="absolute left-0 right-0 top-full z-50 mt-1 max-h-60 overflow-y-auto rounded-md border border-[var(--color-line)] bg-white p-1 shadow-[var(--shadow-raised)]"
                  >
                    {matchingCourts.map((entry) => {
                      const isSelected = forumSelection.forum_catalog_entry_id === entry.id;
                      return (
                        <button
                          key={entry.id}
                          type="button"
                          role="option"
                          aria-selected={isSelected}
                          onMouseDown={(event) => event.preventDefault()}
                          onClick={() => selectCatalogCourt(entry)}
                          className="flex w-full items-start justify-between gap-2 rounded-sm px-2 py-1.5 text-left text-sm text-[var(--color-ink)] hover:bg-[var(--color-bg-2)]"
                        >
                          <span className="min-w-0 flex-1">
                            <span className="block truncate font-medium">
                              {entry.name}
                            </span>
                            {entry.lineage ? (
                              <span className="block truncate text-xs text-[var(--color-mute)]">
                                {entry.lineage}
                              </span>
                            ) : null}
                          </span>
                          {isSelected ? (
                            <Check
                              className="mt-0.5 h-4 w-4 shrink-0 text-[var(--color-brand-700)]"
                              aria-hidden
                            />
                          ) : null}
                        </button>
                      );
                    })}
                    <button
                      type="button"
                      role="option"
                      aria-selected={legacyFallbackSelected}
                      data-testid="new-matter-court-uncatalogued-option"
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => selectUncataloguedCourt(courtQuery)}
                      className="flex w-full items-center gap-2 rounded-sm border-t border-[var(--color-line-2)] px-2 py-1.5 text-left text-xs font-medium text-[var(--color-brand-700)] hover:bg-[var(--color-bg-2)]"
                    >
                      {courtQuery.trim()
                        ? `Use “${courtQuery.trim()}” as uncatalogued court`
                        : "Other / uncatalogued court…"}
                    </button>
                  </div>
                ) : null}
                {legacyFallbackSelected ? (
                  <div className="mt-1 grid gap-2 rounded-md border border-[var(--color-line)] bg-[var(--color-bg-2)] p-2.5 sm:grid-cols-2">
                    <div className="flex flex-col gap-1">
                      <Label
                        htmlFor={`new-matter-legacy-level-${baseId}`}
                        className="text-xs"
                      >
                        Forum level
                      </Label>
                      <select
                        id={`new-matter-legacy-level-${baseId}`}
                        data-testid="new-matter-forum-legacy-level"
                        value={forumSelection.forum_level}
                        onChange={(event) =>
                          setForumSelection((prev) => ({
                            ...prev,
                            forum_level: event.target.value,
                          }))
                        }
                        className="h-9 rounded-md border border-[var(--color-line)] bg-white px-2 text-sm text-[var(--color-ink)]"
                      >
                        {LEGACY_FORUM_LEVELS.map((item) => (
                          <option key={item.value} value={item.value}>
                            {item.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="flex flex-col gap-1">
                      <Label
                        htmlFor={`new-matter-legacy-court-${baseId}`}
                        className="text-xs"
                      >
                        Court / forum name
                      </Label>
                      <Input
                        id={`new-matter-legacy-court-${baseId}`}
                        data-testid="new-matter-forum-legacy-court"
                        value={forumSelection.court_name ?? ""}
                        placeholder="e.g. SIAC"
                        onChange={(event) => {
                          const next = event.target.value;
                          setCourtQuery(next);
                          setForumSelection((prev) => ({
                            ...prev,
                            court_name: next || null,
                          }));
                        }}
                      />
                    </div>
                  </div>
                ) : null}
              </div>
            )}
          </Field>

          {/* Optional fields kept cleanly behind "More details". */}
          <div className="md:col-span-2">
            <button
              type="button"
              aria-expanded={detailsOpen}
              aria-controls={detailsId}
              onClick={() => setDetailsOpen((current) => !current)}
              data-testid="new-matter-more-details"
              className="inline-flex min-h-9 items-center gap-1.5 rounded-md text-sm font-semibold text-[var(--color-ink-2)] hover:text-[var(--color-ink)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-brand-500)] max-md:min-h-11"
            >
              <ChevronDown
                aria-hidden
                className={cn(
                  "h-4 w-4 transition-transform",
                  detailsOpen ? "" : "-rotate-90",
                )}
              />
              More details
            </button>
            <p className="text-xs text-[var(--color-mute)]">
              Opposing party, case numbers, next hearing date, claim, status, tags and
              description. All optional.
            </p>
          </div>
          <div
            id={detailsId}
            hidden={!detailsOpen}
            data-testid="new-matter-details"
            className="grid gap-4 md:col-span-2 md:grid-cols-2"
          >
            <Field
              label="Opposing party"
              error={form.formState.errors.opposing_party?.message}
              className="md:col-span-2"
            >
              {({ fieldId, errorId, invalid }) => (
                <Input
                  id={fieldId}
                  aria-invalid={invalid || undefined}
                  aria-describedby={errorId}
                  placeholder="State of Karnataka"
                  {...form.register("opposing_party")}
                />
              )}
            </Field>
            <Field
              label="Temporary E-Case number"
              error={form.formState.errors.temporary_e_case_number?.message}
            >
              {({ fieldId, errorId, invalid }) => (
                <Input
                  id={fieldId}
                  aria-describedby={errorId}
                  aria-invalid={invalid || undefined}
                  maxLength={120}
                  placeholder="TEMP/2026/00125"
                  data-testid="new-matter-temporary-e-case-number"
                  {...form.register("temporary_e_case_number")}
                />
              )}
            </Field>
            <Field
              label="Case number"
              error={form.formState.errors.case_number?.message}
            >
              {({ fieldId, errorId, invalid }) => (
                <Input
                  id={fieldId}
                  aria-invalid={invalid || undefined}
                  aria-describedby={errorId}
                  placeholder="WP(C) 1/2026"
                  {...form.register("case_number")}
                />
              )}
            </Field>
            <Field
              label="CNR number"
              error={form.formState.errors.cnr_number?.message}
            >
              {({ fieldId, errorId, invalid }) => {
                const cnrField = form.register("cnr_number");
                return (
                  <Input
                    id={fieldId}
                    aria-invalid={invalid || undefined}
                    aria-describedby={errorId}
                    placeholder="DLHC010012342026"
                    {...cnrField}
                    onBlur={(e) => {
                      cnrField.onBlur(e);
                      maybeAutoLookupOnCnrBlur(e.target.value);
                    }}
                  />
                );
              }}
            </Field>
            <Field
              label="Filing number"
              error={form.formState.errors.filing_number?.message}
            >
              {({ fieldId, errorId, invalid }) => (
                <Input
                  id={fieldId}
                  aria-invalid={invalid || undefined}
                  aria-describedby={errorId}
                  maxLength={120}
                  placeholder="e.g. 12345/2026"
                  data-testid="new-matter-filing-number"
                  {...form.register("filing_number")}
                />
              )}
            </Field>
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--color-line)] bg-[var(--color-bg-2)] px-3 py-2 md:col-span-2">
              <p className="text-xs text-[var(--color-ink-2)]">
                Enter a 16-character CNR or Case number to auto-populate court, judge,
                parties, court/item number, filing number/date, and next hearing from eCourts India.
              </p>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={
                  ecourtsLookupMutation.isPending ||
                  (!form.watch("cnr_number")?.trim() &&
                    !form.watch("case_number")?.trim() &&
                    !form.watch("client_name")?.trim() &&
                    !form.watch("title")?.trim())
                }
                onClick={() => ecourtsLookupMutation.mutate({ silent: false })}
                data-testid="new-matter-fetch-ecourts"
              >
                {ecourtsLookupMutation.isPending ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
                ) : (
                  <Search className="h-3.5 w-3.5" aria-hidden />
                )}
                Fetch from eCourts
              </Button>
            </div>
            <Field
              label="Date of filing"
              error={form.formState.errors.filing_date?.message}
            >
              {({ fieldId, errorId, invalid }) => (
                <Controller
                  control={form.control}
                  name="filing_date"
                  render={({ field }) => (
                    <Input
                      id={fieldId}
                      type="date"
                      name={field.name}
                      value={field.value ?? ""}
                      onChange={(e) => field.onChange(e.target.value)}
                      onBlur={field.onBlur}
                      ref={field.ref}
                      aria-invalid={invalid || undefined}
                      aria-describedby={errorId}
                      data-testid="new-matter-filing-date"
                    />
                  )}
                />
              )}
            </Field>
            <Field
              label="Next hearing date"
              error={form.formState.errors.next_hearing_on?.message}
            >
              {({ fieldId, errorId, invalid }) => (
                <Controller
                  control={form.control}
                  name="next_hearing_on"
                  render={({ field }) => (
                    <Input
                      id={fieldId}
                      type="date"
                      name={field.name}
                      value={field.value ?? ""}
                      onChange={(e) => field.onChange(e.target.value)}
                      onBlur={field.onBlur}
                      ref={field.ref}
                      aria-invalid={invalid || undefined}
                      aria-describedby={errorId}
                      data-testid="new-matter-next-hearing-on"
                    />
                  )}
                />
              )}
            </Field>
            <Field
              label="Court / forum number"
              error={form.formState.errors.court_forum_number?.message}
            >
              {({ fieldId, errorId, invalid }) => (
                <Input
                  id={fieldId}
                  aria-invalid={invalid || undefined}
                  aria-describedby={errorId}
                  maxLength={120}
                  placeholder="e.g. Court 07"
                  data-testid="new-matter-court-forum-number"
                  {...form.register("court_forum_number")}
                />
              )}
            </Field>
            <Field
              label="Item number"
              error={form.formState.errors.item_number?.message}
            >
              {({ fieldId, errorId, invalid }) => (
                <Input
                  id={fieldId}
                  aria-invalid={invalid || undefined}
                  aria-describedby={errorId}
                  maxLength={80}
                  placeholder="e.g. 14"
                  data-testid="new-matter-item-number"
                  {...form.register("item_number")}
                />
              )}
            </Field>
            <Field
              label="Judge name"
              error={form.formState.errors.judge_name?.message}
              className="md:col-span-2"
            >
              {({ fieldId, errorId, invalid }) => (
                <Input
                  id={fieldId}
                  aria-invalid={invalid || undefined}
                  aria-describedby={errorId}
                  maxLength={255}
                  placeholder="e.g. Justice A. K. Sharma"
                  data-testid="new-matter-judge-name"
                  {...form.register("judge_name")}
                />
              )}
            </Field>
            <Field
              label="Claim amount (optional)"
              error={form.formState.errors.claim_amount?.message}
            >
              {({ fieldId, errorId, invalid }) => (
                <Input
                  id={fieldId}
                  inputMode="decimal"
                  placeholder="e.g. 2,50,000"
                  aria-invalid={invalid || undefined}
                  aria-describedby={errorId}
                  data-testid="new-matter-claim-amount"
                  {...form.register("claim_amount")}
                />
              )}
            </Field>
            <Field label="Claim currency">
              {({ fieldId }) => (
                <select
                  id={fieldId}
                  className="h-10 w-full rounded-md border border-[var(--color-line)] bg-white px-3 text-sm"
                  data-testid="new-matter-claim-currency"
                  {...form.register("claim_currency")}
                >
                  {CLAIM_CURRENCIES.map((code) => (
                    <option key={code} value={code}>
                      {code}
                    </option>
                  ))}
                </select>
              )}
            </Field>
            <Field label="Status">
              {({ fieldId }) => (
                <div className="space-y-1.5">
                  <Select
                    value={form.watch("status")}
                    onValueChange={(v) =>
                      form.setValue("status", v as FormValues["status"])
                    }
                  >
                    <SelectTrigger id={fieldId} data-testid="new-matter-status">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {STATUSES.map((s) => (
                        <SelectItem key={s.value} value={s.value}>
                          {s.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <p className="text-xs text-[var(--color-mute)]">
                    New matters start Active by default. Potential conflicts
                    automatically place the matter on hold for Partner/Admin review.
                  </p>
                </div>
              )}
            </Field>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="new-matter-tags-trigger">Tags</Label>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    id="new-matter-tags-trigger"
                    type="button"
                    variant="outline"
                    className="w-full min-w-0 justify-between font-normal"
                    aria-label="Matter tags"
                    data-testid="new-matter-tags-trigger"
                  >
                    <span className="truncate">{tagTriggerLabel}</span>
                    <ChevronDown className="h-4 w-4 shrink-0 opacity-60" aria-hidden />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent
                  align="start"
                  className="w-64 bg-white p-1 text-[var(--color-ink)]"
                  data-testid="new-matter-tags-menu"
                >
                  <div
                    className="max-h-[13.5rem] overflow-y-auto overscroll-contain scrollbar-none"
                    data-testid="new-matter-tags-list"
                  >
                    {tagsQuery.isPending ? (
                      <DropdownMenuItem disabled>Loading tags…</DropdownMenuItem>
                    ) : (
                      availableTags.map((tag) => (
                        <DropdownMenuCheckboxItem
                          key={tag.id}
                          checked={selectedTagIds.includes(tag.id)}
                          onSelect={(event) => event.preventDefault()}
                          onCheckedChange={(checked) =>
                            setSelectedTagIds((prev) =>
                              checked
                                ? [...prev, tag.id]
                                : prev.filter((id) => id !== tag.id),
                            )
                          }
                        >
                          {tag.name}
                        </DropdownMenuCheckboxItem>
                      ))
                    )}
                    <DropdownMenuCheckboxItem
                      checked={otherTagChecked}
                      onSelect={(event) => event.preventDefault()}
                      onCheckedChange={(checked) => setOtherTagChecked(Boolean(checked))}
                      data-testid="new-matter-tag-other"
                    >
                      Other
                    </DropdownMenuCheckboxItem>
                  </div>
                  {totalSelectedTags > 0 ? (
                    <>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem
                        onSelect={() => {
                          setSelectedTagIds([]);
                          setCustomTags([]);
                        }}
                      >
                        Clear tags
                      </DropdownMenuItem>
                    </>
                  ) : null}
                </DropdownMenuContent>
              </DropdownMenu>
              {otherTagChecked ? (
                <div
                  className="mt-1 flex flex-col gap-1.5"
                  data-testid="new-matter-custom-tag-row"
                >
                  <div className="flex items-center gap-1.5">
                    <Input
                      aria-label="Custom tag name"
                      value={customTagInput}
                      maxLength={120}
                      placeholder="Enter custom tag"
                      aria-invalid={Boolean(customTagError) || undefined}
                      data-testid="new-matter-custom-tag-input"
                      onChange={(event) => {
                        setCustomTagInput(event.target.value);
                        if (customTagError) setCustomTagError(null);
                      }}
                      onKeyDown={(event) => {
                        if (event.key === "Enter") {
                          event.preventDefault();
                          addCustomTag();
                        }
                      }}
                    />
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={addCustomTag}
                      data-testid="new-matter-custom-tag-add"
                    >
                      Add
                    </Button>
                  </div>
                  {customTagError ? (
                    <p role="alert" className="text-xs text-[var(--color-danger-500)]">
                      {customTagError}
                    </p>
                  ) : null}
                </div>
              ) : null}
              {totalSelectedTags > 0 ? (
                <ul
                  className="mt-1 flex flex-wrap gap-1.5"
                  aria-label="Selected matter tags"
                >
                  {selectedTagIds.map((tagId) => {
                    const tag = availableTags.find((item) => item.id === tagId);
                    if (!tag) return null;
                    return (
                      <li
                        key={tag.id}
                        className="inline-flex items-center gap-1 rounded-full border border-[var(--color-line)] bg-[var(--color-bg-2)] py-0.5 pl-2 pr-1 text-xs"
                        data-testid="new-matter-selected-tag"
                      >
                        {tag.name}
                        <Tooltip label={`Remove ${tag.name}`}>
                          <button
                            type="button"
                            aria-label={`Remove ${tag.name}`}
                            className="inline-flex h-4 w-4 items-center justify-center rounded-full hover:bg-[var(--color-line)]"
                            onClick={() =>
                              setSelectedTagIds((prev) =>
                                prev.filter((id) => id !== tag.id),
                              )
                            }
                          >
                            <X className="h-3 w-3" aria-hidden />
                          </button>
                        </Tooltip>
                      </li>
                    );
                  })}
                  {customTags.map((tagName) => (
                    <li
                      key={`custom:${tagName}`}
                      className="inline-flex items-center gap-1 rounded-full border border-[var(--color-brand-300)] bg-[var(--color-bg-2)] py-0.5 pl-2 pr-1 text-xs"
                      data-testid="new-matter-selected-tag"
                    >
                      {tagName}
                      <Tooltip label={`Remove ${tagName}`}>
                        <button
                          type="button"
                          aria-label={`Remove ${tagName}`}
                          className="inline-flex h-4 w-4 items-center justify-center rounded-full hover:bg-[var(--color-line)]"
                          onClick={() =>
                            setCustomTags((prev) =>
                              prev.filter((name) => name !== tagName),
                            )
                          }
                        >
                          <X className="h-3 w-3" aria-hidden />
                        </button>
                      </Tooltip>
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
            <Field
              label="Description"
              error={form.formState.errors.description?.message}
              className="md:col-span-2"
            >
              {({ fieldId, errorId, invalid }) => (
                <Textarea
                  id={fieldId}
                  aria-invalid={invalid || undefined}
                  aria-describedby={errorId}
                  rows={3}
                  placeholder="One-paragraph summary that an associate could brief a partner from."
                  {...form.register("description")}
                />
              )}
            </Field>
          </div>

          <DialogFooter className="flex-col items-stretch gap-2 border-t border-[var(--color-line)] pt-3 sm:flex-row sm:items-center sm:justify-end md:col-span-2">
            {createDisabledReason && !mutation.isPending ? (
              <DisabledReason id={createReasonId} className="mr-auto">
                {createDisabledReason}
              </DisabledReason>
            ) : null}
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                resetDialogState();
                setOpen(false);
              }}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={mutation.isPending || forumSubmissionBlocked}
              aria-describedby={
                createDisabledReason && !mutation.isPending ? createReasonId : undefined
              }
            >
              {mutation.isPending ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Creating…
                </>
              ) : (
                "Create matter"
              )}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function Field({
  label,
  required,
  error,
  children,
  className,
}: {
  label: string;
  required?: boolean;
  error?: string;
  children: (state: {
    fieldId: string;
    errorId: string | undefined;
    invalid: boolean;
  }) => React.ReactNode;
  className?: string;
}) {
  const generated = useId();
  const fieldId = `field-${generated}`;
  const errorId = error ? `${fieldId}-error` : undefined;
  return (
    <div className={`flex flex-col gap-1.5 ${className ?? ""}`}>
      <div className="flex items-baseline gap-1">
        <Label htmlFor={fieldId}>{label}</Label>
        {required ? (
          <span aria-hidden="true" className="text-[var(--color-danger)]">
            *
          </span>
        ) : null}
      </div>
      {children({ fieldId, errorId, invalid: Boolean(error) })}
      {error ? (
        <p
          id={errorId}
          className="text-xs text-[var(--color-danger-500)]"
          role="alert"
        >
          {error}
        </p>
      ) : null}
    </div>
  );
}
