import {
  allowsNativeRedirect,
  type NativeLinkPolicy,
} from "../../../web/lib/native-link-policy.cjs";
import type { LocalSessionBinding, SessionIdentity } from "../auth/types.ts";

export type MatterRecordLinkSection =
  | "Summary"
  | "Activity"
  | "Files"
  | "Drafts"
  | "Work"
  | "Hearings"
  | "Billing"
  | "Insights";

export type MatterActivitySubView = "feed" | "timeline" | "notices" | "comms";

export type RecordLinkRoute =
  | Readonly<{
      type: "matter";
      matterId: string;
      section: MatterRecordLinkSection;
      activitySub?: MatterActivitySubView;
    }>
  | Readonly<{ type: "draft"; matterId: string; draftId: string }>
  | Readonly<{ type: "counsel"; matterId: string }>
  | Readonly<{
      type: "source";
      source: Readonly<{ kind: "contract" | "ip_docket"; id: string }>;
    }>
  | Readonly<{ type: "vaults"; vaultId?: string }>
  | Readonly<{ type: "research"; authorityId?: string; tab?: "search" | "statutes" }>
  | Readonly<{ type: "workflows"; workflowId?: string }>
  | Readonly<{ type: "shared-spaces"; spaceId?: string }>
  | Readonly<{ type: "notices"; noticeId?: string }>
  | Readonly<{ type: "cause-list"; initialDate?: string; initialCourt?: string }>
  | Readonly<{ type: "court-cards" }>
  | Readonly<{ type: "assistant"; sessionId?: string }>
  | Readonly<{ type: "clients"; clientId?: string }>
  | Readonly<{ type: "contracts-hub"; contractId?: string }>
  | Readonly<{ type: "ip-hub"; docketId?: string; initialTab?: string }>
  | Readonly<{ type: "calendar" }>
  | Readonly<{ type: "case-tracking" }>
  | Readonly<{ type: "intake" }>
  | Readonly<{ type: "notification-prefs" }>
  | Readonly<{
      type: "billing-checkout";
      checkoutSessionId?: string;
      returnStatus?: string;
    }>
  | Readonly<{ type: "admin-hub" }>
  | Readonly<{ type: "outside-counsel-hub" }>
  | Readonly<{ type: "inbox" }>
  | Readonly<{ type: "active-alerts" }>
  | Readonly<{ type: "today" }>
  | Readonly<{ type: "matters" }>
  | Readonly<{ type: "knowledge" }>
  | Readonly<{ type: "product-guide" }>
  | Readonly<{ type: "litigation-analytics" }>
  | Readonly<{ type: "pit-statutes" }>
  | Readonly<{ type: "brief-analyzer" }>
  | Readonly<{ type: "bulk-matter-import" }>
  | Readonly<{ type: "bulk-matter-update" }>
  | Readonly<{ type: "litigant-lookup"; initialQuery?: string }>
  | Readonly<{ type: "account" }>;

export type RecordLinkTarget = Readonly<{
  companyId: string | null;
  route: RecordLinkRoute;
}>;
export type PendingRecordLink = Readonly<{
  id: number;
  target: RecordLinkTarget;
}>;
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const isoDateRe = /^\d{4}-\d{2}-\d{2}$/;
const checkoutSessionRe = /^[A-Za-z0-9_-]{4,80}$/;
const returnStatusRe = /^[a-z0-9_-]{1,32}$/;
const sections = {
  files: "Files",
  drafts: "Drafts",
  work: "Work",
  activity: "Activity",
  hearings: "Hearings",
  billing: "Billing",
  insights: "Insights",
} as const;
const sectionSlugs: Record<MatterRecordLinkSection, string> = {
  Summary: "",
  Files: "files",
  Drafts: "drafts",
  Work: "work",
  Activity: "activity",
  Hearings: "hearings",
  Billing: "billing",
  Insights: "insights",
};

function linkPrefix(policy: NativeLinkPolicy): string | null {
  if (
    !policy ||
    policy.mode === "disabled" ||
    !allowsNativeRedirect(policy.redirectUri, policy)
  )
    return null;
  return policy.mode === "local"
    ? "caseops://open/"
    : `${new URL(policy.redirectUri).origin}/native/open/`;
}

