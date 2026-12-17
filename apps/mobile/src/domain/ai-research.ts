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

// --- Workspace Assistant ("Ask Workspace") ---

export type AssistantScopeType =
  | "tenant"
  | "client"
  | "matter"
  | "ip_docket"
  | "ip_asset"
  | "trademark_application"
  | "ip_proceeding"
  | "matter_document"
  | "ip_document";

export type AssistantScopeOption = {
  scope_type: AssistantScopeType;
  scope_id: string;
  label: string;
  secondary_text: string | null;
};

export type AssistantSessionSummary = {
  id: string;
  title: string;
  status: "active" | "archived";
  version: number;
  scope_state: "current" | "permission_changed";
  scopes: { scope_type: AssistantScopeType; scope_id: string }[];
  created_at: string;
  updated_at: string;
};

export type AssistantCitation = {
  id: string;
  label: string;
  excerpt: string | null;
  source_type: string | null;
};

export type AssistantProposedAction = {
  proposal_id: string;
  action_type: string;
  title: string;
  summary: string | null;
};

export type AssistantTurn = {
  id: string;
  sequence: number;
  role: "user" | "assistant";
  status: string;
  render_status: string;
  content: string;
  citations: AssistantCitation[];
  suggested_searches: string[];
  proposed_actions: AssistantProposedAction[];
  created_at: string;
};

// --- Grounded Legal Research ---

export type AuthoritySearchResult = {
  authority_document_id: string;
  title: string;
  court_name: string;
  forum_level: string;
  document_type: string;
  decision_date: string | null;
  case_reference: string | null;
  neutral_citation: string | null;
  bench_name: string | null;
  summary: string;
  snippet: string;
  worst_treatment: string | null;
  adverse_count: number;
  signal_label: string | null;
};

export type AuthorityDocumentView = {
  id: string;
  title: string;
  court_name: string;
  forum_level: string;
  document_type: string;
  bench_name: string | null;
  judges: string[];
  decision_date: string | null;
  case_reference: string | null;
  neutral_citation: string | null;
  sections_cited: string[];
  summary: string;
  source_label: string | null;
  text_state: string;
  text_withheld_reason: string | null;
  pages: { page_number: number | null; text: string }[];
  text_quality_warning: string | null;
};

export type AuthorityTreatmentSummary = {
  authority_document_id: string;
  total_incoming: number;
  adverse_count: number;
  has_adverse_treatment: boolean;
  worst_treatment: string | null;
  signal_label: string | null;
  counts_by_treatment: Record<string, number>;
};

export type ResearchAnswerSummary = {
  id: string;
  status: string;
  query: string;
  created_at: string;
  saved_at: string | null;
};

export type ResearchAnswerRecord = {
  id: string;
  status: "queued" | "running" | "answered" | "abstained" | "failed";
  query: string;
  message: string | null;
  created_at: string;
  completed_at: string | null;
  short_answer: string | null;
  key_points: string[];
  missing_facts: string[];
  sections: { heading: string; body: string }[];
  authorities: { title: string; citation: string | null; note: string | null }[];
  disclaimer: string | null;
  suggestions: string[];
};

// --- Bare Acts / Statutes & Courts ---

export type StatuteSummary = {
  id: string;
  short_name: string;
  long_name: string;
  enacted_year: number | null;
  jurisdiction: string | null;
  legal_status: string;
  section_count: number;
  catalog_section_count: number;
  coverage_label: string | null;
};

export type StatuteSectionSummary = {
  id: string;
  section_number: string;
  section_label: string | null;
  chapter_title: string | null;
  legal_status: string;
  verification_status: string | null;
};

export type StatuteSectionDetail = {
  statute_short_name: string;
  statute_long_name: string;
  section_number: string;
  section_label: string | null;
  section_text: string | null;
  legal_status: string;
  verification_status: string | null;
  source_reference: string | null;
};

export type CourtRecord = {
  id: string;
  name: string;
  short_name: string | null;
  forum_level: string;
  jurisdiction: string | null;
  seat_city: string | null;
};

export type CourtProfile = {
  court: CourtRecord;
  judges: { id: string; name: string; status: string | null }[];
  portfolio_matter_count: number;
  authority_document_count: number;
  recent_authorities: {
    id: string;
    title: string;
    decision_date: string | null;
    neutral_citation: string | null;
  }[];
};

