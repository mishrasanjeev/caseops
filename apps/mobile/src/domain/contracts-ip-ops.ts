import { ContractError } from "./contracts.ts";
import type { AuthorizedRequest } from "./repository.ts";

function jsonInit(method: string, body: unknown, signal?: AbortSignal): RequestInit {
  return {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal,
  };
}

function asObj(v: unknown, label: string): Record<string, unknown> {
  if (!v || typeof v !== "object" || Array.isArray(v)) throw new ContractError(label);
  return v as Record<string, unknown>;
}

function asArr<T>(v: unknown, map: (item: unknown) => T, max = 500): T[] {
  if (!Array.isArray(v)) return [];
  return v.slice(0, max).map(map);
}

function optStr(v: unknown): string | null {
  return typeof v === "string" && v.trim() ? v : null;
}

function reqStr(v: unknown, label: string): string {
  if (typeof v !== "string" || !v.trim()) throw new ContractError(label);
  return v;
}

function optNum(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

function asBool(v: unknown, fallback = false): boolean {
  return typeof v === "boolean" ? v : fallback;
}

// --- Contracts Full Parity ---

export type ContractSummary = {
  id: string;
  title: string;
  contract_code: string;
  counterparty_name: string | null;
  contract_type: string;
  status: string;
  jurisdiction: string | null;
  effective_on: string | null;
  expires_on: string | null;
  renewal_on: string | null;
  auto_renewal: boolean;
  currency: string;
  total_value_minor: number | null;
  summary: string | null;
  linked_matter_id: string | null;
  updated_at: string;
};

export type ContractClause = {
  id: string;
  title: string;
  clause_type: string;
  clause_text: string;
  risk_level: string;
  notes: string | null;
};

export type ContractObligationItem = {
  id: string;
  title: string;
  description: string | null;
  due_on: string | null;
  status: string;
  priority: string;
};

export type ContractTermSuggestion = {
  id: string;
  status: string;
  suggested_effective_on: string | null;
  suggested_expires_on: string | null;
  suggested_renewal_on: string | null;
  suggested_duration_months: number | null;
  updated_at: string;
};

export type ContractPlaybookHit = {
  rule_id: string;
  rule_name: string;
  clause_type: string;
  severity: string;
  status: string;
  detail: string | null;
  expected_position: string | null;
};

export type ContractWorkspace = {
  contract: ContractSummary;
  clauses: ContractClause[];
  obligations: ContractObligationItem[];
  term_suggestions: ContractTermSuggestion[];
  playbook_hits: ContractPlaybookHit[];
};

// --- IP Operations Suite ---

export type IpPortfolioItem = {
  docket_id: string;
  mark_name: string;
  application_number: string | null;
  filing_phase: string | null;
  docket_status: string | null;
  jurisdiction: string | null;
  office: string | null;
  proprietor_name: string | null;
  client_name: string | null;
  nice_classes: number[];
  application_date: string | null;
  renewal_due_date: string | null;
  deadline_state: string | null;
  registry_sync_state: string | null;
};

export type IpRenewalItem = {
  id: string;
  docket_id: string;
  title: string;
  primary_identifier: string | null;
  state: string;
  renewal_due_on: string | null;
  grace_deadline_on: string | null;
  action_required: boolean;
};

export type IpDailyQueue = {
  key: string;
  label: string;
  count: number;
  items: {
    docket_id: string;
    title: string;
    due_on: string | null;
    status: string | null;
    detail: string | null;
  }[];
};

export type PatentFamilyItem = {
  id: string;
  docket_id: string;
  title: string;
  lifecycle_status: string;
  disclosure_date: string | null;
  disclosure_narrative: string | null;
  is_active: boolean;
  updated_at: string;
};

export type IpWatchHitItem = {
  id: string;
  version: number;
  disposition: string;
  matched_mark: string;
  application_number: string | null;
  journal_number: string | null;
  published_on: string | null;
  similarity_score: number | null;
  profile_name: string | null;
};

// --- Outside Counsel Hub ---

export type OutsideCounselProfile = {
  id: string;
  name: string;
  primary_contact_name: string | null;
  primary_contact_email: string | null;
  primary_contact_phone: string | null;
  firm_city: string | null;
  panel_status: string;
  practice_areas: string[];
  jurisdictions: string[];
};

export type OutsideCounselSpendItem = {
  id: string;
  matter_id: string;
  counsel_id: string;
  description: string;
  currency: string;
  amount_minor: number;
  status: string;
  billed_on: string | null;
  invoice_reference: string | null;
};

// --- Notification Preferences ---

export type NotificationPreferencesState = {
  digest_frequency: "immediate" | "daily" | "weekly" | "disabled";
  channels: Record<"in_app" | "email" | "sms" | "whatsapp", boolean>;
  provider_configured: Record<"in_app" | "email" | "sms" | "whatsapp", boolean>;
  event_categories: Record<string, boolean>;
};

function decodeContractSummary(raw: unknown): ContractSummary {
  const r = asObj(raw, "contract");
  return {
    id: reqStr(r.id, "contract id"),
    title: optStr(r.title) ?? "Contract",
    contract_code: optStr(r.contract_code) ?? "",
    counterparty_name: optStr(r.counterparty_name),
    contract_type: optStr(r.contract_type) ?? "Commercial",
    status: optStr(r.status) ?? "draft",
    jurisdiction: optStr(r.jurisdiction),
    effective_on: optStr(r.effective_on),
    expires_on: optStr(r.expires_on),
    renewal_on: optStr(r.renewal_on),
    auto_renewal: asBool(r.auto_renewal, false),
    currency: optStr(r.currency) ?? "INR",
    total_value_minor: optNum(r.total_value_minor),
    summary: optStr(r.summary),
    linked_matter_id: optStr(r.linked_matter_id),
    updated_at: optStr(r.updated_at) ?? "",
  };
}

export function createContractsIpOpsRepository(request: AuthorizedRequest) {
  const get = (path: string, signal?: AbortSignal) =>
    request<unknown>(path, { signal });

  return {
    // --- Contracts ---
    async listContracts(
      q?: string,
      cursor?: string | null,
      signal?: AbortSignal,
    ): Promise<{ contracts: ContractSummary[]; next_cursor: string | null }> {
      const params = new URLSearchParams({ limit: "25" });
      if (q?.trim()) params.set("q", q.trim());
      if (cursor) params.set("cursor", cursor);
      const raw = asObj(await get(`/api/contracts/?${params}`, signal), "contracts");
      return {
        contracts: asArr(raw.contracts, decodeContractSummary),
        next_cursor: optStr(raw.next_cursor),
      };
    },

    async createContract(payload: {
      title: string;
      contract_code: string;
      contract_type: string;
      counterparty_name?: string | null;
      status?: string;
      jurisdiction?: string | null;
      effective_on?: string | null;
      expires_on?: string | null;
      currency?: string;
      summary?: string | null;
    }): Promise<ContractSummary> {
      return decodeContractSummary(
        await request<unknown>("/api/contracts/", jsonInit("POST", payload)),
      );
    },

    async contractWorkspace(contractId: string, signal?: AbortSignal): Promise<ContractWorkspace> {
      const raw = asObj(
        await get(`/api/contracts/${encodeURIComponent(contractId)}/workspace`, signal),
        "contract workspace",
      );
      return {
        contract: decodeContractSummary(raw.contract),
        clauses: asArr(raw.clauses, (item) => {
          const o = asObj(item, "clause");
          return {
            id: reqStr(o.id, "clause id"),
            title: optStr(o.title) ?? "Clause",
            clause_type: optStr(o.clause_type) ?? "general",
            clause_text: optStr(o.clause_text) ?? "",
            risk_level: optStr(o.risk_level) ?? "medium",
            notes: optStr(o.notes),
          };
        }),
        obligations: asArr(raw.obligations, (item) => {
          const o = asObj(item, "obligation");
          return {
            id: reqStr(o.id, "obligation id"),
            title: optStr(o.title) ?? "Obligation",
            description: optStr(o.description),
            due_on: optStr(o.due_on),
            status: optStr(o.status) ?? "pending",
            priority: optStr(o.priority) ?? "medium",
          };
        }),
        term_suggestions: asArr(raw.term_suggestions, (item) => {
          const o = asObj(item, "term suggestion");
          return {
            id: reqStr(o.id, "term suggestion id"),
            status: optStr(o.status) ?? "pending",
            suggested_effective_on: optStr(o.suggested_effective_on),
            suggested_expires_on: optStr(o.suggested_expires_on),
            suggested_renewal_on: optStr(o.suggested_renewal_on),
            suggested_duration_months: optNum(o.suggested_duration_months),
            updated_at: optStr(o.updated_at) ?? "",
          };
        }),
        playbook_hits: asArr(raw.playbook_hits, (item) => {
          const o = asObj(item, "playbook hit");
          return {
            rule_id: optStr(o.rule_id) ?? "",
            rule_name: optStr(o.rule_name) ?? "Playbook rule",
            clause_type: optStr(o.clause_type) ?? "general",
            severity: optStr(o.severity) ?? "medium",
            status: optStr(o.status) ?? "flagged",
            detail: optStr(o.detail),
            expected_position: optStr(o.expected_position),
          };
        }),
      };
    },

    async createContractObligation(
      contractId: string,
      payload: {
        title: string;
        description?: string | null;
        due_on?: string | null;
        priority?: "low" | "medium" | "high";
      },
    ) {
      return asObj(
        await request<unknown>(
          `/api/contracts/${encodeURIComponent(contractId)}/obligations`,
          jsonInit("POST", payload),
        ),
        "created obligation",
      );
    },

    async updateContractObligationStatus(
      contractId: string,
      obligationId: string,
      status: "pending" | "in_progress" | "completed" | "waived",
    ) {
      return asObj(
        await request<unknown>(
          `/api/contracts/${encodeURIComponent(contractId)}/obligations/${encodeURIComponent(obligationId)}`,
          jsonInit("PATCH", { status }),
        ),
        "updated obligation",
      );
    },

    async extractContractClauses(contractId: string) {
      return asObj(
        await request<unknown>(
          `/api/ai/contracts/${encodeURIComponent(contractId)}/clauses/extract`,
          jsonInit("POST", {}),
        ),
        "extract clauses",
      );
    },

    async extractContractObligations(contractId: string) {
      return asObj(
        await request<unknown>(
          `/api/ai/contracts/${encodeURIComponent(contractId)}/obligations/extract`,
          jsonInit("POST", {}),
        ),
        "extract obligations",
      );
    },

    async decideContractTerm(
      contractId: string,
      suggestionId: string,
      action: "accept" | "reject",
      expectedUpdatedAt: string,
    ) {
      return asObj(
        await request<unknown>(
          `/api/contracts/${encodeURIComponent(contractId)}/term-suggestions/${encodeURIComponent(suggestionId)}/${action}`,
          jsonInit("POST", { expected_updated_at: expectedUpdatedAt }),
        ),
        "term decision",
      );
    },

    async compareContractPlaybook(contractId: string) {
      return asObj(
        await request<unknown>(
          `/api/ai/contracts/${encodeURIComponent(contractId)}/playbook/compare`,
          jsonInit("POST", {}),
        ),
        "playbook compare",
      );
    },

    // --- IP Operations Suite ---
    async ipReadiness(signal?: AbortSignal) {
      const raw = asObj(await get("/api/ip/readiness", signal), "ip readiness");
      return {
        workspace_available: asBool(raw.workspace_available, false),
        manual_docketing_available: asBool(raw.manual_docketing_available, false),
      };
    },

    async ipPortfolio(
      query?: string,
      cursor?: string | null,
      signal?: AbortSignal,
    ): Promise<{ rows: IpPortfolioItem[]; next_cursor: string | null; total: number | null }> {
      const params = new URLSearchParams({ limit: "30", include_total: "true" });
      if (query?.trim()) params.set("query", query.trim());
      if (cursor) params.set("cursor", cursor);
      const raw = asObj(await get(`/api/ip/portfolio?${params}`, signal), "ip portfolio");
      const counts =
        raw.counts && typeof raw.counts === "object"
          ? (raw.counts as Record<string, unknown>)
          : null;
      return {
        rows: asArr(raw.rows, (item) => {
          const o = asObj(item, "portfolio row");
          return {
            docket_id: reqStr(o.docket_id ?? o.id, "docket id"),
            mark_name: optStr(o.mark_name) ?? optStr(o.title) ?? "Trademark docket",
            application_number: optStr(o.application_number) ?? optStr(o.primary_identifier),
            filing_phase: optStr(o.filing_phase),
            docket_status: optStr(o.docket_status) ?? optStr(o.status),
            jurisdiction: optStr(o.jurisdiction),
            office: optStr(o.office),
            proprietor_name: optStr(o.proprietor_name),
            client_name: optStr(o.client_name),
            nice_classes: asArr(o.nice_classes, (n) => Number(n)).filter((n) => Number.isFinite(n)),
            application_date: optStr(o.application_date),
            renewal_due_date: optStr(o.renewal_due_date),
            deadline_state: optStr(o.deadline_state),
            registry_sync_state: optStr(o.registry_sync_state),
          };
        }),
        next_cursor: optStr(raw.next_cursor),
        total: counts ? optNum(counts.total) : null,
      };
    },

    async ipRenewals(signal?: AbortSignal): Promise<{
      items: IpRenewalItem[];
      counts: { total: number; overdue: number; action_required: number; due: number };
    }> {
      const raw = asObj(await get("/api/ip/renewals/portfolio", signal), "ip renewals");
      const c = asObj(raw.counts ?? {}, "renewal counts");
      return {
        items: asArr(raw.items, (item) => {
          const o = asObj(item, "renewal item");
          return {
            id: optStr(o.id) ?? optStr(o.term_id) ?? optStr(o.docket_id) ?? "",
            docket_id: optStr(o.docket_id) ?? "",
            title: optStr(o.title) ?? optStr(o.mark_name) ?? "Trademark renewal",
            primary_identifier: optStr(o.primary_identifier) ?? optStr(o.application_number),
            state: optStr(o.state) ?? optStr(o.status) ?? "due",
            renewal_due_on: optStr(o.renewal_due_on) ?? optStr(o.renewal_due_date),
            grace_deadline_on: optStr(o.grace_deadline_on),
            action_required: asBool(o.action_required, false),
          };
        }),
        counts: {
          total: optNum(c.total) ?? 0,
          overdue: optNum(c.overdue) ?? 0,
          action_required: optNum(c.action_required) ?? 0,
          due: optNum(c.due) ?? 0,
        },
      };
    },

    async ipDailyDocket(signal?: AbortSignal): Promise<IpDailyQueue[]> {
      const raw = asObj(await get("/api/ip/daily-docket", signal), "daily docket");
      return asArr(raw.queues, (q) => {
        const qo = asObj(q, "queue");
        return {
          key: optStr(qo.key) ?? optStr(qo.queue_key) ?? optStr(qo.label) ?? "queue",
          label: optStr(qo.label) ?? optStr(qo.title) ?? "Deadline queue",
          count: optNum(qo.count) ?? (Array.isArray(qo.items) ? qo.items.length : 0),
          items: asArr(qo.items, (item) => {
            const io = asObj(item, "queue item");
            return {
              docket_id: optStr(io.docket_id) ?? "",
              title: optStr(io.title) ?? optStr(io.docket_title) ?? "IP deadline",
              due_on: optStr(io.due_on) ?? optStr(io.deadline_on),
              status: optStr(io.status) ?? optStr(io.state),
              detail: optStr(io.detail) ?? optStr(io.reason),
            };
          }),
        };
      });
    },

    async ipPatentFamilies(
      q?: string,
      signal?: AbortSignal,
    ): Promise<{ families: PatentFamilyItem[]; next_cursor: string | null }> {
      const params = new URLSearchParams({ limit: "30", status_scope: "active" });
      if (q?.trim()) params.set("q", q.trim());
      const raw = asObj(await get(`/api/ip/patents/families?${params}`, signal), "patent families");
      return {
        families: asArr(raw.families, (item) => {
          const o = asObj(item, "patent family");
          const facts = asObj(o.facts ?? {}, "patent facts");
          return {
            id: reqStr(o.id, "family id"),
            docket_id: optStr(o.docket_id) ?? "",
            title: optStr(facts.title) ?? "Patent family",
            lifecycle_status: optStr(o.lifecycle_status) ?? "active",
            disclosure_date: optStr(facts.disclosure_date),
            disclosure_narrative: optStr(facts.disclosure_narrative),
            is_active: asBool(o.is_active, true),
            updated_at: optStr(o.updated_at) ?? "",
          };
        }),
        next_cursor: optStr(raw.next_cursor),
      };
    },

    async ipWatchWorkspace(signal?: AbortSignal): Promise<{
      profile_total: number;
      hit_total: number;
      hits: IpWatchHitItem[];
    }> {
      const raw = asObj(await get("/api/ip/watch?limit=50&include_total=true", signal), "ip watch");
      return {
        profile_total: optNum(raw.profile_total) ?? 0,
        hit_total: optNum(raw.hit_total) ?? 0,
        hits: asArr(raw.hits, (item) => {
          const o = asObj(item, "watch hit");
          return {
            id: reqStr(o.id, "hit id"),
            version: optNum(o.version) ?? 1,
            disposition: optStr(o.disposition) ?? "new",
            matched_mark: optStr(o.matched_mark) ?? optStr(o.mark_text) ?? optStr(o.publication_mark) ?? "Journal match",
            application_number: optStr(o.application_number),
            journal_number: optStr(o.journal_number),
            published_on: optStr(o.published_on),
            similarity_score: optNum(o.similarity_score),
            profile_name: optStr(o.profile_name),
          };
        }),
      };
    },

    async decideWatchHit(
      hitId: string,
      payload: {
        expected_version: number;
        disposition: "reviewing" | "relevant" | "not_relevant" | "monitor" | "closed";
        reason: string;
        source_confirmed: boolean;
      },
    ) {
      return asObj(
        await request<unknown>(
          `/api/ip/watch/hits/${encodeURIComponent(hitId)}/disposition`,
          jsonInit("POST", payload),
        ),
        "watch disposition",
      );
    },

    // --- Outside Counsel Directory & Spend ---
    async outsideCounselWorkspace(signal?: AbortSignal): Promise<{
      profiles: OutsideCounselProfile[];
      spend_records: OutsideCounselSpendItem[];
    }> {
      const raw = asObj(await get("/api/outside-counsel/workspace", signal), "outside counsel");
      return {
        profiles: asArr(raw.profiles, (item) => {
          const o = asObj(item, "counsel profile");
          return {
            id: reqStr(o.id, "counsel id"),
            name: optStr(o.name) ?? "Outside counsel",
            primary_contact_name: optStr(o.primary_contact_name),
            primary_contact_email: optStr(o.primary_contact_email),
            primary_contact_phone: optStr(o.primary_contact_phone),
            firm_city: optStr(o.firm_city),
            panel_status: optStr(o.panel_status) ?? "active",
            practice_areas: asArr(o.practice_areas, (x) => String(x)),
            jurisdictions: asArr(o.jurisdictions, (x) => String(x)),
          };
        }),
        spend_records: asArr(raw.spend_records, (item) => {
          const o = asObj(item, "spend record");
          return {
            id: reqStr(o.id, "spend id"),
            matter_id: optStr(o.matter_id) ?? "",
            counsel_id: optStr(o.counsel_id) ?? "",
            description: optStr(o.description) ?? "",
            currency: optStr(o.currency) ?? "INR",
            amount_minor: optNum(o.amount_minor) ?? 0,
            status: optStr(o.status) ?? "submitted",
            billed_on: optStr(o.billed_on),
            invoice_reference: optStr(o.invoice_reference),
          };
        }),
      };
    },

    async createOutsideCounsel(payload: {
      name: string;
      primary_contact_name?: string | null;
      primary_contact_email?: string | null;
      firm_city?: string | null;
      panel_status?: "active" | "preferred" | "inactive";
    }) {
      return asObj(
        await request<unknown>("/api/outside-counsel/profiles", jsonInit("POST", payload)),
        "created counsel",
      );
    },

    async logOutsideCounselSpend(payload: {
      matter_id: string;
      counsel_id: string;
      description: string;
      amount_minor: number;
      currency?: string;
      invoice_reference?: string | null;
      billed_on?: string | null;
    }) {
      return asObj(
        await request<unknown>("/api/outside-counsel/spend-records", jsonInit("POST", payload)),
        "logged spend",
      );
    },

    // --- Notification Preferences ---
    async getNotificationPreferences(signal?: AbortSignal): Promise<NotificationPreferencesState> {
      const raw = asObj(await get("/api/notification-preferences", signal), "notification preferences");
      const user = asObj(raw.user ?? {}, "user preferences");
      const ch = asObj(user.channels ?? {}, "channels");
      const prov = asObj(raw.provider_configured ?? {}, "provider_configured");
      const cats = asObj(user.event_categories ?? {}, "event_categories");
      const channelEnabled = (key: string) => {
        const entry = ch[key];
        if (typeof entry === "boolean") return entry;
        if (entry && typeof entry === "object") return asBool((entry as Record<string, unknown>).enabled, false);
        return false;
      };
      const categories: Record<string, boolean> = {};
      for (const [k, v] of Object.entries(cats)) {
        if (typeof v === "boolean") categories[k] = v;
      }
      return {
        digest_frequency:
          (optStr(user.digest_frequency) as NotificationPreferencesState["digest_frequency"]) ??
          "immediate",
        channels: {
          in_app: channelEnabled("in_app"),
          email: channelEnabled("email"),
          sms: channelEnabled("sms"),
          whatsapp: channelEnabled("whatsapp"),
        },
        provider_configured: {
          in_app: asBool(prov.in_app, true),
          email: asBool(prov.email, false),
          sms: asBool(prov.sms, false),
          whatsapp: asBool(prov.whatsapp, false),
        },
        event_categories: categories,
      };
    },

    async updateNotificationPreferences(payload: {
      digest_frequency?: NotificationPreferencesState["digest_frequency"];
      channels?: Partial<Record<"in_app" | "email" | "sms" | "whatsapp", boolean>>;
      event_categories?: Record<string, boolean>;
    }) {
      return asObj(
        await request<unknown>("/api/notification-preferences", jsonInit("PATCH", payload)),
        "updated preferences",
      );
    },

    async sendTestNotification() {
      return asObj(
        await request<unknown>("/api/notification-preferences/test", jsonInit("POST", {})),
        "test notification",
      );
    },
  };
}

export type ContractsIpOpsRepository = ReturnType<typeof createContractsIpOpsRepository>;