function appLinkPrefix(policy: NativeLinkPolicy): string | null {
  if (
    !policy ||
    policy.mode === "disabled" ||
    !allowsNativeRedirect(policy.redirectUri, policy)
  )
    return null;
  return policy.mode === "local"
    ? "caseops://app"
    : `${new URL(policy.redirectUri).origin}/app`;
}

function validLowerUuid(raw: string | null | undefined): string | null {
  if (typeof raw !== "string") return null;
  const cleaned = raw.trim().toLowerCase();
  return uuid.test(cleaned) ? cleaned : null;
}

/** Map a canonical relative ``/app/...`` alert path (with optional query) to a mobile route. */
export function parseAppActionPath(raw: unknown): RecordLinkRoute | null {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > 512) {
    return null;
  }
  if (/[^\x21-\x7e]|[\\#]/.test(raw) || raw.includes("..") || raw.includes("//")) {
    return null;
  }
  let parsed: URL;
  try {
    parsed = new URL(raw, "https://caseops.local");
  } catch {
    return null;
  }
  if (parsed.origin !== "https://caseops.local") return null;
  const pathname = parsed.pathname.replace(/\/+$/, "") || "/";
  if (pathname === "/app" || pathname === "/app/today") {
    return Object.freeze({ type: "today" });
  }
  if (!pathname.startsWith("/app/")) return null;
  const parts = pathname.slice("/app/".length).split("/");
  const search = parsed.searchParams;

  if (parts[0] === "matters") {
    if (parts.length === 1) return Object.freeze({ type: "matters" });
    if (parts[1] === "imports") {
      return Object.freeze({ type: "bulk-matter-import" });
    }
    if (parts[1] === "bulk-update") {
      return Object.freeze({ type: "bulk-matter-update" });
    }
    const matterId = validLowerUuid(parts[1]);
    if (!matterId) return Object.freeze({ type: "matters" });
    if (parts.length === 2) {
      return Object.freeze({ type: "matter", matterId, section: "Summary" });
    }
    if (parts.length === 3) {
      if (parts[2] === "hearings") {
        return Object.freeze({ type: "matter", matterId, section: "Hearings" });
      }
      if (parts[2] === "tasks") {
        return Object.freeze({ type: "matter", matterId, section: "Work" });
      }
      if (parts[2] === "documents") {
        return Object.freeze({ type: "matter", matterId, section: "Files" });
      }
      if (parts[2] === "drafts") {
        return Object.freeze({ type: "matter", matterId, section: "Drafts" });
      }
      if (parts[2] === "billing") {
        return Object.freeze({ type: "matter", matterId, section: "Billing" });
      }
      if (parts[2] === "recommendations" || parts[2] === "strategy") {
        return Object.freeze({ type: "matter", matterId, section: "Insights" });
      }
      if (parts[2] === "timeline") {
        return Object.freeze({
          type: "matter",
          matterId,
          section: "Activity",
          activitySub: "timeline",
        });
      }
      if (parts[2] === "notices") {
        return Object.freeze({
          type: "matter",
          matterId,
          section: "Activity",
          activitySub: "notices",
        });
      }
      if (parts[2] === "communications") {
        return Object.freeze({
          type: "matter",
          matterId,
          section: "Activity",
          activitySub: "comms",
        });
      }
      if (parts[2] === "outside-counsel") {
        return Object.freeze({ type: "counsel", matterId });
      }
      return Object.freeze({ type: "matter", matterId, section: "Summary" });
    }
    if (parts.length === 4 && parts[2] === "drafts") {
      const draftId = validLowerUuid(parts[3]);
      if (draftId) {
        return Object.freeze({ type: "draft", matterId, draftId });
      }
    }
    if (
      (parts.length === 4 || (parts.length === 5 && parts[4] === "view")) &&
      parts[2] === "documents"
    ) {
      return Object.freeze({ type: "matter", matterId, section: "Files" });
    }
    return Object.freeze({ type: "matter", matterId, section: "Summary" });
  }

  if (parts[0] === "cause-list") {
    const dateParam = (search.get("date") ?? "").trim();
    const rawCourt = (search.get("court") ?? "").trim();
    const initialCourt =
      rawCourt.length > 0 && rawCourt.length <= 80 && !/[\x00-\x1f\x7f]/.test(rawCourt)
        ? rawCourt
        : undefined;
    return Object.freeze({
      type: "cause-list",
      ...(isoDateRe.test(dateParam) ? { initialDate: dateParam } : {}),
      ...(initialCourt ? { initialCourt } : {}),
    });
  }
  if (parts[0] === "court-reports") {
    return Object.freeze({ type: "court-cards" });
  }
  if (parts[0] === "calendar" || parts[0] === "hearings") {
    return Object.freeze({ type: "calendar" });
  }
  if (parts[0] === "clients") {
    const clientId = validLowerUuid(parts[1]);
    return Object.freeze(
      clientId ? { type: "clients", clientId } : { type: "clients" },
    );
  }
  if (parts[0] === "contracts") {
    const contractId = validLowerUuid(parts[1]);
    return Object.freeze(
      contractId ? { type: "contracts-hub", contractId } : { type: "contracts-hub" },
    );
  }
  if (parts[0] === "ip") {
    const docketId =
      validLowerUuid(search.get("docket")) ||
      validLowerUuid(parts[1]) ||
      (parts[1] === "trademarks" ? validLowerUuid(parts[2]) : null);
    if (docketId) {
      return Object.freeze({ type: "ip-hub", docketId });
    }
    const ipTabMap: Record<string, string> = {
      portfolio: "portfolio",
      reports: "portfolio",
      renewals: "renewals",
      docket: "docket",
      patents: "patents",
      watch: "watch",
      "foreign-associates": "foreign_associates",
      madrid: "madrid",
      international: "madrid",
      recordals: "post_registration",
      "post-registration": "post_registration",
      registry: "registry",
      "official-search": "registry",
      "journal-search": "watch",
      "client-portal": "client_portal",
      portal: "client_portal",
    };
    const mappedTab = parts[1] ? ipTabMap[parts[1]] : undefined;
    return Object.freeze(
      mappedTab ? { type: "ip-hub", initialTab: mappedTab } : { type: "ip-hub" },
    );
  }
  if (parts[0] === "notices") {
    const noticeId =
      validLowerUuid(search.get("notice")) ||
      validLowerUuid(search.get("find")) ||
      validLowerUuid(parts[1]);
    return Object.freeze(noticeId ? { type: "notices", noticeId } : { type: "notices" });
  }
  if (parts[0] === "workflows") {
    const workflowId = validLowerUuid(parts[1]);
    return Object.freeze(
      workflowId ? { type: "workflows", workflowId } : { type: "workflows" },
    );
  }
  if (parts[0] === "vaults") {
    const vaultId = validLowerUuid(parts[1]);
    return Object.freeze(vaultId ? { type: "vaults", vaultId } : { type: "vaults" });
  }
  if (parts[0] === "knowledge") {
    return Object.freeze({ type: "knowledge" });
  }
  if (parts[0] === "guide") {
    return Object.freeze({ type: "product-guide" });
  }
  if (parts[0] === "courts") {
    return Object.freeze({ type: "litigation-analytics" });
  }
  if (parts[0] === "account" || parts[0] === "settings") {
    return Object.freeze({ type: "account" });
  }
  if (parts[0] === "research") {
    if (parts[1] === "brief-analysis") {
      return Object.freeze({ type: "brief-analyzer" });
    }
    const authorityId =
      parts[1] === "authorities"
        ? validLowerUuid(parts[2])
        : validLowerUuid(parts[1]) || validLowerUuid(search.get("doc"));
    return Object.freeze(
      authorityId ? { type: "research", authorityId, tab: "search" } : { type: "research", tab: "search" },
    );
  }
  if (parts[0] === "statutes") {
    if (parts[1] === "point-in-time") {
      return Object.freeze({ type: "pit-statutes" });
    }
    return Object.freeze({ type: "research", tab: "statutes" });
  }
  if (parts[0] === "shared-spaces") {
    const spaceId = validLowerUuid(parts[1]);
    return Object.freeze(
      spaceId ? { type: "shared-spaces", spaceId } : { type: "shared-spaces" },
    );
  }
  if (parts[0] === "assistant") {
    const sessionId = validLowerUuid(parts[1]);
    return Object.freeze(
      sessionId ? { type: "assistant", sessionId } : { type: "assistant" },
    );
  }
  if (parts[0] === "case-tracking") {
    return Object.freeze({ type: "case-tracking" });
  }
  if (parts[0] === "litigation-search") {
    const q = (search.get("q") ?? "").trim();
    return Object.freeze(
      q.length >= 2 && q.length <= 200
        ? { type: "litigant-lookup", initialQuery: q }
        : { type: "litigant-lookup" },
    );
  }
  if (parts[0] === "intake") {
    return Object.freeze({ type: "intake" });
  }
  if (parts[0] === "outside-counsel") {
    return Object.freeze({ type: "outside-counsel-hub" });
  }
  if (parts[0] === "notification-preferences") {
    return Object.freeze({ type: "notification-prefs" });
  }
  if (parts[0] === "alerts" || parts[0] === "active-alerts") {
    return Object.freeze({ type: "active-alerts" });
  }
  if (parts[0] === "inbox" || parts[0] === "notifications") {
    return Object.freeze({ type: "inbox" });
  }
  if (parts[0] === "admin") {
    if (parts[1] === "billing") {
      const rawSession = (search.get("checkout_session") ?? "").trim();
      const rawStatus = (search.get("return_status") ?? "").trim().toLowerCase();
      const checkoutSessionId = checkoutSessionRe.test(rawSession)
        ? rawSession
        : undefined;
      const returnStatus = returnStatusRe.test(rawStatus)
        ? rawStatus
        : undefined;
      return Object.freeze({
        type: "billing-checkout",
        ...(checkoutSessionId ? { checkoutSessionId } : {}),
        ...(returnStatus ? { returnStatus } : {}),
      });
    }
    return Object.freeze({ type: "admin-hub" });
  }
  if (parts[0] === "drafting" || parts[0] === "drafts" || parts[0] === "documents") {
    return Object.freeze({ type: "matters" });
  }
  return null;
}