function decodeSession(raw: unknown): AssistantSessionSummary {
  const r = asObj(raw, "assistant session");
  return {
    id: reqStr(r.id, "session id"),
    title: optStr(r.title) ?? "Workspace conversation",
    status: r.status === "archived" ? "archived" : "active",
    version: optNum(r.version) ?? 1,
    scope_state: r.scope_state === "permission_changed" ? "permission_changed" : "current",
    scopes: asArr(r.scopes, (s) => {
      const so = asObj(s, "scope");
      return {
        scope_type: (optStr(so.scope_type) as AssistantScopeType) ?? "tenant",
        scope_id: optStr(so.scope_id) ?? "",
      };
    }),
    created_at: optStr(r.created_at) ?? "",
    updated_at: optStr(r.updated_at) ?? "",
  };
}

function decodeTurn(raw: unknown): AssistantTurn {
  const r = asObj(raw, "assistant turn");
  return {
    id: reqStr(r.id, "turn id"),
    sequence: optNum(r.sequence) ?? 0,
    role: r.role === "user" ? "user" : "assistant",
    status: optStr(r.status) ?? "completed",
    render_status: optStr(r.render_status) ?? "visible",
    content: optStr(r.content) ?? "",
    citations: asArr(r.citations, (c) => {
      const co = asObj(c, "citation");
      return {
        id: optStr(co.id) ?? optStr(co.citation_id) ?? "",
        label: optStr(co.label) ?? optStr(co.title) ?? optStr(co.source_label) ?? "Cited record",
        excerpt: optStr(co.excerpt) ?? optStr(co.snippet),
        source_type: optStr(co.source_type) ?? optStr(co.kind),
      };
    }),
    suggested_searches: asArr(r.suggested_searches, (x) => String(x)),
    proposed_actions: asArr(r.proposed_actions, (p) => {
      const po = asObj(p, "proposed action");
      return {
        proposal_id: optStr(po.proposal_id) ?? optStr(po.id) ?? "",
        action_type: optStr(po.action_type) ?? "task",
        title: optStr(po.title) ?? optStr(po.label) ?? "Suggested action",
        summary: optStr(po.summary),
      };
    }),
    created_at: optStr(r.created_at) ?? "",
  };
}

function extractCitedText(v: unknown): string {
  if (typeof v === "string") return v;
  if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    if (typeof o.text === "string") return o.text;
    if (typeof o.summary === "string") return o.summary;
    if (typeof o.content === "string") return o.content;
  }
  return "";
}

function decodeResearchAnswer(raw: unknown): ResearchAnswerRecord {
  const r = asObj(raw, "research answer");
  const body =
    r.answer && typeof r.answer === "object" && !Array.isArray(r.answer)
      ? (r.answer as Record<string, unknown>)
      : null;
  return {
    id: reqStr(r.id, "answer id"),
    status: (optStr(r.status) as ResearchAnswerRecord["status"]) ?? "queued",
    query: optStr(r.query) ?? "",
    message: optStr(r.message),
    created_at: optStr(r.created_at) ?? "",
    completed_at: optStr(r.completed_at),
    short_answer: body ? extractCitedText(body.short_answer) || null : null,
    key_points: body
      ? asArr(body.key_points, extractCitedText).filter(Boolean)
      : [],
    missing_facts: body ? asArr(body.missing_facts, (x) => String(x)) : [],
    sections: body
      ? asArr(body.sections, (s) => {
          const so = asObj(s, "section");
          const paragraphs = Array.isArray(so.paragraphs)
            ? so.paragraphs.map(extractCitedText).filter(Boolean).join("\n\n")
            : extractCitedText(so.body ?? so.content ?? so.text);
          return {
            heading: optStr(so.heading) ?? optStr(so.title) ?? "Analysis",
            body: paragraphs,
          };
        })
      : [],
    authorities: body
      ? asArr(body.authorities, (a) => {
          const ao = asObj(a, "authority entry");
          return {
            title: optStr(ao.title) ?? optStr(ao.case_name) ?? "Authority",
            citation: optStr(ao.citation) ?? optStr(ao.neutral_citation),
            note: optStr(ao.proposition) ?? optStr(ao.relevance) ?? optStr(ao.summary),
          };
        })
      : [],
    disclaimer: body ? optStr(body.disclaimer) : null,
    suggestions: asArr(r.suggestions, (x) => String(x)),
  };
}

