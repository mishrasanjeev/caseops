import { ContractError } from "./contracts.ts";
import type { AuthorizedRequest } from "./repository.ts";
import { multipartFilename } from "../files/api.ts";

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

function optObj(v: unknown): Record<string, unknown> | null {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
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

function asStrArr(v: unknown, max = 100): string[] {
  if (!Array.isArray(v)) return [];
  const out: string[] = [];
  for (const item of v.slice(0, max)) {
    if (typeof item === "string" && item.trim()) out.push(item.trim());
  }
  return out;
}

function asNumArr(v: unknown, max = 100): number[] {
  if (!Array.isArray(v)) return [];
  return v
    .slice(0, max)
    .map((n) => Number(n))
    .filter((n) => Number.isFinite(n));
}

// --- CaseOps 9-Color Shepard's Citation Signal System ---

export type CitationSignalColor =
  | "red"
  | "orange"
  | "yellow"
  | "green"
  | "blue_a"
  | "blue_i"
  | "grey"
  | "light_blue"
  | "mixed";

const VALID_SIGNAL_COLORS = new Set<string>([
  "red",
  "orange",
  "yellow",
  "green",
  "blue_a",
  "blue_i",
  "grey",
  "light_blue",
  "mixed",
]);

function parseSignalColor(v: unknown, fallback: CitationSignalColor = "grey"): CitationSignalColor {
  if (typeof v === "string" && VALID_SIGNAL_COLORS.has(v)) {
    return v as CitationSignalColor;
  }
  return fallback;
}

export type CitationSignalMeta = {
  color: CitationSignalColor;
  label: string;
  meaning: string;
  guidance: string;
};

export const CITATION_SIGNAL_META: Record<CitationSignalColor, CitationSignalMeta> = {
  red: {
    color: "red",
    label: "Adverse treatment",
    meaning: "Overruled, reversed, superseded, revoked, or displaced by a later court.",
    guidance: "Strong warning. Read the later decision before relying on this authority.",
  },
  orange: {
    color: "orange",
    label: "Questioned",
    meaning: "A later court questions the continuing validity or correctness of this authority.",
    guidance: "Caution required. Verify whether the authority remains binding before citing.",
  },
  yellow: {
    color: "yellow",
    label: "Caution",
    meaning: "Limited, criticised, distinguished, modified, or restricted in application.",
    guidance: "Read the distinction carefully. Distinguished alone does not mean overruled.",
  },
  green: {
    color: "green",
    label: "Positive treatment",
    meaning: "Followed, affirmed, approved, or positively applied by a later decision.",
    guidance: "Verify court hierarchy and jurisdiction separately.",
  },
  blue_a: {
    color: "blue_a",
    label: "Explained",
    meaning: "Analysed or explained by a later court without positive or adverse classification.",
    guidance: "Informational only. Explanation alone is not approval.",
  },
  blue_i: {
    color: "blue_i",
    label: "Cited only",
    meaning: "Cited or referred to without substantive positive, negative, or analytical treatment.",
    guidance: "Citation frequency alone is not positive treatment.",
  },
  grey: {
    color: "grey",
    label: "Not checked",
    meaning: "No citation-treatment status is currently available in this CaseOps corpus view.",
    guidance: "Do not interpret as good law or as an absence of adverse treatment.",
  },
  light_blue: {
    color: "light_blue",
    label: "No phrase exists",
    meaning: "No editorial treatment phrase is assigned to this citation.",
    guidance: "Neutral phrase-level indicator; neither positive nor adverse.",
  },
  mixed: {
    color: "mixed",
    label: "Mixed treatment",
    meaning: "Different propositions or citing courts treated this authority differently; one colour never cancels another.",
    guidance: "Inspect every citing decision and proposition separately before relying on a holding.",
  },
};

export const CORPUS_LANGUAGES = [
  { value: "any", label: "All languages" },
  { value: "en", label: "English" },
  { value: "hin", label: "Hindi" },
  { value: "mar", label: "Marathi" },
  { value: "guj", label: "Gujarati" },
  { value: "tam", label: "Tamil" },
  { value: "tel", label: "Telugu" },
  { value: "kan", label: "Kannada" },
  { value: "ben", label: "Bengali" },
  { value: "mal", label: "Malayalam" },
  { value: "pun", label: "Punjabi" },
] as const;

export type SearchMode =
  | "keyword"
  | "contextual"
  | "exact_citation"
  | "party"
  | "court"
  | "judge"
  | "act_section";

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

export type AssistantSessionAttachmentRecord = {
  id: string;
  filename: string;
  char_count: number;
  page_count: number;
  content_sha256: string;
  created_at: string;
};

export type AssistantSessionSummary = {
  id: string;
  title: string;
  status: "active" | "archived";
  version: number;
  scope_state: "current" | "permission_changed";
  scopes: { scope_type: AssistantScopeType; scope_id: string; label?: string | null }[];
  attachments?: AssistantSessionAttachmentRecord[];
  created_at: string;
  updated_at: string;
};

export type AssistantCitation = {
  id: string;
  label: string;
  excerpt: string | null;
  source_type: string | null;
  source_id?: string | null;
  source_url?: string | null;
  matter_id?: string | null;
  authority_id?: string | null;
  record_id?: string | null;
};

export type AssistantProposedAction = {
  proposal_id: string;
  action_type: string;
  title: string;
  summary: string | null;
  href?: string | null;
  target_type?: string | null;
  target_id?: string | null;
  target_label?: string | null;
  instruction?: string | null;
  suggested_title?: string | null;
  requires_confirmation?: boolean;
  execution_available?: boolean;
  unavailable_reason?: string | null;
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
  signal_color: CitationSignalColor;
  signal_label: string | null;
  is_mixed_treatment: boolean;
  total_incoming_citations: number;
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

export type CitationTreatmentSample = {
  citing_authority_document_id: string;
  citing_title: string | null;
  citing_neutral_citation: string | null;
  citation_text: string;
  treatment: string;
  signal_color: CitationSignalColor;
  signal_label: string;
  evidence_text: string | null;
  citing_court_name: string | null;
  citing_bench_strength: number | null;
  citing_decision_date: string | null;
  proposition_text: string | null;
  paragraph_ref: string | null;
};

export type CitationTreatmentBucket = {
  treatment: string;
  signal_color: CitationSignalColor;
  signal_label: string;
  count: number;
  samples: CitationTreatmentSample[];
};

export type PropositionTreatmentSummary = {
  proposition_text: string | null;
  paragraph_ref: string | null;
  signal_color: CitationSignalColor;
  signal_label: string;
  is_mixed: boolean;
  treatments: string[];
  citing_count: number;
  sample_citing_authority_id: string | null;
  sample_citing_title: string | null;
};

export type StatutoryTreatmentSummary = {
  statute_name: string | null;
  section_number: string | null;
  statutory_outcome: string;
  signal_color: CitationSignalColor;
  signal_label: string;
  citing_count: number;
  sample_citing_authority_id: string | null;
  sample_citing_title: string | null;
};

export type AuthorityTreatmentSummary = {
  authority_document_id: string;
  total_incoming: number;
  adverse_count: number;
  has_adverse_treatment: boolean;
  worst_treatment: string | null;
  signal_color: CitationSignalColor;
  signal_label: string;
  is_mixed: boolean;
  present_colors: CitationSignalColor[];
  counts_by_treatment: Record<string, number>;
  buckets: CitationTreatmentBucket[];
  proposition_treatments: PropositionTreatmentSummary[];
  statutory_treatments: StatutoryTreatmentSummary[];
};

export type ResearchAnswerSummary = {
  id: string;
  status: string;
  query: string;
  created_at: string;
  saved_at: string | null;
};

export type ResearchCitedLine = {
  text: string;
  citations: number[];
  unsupported: boolean;
};

export type ResearchTimelineEntry = {
  period: string;
  starts: string;
  detail: ResearchCitedLine;
};

export type ResearchResolvedAuthority = {
  source_number: number | null;
  source_id: string | null;
  kind: "judgment" | "statute_section" | null;
  title: string;
  citation: string | null;
  court: string | null;
  decision_date: string | null;
  disposition: "supporting" | "contrary" | "context";
  proposition: string | null;
  relevance: string | null;
  passage: string | null;
  passage_verified: boolean;
  paragraph: string | null;
  repealed: boolean;
  adverse_count: number;
  worst_treatment: string | null;
};

export type ResearchAnswerRecord = {
  id: string;
  status: "queued" | "running" | "answered" | "abstained" | "failed";
  query: string;
  message: string | null;
  created_at: string;
  completed_at: string | null;
  law_checked_as_of: string | null;
  facts_insufficient: boolean;
  short_answer: ResearchCitedLine | null;
  key_points: ResearchCitedLine[];
  missing_facts: string[];
  assumptions: string[];
  coverage_gaps: string[];
  sections: {
    heading: string;
    paragraphs: ResearchCitedLine[];
    steps: ResearchCitedLine[];
    timeline: ResearchTimelineEntry[];
  }[];
  authorities: ResearchResolvedAuthority[];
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
  is_provisional: boolean;
  quarantine_reason: string | null;
  source_publisher: string | null;
  issuing_body: string | null;
  section_url: string | null;
  source_reference: string | null;
  editorial_notes: string | null;
  effective_from: string | null;
  effective_to: string | null;
};

export type CourtRecord = {
  id: string;
  name: string;
  short_name: string | null;
  forum_level: string;
  jurisdiction: string | null;
  seat_city: string | null;
};

export type CourtJudgeRecord = {
  id: string;
  honorific: string | null;
  full_name: string;
  display_name: string;
  current_position: string | null;
  mapped_authority_count: number;
  is_active: boolean;
};

export type CourtProfile = {
  court: CourtRecord;
  judges: CourtJudgeRecord[];
  portfolio_matter_count: number;
  authority_document_count: number;
  recent_authorities: {
    id: string;
    title: string;
    decision_date: string | null;
    neutral_citation: string | null;
  }[];
};

function decodeSessionAttachment(raw: unknown): AssistantSessionAttachmentRecord {
  const o = asObj(raw, "assistant session attachment");
  return {
    id: reqStr(o.id, "attachment id"),
    filename: optStr(o.filename) ?? "Attachment",
    char_count: optNum(o.char_count) ?? 0,
    page_count: optNum(o.page_count) ?? 0,
    content_sha256: optStr(o.content_sha256) ?? "",
    created_at: optStr(o.created_at) ?? "",
  };
}

function decodeScopeOption(raw: unknown): AssistantScopeOption {
  const o = asObj(raw, "scope option");
  return {
    scope_type: (optStr(o.scope_type) as AssistantScopeType) ?? "matter",
    scope_id: reqStr(o.scope_id, "scope_id"),
    label: optStr(o.label) ?? "Record",
    secondary_text: optStr(o.secondary_text),
  };
}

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
        label: optStr(so.label),
      };
    }),
    attachments: asArr(r.attachments, decodeSessionAttachment),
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
        source_id: optStr(co.source_id),
        source_url: optStr(co.source_url),
        matter_id: optStr(co.matter_id),
        authority_id: optStr(co.authority_id) ?? optStr(co.authority_document_id),
        record_id: optStr(co.record_id),
      };
    }),
    suggested_searches: asArr(r.suggested_searches, (x) => String(x)),
    proposed_actions: asArr(r.proposed_actions, (p) => {
      const po = asObj(p, "proposed action");
      const instruction = optStr(po.instruction);
      const targetLabel = optStr(po.target_label);
      const unavailableReason = optStr(po.unavailable_reason);
      return {
        proposal_id: optStr(po.proposal_id) ?? optStr(po.id) ?? "",
        action_type: optStr(po.action_type) ?? "task",
        title:
          optStr(po.title) ??
          optStr(po.label) ??
          optStr(po.suggested_title) ??
          "Suggested action",
        summary:
          optStr(po.summary) ??
          instruction ??
          targetLabel ??
          unavailableReason,
        href: optStr(po.href),
        target_type: optStr(po.target_type),
        target_id: optStr(po.target_id),
        target_label: targetLabel,
        instruction,
        suggested_title: optStr(po.suggested_title),
        requires_confirmation: asBool(po.requires_confirmation, false),
        execution_available: asBool(po.execution_available, false),
        unavailable_reason: unavailableReason,
      };
    }),
    created_at: optStr(r.created_at) ?? "",
  };
}