// URLs carry only a typed locator. Normal authenticated repositories still
// revalidate the exact tenant, parent, current ACL and record on every read.
export function parseRecordLink(
  value: unknown,
  policy: NativeLinkPolicy,
): RecordLinkTarget | null {
  if (typeof value !== "string" || value.length > 512) return null;

  const appPrefix = appLinkPrefix(policy);
  if (
    appPrefix &&
    (value === appPrefix ||
      value.startsWith(`${appPrefix}/`) ||
      value.startsWith(`${appPrefix}?`))
  ) {
    const relative = `/app${value.slice(appPrefix.length)}`;
    const appRoute = parseAppActionPath(relative);
    if (!appRoute) return null;
    return Object.freeze({ companyId: null, route: appRoute });
  }

  if (/[^\x21-\x7e]|[%?#\\]/.test(value)) return null;
  const prefix = linkPrefix(policy);
  if (!prefix || !value.startsWith(prefix)) return null;
  const parts = value.slice(prefix.length).split("/");
  if (parts[0] !== "workspaces" || !uuid.test(parts[1] ?? "")) return null;
  const companyId = parts[1];
  let route: RecordLinkRoute;
  if (parts[2] === "matters" && uuid.test(parts[3] ?? "")) {
    const matterId = parts[3];
    if (parts.length === 4)
      route = { type: "matter", matterId, section: "Summary" };
    else if (parts.length === 5 && Object.hasOwn(sections, parts[4]))
      route = {
        type: "matter",
        matterId,
        section: sections[parts[4] as keyof typeof sections],
      };
    else if (parts.length === 5 && parts[4] === "counsel")
      route = { type: "counsel", matterId };
    else if (parts.length === 6 && parts[4] === "drafts" && uuid.test(parts[5]))
      route = { type: "draft", matterId, draftId: parts[5] };
    else return null;
  } else if (
    parts.length === 5 &&
    parts[2] === "sources" &&
    ["contracts", "ip-dockets"].includes(parts[3]) &&
    uuid.test(parts[4])
  ) {
    route = {
      type: "source",
      source: Object.freeze({
        kind: parts[3] === "contracts" ? "contract" : "ip_docket",
        id: parts[4],
      }),
    };
  } else if (parts[2] === "vaults") {
    if (parts.length === 3) route = { type: "vaults" };
    else if (parts.length === 4 && uuid.test(parts[3]))
      route = { type: "vaults", vaultId: parts[3] };
    else return null;
  } else if (parts[2] === "research") {
    if (parts.length === 3) route = { type: "research" };
    else if (parts.length === 4 && uuid.test(parts[3]))
      route = { type: "research", authorityId: parts[3] };
    else return null;
  } else if (parts[2] === "workflows") {
    if (parts.length === 3) route = { type: "workflows" };
    else if (parts.length === 4 && uuid.test(parts[3]))
      route = { type: "workflows", workflowId: parts[3] };
    else return null;
  } else if (parts[2] === "shared-spaces") {
    if (parts.length === 3) route = { type: "shared-spaces" };
    else if (parts.length === 4 && uuid.test(parts[3]))
      route = { type: "shared-spaces", spaceId: parts[3] };
    else return null;
  } else if (parts[2] === "notices") {
    if (parts.length === 3) route = { type: "notices" };
    else if (parts.length === 4 && uuid.test(parts[3]))
      route = { type: "notices", noticeId: parts[3] };
    else return null;
  } else if (parts[2] === "cause-list" && parts.length === 3) {
    route = { type: "cause-list" };
  } else if (parts[2] === "matters" && parts.length === 4 && parts[3] === "imports") {
    route = { type: "bulk-matter-import" };
  } else if (parts[2] === "matters" && parts.length === 4 && parts[3] === "bulk-update") {
    route = { type: "bulk-matter-update" };
  } else if (parts[2] === "litigation-search" && parts.length === 3) {
    route = { type: "litigant-lookup" };
  } else if (parts[2] === "assistant") {
    if (parts.length === 3) route = { type: "assistant" };
    else if (parts.length === 4 && uuid.test(parts[3]))
      route = { type: "assistant", sessionId: parts[3] };
    else return null;
  } else return null;
  return Object.freeze({ companyId, route: Object.freeze(route) });
}

export function buildRecordShareUrl(
  policy: NativeLinkPolicy,
  companyId: string,
  route: RecordLinkRoute,
): string | null {
  const prefix = linkPrefix(policy);
  if (!prefix || typeof companyId !== "string" || !uuid.test(companyId))
    return null;
  if (!route || typeof route !== "object") return null;

  let path: string | null = null;
  switch (route.type) {
    case "matter": {
      if (
        typeof route.matterId !== "string" ||
        !uuid.test(route.matterId) ||
        !Object.hasOwn(sectionSlugs, route.section)
      )
        return null;
      const slug = sectionSlugs[route.section];
      path = slug ? `matters/${route.matterId}/${slug}` : `matters/${route.matterId}`;
      break;
    }
    case "draft": {
      if (
        typeof route.matterId !== "string" ||
        !uuid.test(route.matterId) ||
        typeof route.draftId !== "string" ||
        !uuid.test(route.draftId)
      )
        return null;
      path = `matters/${route.matterId}/drafts/${route.draftId}`;
      break;
    }
    case "counsel": {
      if (typeof route.matterId !== "string" || !uuid.test(route.matterId))
        return null;
      path = `matters/${route.matterId}/counsel`;
      break;
    }
    case "source": {
      if (
        !route.source ||
        typeof route.source.id !== "string" ||
        !uuid.test(route.source.id)
      )
        return null;
      if (route.source.kind === "contract")
        path = `sources/contracts/${route.source.id}`;
      else if (route.source.kind === "ip_docket")
        path = `sources/ip-dockets/${route.source.id}`;
      else return null;
      break;
    }
    case "vaults": {
      if (route.vaultId === undefined) path = "vaults";
      else if (typeof route.vaultId === "string" && uuid.test(route.vaultId))
        path = `vaults/${route.vaultId}`;
      else return null;
      break;
    }
    case "research": {
      if (route.authorityId === undefined) path = "research";
      else if (
        typeof route.authorityId === "string" &&
        uuid.test(route.authorityId)
      )
        path = `research/${route.authorityId}`;
      else return null;
      break;
    }
    case "workflows": {
      if (route.workflowId === undefined) path = "workflows";
      else if (
        typeof route.workflowId === "string" &&
        uuid.test(route.workflowId)
      )
        path = `workflows/${route.workflowId}`;
      else return null;
      break;
    }
    case "shared-spaces": {
      if (route.spaceId === undefined) path = "shared-spaces";
      else if (typeof route.spaceId === "string" && uuid.test(route.spaceId))
        path = `shared-spaces/${route.spaceId}`;
      else return null;
      break;
    }
    case "notices": {
      if (route.noticeId === undefined) path = "notices";
      else if (typeof route.noticeId === "string" && uuid.test(route.noticeId))
        path = `notices/${route.noticeId}`;
      else return null;
      break;
    }
    case "cause-list": {
      path = "cause-list";
      break;
    }
    case "bulk-matter-import": {
      path = "matters/imports";
      break;
    }
    case "bulk-matter-update": {
      path = "matters/bulk-update";
      break;
    }
    case "litigant-lookup": {
      path = "litigation-search";
      break;
    }
    case "assistant": {
      if (route.sessionId === undefined) path = "assistant";
      else if (typeof route.sessionId === "string" && uuid.test(route.sessionId))
        path = `assistant/${route.sessionId}`;
      else return null;
      break;
    }
    default:
      return null;
  }

  const candidate = `${prefix}workspaces/${companyId}/${path}`;
  return parseRecordLink(candidate, policy) ? candidate : null;
}

const bindingFields = [
  "userId",
  "companyId",
  "membershipId",
  "sessionId",
  "sessionKey",
] as const;
function bindingKey(binding: LocalSessionBinding): string {
  if (
    !bindingFields.every(
      (key) =>
        typeof binding[key] === "string" &&
        binding[key].length > 0 &&
        binding[key].length <= 200 &&
        binding[key].trim() === binding[key] &&
        !/[\x00-\x1f\x7f]/.test(binding[key]),
    )
  )
    throw new Error("The private session could not be verified.");
  return JSON.stringify(bindingFields.map((key) => binding[key]));
}

export function createRecordLinkInbox(
  policy: NativeLinkPolicy,
  current: () => {
    binding: LocalSessionBinding | null;
    allowed: boolean;
  },
  changed: () => void,
) {
  const pinnedPolicy: NativeLinkPolicy = Object.freeze({ ...policy });
  let serial = 0;
  let pending: PendingRecordLink | null = null;
  let owner: string | null = null;
  let message = "";
  const clear = () => {
    pending = null;
    owner = null;
  };
  return {
    get snapshot() {
      return Object.freeze({ pending, message });
    },
    receive(value: unknown): boolean {
      const target = parseRecordLink(value, pinnedPolicy);
      if (!target) return false;
      const live = current();
      const nextOwner = live.binding ? bindingKey(live.binding) : null;
      if (
        pending &&
        owner === nextOwner &&
        JSON.stringify(pending.target) === JSON.stringify(target)
      )
        return false;
      if (serial >= Number.MAX_SAFE_INTEGER)
        throw new Error("Reopen CaseOps to use this link.");
      pending = Object.freeze({ id: ++serial, target });
      owner = nextOwner;
      message = "";
      changed();
      return true;
    },
    claim(id: number, expected: LocalSessionBinding): RecordLinkRoute | null {
      const live = current();
      // Retained leave/alert callbacks must read live authority synchronously.
      if (
        !pending ||
        pending.id !== id ||
        live.allowed !== true ||
        !live.binding
      )
        return null;
      const key = bindingKey(live.binding);
      if (key !== bindingKey(expected)) return null;
      if (owner !== null && owner !== key) {
        clear();
        message = "The session changed. Open the link again when ready.";
        changed();
        return null;
      }
      if (
        pending.target.companyId !== null &&
        pending.target.companyId !== live.binding.companyId
      ) {
        clear();
        message =
          "Sign in to the matching workspace, then open this link again.";
        changed();
        return null;
      }
      const route = pending.target.route;
      clear();
      message = "";
      changed();
      return route;
    },
    invalidate() {
      clear();
      message = "";
      changed();
    },
  };
}
export type RecordLinkInbox = ReturnType<typeof createRecordLinkInbox>;

export function navigateRecordLink(
  inbox: RecordLinkInbox,
  binding: LocalSessionBinding,
  identity: SessionIdentity,
  sessionKey: string,
  guarded: (leave: () => void) => void,
  navigate: (route: RecordLinkRoute) => void,
): void {
  const pending = inbox.snapshot.pending;
  if (!pending) return;
  guarded(() => {
    if (
      binding.companyId !== identity.company.id ||
      binding.userId !== identity.user.id ||
      binding.membershipId !== identity.membership.id ||
      binding.sessionKey !== sessionKey
    )
      return;
    const route = inbox.claim(pending.id, binding);
    if (route) navigate(route);
  });
}