export function createAiResearchRepository(request: AuthorizedRequest) {
  const get = (path: string, signal?: AbortSignal) =>
    request<unknown>(path, { signal });

  return {
    // --- Workspace Assistant ---
    async searchScopeOptions(q: string, signal?: AbortSignal): Promise<AssistantScopeOption[]> {
      const raw = asObj(
        await get(
          `/api/workspace-assistant/scope-options?${new URLSearchParams({ q: q.trim(), limit: "15" })}`,
          signal,
        ),
        "scope options",
      );
      return asArr(raw.items, (item) => {
        const o = asObj(item, "scope option");
        return {
          scope_type: (optStr(o.scope_type) as AssistantScopeType) ?? "matter",
          scope_id: reqStr(o.scope_id, "scope_id"),
          label: optStr(o.label) ?? "Record",
          secondary_text: optStr(o.secondary_text),
        };
      });
    },

    async listAssistantSessions(
      status: "active" | "archived" = "active",
      signal?: AbortSignal,
    ): Promise<AssistantSessionSummary[]> {
      const raw = asObj(
        await get(`/api/workspace-assistant/sessions?status=${status}&limit=25`, signal),
        "assistant sessions",
      );
      return asArr(raw.items, decodeSession);
    },

    async createAssistantSession(
      title: string,
      scopes: { scope_type: AssistantScopeType; scope_id: string }[],
    ): Promise<AssistantSessionSummary> {
      return decodeSession(
        await request<unknown>(
          "/api/workspace-assistant/sessions",
          jsonInit("POST", { title, scopes }),
        ),
      );
    },

    async getAssistantSession(sessionId: string, signal?: AbortSignal): Promise<AssistantSessionSummary> {
      return decodeSession(
        await get(`/api/workspace-assistant/sessions/${encodeURIComponent(sessionId)}`, signal),
      );
    },

    async listAssistantTurns(sessionId: string, signal?: AbortSignal): Promise<AssistantTurn[]> {
      const raw = asObj(
        await get(
          `/api/workspace-assistant/sessions/${encodeURIComponent(sessionId)}/turns?limit=50`,
          signal,
        ),
        "assistant turns",
      );
      return asArr(raw.items, decodeTurn);
    },

    async askAssistant(
      sessionId: string,
      expectedVersion: number,
      question: string,
    ): Promise<{ session: AssistantSessionSummary; user_turn: AssistantTurn; assistant_turn: AssistantTurn }> {
      const raw = asObj(
        await request<unknown>(
          `/api/workspace-assistant/sessions/${encodeURIComponent(sessionId)}/ask`,
          jsonInit("POST", { expected_version: expectedVersion, question }),
        ),
        "ask response",
      );
      return {
        session: decodeSession(raw.session),
        user_turn: decodeTurn(raw.user_turn),
        assistant_turn: decodeTurn(raw.assistant_turn),
      };
    },

    async archiveAssistantSession(sessionId: string, expectedVersion: number) {
      return decodeSession(
        await request<unknown>(
          `/api/workspace-assistant/sessions/${encodeURIComponent(sessionId)}/archive`,
          jsonInit("POST", { expected_version: expectedVersion }),
        ),
      );
    },

    // --- Grounded Legal Research ---
    async searchAuthorities(
      payload: {
        query: string;
        mode?: "keyword" | "contextual" | "exact_citation" | "party" | "court" | "judge" | "act_section";
        forum_level?: string | null;
        limit?: number;
        offset?: number;
      },
      signal?: AbortSignal,
    ): Promise<{
      results: AuthoritySearchResult[];
      total: number;
      coverage_notice: string | null;
      scope_summary: string | null;
    }> {
      const raw = asObj(
        await request<unknown>(
          "/api/authorities/search",
          jsonInit(
            "POST",
            {
              query: payload.query.trim(),
              mode: payload.mode ?? "keyword",
              limit: payload.limit ?? 20,
              offset: payload.offset ?? 0,
              language: "en",
              forum_level: payload.forum_level || null,
            },
            signal,
          ),
        ),
        "authority search",
      );
      const coverage =
        raw.corpus_coverage && typeof raw.corpus_coverage === "object"
          ? (raw.corpus_coverage as Record<string, unknown>)
          : null;
      return {
        results: asArr(raw.results, (item) => {
          const o = asObj(item, "authority result");
          return {
            authority_document_id: reqStr(o.authority_document_id, "authority id"),
            title: optStr(o.title) ?? "Authority",
            court_name: optStr(o.court_name) ?? "Court",
            forum_level: optStr(o.forum_level) ?? "high_court",
            document_type: optStr(o.document_type) ?? "judgment",
            decision_date: optStr(o.decision_date),
            case_reference: optStr(o.case_reference),
            neutral_citation: optStr(o.neutral_citation),
            bench_name: optStr(o.bench_name),
            summary: optStr(o.summary) ?? "",
            snippet: optStr(o.snippet) ?? "",
            worst_treatment: optStr(o.worst_treatment),
            adverse_count: optNum(o.adverse_count) ?? 0,
            signal_label: optStr(o.signal_label),
          };
        }),
        total: optNum(raw.total_after_filter) ?? 0,
        coverage_notice: optStr(raw.coverage_notice),
        scope_summary: coverage ? optStr(coverage.scope_summary) : null,
      };
    },

    async authorityDocument(authorityId: string, signal?: AbortSignal): Promise<AuthorityDocumentView> {
      const raw = asObj(
        await get(`/api/authorities/documents/${encodeURIComponent(authorityId)}`, signal),
        "authority document",
      );
      return {
        id: reqStr(raw.id, "id"),
        title: optStr(raw.title) ?? "Judgment",
        court_name: optStr(raw.court_name) ?? "",
        forum_level: optStr(raw.forum_level) ?? "",
        document_type: optStr(raw.document_type) ?? "judgment",
        bench_name: optStr(raw.bench_name),
        judges: asArr(raw.judges, (j) => String(j)),
        decision_date: optStr(raw.decision_date),
        case_reference: optStr(raw.case_reference),
        neutral_citation: optStr(raw.neutral_citation),
        sections_cited: asArr(raw.sections_cited, (s) => String(s)),
        summary: optStr(raw.summary) ?? "",
        source_label: optStr(raw.source_label),
        text_state: optStr(raw.text_state) ?? "available",
        text_withheld_reason: optStr(raw.text_withheld_reason),
        pages: asArr(raw.pages, (p) => {
          const po = asObj(p, "page");
          return {
            page_number: optNum(po.page_number),
            text: optStr(po.text) ?? "",
          };
        }),
        text_quality_warning: optStr(raw.text_quality_warning),
      };
    },

    async authorityTreatments(
      authorityId: string,
      signal?: AbortSignal,
    ): Promise<AuthorityTreatmentSummary> {
      const raw = asObj(
        await get(`/api/authorities/${encodeURIComponent(authorityId)}/treatments`, signal),
        "authority treatments",
      );
      const counts: Record<string, number> = {};
      if (raw.counts_by_treatment && typeof raw.counts_by_treatment === "object") {
        for (const [k, v] of Object.entries(raw.counts_by_treatment as Record<string, unknown>)) {
          if (typeof v === "number") counts[k] = v;
        }
      }
      return {
        authority_document_id: optStr(raw.authority_document_id) ?? authorityId,
        total_incoming: optNum(raw.total_incoming) ?? 0,
        adverse_count: optNum(raw.adverse_count) ?? 0,
        has_adverse_treatment: asBool(raw.has_adverse_treatment, false),
        worst_treatment: optStr(raw.worst_treatment),
        signal_label: optStr(raw.signal_label),
        counts_by_treatment: counts,
      };
    },

    async listResearchAnswers(matterId?: string, signal?: AbortSignal): Promise<ResearchAnswerSummary[]> {
      const qs = matterId ? `?${new URLSearchParams({ matter_id: matterId })}` : "";
      const raw = asObj(await get(`/api/research/answers${qs}`, signal), "research answers");
      return asArr(raw.items, (item) => {
        const o = asObj(item, "answer summary");
        return {
          id: reqStr(o.id, "answer id"),
          status: optStr(o.status) ?? "queued",
          query: optStr(o.query) ?? "",
          created_at: optStr(o.created_at) ?? "",
          saved_at: optStr(o.saved_at),
        };
      });
    },

    async createResearchAnswer(query: string, contextMatterId?: string | null): Promise<ResearchAnswerRecord> {
      return decodeResearchAnswer(
        await request<unknown>(
          "/api/research/answers",
          jsonInit("POST", {
            query: query.trim(),
            ...(contextMatterId ? { context_matter_id: contextMatterId } : {}),
          }),
        ),
      );
    },

    async getResearchAnswer(answerId: string, signal?: AbortSignal): Promise<ResearchAnswerRecord> {
      return decodeResearchAnswer(
        await get(`/api/research/answers/${encodeURIComponent(answerId)}`, signal),
      );
    },

    // --- Bare Acts / Statutes ---
    async listStatutes(signal?: AbortSignal): Promise<{
      statutes: StatuteSummary[];
      total_section_count: number;
      coverage_label: string | null;
    }> {
      const raw = asObj(await get("/api/statutes/", signal), "statutes");
      return {
        statutes: asArr(raw.statutes, (item) => {
          const o = asObj(item, "statute");
          return {
            id: reqStr(o.id, "statute id"),
            short_name: optStr(o.short_name) ?? "Statute",
            long_name: optStr(o.long_name) ?? "",
            enacted_year: optNum(o.enacted_year),
            jurisdiction: optStr(o.jurisdiction),
            legal_status: optStr(o.legal_status) ?? "in_force",
            section_count: optNum(o.section_count) ?? 0,
            catalog_section_count: optNum(o.catalog_section_count) ?? 0,
            coverage_label: optStr(o.coverage_label),
          };
        }),
        total_section_count: optNum(raw.total_section_count) ?? 0,
        coverage_label: optStr(raw.coverage_label),
      };
    },

    async statuteSections(
      statuteId: string,
      signal?: AbortSignal,
    ): Promise<{ short_name: string; long_name: string; sections: StatuteSectionSummary[] }> {
      const raw = asObj(
        await get(`/api/statutes/${encodeURIComponent(statuteId)}/sections`, signal),
        "statute sections",
      );
      const st = asObj(raw.statute ?? {}, "statute");
      return {
        short_name: optStr(st.short_name) ?? "Statute",
        long_name: optStr(st.long_name) ?? "",
        sections: asArr(raw.sections, (item) => {
          const o = asObj(item, "section");
          return {
            id: reqStr(o.id, "section id"),
            section_number: optStr(o.section_number) ?? "",
            section_label: optStr(o.section_label) ?? optStr(o.title),
            chapter_title: optStr(o.chapter_title),
            legal_status: optStr(o.legal_status) ?? "in_force",
            verification_status: optStr(o.verification_status),
          };
        }),
      };
    },

    async statuteSectionDetail(
      statuteId: string,
      sectionNumber: string,
      signal?: AbortSignal,
    ): Promise<StatuteSectionDetail> {
      const raw = asObj(
        await get(
          `/api/statutes/${encodeURIComponent(statuteId)}/sections/${encodeURIComponent(sectionNumber)}`,
          signal,
        ),
        "section detail",
      );
      const st = asObj(raw.statute ?? {}, "statute");
      const sec = asObj(raw.section ?? {}, "section");
      return {
        statute_short_name: optStr(st.short_name) ?? "Statute",
        statute_long_name: optStr(st.long_name) ?? "",
        section_number: optStr(sec.section_number) ?? sectionNumber,
        section_label: optStr(sec.section_label) ?? optStr(sec.title),
        section_text: optStr(sec.section_text),
        legal_status: optStr(sec.legal_status) ?? "in_force",
        verification_status: optStr(sec.verification_status),
        source_reference: optStr(sec.source_reference),
      };
    },

    // --- Courts Directory ---
    async listCourts(forumLevel?: string, signal?: AbortSignal): Promise<CourtRecord[]> {
      const qs = forumLevel ? `?${new URLSearchParams({ forum_level: forumLevel })}` : "";
      const raw = asObj(await get(`/api/courts/${qs}`, signal), "courts");
      return asArr(raw.courts, (item) => {
        const o = asObj(item, "court");
        return {
          id: reqStr(o.id, "court id"),
          name: optStr(o.name) ?? "Court",
          short_name: optStr(o.short_name),
          forum_level: optStr(o.forum_level) ?? "high_court",
          jurisdiction: optStr(o.jurisdiction),
          seat_city: optStr(o.seat_city),
        };
      });
    },

    async courtProfile(courtId: string, signal?: AbortSignal): Promise<CourtProfile> {
      const raw = asObj(await get(`/api/courts/${encodeURIComponent(courtId)}`, signal), "court profile");
      const c = asObj(raw.court ?? {}, "court");
      return {
        court: {
          id: reqStr(c.id, "court id"),
          name: optStr(c.name) ?? "Court",
          short_name: optStr(c.short_name),
          forum_level: optStr(c.forum_level) ?? "high_court",
          jurisdiction: optStr(c.jurisdiction),
          seat_city: optStr(c.seat_city),
        },
        judges: asArr(raw.judges, (j) => {
          const jo = asObj(j, "judge");
          return {
            id: reqStr(jo.id, "judge id"),
            name: optStr(jo.name) ?? optStr(jo.full_name) ?? "Judge",
            status: optStr(jo.status),
          };
        }),
        portfolio_matter_count: optNum(raw.portfolio_matter_count) ?? 0,
        authority_document_count: optNum(raw.authority_document_count) ?? 0,
        recent_authorities: asArr(raw.recent_authorities, (a) => {
          const ao = asObj(a, "recent authority");
          return {
            id: reqStr(ao.id ?? ao.authority_document_id, "authority id"),
            title: optStr(ao.title) ?? "Judgment",
            decision_date: optStr(ao.decision_date),
            neutral_citation: optStr(ao.neutral_citation),
          };
        }),
      };
    },
  };
}

export type AiResearchRepository = ReturnType<typeof createAiResearchRepository>;