function decodeCitedLine(v: unknown): ResearchCitedLine | null {
  if (typeof v === "string") {
    const trimmed = v.trim();
    return trimmed ? { text: trimmed, citations: [], unsupported: false } : null;
  }
  const o = optObj(v);
  if (!o) return null;
  const text = optStr(o.text) ?? optStr(o.summary) ?? optStr(o.content);
  if (!text) return null;
  return {
    text,
    citations: asNumArr(o.citations),
    unsupported: asBool(o.unsupported, false),
  };
}

function decodeResearchAnswer(raw: unknown): ResearchAnswerRecord {
  const r = asObj(raw, "research answer");
  const body = optObj(r.answer);

  // Index top-level `sources[]` by citation number so `answer.authorities[]` resolves
  // real judgment/statute metadata instead of rendering blank "Authority" placeholders.
  const sourceByNum = new Map<number, Record<string, unknown>>();
  if (Array.isArray(r.sources)) {
    for (const s of r.sources) {
      const so = optObj(s);
      const num = so ? optNum(so.number) : null;
      if (so && num !== null) sourceByNum.set(num, so);
    }
  }

  const authorities: ResearchResolvedAuthority[] = body
    ? asArr(body.authorities, (a) => {
        const ao = asObj(a, "authority entry");
        const srcNum = optNum(ao.source);
        const src = srcNum !== null ? (sourceByNum.get(srcNum) ?? null) : null;
        const treatment = src ? optObj(src.treatment_signal) : null;
        const disp = optStr(ao.disposition);
        const kindRaw = src ? optStr(src.kind) : null;
        return {
          source_number: srcNum,
          source_id: src ? optStr(src.id) : optStr(ao.id),
          kind:
            kindRaw === "judgment" || kindRaw === "statute_section"
              ? kindRaw
              : null,
          title:
            (src ? optStr(src.title) : null) ??
            optStr(ao.title) ??
            optStr(ao.case_name) ??
            (srcNum !== null ? `Authority [${srcNum}]` : "Authority"),
          citation:
            (src ? optStr(src.citation) : null) ??
            optStr(ao.citation) ??
            optStr(ao.neutral_citation),
          court: src ? optStr(src.court) : optStr(ao.court),
          decision_date: src ? optStr(src.decision_date) : null,
          disposition:
            disp === "contrary" || disp === "context" ? disp : "supporting",
          proposition: optStr(ao.proposition),
          relevance: optStr(ao.relevance) ?? optStr(ao.summary),
          passage: optStr(ao.passage),
          passage_verified: asBool(ao.passage_verified, false),
          paragraph: optStr(ao.paragraph),
          repealed: src ? asBool(src.repealed, false) : false,
          adverse_count: treatment ? (optNum(treatment.adverse_count) ?? 0) : 0,
          worst_treatment: treatment ? optStr(treatment.worst_treatment) : null,
        };
      })
    : [];

  // If `answer.authorities` was empty but `sources[]` exists, expose sources directly.
  if (authorities.length === 0 && sourceByNum.size > 0) {
    for (const [num, src] of sourceByNum.entries()) {
      const treatment = optObj(src.treatment_signal);
      const kindRaw = optStr(src.kind);
      authorities.push({
        source_number: num,
        source_id: optStr(src.id),
        kind:
          kindRaw === "judgment" || kindRaw === "statute_section"
            ? kindRaw
            : null,
        title: optStr(src.title) ?? `Source [${num}]`,
        citation: optStr(src.citation),
        court: optStr(src.court),
        decision_date: optStr(src.decision_date),
        disposition: "context",
        proposition: null,
        relevance: null,
        passage: null,
        passage_verified: false,
        paragraph: null,
        repealed: asBool(src.repealed, false),
        adverse_count: treatment ? (optNum(treatment.adverse_count) ?? 0) : 0,
        worst_treatment: treatment ? optStr(treatment.worst_treatment) : null,
      });
    }
  }

  return {
    id: reqStr(r.id, "answer id"),
    status: (optStr(r.status) as ResearchAnswerRecord["status"]) ?? "queued",
    query: optStr(r.query) ?? "",
    message: optStr(r.message),
    created_at: optStr(r.created_at) ?? "",
    completed_at: optStr(r.completed_at),
    law_checked_as_of: body ? optStr(body.law_checked_as_of) : null,
    facts_insufficient: body ? asBool(body.facts_insufficient, false) : false,
    short_answer: body ? decodeCitedLine(body.short_answer) : null,
    key_points: body
      ? asArr(body.key_points, decodeCitedLine).filter(
          (x): x is ResearchCitedLine => x !== null,
        )
      : [],
    missing_facts: body ? asStrArr(body.missing_facts) : [],
    assumptions: body ? asStrArr(body.assumptions) : [],
    coverage_gaps: body ? asStrArr(body.coverage_gaps) : [],
    sections: body
      ? asArr(body.sections, (s) => {
          const so = asObj(s, "section");
          const paragraphs = Array.isArray(so.paragraphs)
            ? so.paragraphs
                .map(decodeCitedLine)
                .filter((x): x is ResearchCitedLine => x !== null)
            : (() => {
                const single = decodeCitedLine(so.body ?? so.content ?? so.text);
                return single ? [single] : [];
              })();
          const steps = Array.isArray(so.steps)
            ? so.steps
                .map(decodeCitedLine)
                .filter((x): x is ResearchCitedLine => x !== null)
            : [];
          const timeline = Array.isArray(so.timeline)
            ? so.timeline
                .map((row) => {
                  const ro = optObj(row);
                  const detail = ro ? decodeCitedLine(ro.detail) : null;
                  if (!ro || !detail) return null;
                  return {
                    period: optStr(ro.period) ?? "",
                    starts: optStr(ro.starts) ?? "",
                    detail,
                  };
                })
                .filter((x): x is ResearchTimelineEntry => x !== null)
            : [];
          return {
            heading: optStr(so.heading) ?? optStr(so.title) ?? "Analysis",
            paragraphs,
            steps,
            timeline,
          };
        })
      : [],
    authorities,
    disclaimer: body ? optStr(body.disclaimer) : null,
    suggestions: asStrArr(r.suggestions),
  };
}

export function isStatuteSectionVerified(status: string | null | undefined): boolean {
  return status === "verified_official" || status === "verified_licensed";
}

export function formatStatuteSectionHeading(sectionNumber: string, label?: string | null): string {
  const num = sectionNumber.trim();
  const hasPrefix = /^(section|sec\.?|article|art\.?|rule|order|schedule|clause|regulation|chapter)\b/i.test(
    num,
  );
  const head = hasPrefix ? num : `Section ${num}`;
  return label?.trim() ? `${head} — ${label.trim()}` : head;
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
      return asArr(raw.items, decodeScopeOption);
    },

    async searchAssistantScopes(
      q: string,
      limit = 12,
      signal?: AbortSignal,
    ): Promise<AssistantScopeOption[]> {
      const bounded = Math.max(1, Math.min(20, Math.round(limit)));
      const raw = asObj(
        await get(
          `/api/workspace-assistant/scope-options?${new URLSearchParams({
            q: q.trim(),
            limit: String(bounded),
          })}`,
          signal,
        ),
        "scope options",
      );
      return asArr(raw.items, decodeScopeOption);
    },

    async listAssistantSessions(
      status: "active" | "archived" = "active",
      cursor?: string | null,
      signal?: AbortSignal,
    ): Promise<{ items: AssistantSessionSummary[]; next_cursor: string | null; has_more: boolean }> {
      const params = new URLSearchParams({ status, limit: "25" });
      if (cursor) params.set("cursor", cursor);
      const raw = asObj(
        await get(`/api/workspace-assistant/sessions?${params}`, signal),
        "assistant sessions",
      );
      return {
        items: asArr(raw.items, decodeSession),
        next_cursor: optStr(raw.next_cursor),
        has_more: asBool(raw.has_more, Boolean(optStr(raw.next_cursor))),
      };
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

    async replaceAssistantScopes(
      sessionId: string,
      expectedVersion: number,
      scopes: { scope_type: AssistantScopeType; scope_id: string }[],
    ): Promise<AssistantSessionSummary> {
      return decodeSession(
        await request<unknown>(
          `/api/workspace-assistant/sessions/${encodeURIComponent(sessionId)}/scopes`,
          jsonInit("PUT", { expected_version: expectedVersion, scopes }),
        ),
      );
    },

    async listAssistantSessionAttachments(
      sessionId: string,
      signal?: AbortSignal,
    ): Promise<AssistantSessionAttachmentRecord[]> {
      const raw = asObj(
        await get(
          `/api/workspace-assistant/sessions/${encodeURIComponent(sessionId)}/attachments`,
          signal,
        ),
        "assistant session attachments",
      );
      return asArr(raw.items, decodeSessionAttachment);
    },

    async uploadAssistantSessionAttachment(
      sessionId: string,
      file: { name: string; mimeType?: string; bytes: Uint8Array },
      signal?: AbortSignal,
    ): Promise<AssistantSessionAttachmentRecord> {
      const snapshot = new Uint8Array(file.bytes);
      const body = new FormData();
      const part = {
        name: multipartFilename(file.name),
        type: file.mimeType || "application/octet-stream",
        bytes: async () => snapshot,
      };
      body.append("file", part as unknown as Blob);
      try {
        return decodeSessionAttachment(
          await request<unknown>(
            `/api/workspace-assistant/sessions/${encodeURIComponent(sessionId)}/attachments`,
            { method: "POST", body, signal },
          ),
        );
      } finally {
        snapshot.fill(0);
      }
    },

    async deleteAssistantSessionAttachment(
      sessionId: string,
      attachmentId: string,
    ): Promise<AssistantSessionAttachmentRecord[]> {
      const raw = asObj(
        await request<unknown>(
          `/api/workspace-assistant/sessions/${encodeURIComponent(sessionId)}/attachments/${encodeURIComponent(attachmentId)}`,
          { method: "DELETE" },
        ),
        "assistant session attachments",
      );
      return asArr(raw.items, decodeSessionAttachment);
    },

    async listAssistantTurns(
      sessionId: string,
      options?: { latest?: boolean; cursor?: string | null; limit?: number },
      signal?: AbortSignal,
    ): Promise<{ items: AssistantTurn[]; next_cursor: string | null; has_more: boolean }> {
      const params = new URLSearchParams({ limit: String(options?.limit ?? 50) });
      if (options?.latest !== false && !options?.cursor) params.set("latest", "true");
      if (options?.cursor) params.set("cursor", options.cursor);
      const raw = asObj(
        await get(
          `/api/workspace-assistant/sessions/${encodeURIComponent(sessionId)}/turns?${params}`,
          signal,
        ),
        "assistant turns",
      );
      return {
        items: asArr(raw.items, decodeTurn),
        next_cursor: optStr(raw.next_cursor),
        has_more: asBool(raw.has_more, Boolean(optStr(raw.next_cursor))),
      };
    },

    async askAssistant(
      sessionId: string,
      expectedVersion: number,
      question: string,
      signal?: AbortSignal,
      options?: { includePublicLaw?: boolean },
    ): Promise<{ session: AssistantSessionSummary; user_turn: AssistantTurn; assistant_turn: AssistantTurn }> {
      const body: Record<string, unknown> = {
        expected_version: expectedVersion,
        question,
      };
      if (options?.includePublicLaw !== undefined) {
        body.include_public_law = Boolean(options.includePublicLaw);
      }
      const raw = asObj(
        await request<unknown>(
          `/api/workspace-assistant/sessions/${encodeURIComponent(sessionId)}/ask`,
          {
            ...jsonInit("POST", body),
            signal,
            timeoutMs: 90_000,
          },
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
        mode?: SearchMode;
        forum_level?: string | null;
        document_type?: string | null;
        language?: string | null;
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
              language: payload.language ?? "en",
              forum_level: payload.forum_level || null,
              document_type: payload.document_type || null,
            },
            signal,
          ),
        ),
        "authority search",
      );
      const coverage = optObj(raw.corpus_coverage);
      return {
        results: asArr(raw.results, (item) => {
          const o = asObj(item, "authority result");
          const adverseCount = optNum(o.adverse_count) ?? 0;
          const totalIncoming = optNum(o.total_incoming_citations) ?? 0;
          const fallbackColor: CitationSignalColor =
            adverseCount > 0 ? "red" : totalIncoming === 0 ? "grey" : "blue_i";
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
            adverse_count: adverseCount,
            signal_color: parseSignalColor(o.signal_color, fallbackColor),
            signal_label: optStr(o.signal_label),
            is_mixed_treatment: asBool(o.is_mixed_treatment, false),
            total_incoming_citations: totalIncoming,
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
          if (k === "__proto__" || k === "constructor" || k === "prototype") continue;
          if (typeof v === "number") counts[k] = v;
        }
      }
      const totalIncoming = optNum(raw.total_incoming) ?? 0;
      const adverseCount = optNum(raw.adverse_count) ?? 0;
      const hasAdverse = asBool(raw.has_adverse_treatment, adverseCount > 0);
      const fallbackColor: CitationSignalColor =
        totalIncoming === 0 ? "grey" : hasAdverse ? "red" : "blue_i";
      const signalColor = parseSignalColor(raw.signal_color, fallbackColor);
      return {
        authority_document_id: optStr(raw.authority_document_id) ?? authorityId,
        total_incoming: totalIncoming,
        adverse_count: adverseCount,
        has_adverse_treatment: hasAdverse,
        worst_treatment: optStr(raw.worst_treatment),
        signal_color: signalColor,
        signal_label: optStr(raw.signal_label) ?? CITATION_SIGNAL_META[signalColor].label,
        is_mixed: asBool(raw.is_mixed, signalColor === "mixed"),
        present_colors: asArr(raw.present_colors, (c) => parseSignalColor(c, "grey")),
        counts_by_treatment: counts,
        buckets: asArr(raw.buckets, (b) => {
          const bo = asObj(b, "treatment bucket");
          const bColor = parseSignalColor(bo.signal_color, "grey");
          return {
            treatment: optStr(bo.treatment) ?? "cited",
            signal_color: bColor,
            signal_label: optStr(bo.signal_label) ?? CITATION_SIGNAL_META[bColor].label,
            count: optNum(bo.count) ?? 0,
            samples: asArr(bo.samples, (s) => {
              const so = asObj(s, "treatment sample");
              const sColor = parseSignalColor(so.signal_color, bColor);
              return {
                citing_authority_document_id: optStr(so.citing_authority_document_id) ?? "",
                citing_title: optStr(so.citing_title),
                citing_neutral_citation: optStr(so.citing_neutral_citation),
                citation_text: optStr(so.citation_text) ?? "",
                treatment: optStr(so.treatment) ?? "cited",
                signal_color: sColor,
                signal_label: optStr(so.signal_label) ?? CITATION_SIGNAL_META[sColor].label,
                evidence_text: optStr(so.evidence_text),
                citing_court_name: optStr(so.citing_court_name),
                citing_bench_strength: optNum(so.citing_bench_strength),
                citing_decision_date: optStr(so.citing_decision_date),
                proposition_text: optStr(so.proposition_text),
                paragraph_ref: optStr(so.paragraph_ref),
              };
            }),
          };
        }),
        proposition_treatments: asArr(raw.proposition_treatments, (p) => {
          const po = asObj(p, "proposition treatment");
          const pColor = parseSignalColor(po.signal_color, "grey");
          return {
            proposition_text: optStr(po.proposition_text),
            paragraph_ref: optStr(po.paragraph_ref),
            signal_color: pColor,
            signal_label: optStr(po.signal_label) ?? CITATION_SIGNAL_META[pColor].label,
            is_mixed: asBool(po.is_mixed, false),
            treatments: asStrArr(po.treatments),
            citing_count: optNum(po.citing_count) ?? 0,
            sample_citing_authority_id: optStr(po.sample_citing_authority_id),
            sample_citing_title: optStr(po.sample_citing_title),
          };
        }),
        statutory_treatments: asArr(raw.statutory_treatments, (st) => {
          const sto = asObj(st, "statutory treatment");
          const stColor = parseSignalColor(sto.signal_color, "grey");
          return {
            statute_name: optStr(sto.statute_name),
            section_number: optStr(sto.section_number),
            statutory_outcome: optStr(sto.statutory_outcome) ?? "interpreted",
            signal_color: stColor,
            signal_label: optStr(sto.signal_label) ?? CITATION_SIGNAL_META[stColor].label,
            citing_count: optNum(sto.citing_count) ?? 0,
            sample_citing_authority_id: optStr(sto.sample_citing_authority_id),
            sample_citing_title: optStr(sto.sample_citing_title),
          };
        }),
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
        sections: asArr(
          raw.sections,
          (item) => {
            const o = asObj(item, "section");
            return {
              id: reqStr(o.id, "section id"),
              section_number: optStr(o.section_number) ?? "",
              section_label: optStr(o.section_label) ?? optStr(o.title),
              chapter_title: null,
              legal_status: optStr(o.legal_status) ?? "in_force",
              verification_status: optStr(o.verification_status),
            };
          },
          2000,
        ),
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
        is_provisional: asBool(sec.is_provisional, false),
        quarantine_reason: optStr(sec.quarantine_reason),
        source_publisher: optStr(sec.source_publisher),
        issuing_body: optStr(sec.issuing_body),
        section_url: optStr(sec.section_url),
        source_reference: optStr(sec.source_reference) ?? optStr(sec.exact_source_version),
        editorial_notes: optStr(sec.editorial_notes),
        effective_from: optStr(sec.effective_from),
        effective_to: optStr(sec.effective_to),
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
        judges: asArr(
          raw.judges,
          (j) => {
            const jo = asObj(j, "judge");
            const honorific = optStr(jo.honorific);
            const fullName = optStr(jo.full_name) ?? optStr(jo.name) ?? "Judge";
            const displayName =
              honorific && !fullName.toLowerCase().startsWith(honorific.toLowerCase())
                ? `${honorific} ${fullName}`
                : fullName;
            return {
              id: reqStr(jo.id, "judge id"),
              honorific,
              full_name: fullName,
              display_name: displayName,
              current_position: optStr(jo.current_position) ?? optStr(jo.status),
              mapped_authority_count: optNum(jo.mapped_authority_count) ?? 0,
              is_active: asBool(jo.is_active, true),
            };
          },
          500,
        ),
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
