import { ContractError } from "./contracts.ts";
import { multipartFilename } from "../files/api.ts";
import type { AuthorizedRequest } from "./repository.ts";

function jsonInit(
  method: string,
  body: unknown,
  signal?: AbortSignal,
): RequestInit {
  return {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal,
  };
}

function asObj(v: unknown, label: string): Record<string, unknown> {
  if (!v || typeof v !== "object" || Array.isArray(v)) {
    throw new ContractError(label);
  }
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

function reqStr(v: unknown, label: string): string {
  if (typeof v !== "string" || !v.trim()) throw new ContractError(label);
  return v;
}

function optStr(v: unknown): string | null {
  return typeof v === "string" && v.trim() ? v : null;
}

function rawStr(v: unknown, fallback = ""): string {
  return typeof v === "string" ? v : fallback;
}

function asNum(v: unknown, fallback = 0): number {
  return typeof v === "number" && Number.isFinite(v) ? v : fallback;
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

function buildQuery(params: Record<string, string | undefined | null>): string {
  const search = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v.trim() !== "") {
      search.set(k, v.trim());
    }
  }
  const qs = search.toString();
  return qs ? `?${qs}` : "";
}

// ---------------------------------------------------------------------------
// 1. Agentic Workflows & Audio Transcript Intelligence (/api/agentic-workflows)
// ---------------------------------------------------------------------------

export type AgentWorkflowCategory =
  | "litigation"
  | "corporate_ma"
  | "contracting"
  | "ip_prosecution"
  | "regulatory_gc";

export type AgentWorkflowStepSpec = {
  step_id: string;
  node_type: string;
  title: string;
  description: string;
  depends_on: string[];
};

export type BuiltinAgentWorkflowItem = {
  key: string;
  name: string;
  category: string;
  category_label: string;
  description: string;
  has_hitl_checkpoint: boolean;
  steps: AgentWorkflowStepSpec[];
};

export type AgentWorkflowCatalog = {
  total_builtin_agents: number;
  categories: string[];
  supported_node_types: string[];
  durable_backend_mode: string;
  temporal_workflow_type: string;
  agents: BuiltinAgentWorkflowItem[];
};

export type AgentWorkflowTemplateRecord = {
  id: string;
  slug: string;
  name: string;
  category: string;
  description: string;
  steps: AgentWorkflowStepSpec[];
  topological_order: string[];
  is_system_seeded: boolean;
  is_active: boolean;
  updated_at: string;
};

export type AgentWorkflowStepResultRecord = {
  step_id: string;
  node_type: string;
  title: string;
  status: string;
  summary: string;
  executed_at: string;
};

export type AgentWorkflowRunRecord = {
  id: string;
  template_id: string | null;
  matter_id: string | null;
  workflow_name: string;
  builtin_template_key: string | null;
  durable_dispatch_mode: string;
  status: string;
  current_step_id: string | null;
  step_results: AgentWorkflowStepResultRecord[];
  final_output_markdown: string | null;
  approval_note: string | null;
  started_at: string | null;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
};

export type IndicLanguageCode =
  | "en-IN"
  | "hi-IN"
  | "ta-IN"
  | "mr-IN"
  | "bn-IN"
  | "te-IN"
  | "kn-IN";

export type RecordingKind =
  | "court_hearing"
  | "deposition"
  | "arbitration_sitting"
  | "witness_interview"
  | "client_conference";

export type AudioTranscriptSegment = {
  segment_index: number;
  speaker: string;
  start_ms: number;
  end_ms: number;
  timestamp_label: string;
  text: string;
};

export type AudioTranscriptContradiction = {
  contradiction_id: string;
  severity: "high" | "medium";
  timestamp_label: string;
  speaker: string;
  oral_statement: string;
  pleading_excerpt: string;
  conflict_type: string;
  explanation: string;
};

export type AudioTranscriptRecord = {
  id: string;
  matter_id: string | null;
  title: string;
  recording_kind: string;
  language_code: string;
  duration_seconds: number;
  media_filename: string | null;
  full_transcript_text: string;
  segments: AudioTranscriptSegment[];
  summary_markdown: string | null;
  contradictions: AudioTranscriptContradiction[];
  created_at: string;
};

export type AudioTranscriptSearchHit = {
  transcript_id: string;
  title: string;
  matter_id: string | null;
  recording_kind: string;
  language_code: string;
  segment_index: number;
  timestamp_label: string;
  start_ms: number;
  speaker: string;
  matched_text: string;
};

export type AudioTranscriptSearchResult = {
  query: string;
  total_hits: number;
  hits: AudioTranscriptSearchHit[];
};

function decodeStepSpec(v: unknown): AgentWorkflowStepSpec {
  const o = asObj(v, "AgentWorkflowStepSpec");
  return {
    step_id: reqStr(o.step_id, "step_id"),
    node_type: rawStr(o.node_type, "classify"),
    title: reqStr(o.title, "step title"),
    description: rawStr(o.description),
    depends_on: asStrArr(o.depends_on, 20),
  };
}

export function decodeAgentWorkflowCatalog(v: unknown): AgentWorkflowCatalog {
  const o = asObj(v, "AgentWorkflowCatalog");
  const agents = asArr(
    o.agents,
    (item) => {
      const a = asObj(item, "BuiltinAgentWorkflowItem");
      return {
        key: reqStr(a.key, "agent key"),
        name: reqStr(a.name, "agent name"),
        category: rawStr(a.category, "litigation"),
        category_label: rawStr(a.category_label, rawStr(a.category)),
        description: rawStr(a.description),
        has_hitl_checkpoint: asBool(a.has_hitl_checkpoint),
        steps: asArr(a.steps, decodeStepSpec, 50),
      };
    },
    100,
  );
  return {
    total_builtin_agents: asNum(o.total_builtin_agents, agents.length),
    categories: asStrArr(o.categories, 20),
    supported_node_types: asStrArr(o.supported_node_types, 30),
    durable_backend_mode: rawStr(o.durable_backend_mode, "durable"),
    temporal_workflow_type: rawStr(o.temporal_workflow_type),
    agents,
  };
}

export function decodeAgentWorkflowTemplate(
  item: unknown,
): AgentWorkflowTemplateRecord {
  const t = asObj(item, "AgentWorkflowTemplateRecord");
  return {
    id: reqStr(t.id, "template id"),
    slug: rawStr(t.slug),
    name: reqStr(t.name, "template name"),
    category: rawStr(t.category, "litigation"),
    description: rawStr(t.description),
    steps: asArr(t.steps, decodeStepSpec, 50),
    topological_order: asStrArr(t.topological_order, 50),
    is_system_seeded: asBool(t.is_system_seeded),
    is_active: asBool(t.is_active, true),
    updated_at: rawStr(t.updated_at),
  };
}

export function decodeAgentWorkflowTemplates(
  v: unknown,
): AgentWorkflowTemplateRecord[] {
  const o = asObj(v, "AgentWorkflowTemplateList");
  return asArr(o.templates, decodeAgentWorkflowTemplate, 200);
}

export function decodeAgentWorkflowRun(v: unknown): AgentWorkflowRunRecord {
  const o = asObj(v, "AgentWorkflowRunRecord");
  return {
    id: reqStr(o.id, "run id"),
    template_id: optStr(o.template_id),
    matter_id: optStr(o.matter_id),
    workflow_name: reqStr(o.workflow_name, "workflow_name"),
    builtin_template_key: optStr(o.builtin_template_key),
    durable_dispatch_mode: rawStr(o.durable_dispatch_mode, "inline"),
    status: rawStr(o.status, "pending"),
    current_step_id: optStr(o.current_step_id),
    step_results: asArr(
      o.step_results,
      (item) => {
        const s = asObj(item, "AgentWorkflowStepResultRecord");
        return {
          step_id: reqStr(s.step_id, "step_id"),
          node_type: rawStr(s.node_type),
          title: rawStr(s.title, reqStr(s.step_id, "step_id")),
          status: rawStr(s.status, "completed"),
          summary: rawStr(s.summary),
          executed_at: rawStr(s.executed_at),
        };
      },
      100,
    ),
    final_output_markdown: optStr(o.final_output_markdown),
    approval_note: optStr(o.approval_note),
    started_at: optStr(o.started_at),
    completed_at: optStr(o.completed_at),
    created_at: rawStr(o.created_at),
    updated_at: rawStr(o.updated_at),
  };
}

export function decodeAgentWorkflowRuns(v: unknown): AgentWorkflowRunRecord[] {
  const o = asObj(v, "AgentWorkflowRunList");
  return asArr(o.runs, decodeAgentWorkflowRun, 200);
}

export function decodeAudioTranscript(v: unknown): AudioTranscriptRecord {
  const o = asObj(v, "AudioTranscriptRecord");
  return {
    id: reqStr(o.id, "transcript id"),
    matter_id: optStr(o.matter_id),
    title: reqStr(o.title, "transcript title"),
    recording_kind: rawStr(o.recording_kind, "court_hearing"),
    language_code: rawStr(o.language_code, "en-IN"),
    duration_seconds: asNum(o.duration_seconds, 0),
    media_filename: optStr(o.media_filename),
    full_transcript_text: rawStr(o.full_transcript_text),
    segments: asArr(
      o.segments,
      (item) => {
        const s = asObj(item, "AudioTranscriptSegment");
        return {
          segment_index: asNum(s.segment_index, 0),
          speaker: rawStr(s.speaker, "Speaker"),
          start_ms: asNum(s.start_ms, 0),
          end_ms: asNum(s.end_ms, 0),
          timestamp_label: rawStr(s.timestamp_label, "00:00"),
          text: rawStr(s.text),
        };
      },
      500,
    ),
    summary_markdown: optStr(o.summary_markdown),
    contradictions: asArr(
      o.contradictions,
      (item) => {
        const c = asObj(item, "AudioTranscriptContradiction");
        const sev = rawStr(c.severity, "medium") === "high" ? "high" : "medium";
        return {
          contradiction_id: rawStr(c.contradiction_id, "c-0"),
          severity: sev,
          timestamp_label: rawStr(c.timestamp_label, "00:00"),
          speaker: rawStr(c.speaker, "Speaker"),
          oral_statement: rawStr(c.oral_statement),
          pleading_excerpt: rawStr(c.pleading_excerpt),
          conflict_type: rawStr(c.conflict_type, "inconsistency"),
          explanation: rawStr(c.explanation),
        };
      },
      100,
    ),
    created_at: rawStr(o.created_at),
  };
}

export function decodeAudioTranscriptList(v: unknown): AudioTranscriptRecord[] {
  const o = asObj(v, "AudioTranscriptList");
  return asArr(o.transcripts, decodeAudioTranscript, 100);
}

export function decodeAudioTranscriptSearch(
  v: unknown,
): AudioTranscriptSearchResult {
  const o = asObj(v, "AudioTranscriptSearchResponse");
  const hits = asArr(
    o.hits,
    (item) => {
      const h = asObj(item, "AudioTranscriptSearchHit");
      return {
        transcript_id: reqStr(h.transcript_id, "transcript_id"),
        title: rawStr(h.title),
        matter_id: optStr(h.matter_id),
        recording_kind: rawStr(h.recording_kind),
        language_code: rawStr(h.language_code, "en-IN"),
        segment_index: asNum(h.segment_index, 0),
        timestamp_label: rawStr(h.timestamp_label, "00:00"),
        start_ms: asNum(h.start_ms, 0),
        speaker: rawStr(h.speaker, "Speaker"),
        matched_text: rawStr(h.matched_text),
      };
    },
    100,
  );
  return {
    query: rawStr(o.query),
    total_hits: asNum(o.total_hits, hits.length),
    hits,
  };
}

// ---------------------------------------------------------------------------
// 2. Shared Client Spaces & Cross-Firm GC Panel (/api/shared-spaces)
// ---------------------------------------------------------------------------

export type SharedItemType =
  | "document"
  | "vault_review_table"
  | "clause_redline"
  | "deliverable";

export type SharedCommentStance =
  | "comment"
  | "accept"
  | "counter_redline"
  | "escalate";

export type SharedSpaceParticipant = {
  email: string;
  full_name: string;
  organization: string | null;
  side: string;
};

export type SharedSpaceComment = {
  comment_id: string;
  item_id: string;
  clause_ref: string | null;
  stance: string;
  proposed_redline_text: string | null;
  body: string;
  author_name: string;
  author_side: string;
  created_at: string;
};

export type SharedSpaceItem = {
  item_id: string;
  item_type: string;
  title: string;
  content_text: string;
  clause_ref: string | null;
  vault_review_table_id: string | null;
  shared_by_name: string;
  shared_by_side: string;
  turnaround_due_on: string | null;
  status: string;
  comments: SharedSpaceComment[];
  shared_at: string;
};

export type SharedClientSpace = {
  id: string;
  name: string;
  space_slug: string;
  description: string | null;
  matter_id: string | null;
  matter_code: string | null;
  matter_title: string | null;
  client_id: string | null;
  client_name: string | null;
  vault_id: string | null;
  vault_name: string | null;
  status: string;
  allow_client_uploads: boolean;
  allow_shared_ai_qa: boolean;
  require_portal_mfa: boolean;
  shared_item_count: number;
  comment_count: number;
  participants: SharedSpaceParticipant[];
  items: SharedSpaceItem[];
  updated_at: string;
};

export type SharedSpaceAskCitation = {
  item_id: string;
  citation_label: string;
  title: string;
  item_type: string;
  excerpt: string;
};

export type SharedSpaceAskResult = {
  space_id: string;
  question: string;
  answer: string;
  citations: SharedSpaceAskCitation[];
  isolated_to_space: boolean;
  excluded_internal_notes: boolean;
  shared_items_evaluated: number;
  generated_at: string;
};

export type GcPanelFirmRow = {
  counsel_id: string;
  firm_name: string;
  firm_city: string | null;
  panel_status: string;
  active_assignments: number;
  budget_minor: number;
  billed_minor: number;
  approved_minor: number;
  currency: string;
};

export type GcPanelDeliverableRow = {
  space_id: string;
  space_name: string;
  matter_id: string | null;
  item_id: string;
  title: string;
  item_type: string;
  shared_by_side: string;
  turnaround_due_on: string | null;
  is_overdue: boolean;
  status: string;
};

export type GcPanelDashboard = {
  company_slug: string;
  as_of_date: string;
  active_shared_spaces_count: number;
  active_shared_matters_count: number;
  outside_counsel_firms_count: number;
  pending_deliverables_count: number;
  overdue_deliverables_count: number;
  on_track_sla_pct: number;
  avg_redline_turnaround_hours: number;
  spend_summary: {
    currency: string;
    total_budget_minor: number;
    total_billed_minor: number;
    total_approved_minor: number;
    utilization_pct: number;
  };
  firms: GcPanelFirmRow[];
  pending_deliverables: GcPanelDeliverableRow[];
};

function decodeSharedSpaceComment(v: unknown): SharedSpaceComment {
  const o = asObj(v, "SharedSpaceComment");
  return {
    comment_id: reqStr(o.comment_id, "comment_id"),
    item_id: reqStr(o.item_id, "item_id"),
    clause_ref: optStr(o.clause_ref),
    stance: rawStr(o.stance, "comment"),
    proposed_redline_text: optStr(o.proposed_redline_text),
    body: rawStr(o.body),
    author_name: rawStr(o.author_name, "Participant"),
    author_side: rawStr(o.author_side, "firm"),
    created_at: rawStr(o.created_at),
  };
}

function decodeSharedSpaceItem(v: unknown): SharedSpaceItem {
  const o = asObj(v, "SharedSpaceItem");
  return {
    item_id: reqStr(o.item_id, "item_id"),
    item_type: rawStr(o.item_type, "document"),
    title: reqStr(o.title, "item title"),
    content_text: rawStr(o.content_text),
    clause_ref: optStr(o.clause_ref),
    vault_review_table_id: optStr(o.vault_review_table_id),
    shared_by_name: rawStr(o.shared_by_name, "Firm"),
    shared_by_side: rawStr(o.shared_by_side, "firm"),
    turnaround_due_on: optStr(o.turnaround_due_on),
    status: rawStr(o.status, "shared"),
    comments: asArr(o.comments, decodeSharedSpaceComment, 200),
    shared_at: rawStr(o.shared_at),
  };
}

export function decodeSharedClientSpace(v: unknown): SharedClientSpace {
  const o = asObj(v, "SharedClientSpace");
  return {
    id: reqStr(o.id, "space id"),
    name: reqStr(o.name, "space name"),
    space_slug: rawStr(o.space_slug),
    description: optStr(o.description),
    matter_id: optStr(o.matter_id),
    matter_code: optStr(o.matter_code),
    matter_title: optStr(o.matter_title),
    client_id: optStr(o.client_id),
    client_name: optStr(o.client_name),
    vault_id: optStr(o.vault_id),
    vault_name: optStr(o.vault_name),
    status: rawStr(o.status, "active"),
    allow_client_uploads: asBool(o.allow_client_uploads, true),
    allow_shared_ai_qa: asBool(o.allow_shared_ai_qa, true),
    require_portal_mfa: asBool(o.require_portal_mfa, false),
    shared_item_count: asNum(o.shared_item_count, 0),
    comment_count: asNum(o.comment_count, 0),
    participants: asArr(
      o.participants,
      (p) => {
        const po = asObj(p, "SharedSpaceParticipant");
        return {
          email: rawStr(po.email),
          full_name: rawStr(po.full_name, rawStr(po.email)),
          organization: optStr(po.organization),
          side: rawStr(po.side, "client"),
        };
      },
      100,
    ),
    items: asArr(o.items, decodeSharedSpaceItem, 200),
    updated_at: rawStr(o.updated_at),
  };
}

export function decodeSharedClientSpaceList(v: unknown): {
  spaces: SharedClientSpace[];
  total: number;
} {
  const o = asObj(v, "SharedClientSpaceList");
  const spaces = asArr(o.spaces, decodeSharedClientSpace, 200);
  return {
    spaces,
    total: asNum(o.total, spaces.length),
  };
}

export function decodeSharedSpaceAsk(v: unknown): SharedSpaceAskResult {
  const o = asObj(v, "SharedSpaceAskResponse");
  return {
    space_id: reqStr(o.space_id, "space_id"),
    question: rawStr(o.question),
    answer: rawStr(o.answer),
    citations: asArr(
      o.citations,
      (c) => {
        const co = asObj(c, "SharedSpaceCitation");
        return {
          item_id: reqStr(co.item_id, "item_id"),
          citation_label: rawStr(co.citation_label, "[1]"),
          title: rawStr(co.title),
          item_type: rawStr(co.item_type, "document"),
          excerpt: rawStr(co.excerpt),
        };
      },
      50,
    ),
    isolated_to_space: asBool(o.isolated_to_space, true),
    excluded_internal_notes: asBool(o.excluded_internal_notes, true),
    shared_items_evaluated: asNum(o.shared_items_evaluated, 0),
    generated_at: rawStr(o.generated_at),
  };
}

export function decodeGcPanelDashboard(v: unknown): GcPanelDashboard {
  const o = asObj(v, "GcPanelDashboard");
  const spend = optObj(o.spend_summary) ?? {};
  return {
    company_slug: rawStr(o.company_slug),
    as_of_date: rawStr(o.as_of_date),
    active_shared_spaces_count: asNum(o.active_shared_spaces_count, 0),
    active_shared_matters_count: asNum(o.active_shared_matters_count, 0),
    outside_counsel_firms_count: asNum(o.outside_counsel_firms_count, 0),
    pending_deliverables_count: asNum(o.pending_deliverables_count, 0),
    overdue_deliverables_count: asNum(o.overdue_deliverables_count, 0),
    on_track_sla_pct: asNum(o.on_track_sla_pct, 0),
    avg_redline_turnaround_hours: asNum(o.avg_redline_turnaround_hours, 0),
    spend_summary: {
      currency: rawStr(spend.currency, "INR"),
      total_budget_minor: asNum(spend.total_budget_minor, 0),
      total_billed_minor: asNum(spend.total_billed_minor, 0),
      total_approved_minor: asNum(spend.total_approved_minor, 0),
      utilization_pct: asNum(spend.utilization_pct, 0),
    },
    firms: asArr(
      o.firms,
      (f) => {
        const fo = asObj(f, "GcPanelFirmRow");
        return {
          counsel_id: reqStr(fo.counsel_id, "counsel_id"),
          firm_name: reqStr(fo.firm_name, "firm_name"),
          firm_city: optStr(fo.firm_city),
          panel_status: rawStr(fo.panel_status, "active"),
          active_assignments: asNum(fo.active_assignments, 0),
          budget_minor: asNum(fo.budget_minor, 0),
          billed_minor: asNum(fo.billed_minor, 0),
          approved_minor: asNum(fo.approved_minor, 0),
          currency: rawStr(fo.currency, "INR"),
        };
      },
      100,
    ),
    pending_deliverables: asArr(
      o.pending_deliverables,
      (d) => {
        const doObj = asObj(d, "GcPanelDeliverableRow");
        return {
          space_id: reqStr(doObj.space_id, "space_id"),
          space_name: rawStr(doObj.space_name),
          matter_id: optStr(doObj.matter_id),
          item_id: reqStr(doObj.item_id, "item_id"),
          title: reqStr(doObj.title, "deliverable title"),
          item_type: rawStr(doObj.item_type, "deliverable"),
          shared_by_side: rawStr(doObj.shared_by_side, "firm"),
          turnaround_due_on: optStr(doObj.turnaround_due_on),
          is_overdue: asBool(doObj.is_overdue, false),
          status: rawStr(doObj.status, "shared"),
        };
      },
      100,
    ),
  };
}

// ---------------------------------------------------------------------------
// 3. Opposing Brief Analyzer & Product Guide
// ---------------------------------------------------------------------------

export type BriefCitedAuthority = {
  citation_key: string;
  extracted_citation: string;
  party_title: string | null;
  occurrence_count: number;
  context_excerpt: string;
  resolved_in_corpus: boolean;
  authority_document_id: string | null;
  resolved_title: string | null;
  court_name: string | null;
  decision_date: string | null;
  canonical_citation: string | null;
  signal_color: string;
  signal_label: string;
  is_adverse: boolean;
  is_caution: boolean;
  adverse_count: number;
  total_incoming_citations: number;
  adverse_citing_samples: {
    citing_authority_id: string;
    citing_title: string;
    citing_citation: string | null;
    treatment_label: string;
    evidence_text: string | null;
  }[];
};

export type BriefQuoteAudit = {
  quote_index: number;
  quoted_text: string;
  attributed_citation: string;
  authority_document_id: string | null;
  resolved_authority_title: string | null;
  verification_status: string;
  verification_label: string;
  similarity_score: number | null;
  actual_corpus_passage: string | null;
  omitted_text: string | null;
  detected_qualifiers: string[];
  finding_note: string;
};

export type BriefStatuteAudit = {
  statute_id: string;
  statute_short_name: string;
  section_number: string;
  canonical_provision: string;
  occurrence_count: number;
  is_repealed_code: boolean;
  crosswalk_entries: {
    old_act: string;
    old_section: string;
    new_act: string;
    new_section: string;
    topic: string;
    change_summary: string;
  }[];
};

export type BriefCounterAuthority = {
  authority_document_id: string;
  title: string;
  court_name: string;
  citation: string | null;
  signal_color: string;
  signal_label: string;
  recommendation_kind: string;
  recommendation_label: string;
  addresses_proposition: string;
  targets_opponent_citation: string | null;
  verbatim_passage: string;
};

export type BriefAnalysisReport = {
  title: string;
  generated_at: string;
  char_count: number;
  summary: {
    citations_audited: number;
    corpus_resolved_citations: number;
    adverse_or_caution_signals: number;
    overruled_or_adverse_count: number;
    quotes_audited: number;
    exact_quote_matches: number;
    quote_discrepancies: number;
    statutes_extracted: number;
    new_code_crosswalk_matches: number;
    counter_authorities_found: number;
  };
  cited_authorities: BriefCitedAuthority[];
  quote_audits: BriefQuoteAudit[];
  statute_references: BriefStatuteAudit[];
  counter_authorities: BriefCounterAuthority[];
};

export type ProductGuideSection = {
  id: string;
  title: string;
  summary: string;
  keywords: string[];
  href: string;
};

export type ProductGuideCatalog = {
  display_version: string;
  updated_on: string;
  sections: ProductGuideSection[];
};

export type ProductGuideSearchResult = {
  status: string;
  query: string;
  results: {
    kind: "guide" | "command";
    id: string;
    title: string;
    summary: string;
    href: string;
  }[];
  permission_message: string | null;
  suggested_queries: string[];
};

export function decodeBriefAnalysisReport(v: unknown): BriefAnalysisReport {
  const o = asObj(v, "BriefAnalysisReport");
  const s = optObj(o.summary) ?? {};
  return {
    title: rawStr(o.title, "Brief Audit"),
    generated_at: rawStr(o.generated_at),
    char_count: asNum(o.char_count, 0),
    summary: {
      citations_audited: asNum(s.citations_audited, 0),
      corpus_resolved_citations: asNum(s.corpus_resolved_citations, 0),
      adverse_or_caution_signals: asNum(s.adverse_or_caution_signals, 0),
      overruled_or_adverse_count: asNum(s.overruled_or_adverse_count, 0),
      quotes_audited: asNum(s.quotes_audited, 0),
      exact_quote_matches: asNum(s.exact_quote_matches, 0),
      quote_discrepancies: asNum(s.quote_discrepancies, 0),
      statutes_extracted: asNum(s.statutes_extracted, 0),
      new_code_crosswalk_matches: asNum(s.new_code_crosswalk_matches, 0),
      counter_authorities_found: asNum(s.counter_authorities_found, 0),
    },
    cited_authorities: asArr(
      o.cited_authorities,
      (item) => {
        const a = asObj(item, "BriefCitedAuthority");
        return {
          citation_key: rawStr(a.citation_key, rawStr(a.extracted_citation)),
          extracted_citation: rawStr(a.extracted_citation),
          party_title: optStr(a.party_title),
          occurrence_count: asNum(a.occurrence_count, 1),
          context_excerpt: rawStr(a.context_excerpt),
          resolved_in_corpus: asBool(a.resolved_in_corpus),
          authority_document_id: optStr(a.authority_document_id),
          resolved_title: optStr(a.resolved_title),
          court_name: optStr(a.court_name),
          decision_date: optStr(a.decision_date),
          canonical_citation: optStr(a.canonical_citation),
          signal_color: rawStr(a.signal_color, "grey"),
          signal_label: rawStr(a.signal_label, "Not checked"),
          is_adverse: asBool(a.is_adverse),
          is_caution: asBool(a.is_caution),
          adverse_count: asNum(a.adverse_count, 0),
          total_incoming_citations: asNum(a.total_incoming_citations, 0),
          adverse_citing_samples: asArr(
            a.adverse_citing_samples,
            (sample) => {
              const so = asObj(sample, "BriefAdverseCitingSample");
              return {
                citing_authority_id: rawStr(so.citing_authority_id),
                citing_title: rawStr(so.citing_title),
                citing_citation: optStr(so.citing_citation),
                treatment_label: rawStr(so.treatment_label, rawStr(so.treatment)),
                evidence_text: optStr(so.evidence_text),
              };
            },
            10,
          ),
        };
      },
      200,
    ),
    quote_audits: asArr(
      o.quote_audits,
      (item) => {
        const q = asObj(item, "BriefQuoteAudit");
        return {
          quote_index: asNum(q.quote_index, 0),
          quoted_text: rawStr(q.quoted_text),
          attributed_citation: rawStr(q.attributed_citation),
          authority_document_id: optStr(q.authority_document_id),
          resolved_authority_title: optStr(q.resolved_authority_title),
          verification_status: rawStr(
            q.verification_status,
            "source_not_in_corpus",
          ),
          verification_label: rawStr(q.verification_label, "Unverified"),
          similarity_score: optNum(q.similarity_score),
          actual_corpus_passage: optStr(q.actual_corpus_passage),
          omitted_text: optStr(q.omitted_text),
          detected_qualifiers: asStrArr(q.detected_qualifiers, 20),
          finding_note: rawStr(q.finding_note),
        };
      },
      100,
    ),
    statute_references: asArr(
      o.statute_references,
      (item) => {
        const st = asObj(item, "BriefStatuteAudit");
        return {
          statute_id: rawStr(st.statute_id),
          statute_short_name: rawStr(st.statute_short_name),
          section_number: rawStr(st.section_number),
          canonical_provision: rawStr(st.canonical_provision),
          occurrence_count: asNum(st.occurrence_count, 1),
          is_repealed_code: asBool(st.is_repealed_code),
          crosswalk_entries: asArr(
            st.crosswalk_entries,
            (cw) => {
              const cwo = asObj(cw, "StatuteCrosswalkEntry");
              return {
                old_act: rawStr(cwo.old_act, rawStr(cwo.source_act)),
                old_section: rawStr(cwo.old_section, rawStr(cwo.source_section)),
                new_act: rawStr(cwo.new_act, rawStr(cwo.target_act)),
                new_section: rawStr(cwo.new_section, rawStr(cwo.target_section)),
                topic: rawStr(cwo.topic, rawStr(cwo.heading)),
                change_summary: rawStr(cwo.change_summary, rawStr(cwo.notes)),
              };
            },
            20,
          ),
        };
      },
      100,
    ),
    counter_authorities: asArr(
      o.counter_authorities,
      (item) => {
        const ca = asObj(item, "BriefCounterAuthority");
        return {
          authority_document_id: reqStr(
            ca.authority_document_id,
            "authority_document_id",
          ),
          title: reqStr(ca.title, "counter authority title"),
          court_name: rawStr(ca.court_name),
          citation: optStr(ca.citation),
          signal_color: rawStr(ca.signal_color, "grey"),
          signal_label: rawStr(ca.signal_label, "Not checked"),
          recommendation_kind: rawStr(ca.recommendation_kind),
          recommendation_label: rawStr(ca.recommendation_label),
          addresses_proposition: rawStr(ca.addresses_proposition),
          targets_opponent_citation: optStr(ca.targets_opponent_citation),
          verbatim_passage: rawStr(ca.verbatim_passage),
        };
      },
      100,
    ),
  };
}

export function decodeProductGuideCatalog(v: unknown): ProductGuideCatalog {
  const o = asObj(v, "ProductGuideCatalog");
  return {
    display_version: rawStr(o.display_version, rawStr(o.content_version)),
    updated_on: rawStr(o.updated_on),
    sections: asArr(
      o.sections,
      (item) => {
        const s = asObj(item, "ProductGuideSection");
        return {
          id: reqStr(s.id, "section id"),
          title: reqStr(s.title, "section title"),
          summary: rawStr(s.summary),
          keywords: asStrArr(s.keywords, 20),
          href: rawStr(s.href),
        };
      },
      100,
    ),
  };
}

export function decodeProductGuideSearch(v: unknown): ProductGuideSearchResult {
  const o = asObj(v, "ProductGuideSearchResponse");
  const perm = optObj(o.permission);
  return {
    status: rawStr(o.status, "no_match"),
    query: rawStr(o.query),
    results: asArr(
      o.results,
      (item) => {
        const r = asObj(item, "ProductGuideSearchItem");
        return {
          kind: rawStr(r.kind) === "command" ? "command" : "guide",
          id: reqStr(r.id, "result id"),
          title: reqStr(r.title, "result title"),
          summary: rawStr(r.summary),
          href: rawStr(r.href),
        };
      },
      30,
    ),
    permission_message: perm ? optStr(perm.message) : null,
    suggested_queries: asStrArr(o.suggested_queries, 10),
  };
}

// ---------------------------------------------------------------------------
// 4. Tier-1 Mobile Admin & Governance Hub
// ---------------------------------------------------------------------------

export type AssignableEmployeeRole =
  | "admin"
  | "partner"
  | "member"
  | "paralegal"
  | "viewer";

export type EmployeeEmploymentStatus =
  | "invited"
  | "active"
  | "inactive"
  | "offboarding";

export type TeamKind = "team" | "department" | "practice_area";

export type TeamAccessLevel = "view" | "edit" | "manage";

export type AdminEmployeeTeamBadge = {
  team_id: string;
  team_name: string;
  team_slug: string;
  is_lead: boolean;
  is_active: boolean;
};

export type AdminEmployeeRecord = {
  company_id: string;
  membership_id: string;
  user_id: string;
  email: string;
  full_name: string;
  role: string;
  custom_role_id: string | null;
  custom_role_name: string | null;
  membership_active: boolean;
  user_active: boolean;
  mobile: string | null;
  designation: string | null;
  department: string | null;
  employee_code: string | null;
  manager_membership_id: string | null;
  manager_name: string | null;
  joined_on: string | null;
  employment_status: string;
  last_login_at: string | null;
  setup_sent_at: string | null;
  setup_completed_at: string | null;
  password_reset_sent_at: string | null;
  force_password_change: boolean;
  created_at: string | null;
  updated_at: string | null;
  teams: AdminEmployeeTeamBadge[];
};

export type UpdateEmployeePayload = {
  full_name?: string;
  role?: AssignableEmployeeRole;
  employment_status?: EmployeeEmploymentStatus;
  mobile?: string | null;
  designation?: string | null;
  department?: string | null;
  employee_code?: string | null;
  manager_membership_id?: string | null;
  joined_on?: string | null;
  /**
   * RBAC context: role and employment_status are ONLY serialized when
   * actorRole === "owner" AND targetRole !== "owner".
   */
  actorRole?: string | null;
  targetRole?: string | null;
  /** Optional snapshot of current employee record to omit unchanged fields. */
  current?: Partial<AdminEmployeeRecord> | null;
};

export type AdminEmployeeAuditEvent = {
  id: string;
  action: string;
  actor_membership_id: string | null;
  actor_label: string | null;
  target_type: string;
  target_id: string | null;
  result: string;
  metadata: Record<string, unknown>;
  created_at: string;
};

export type AdminEmployeeAuditResponse = {
  employee: AdminEmployeeRecord;
  events: AdminEmployeeAuditEvent[];
};

export type AdminEmployeeMatterAccessSource = {
  source_type: string;
  team_id: string | null;
  team_name: string | null;
  access_level: string;
};

export type AdminEmployeeMatterAccessRow = {
  matter_id: string;
  matter_code: string;
  matter_title: string;
  restricted_access: boolean;
  has_grant: boolean;
  grant_id: string | null;
  is_assignee: boolean;
  is_walled: boolean;
  direct_access_level: string | null;
  effective_access_level: string | null;
  team_sources: AdminEmployeeMatterAccessSource[];
  has_effective_access: boolean;
};

export type AdminEmployeeMatterAccessResponse = {
  membership_id: string;
  teams: AdminEmployeeTeamBadge[];
  matters: AdminEmployeeMatterAccessRow[];
};

export type AdminEmployeeOffboardingObject = {
  object_type: string;
  id: string;
  label: string;
  relation: string;
  supported: boolean;
  matter_id: string | null;
};

export type AdminEmployeeOffboardingPreview = {
  employee: AdminEmployeeRecord;
  reassign_to: AdminEmployeeRecord | null;
  supported_objects: AdminEmployeeOffboardingObject[];
  unsupported_objects: AdminEmployeeOffboardingObject[];
  supported_counts: Record<string, number>;
  unsupported_counts: Record<string, number>;
  blockers: string[];
  can_commit: boolean;
};

export type AdminEmployeeOffboardingCommit = {
  employee: AdminEmployeeRecord;
  reassigned_to: AdminEmployeeRecord;
  preview: AdminEmployeeOffboardingPreview;
  deactivated: boolean;
  sessions_revoked: boolean;
};

export type AdminEmployeeOffboardingRequestPayload = {
  reassign_to_membership_id?: string | null;
  deactivate?: boolean;
  revoke_sessions?: boolean;
  notify?: boolean;
  notes?: string | null;
};

export type AdminTeamMemberRecord = {
  id: string;
  team_id: string;
  membership_id: string;
  member_name: string;
  member_email: string;
  is_lead: boolean;
  created_at: string | null;
};

export type AdminTeamRecord = {
  id: string;
  company_id: string;
  name: string;
  slug: string;
  description: string | null;
  kind: string;
  department: string | null;
  practice_area: string | null;
  is_active: boolean;
  member_count: number;
  leader_membership_id: string | null;
  leader_name: string | null;
  leader_email: string | null;
  assigned_matter_count: number;
  can_manage_team: boolean;
  can_manage_members: boolean;
  is_current_user_lead: boolean;
  is_current_user_member: boolean;
  created_at: string | null;
  updated_at: string | null;
  members: AdminTeamMemberRecord[];
};

export type AdminTeamEligibleMember = {
  membership_id: string;
  full_name: string;
  email: string;
  department: string | null;
  designation: string | null;
  is_already_member: boolean;
};

export type AdminTeamEligibleMembersResponse = {
  team_id: string;
  members: AdminTeamEligibleMember[];
};

export type AdminTeamAssignedMatter = {
  matter_id: string;
  matter_code: string;
  matter_title: string;
  client_name: string | null;
  case_number: string | null;
  status: string;
  access_level: TeamAccessLevel;
  assignment_source: string;
  grant_id: string | null;
  granted_at: string | null;
};

export type AdminTeamAssignableMatter = {
  matter_id: string;
  matter_code: string;
  matter_title: string;
  client_name: string | null;
  case_number: string | null;
  status: string;
  current_access_level: TeamAccessLevel | null;
};

export type AdminTeamAssignableMattersResponse = {
  team_id: string;
  matters: AdminTeamAssignableMatter[];
};

export type AdminTeamActivityRecord = {
  id: string;
  action: string;
  actor_membership_id: string | null;
  actor_name: string | null;
  target_type: string;
  target_id: string | null;
  matter_id: string | null;
  matter_code: string | null;
  matter_title: string | null;
  summary: string;
  previous_value: string | null;
  new_value: string | null;
  created_at: string;
};

export type AdminTeamPermissionSummary = {
  team_scoping_enabled: boolean;
  viewer_role: string;
  can_edit_team: boolean;
  can_delete_team: boolean;
  can_appoint_leader: boolean;
  can_manage_members: boolean;
  can_assign_matters: boolean;
  can_toggle_scoping: boolean;
  access_level_counts: Record<string, number>;
  primary_scoped_matter_count: number;
  rules: string[];
};

export type AdminTeamDetail = {
  team: AdminTeamRecord;
  assigned_matters: AdminTeamAssignedMatter[];
  permissions: AdminTeamPermissionSummary;
  activity: AdminTeamActivityRecord[];
};

export type AdminTeamDeletionImpact = {
  team_id: string;
  team_name: string;
  member_count: number;
  team_scoping_enabled: boolean;
  scoped_matter_count: number;
  live_ethical_wall_count: number;
  live_access_grant_count: number;
  shared_ip_queue_count: number;
  shared_ip_view_count: number;
  can_delete: boolean;
  blocked_by: string[];
};

export type AdminTeamReassignMattersResult = {
  source_team_id: string;
  target_team_id: string | null;
  reassigned_primary_matter_count: number;
  migrated_grant_count: number;
};

export type AdminTeamBulkAssignMattersResult = {
  team_id: string;
  access_level: TeamAccessLevel;
  assigned_count: number;
  updated_count: number;
  matter_ids: string[];
  assigned_matters: AdminTeamAssignedMatter[];
};

export type AdminEthicalWallRecord = {
  id: string;
  matter_id: string;
  matter_code: string;
  matter_title: string;
  excluded_full_name: string;
  excluded_email: string;
  excluded_role: string;
  enforced: boolean;
  reason: string | null;
  created_by_full_name: string | null;
  created_at: string;
};

export type OwnerProofWallPolicy = {
  id: string;
  ethical_wall_id: string;
  matter_code: string | null;
  excluded_email: string | null;
  primary_custodian_name: string | null;
  secondary_custodian_name: string | null;
  enforce_on_owners: boolean;
  approval_status: string;
  second_approved_at: string | null;
};

export type LegalHoldRecord = {
  id: string;
  title: string;
  authority_reference: string;
  status: string;
  scope: string;
  data_class_ids: string[];
  updated_at: string;
  activated_at: string | null;
  released_at: string | null;
};

export type AccessReviewCampaign = {
  id: string;
  title: string;
  reason: string;
  trigger: string;
  status: string;
  version: number;
  created_at: string;
  finalized_at: string | null;
  target_type: string;
  target_title: string;
  grants: {
    id: string;
    subject_type: string;
    subject_label: string;
    reason: string | null;
  }[];
  decisions: {
    grant_id: string;
    decision: string;
    reason: string;
    created_at: string;
  }[];
};

export type StorageGovernanceSummary = {
  used_bytes: number;
  quota_bytes: number | null;
  remaining_bytes: number | null;
  state: string;
  warning_threshold_percent: number;
  usage_by_matter: {
    matter_id: string;
    matter_code: string;
    matter_title: string;
    used_bytes: number;
    attachment_count: number;
  }[];
};

export type AiTokenGovernanceSummary = {
  firm_used_tokens: number;
  firm_quota_tokens: number | null;
  firm_remaining_tokens: number | null;
  firm_state: string;
  warning_threshold_percent: number;
  top_users: {
    actor_membership_id: string;
    user_label: string;
    used_tokens: number;
    run_count: number;
    state: string;
  }[];
  usage_by_purpose_model: {
    purpose: string;
    provider: string;
    model: string;
    used_tokens: number;
    run_count: number;
  }[];
};

export type TenantAiPolicyRecord = {
  predictive_bench_strategy_enabled: boolean;
  workspace_assistant_enabled: boolean;
  assistant_retention_days: number;
  max_tokens_per_session: number;
  training_opt_in: boolean;
  zero_data_retention_required: boolean;
  policy_version: number;
};

function decodeCountRecord(v: unknown): Record<string, number> {
  const o = optObj(v);
  if (!o) return {};
  const out: Record<string, number> = {};
  for (const [k, val] of Object.entries(o)) {
    if (typeof val === "number" && Number.isFinite(val)) {
      out[k] = val;
    }
  }
  return out;
}

function normalizeTeamAccessLevel(v: unknown): TeamAccessLevel {
  const raw = rawStr(v, "view");
  if (raw === "edit" || raw === "manage") return raw;
  return "view";
}

function normalizeOptionalTeamAccessLevel(v: unknown): TeamAccessLevel | null {
  const s = optStr(v);
  if (!s) return null;
  return normalizeTeamAccessLevel(s);
}

function decodeEmployeeTeamBadge(item: unknown): AdminEmployeeTeamBadge {
  const tb = asObj(item, "EmployeeTeamBadgeRecord");
  return {
    team_id: reqStr(tb.team_id, "team_id"),
    team_name: reqStr(tb.team_name, "team_name"),
    team_slug: rawStr(tb.team_slug),
    is_lead: asBool(tb.is_lead, false),
    is_active: asBool(tb.is_active, true),
  };
}

export function decodeAdminEmployee(item: unknown): AdminEmployeeRecord {
  const e = asObj(item, "EmployeeRecord");
  return {
    company_id: rawStr(e.company_id),
    membership_id: reqStr(e.membership_id, "membership_id"),
    user_id: reqStr(e.user_id, "user_id"),
    email: reqStr(e.email, "email"),
    full_name: reqStr(e.full_name, "full_name"),
    role: rawStr(e.role, "member"),
    custom_role_id: optStr(e.custom_role_id),
    custom_role_name: optStr(e.custom_role_name),
    membership_active: asBool(e.membership_active, true),
    user_active: asBool(e.user_active, true),
    mobile: optStr(e.mobile),
    designation: optStr(e.designation),
    department: optStr(e.department),
    employee_code: optStr(e.employee_code),
    manager_membership_id: optStr(e.manager_membership_id),
    manager_name: optStr(e.manager_name),
    joined_on: optStr(e.joined_on),
    employment_status: rawStr(e.employment_status, "active"),
    last_login_at: optStr(e.last_login_at),
    setup_sent_at: optStr(e.setup_sent_at),
    setup_completed_at: optStr(e.setup_completed_at),
    password_reset_sent_at: optStr(e.password_reset_sent_at),
    force_password_change: asBool(e.force_password_change, false),
    created_at: optStr(e.created_at),
    updated_at: optStr(e.updated_at),
    teams: asArr(e.teams, decodeEmployeeTeamBadge, 100),
  };
}

export function decodeAdminEmployees(v: unknown): AdminEmployeeRecord[] {
  const o = asObj(v, "EmployeeListResponse");
  return asArr(o.employees, decodeAdminEmployee, 300);
}

function cleanNullableInput(v: string | null | undefined): string | null {
  if (v === null || v === undefined) return null;
  const trimmed = v.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Builds the PATCH /api/companies/current/employees/{id} request body with strict RBAC:
 * - NEVER emits `role` or `employment_status` unless `actorRole === "owner"` AND
 *   `targetRole !== "owner"`.
 * - Omits unchanged fields when `current` is supplied so Firm Admins editing profile
 *   fields never hit 403 or trigger spurious audit diffs.
 */
export function buildEmployeeUpdateBody(
  payload: UpdateEmployeePayload,
): Record<string, unknown> {
  const body: Record<string, unknown> = {};
  const current = payload.current ?? null;
  const targetRole = payload.targetRole ?? current?.role ?? null;
  const canChangeRoleOrStatus =
    payload.actorRole === "owner" && targetRole !== "owner";

  if (payload.full_name !== undefined) {
    const trimmed = payload.full_name.trim();
    if (trimmed && (!current || trimmed !== current.full_name)) {
      body.full_name = trimmed;
    }
  }

  const nullableProfileFields: Array<
    | "mobile"
    | "designation"
    | "department"
    | "employee_code"
    | "manager_membership_id"
    | "joined_on"
  > = [
    "mobile",
    "designation",
    "department",
    "employee_code",
    "manager_membership_id",
    "joined_on",
  ];

  for (const key of nullableProfileFields) {
    if (payload[key] !== undefined) {
      const next = cleanNullableInput(payload[key]);
      const prev = current ? cleanNullableInput(current[key] ?? null) : undefined;
      if (!current || next !== prev) {
        body[key] = next;
      }
    }
  }

  if (canChangeRoleOrStatus) {
    if (payload.role !== undefined && (!current || payload.role !== current.role)) {
      body.role = payload.role;
    }
    if (
      payload.employment_status !== undefined &&
      (!current || payload.employment_status !== current.employment_status)
    ) {
      body.employment_status = payload.employment_status;
    }
  }

  return body;
}

export function decodeAdminEmployeeAudit(
  v: unknown,
): AdminEmployeeAuditResponse {
  const o = asObj(v, "EmployeeAuditResponse");
  return {
    employee: decodeAdminEmployee(o.employee),
    events: asArr(
      o.events,
      (item) => {
        const ev = asObj(item, "EmployeeAuditEventRecord");
        return {
          id: reqStr(ev.id, "audit event id"),
          action: rawStr(ev.action, "updated"),
          actor_membership_id: optStr(ev.actor_membership_id),
          actor_label: optStr(ev.actor_label),
          target_type: rawStr(ev.target_type, "employee"),
          target_id: optStr(ev.target_id),
          result: rawStr(ev.result, "success"),
          metadata: optObj(ev.metadata) ?? {},
          created_at: rawStr(ev.created_at),
        };
      },
      200,
    ),
  };
}

export function decodeAdminEmployeeMatterAccess(
  v: unknown,
): AdminEmployeeMatterAccessResponse {
  const o = asObj(v, "EmployeeMatterAccessResponse");
  return {
    membership_id: reqStr(o.membership_id, "membership_id"),
    teams: asArr(o.teams, decodeEmployeeTeamBadge, 100),
    matters: asArr(
      o.matters,
      (item) => {
        const m = asObj(item, "EmployeeMatterAccessRow");
        return {
          matter_id: reqStr(m.matter_id, "matter_id"),
          matter_code: rawStr(m.matter_code),
          matter_title: rawStr(m.matter_title),
          restricted_access: asBool(m.restricted_access, false),
          has_grant: asBool(m.has_grant, false),
          grant_id: optStr(m.grant_id),
          is_assignee: asBool(m.is_assignee, false),
          is_walled: asBool(m.is_walled, false),
          direct_access_level: optStr(m.direct_access_level),
          effective_access_level: optStr(m.effective_access_level),
          team_sources: asArr(
            m.team_sources,
            (src) => {
              const s = asObj(src, "EmployeeMatterAccessSource");
              return {
                source_type: rawStr(s.source_type, "team"),
                team_id: optStr(s.team_id),
                team_name: optStr(s.team_name),
                access_level: rawStr(s.access_level, "view"),
              };
            },
            50,
          ),
          has_effective_access: asBool(m.has_effective_access, false),
        };
      },
      500,
    ),
  };
}

function decodeOffboardingObject(
  item: unknown,
): AdminEmployeeOffboardingObject {
  const o = asObj(item, "EmployeeOffboardingObject");
  return {
    object_type: rawStr(o.object_type, "record"),
    id: reqStr(o.id, "offboarding object id"),
    label: rawStr(o.label),
    relation: rawStr(o.relation),
    supported: asBool(o.supported, true),
    matter_id: optStr(o.matter_id),
  };
}

export function decodeAdminEmployeeOffboardingPreview(
  v: unknown,
): AdminEmployeeOffboardingPreview {
  const o = asObj(v, "EmployeeOffboardingPreviewResponse");
  return {
    employee: decodeAdminEmployee(o.employee),
    reassign_to: o.reassign_to ? decodeAdminEmployee(o.reassign_to) : null,
    supported_objects: asArr(o.supported_objects, decodeOffboardingObject, 500),
    unsupported_objects: asArr(
      o.unsupported_objects,
      decodeOffboardingObject,
      500,
    ),
    supported_counts: decodeCountRecord(o.supported_counts),
    unsupported_counts: decodeCountRecord(o.unsupported_counts),
    blockers: asStrArr(o.blockers, 100),
    can_commit: asBool(o.can_commit, false),
  };
}

export function decodeAdminEmployeeOffboardingCommit(
  v: unknown,
): AdminEmployeeOffboardingCommit {
  const o = asObj(v, "EmployeeOffboardingCommitResponse");
  return {
    employee: decodeAdminEmployee(o.employee),
    reassigned_to: decodeAdminEmployee(o.reassigned_to),
    preview: decodeAdminEmployeeOffboardingPreview(o.preview),
    deactivated: asBool(o.deactivated, true),
    sessions_revoked: asBool(o.sessions_revoked, true),
  };
}

export function decodeAdminTeam(v: unknown): AdminTeamRecord {
  const t = asObj(v, "TeamRecord");
  const teamId = reqStr(t.id, "team id");
  return {
    id: teamId,
    company_id: rawStr(t.company_id),
    name: reqStr(t.name, "team name"),
    slug: rawStr(t.slug),
    description: optStr(t.description),
    kind: rawStr(t.kind, "team"),
    department: optStr(t.department),
    practice_area: optStr(t.practice_area),
    is_active: asBool(t.is_active, true),
    member_count: asNum(t.member_count, 0),
    leader_membership_id: optStr(t.leader_membership_id),
    leader_name: optStr(t.leader_name),
    leader_email: optStr(t.leader_email),
    assigned_matter_count: asNum(t.assigned_matter_count, 0),
    can_manage_team: asBool(t.can_manage_team, false),
    can_manage_members: asBool(t.can_manage_members, false),
    is_current_user_lead: asBool(t.is_current_user_lead, false),
    is_current_user_member: asBool(t.is_current_user_member, false),
    created_at: optStr(t.created_at),
    updated_at: optStr(t.updated_at),
    members: asArr(
      t.members,
      (m) => {
        const mo = asObj(m, "TeamMembershipRecord");
        return {
          id: reqStr(mo.id, "team_membership_id"),
          team_id: rawStr(mo.team_id, teamId),
          membership_id: reqStr(mo.membership_id, "membership_id"),
          member_name: rawStr(mo.member_name),
          member_email: rawStr(mo.member_email),
          is_lead: asBool(mo.is_lead, false),
          created_at: optStr(mo.created_at),
        };
      },
      200,
    ),
  };
}

export function decodeAdminTeamList(v: unknown): {
  teams: AdminTeamRecord[];
  team_scoping_enabled: boolean;
} {
  const o = asObj(v, "TeamListResponse");
  return {
    teams: asArr(o.teams, decodeAdminTeam, 200),
    team_scoping_enabled: asBool(o.team_scoping_enabled, false),
  };
}

export function decodeAdminTeamAssignedMatter(
  item: unknown,
): AdminTeamAssignedMatter {
  const m = asObj(item, "TeamAssignedMatterRecord");
  return {
    matter_id: reqStr(m.matter_id, "matter_id"),
    matter_code: rawStr(m.matter_code),
    matter_title: rawStr(m.matter_title),
    client_name: optStr(m.client_name),
    case_number: optStr(m.case_number),
    status: rawStr(m.status, "active"),
    access_level: normalizeTeamAccessLevel(m.access_level),
    assignment_source: rawStr(m.assignment_source, "team_grant"),
    grant_id: optStr(m.grant_id),
    granted_at: optStr(m.granted_at),
  };
}

export function decodeAdminTeamDetail(v: unknown): AdminTeamDetail {
  const o = asObj(v, "TeamDetailResponse");
  const perm = optObj(o.permissions) ?? {};
  return {
    team: decodeAdminTeam(o.team),
    assigned_matters: asArr(
      o.assigned_matters,
      decodeAdminTeamAssignedMatter,
      300,
    ),
    permissions: {
      team_scoping_enabled: asBool(perm.team_scoping_enabled, false),
      viewer_role: rawStr(perm.viewer_role, "viewer"),
      can_edit_team: asBool(perm.can_edit_team, false),
      can_delete_team: asBool(perm.can_delete_team, false),
      can_appoint_leader: asBool(perm.can_appoint_leader, false),
      can_manage_members: asBool(perm.can_manage_members, false),
      can_assign_matters: asBool(perm.can_assign_matters, false),
      can_toggle_scoping: asBool(perm.can_toggle_scoping, false),
      access_level_counts: decodeCountRecord(perm.access_level_counts),
      primary_scoped_matter_count: asNum(perm.primary_scoped_matter_count, 0),
      rules: asStrArr(perm.rules, 50),
    },
    activity: asArr(
      o.activity,
      (item) => {
        const a = asObj(item, "TeamActivityRecord");
        return {
          id: reqStr(a.id, "team activity id"),
          action: rawStr(a.action, "updated"),
          actor_membership_id: optStr(a.actor_membership_id),
          actor_name: optStr(a.actor_name),
          target_type: rawStr(a.target_type, "team"),
          target_id: optStr(a.target_id),
          matter_id: optStr(a.matter_id),
          matter_code: optStr(a.matter_code),
          matter_title: optStr(a.matter_title),
          summary: rawStr(a.summary),
          previous_value: optStr(a.previous_value),
          new_value: optStr(a.new_value),
          created_at: rawStr(a.created_at),
        };
      },
      200,
    ),
  };
}

export function decodeAdminTeamEligibleMembers(
  v: unknown,
): AdminTeamEligibleMembersResponse {
  const o = asObj(v, "TeamEligibleMembersResponse");
  return {
    team_id: reqStr(o.team_id, "team_id"),
    members: asArr(
      o.members,
      (item) => {
        const m = asObj(item, "TeamEligibleMemberRecord");
        return {
          membership_id: reqStr(m.membership_id, "membership_id"),
          full_name: rawStr(m.full_name),
          email: rawStr(m.email),
          department: optStr(m.department),
          designation: optStr(m.designation),
          is_already_member: asBool(m.is_already_member, false),
        };
      },
      300,
    ),
  };
}

export function decodeAdminTeamAssignableMatters(
  v: unknown,
): AdminTeamAssignableMattersResponse {
  const o = asObj(v, "TeamAssignableMattersResponse");
  return {
    team_id: reqStr(o.team_id, "team_id"),
    matters: asArr(
      o.matters,
      (item) => {
        const m = asObj(item, "TeamAssignableMatterRecord");
        return {
          matter_id: reqStr(m.matter_id, "matter_id"),
          matter_code: rawStr(m.matter_code),
          matter_title: rawStr(m.matter_title),
          client_name: optStr(m.client_name),
          case_number: optStr(m.case_number),
          status: rawStr(m.status, "active"),
          current_access_level: normalizeOptionalTeamAccessLevel(
            m.current_access_level,
          ),
        };
      },
      300,
    ),
  };
}

export function decodeAdminTeamDeletionImpact(
  v: unknown,
): AdminTeamDeletionImpact {
  const o = asObj(v, "TeamDeletionImpact");
  return {
    team_id: reqStr(o.team_id, "team_id"),
    team_name: rawStr(o.team_name),
    member_count: asNum(o.member_count, 0),
    team_scoping_enabled: asBool(o.team_scoping_enabled, false),
    scoped_matter_count: asNum(o.scoped_matter_count, 0),
    live_ethical_wall_count: asNum(o.live_ethical_wall_count, 0),
    live_access_grant_count: asNum(o.live_access_grant_count, 0),
    shared_ip_queue_count: asNum(o.shared_ip_queue_count, 0),
    shared_ip_view_count: asNum(o.shared_ip_view_count, 0),
    can_delete: asBool(o.can_delete, false),
    blocked_by: asStrArr(o.blocked_by, 20),
  };
}

export function decodeAdminTeamReassignMatters(
  v: unknown,
): AdminTeamReassignMattersResult {
  const o = asObj(v, "TeamReassignMattersResponse");
  return {
    source_team_id: reqStr(o.source_team_id, "source_team_id"),
    target_team_id: optStr(o.target_team_id),
    reassigned_primary_matter_count: asNum(
      o.reassigned_primary_matter_count,
      0,
    ),
    migrated_grant_count: asNum(o.migrated_grant_count, 0),
  };
}

export function decodeAdminTeamBulkAssignMatters(
  v: unknown,
): AdminTeamBulkAssignMattersResult {
  const o = asObj(v, "TeamBulkAssignMattersResponse");
  return {
    team_id: reqStr(o.team_id, "team_id"),
    access_level: normalizeTeamAccessLevel(o.access_level),
    assigned_count: asNum(o.assigned_count, 0),
    updated_count: asNum(o.updated_count, 0),
    matter_ids: asStrArr(o.matter_ids, 300),
    assigned_matters: asArr(
      o.assigned_matters,
      decodeAdminTeamAssignedMatter,
      300,
    ),
  };
}

export function decodeAdminEthicalWalls(v: unknown): {
  walls: AdminEthicalWallRecord[];
  truncated: boolean;
} {
  const o = asObj(v, "MatterEthicalWallDirectoryResponse");
  return {
    walls: asArr(
      o.walls,
      (w) => {
        const wo = asObj(w, "MatterEthicalWallDirectoryRecord");
        return {
          id: reqStr(wo.id, "wall id"),
          matter_id: reqStr(wo.matter_id, "matter_id"),
          matter_code: rawStr(wo.matter_code),
          matter_title: rawStr(wo.matter_title),
          excluded_full_name: rawStr(wo.excluded_full_name),
          excluded_email: rawStr(wo.excluded_email),
          excluded_role: rawStr(wo.excluded_role),
          enforced: asBool(wo.enforced, true),
          reason: optStr(wo.reason),
          created_by_full_name: optStr(wo.created_by_full_name),
          created_at: rawStr(wo.created_at),
        };
      },
      500,
    ),
    truncated: asBool(o.truncated, false),
  };
}

export function decodeOwnerProofWallPolicy(v: unknown): OwnerProofWallPolicy {
  const o = asObj(v, "OwnerProofWallPolicyRecord");
  return {
    id: reqStr(o.id, "policy id"),
    ethical_wall_id: reqStr(o.ethical_wall_id, "ethical_wall_id"),
    matter_code: optStr(o.matter_code),
    excluded_email: optStr(o.excluded_email),
    primary_custodian_name: optStr(o.primary_custodian_name),
    secondary_custodian_name: optStr(o.secondary_custodian_name),
    enforce_on_owners: asBool(o.enforce_on_owners, true),
    approval_status: rawStr(o.approval_status, "pending"),
    second_approved_at: optStr(o.second_approved_at),
  };
}

export function decodeOwnerProofWallPolicies(
  v: unknown,
): OwnerProofWallPolicy[] {
  const o = asObj(v, "OwnerProofWallPolicyListResponse");
  return asArr(o.policies, decodeOwnerProofWallPolicy, 200);
}

export function decodeLegalHold(v: unknown): LegalHoldRecord {
  const o = asObj(v, "HoldRecord");
  return {
    id: reqStr(o.id, "hold id"),
    title: reqStr(o.title, "hold title"),
    authority_reference: rawStr(o.authority_reference),
    status: rawStr(o.status, "draft"),
    scope: rawStr(o.scope, "company"),
    data_class_ids: asStrArr(o.data_class_ids, 100),
    updated_at: reqStr(o.updated_at, "updated_at"),
    activated_at: optStr(o.activated_at),
    released_at: optStr(o.released_at),
  };
}

export function decodeLegalHoldList(v: unknown): {
  holds: LegalHoldRecord[];
  has_more: boolean;
} {
  const o = asObj(v, "HoldListResponse");
  return {
    holds: asArr(o.holds, decodeLegalHold, 100),
    has_more: asBool(o.has_more, false),
  };
}

export function decodeAccessReviewCampaign(v: unknown): AccessReviewCampaign {
  const o = asObj(v, "CampaignRecord");
  const snap = optObj(o.snapshot) ?? {};
  return {
    id: reqStr(o.id, "campaign id"),
    title: reqStr(o.title, "campaign title"),
    reason: rawStr(o.reason),
    trigger: rawStr(o.trigger, "periodic"),
    status: rawStr(o.status, "open"),
    version: asNum(o.version, 1),
    created_at: rawStr(o.created_at),
    finalized_at: optStr(o.finalized_at),
    target_type: rawStr(snap.target_type, "matter"),
    target_title: rawStr(snap.target_title, rawStr(o.title)),
    grants: asArr(
      snap.grants,
      (g) => {
        const go = asObj(g, "GrantSnapshot");
        return {
          id: reqStr(go.id, "grant id"),
          subject_type: rawStr(go.subject_type, "membership"),
          subject_label: rawStr(go.subject_label),
          reason: optStr(go.reason),
        };
      },
      200,
    ),
    decisions: asArr(
      o.decisions,
      (d) => {
        const doObj = asObj(d, "DecisionRecord");
        return {
          grant_id: reqStr(doObj.grant_id, "grant_id"),
          decision: rawStr(doObj.decision, "keep"),
          reason: rawStr(doObj.reason),
          created_at: rawStr(doObj.created_at),
        };
      },
      200,
    ),
  };
}

export function decodeAccessReviewPage(v: unknown): AccessReviewCampaign[] {
  const o = asObj(v, "CampaignPage");
  return asArr(o.campaigns, decodeAccessReviewCampaign, 100);
}

export function decodeStorageGovernance(v: unknown): StorageGovernanceSummary {
  const o = asObj(v, "FirmStorageUsageSummary");
  return {
    used_bytes: asNum(o.used_bytes, 0),
    quota_bytes: optNum(o.quota_bytes),
    remaining_bytes: optNum(o.remaining_bytes),
    state: rawStr(o.state, "ok"),
    warning_threshold_percent: asNum(o.warning_threshold_percent, 80),
    usage_by_matter: asArr(
      o.usage_by_matter,
      (m) => {
        const mo = asObj(m, "StorageMatterUsage");
        return {
          matter_id: reqStr(mo.matter_id, "matter_id"),
          matter_code: rawStr(mo.matter_code),
          matter_title: rawStr(mo.matter_title),
          used_bytes: asNum(mo.used_bytes, 0),
          attachment_count: asNum(mo.attachment_count, 0),
        };
      },
      50,
    ),
  };
}

export function decodeAiTokenGovernance(v: unknown): AiTokenGovernanceSummary {
  const o = asObj(v, "AITokenGovernanceSummary");
  return {
    firm_used_tokens: asNum(o.firm_used_tokens, 0),
    firm_quota_tokens: optNum(o.firm_quota_tokens),
    firm_remaining_tokens: optNum(o.firm_remaining_tokens),
    firm_state: rawStr(o.firm_state, "ok"),
    warning_threshold_percent: asNum(o.warning_threshold_percent, 80),
    top_users: asArr(
      o.top_users,
      (u) => {
        const uo = asObj(u, "AITokenUserUsage");
        return {
          actor_membership_id: rawStr(uo.actor_membership_id),
          user_label: rawStr(uo.user_label, "Member"),
          used_tokens: asNum(uo.used_tokens, 0),
          run_count: asNum(uo.run_count, 0),
          state: rawStr(uo.state, "ok"),
        };
      },
      30,
    ),
    usage_by_purpose_model: asArr(
      o.usage_by_purpose_model,
      (p) => {
        const po = asObj(p, "AITokenPurposeModelUsage");
        return {
          purpose: rawStr(po.purpose),
          provider: rawStr(po.provider),
          model: rawStr(po.model),
          used_tokens: asNum(po.used_tokens, 0),
          run_count: asNum(po.run_count, 0),
        };
      },
      30,
    ),
  };
}

export function decodeTenantAiPolicy(v: unknown): TenantAiPolicyRecord {
  const o = asObj(v, "TenantAIPolicyResponse");
  return {
    predictive_bench_strategy_enabled: asBool(
      o.predictive_bench_strategy_enabled,
      false,
    ),
    workspace_assistant_enabled: asBool(o.workspace_assistant_enabled, false),
    assistant_retention_days: asNum(o.assistant_retention_days, 90),
    max_tokens_per_session: asNum(o.max_tokens_per_session, 16384),
    training_opt_in: asBool(o.training_opt_in, false),
    zero_data_retention_required: asBool(o.zero_data_retention_required, true),
    policy_version: asNum(o.policy_version, 1),
  };
}

// ---------------------------------------------------------------------------
// Repository factory
// ---------------------------------------------------------------------------

export type BriefFileExtraction = {
  filename: string;
  file_extension: string;
  byte_size: number;
  char_count: number;
  truncated: boolean;
  virus_scan_status: string;
  extracted_text: string;
};

export function decodeBriefFileExtraction(v: unknown): BriefFileExtraction {
  const o = asObj(v, "BriefFileExtraction");
  return {
    filename: reqStr(o.filename, "brief filename"),
    file_extension: rawStr(o.file_extension, "txt"),
    byte_size: asNum(o.byte_size, 0),
    char_count: asNum(o.char_count, 0),
    truncated: asBool(o.truncated, false),
    virus_scan_status: rawStr(o.virus_scan_status, "clean"),
    extracted_text: rawStr(o.extracted_text),
  };
}

export function createWorkflowsSpacesAdminRepository(
  request: AuthorizedRequest,
) {
  return {
    // Agentic Workflows & Audio Transcripts
    workflowCatalog: async (category?: string, signal?: AbortSignal) =>
      decodeAgentWorkflowCatalog(
        await request(
          `/api/agentic-workflows/catalog${buildQuery({ category })}`,
          { signal },
        ),
      ),
    workflowTemplates: async (signal?: AbortSignal) =>
      decodeAgentWorkflowTemplates(
        await request("/api/agentic-workflows/templates", { signal }),
      ),
    createWorkflowTemplate: async (
      input: {
        name: string;
        slug?: string;
        category: string;
        description: string;
        steps: ReadonlyArray<{
          step_id: string;
          node_type: string;
          title: string;
          description: string;
          depends_on: ReadonlyArray<string>;
        }>;
      },
      signal?: AbortSignal,
    ) =>
      decodeAgentWorkflowTemplate(
        await request(
          "/api/agentic-workflows/templates",
          jsonInit(
            "POST",
            {
              name: input.name.trim(),
              slug: input.slug?.trim() || null,
              category: input.category,
              description: input.description.trim(),
              steps: input.steps.map((s) => ({
                step_id: s.step_id.trim(),
                node_type: s.node_type,
                title: s.title.trim(),
                description: s.description.trim(),
                depends_on: [...s.depends_on],
              })),
            },
            signal,
          ),
        ),
      ),
    workflowRuns: async (matterId?: string, signal?: AbortSignal) =>
      decodeAgentWorkflowRuns(
        await request(
          `/api/agentic-workflows/runs${buildQuery({ matter_id: matterId })}`,
          { signal },
        ),
      ),
    workflowRunDetail: async (runId: string, signal?: AbortSignal) =>
      decodeAgentWorkflowRun(
        await request(
          `/api/agentic-workflows/runs/${encodeURIComponent(runId)}`,
          { signal },
        ),
      ),
    startWorkflowRun: async (
      input: {
        builtin_template_key?: string;
        template_id?: string;
        matter_id?: string;
        inputs?: Record<string, unknown>;
        auto_approve?: boolean;
      },
      signal?: AbortSignal,
    ) =>
      decodeAgentWorkflowRun(
        await request(
          "/api/agentic-workflows/runs",
          jsonInit(
            "POST",
            {
              builtin_template_key: input.builtin_template_key || null,
              template_id: input.template_id || null,
              matter_id: input.matter_id?.trim() || null,
              inputs: input.inputs ?? {},
              auto_approve: Boolean(input.auto_approve),
            },
            signal,
          ),
        ),
      ),
    decideWorkflowRun: async (
      runId: string,
      approved: boolean,
      note?: string,
      signal?: AbortSignal,
    ) =>
      decodeAgentWorkflowRun(
        await request(
          `/api/agentic-workflows/runs/${encodeURIComponent(runId)}/decision`,
          jsonInit(
            "POST",
            { approved, note: note?.trim() || null },
            signal,
          ),
        ),
      ),
    audioTranscripts: async (matterId?: string, signal?: AbortSignal) =>
      decodeAudioTranscriptList(
        await request(
          `/api/agentic-workflows/audio-transcripts${buildQuery({ matter_id: matterId })}`,
          { signal },
        ),
      ),
    ingestAudioTranscript: async (
      input: {
        title: string;
        recording_kind: RecordingKind;
        language_code: IndicLanguageCode;
        transcript_or_caption_text: string;
        media_filename?: string | null;
        pleading_reference_text?: string;
        matter_id?: string;
      },
      signal?: AbortSignal,
    ) =>
      decodeAudioTranscript(
        await request(
          "/api/agentic-workflows/audio-transcripts",
          jsonInit(
            "POST",
            {
              title: input.title.trim(),
              recording_kind: input.recording_kind,
              language_code: input.language_code,
              transcript_or_caption_text:
                input.transcript_or_caption_text.trim(),
              media_filename: input.media_filename?.trim() || null,
              pleading_reference_text:
                input.pleading_reference_text?.trim() || null,
              matter_id: input.matter_id?.trim() || null,
            },
            signal,
          ),
        ),
      ),
    searchAudioTranscripts: async (
      q: string,
      matterId?: string,
      signal?: AbortSignal,
    ) =>
      decodeAudioTranscriptSearch(
        await request(
          `/api/agentic-workflows/audio-transcripts/search${buildQuery({
            q,
            matter_id: matterId,
          })}`,
          { signal },
        ),
      ),

    // Shared Client Spaces & GC Panel
    sharedSpaces: async (matterId?: string, signal?: AbortSignal) =>
      decodeSharedClientSpaceList(
        await request(
          `/api/shared-spaces/${buildQuery({ matter_id: matterId })}`,
          { signal },
        ),
      ),
    sharedSpaceDetail: async (spaceId: string, signal?: AbortSignal) =>
      decodeSharedClientSpace(
        await request(
          `/api/shared-spaces/${encodeURIComponent(spaceId)}`,
          { signal },
        ),
      ),
    createSharedSpace: async (
      input: {
        name: string;
        description?: string;
        matter_id?: string | null;
        vault_id?: string | null;
        client_id?: string | null;
        allow_client_uploads?: boolean;
        allow_shared_ai_qa?: boolean;
        require_portal_mfa?: boolean;
        participants?: ReadonlyArray<{
          email: string;
          full_name: string;
          organization?: string | null;
          side: "firm" | "client" | "outside_counsel";
        }>;
      },
      signal?: AbortSignal,
    ) =>
      decodeSharedClientSpace(
        await request(
          "/api/shared-spaces/",
          jsonInit(
            "POST",
            {
              name: input.name.trim(),
              description: input.description?.trim() || null,
              matter_id: input.matter_id?.trim() || null,
              vault_id: input.vault_id?.trim() || null,
              client_id: input.client_id?.trim() || null,
              allow_client_uploads: input.allow_client_uploads ?? true,
              allow_shared_ai_qa: input.allow_shared_ai_qa ?? true,
              require_portal_mfa: input.require_portal_mfa ?? false,
              participants: (input.participants ?? []).map((p) => ({
                email: p.email.trim(),
                full_name: p.full_name.trim(),
                organization: p.organization?.trim() || null,
                side: p.side,
              })),
            },
            signal,
          ),
        ),
      ),
    addSharedSpaceItem: async (
      spaceId: string,
      input: {
        item_type: SharedItemType;
        title: string;
        content_text: string;
        clause_ref?: string;
        vault_review_table_id?: string | null;
        turnaround_due_on?: string | null;
      },
      signal?: AbortSignal,
    ) =>
      decodeSharedSpaceItem(
        await request(
          `/api/shared-spaces/${encodeURIComponent(spaceId)}/items`,
          jsonInit(
            "POST",
            {
              item_type: input.item_type,
              title: input.title.trim(),
              content_text: input.content_text.trim(),
              clause_ref: input.clause_ref?.trim() || null,
              vault_review_table_id: input.vault_review_table_id?.trim() || null,
              turnaround_due_on: input.turnaround_due_on?.trim() || null,
              shared_by_side: "firm",
              status: "awaiting_client_review",
            },
            signal,
          ),
        ),
      ),
    addSharedSpaceComment: async (
      spaceId: string,
      input: {
        item_id: string;
        stance: SharedCommentStance;
        body: string;
        clause_ref?: string;
        proposed_redline_text?: string;
      },
      signal?: AbortSignal,
    ) =>
      decodeSharedSpaceComment(
        await request(
          `/api/shared-spaces/${encodeURIComponent(spaceId)}/comments`,
          jsonInit(
            "POST",
            {
              item_id: input.item_id,
              stance: input.stance,
              body: input.body.trim(),
              clause_ref: input.clause_ref?.trim() || null,
              proposed_redline_text:
                input.proposed_redline_text?.trim() || null,
              author_side: "firm",
            },
            signal,
          ),
        ),
      ),
    askSharedSpace: async (
      spaceId: string,
      question: string,
      signal?: AbortSignal,
    ) =>
      decodeSharedSpaceAsk(
        await request(
          `/api/shared-spaces/${encodeURIComponent(spaceId)}/ask`,
          jsonInit("POST", { question: question.trim() }, signal),
        ),
      ),
    gcPanelDashboard: async (signal?: AbortSignal) =>
      decodeGcPanelDashboard(
        await request("/api/shared-spaces/gc-panel", { signal }),
      ),

    // Opposing Brief Analyzer & Product Guide
    analyzeBrief: async (
      input: {
        title?: string;
        brief_text: string;
        court_name?: string;
        matter_id?: string | null;
        forum_level?: string | null;
      },
      signal?: AbortSignal,
    ) =>
      decodeBriefAnalysisReport(
        await request(
          "/api/research/brief-analysis/analyze",
          {
            ...jsonInit(
              "POST",
              {
                title: input.title?.trim() || null,
                brief_text: input.brief_text.trim(),
                court_name: input.court_name?.trim() || null,
                matter_id: input.matter_id?.trim() || null,
                forum_level: input.forum_level?.trim() || null,
              },
              signal,
            ),
            timeoutMs: 90_000,
          },
        ),
      ),
    extractBriefFile: async (
      file: { name: string; mimeType: string; bytes: Uint8Array },
      signal?: AbortSignal,
    ): Promise<BriefFileExtraction> => {
      if (!(file.bytes instanceof Uint8Array) || file.bytes.length < 1) {
        throw new ContractError("brief upload bytes");
      }
      const snapshot = new Uint8Array(file.bytes);
      const body = new FormData();
      const part = {
        name: multipartFilename(file.name),
        type: file.mimeType || "application/octet-stream",
        bytes: async () => snapshot,
      };
      body.append("file", part as unknown as Blob);
      try {
        return decodeBriefFileExtraction(
          await request("/api/research/brief-analysis/extract-file", {
            method: "POST",
            body,
            signal,
          }),
        );
      } finally {
        snapshot.fill(0);
      }
    },
    productGuideCatalog: async (signal?: AbortSignal) =>
      decodeProductGuideCatalog(
        await request("/api/product-guide/catalog", { signal }),
      ),
    searchProductGuide: async (q: string, limit = 10, signal?: AbortSignal) =>
      decodeProductGuideSearch(
        await request(
          `/api/product-guide/search${buildQuery({ q, limit: String(limit) })}`,
          { signal },
        ),
      ),

    // Tier-1 Mobile Admin & Governance
    employees: async (
      opts?: { q?: string; status?: string; role?: string; department?: string },
      signal?: AbortSignal,
    ) =>
      decodeAdminEmployees(
        await request(
          `/api/companies/current/employees${buildQuery({
            q: opts?.q,
            status: opts?.status,
            role: opts?.role,
            department: opts?.department,
          })}`,
          { signal },
        ),
      ),
    employeeDetail: async (membershipId: string, signal?: AbortSignal) =>
      decodeAdminEmployee(
        await request(
          `/api/companies/current/employees/${encodeURIComponent(membershipId)}`,
          { signal },
        ),
      ),
    updateEmployee: async (
      membershipId: string,
      payload: UpdateEmployeePayload,
      signal?: AbortSignal,
    ) =>
      decodeAdminEmployee(
        await request(
          `/api/companies/current/employees/${encodeURIComponent(membershipId)}`,
          jsonInit("PATCH", buildEmployeeUpdateBody(payload), signal),
        ),
      ),
    getEmployeeAudit: async (
      membershipId: string,
      limit = 100,
      signal?: AbortSignal,
    ) =>
      decodeAdminEmployeeAudit(
        await request(
          `/api/companies/current/employees/${encodeURIComponent(membershipId)}/audit${buildQuery({
            limit: String(limit),
          })}`,
          { signal },
        ),
      ),
    getEmployeeMatterAccess: async (
      membershipId: string,
      signal?: AbortSignal,
    ) =>
      decodeAdminEmployeeMatterAccess(
        await request(
          `/api/companies/current/employees/${encodeURIComponent(membershipId)}/matter-access`,
          { signal },
        ),
      ),
    previewEmployeeOffboarding: async (
      membershipId: string,
      payload?: AdminEmployeeOffboardingRequestPayload,
      signal?: AbortSignal,
    ) =>
      decodeAdminEmployeeOffboardingPreview(
        await request(
          `/api/companies/current/employees/${encodeURIComponent(membershipId)}/offboarding/preview`,
          jsonInit(
            "POST",
            {
              reassign_to_membership_id:
                cleanNullableInput(payload?.reassign_to_membership_id) ?? null,
              deactivate: payload?.deactivate ?? true,
              revoke_sessions: payload?.revoke_sessions ?? true,
              notify: payload?.notify ?? false,
              notes: cleanNullableInput(payload?.notes) ?? null,
            },
            signal,
          ),
        ),
      ),
    commitEmployeeOffboarding: async (
      membershipId: string,
      payload: AdminEmployeeOffboardingRequestPayload & {
        reassign_to_membership_id: string;
      },
      signal?: AbortSignal,
    ) =>
      decodeAdminEmployeeOffboardingCommit(
        await request(
          `/api/companies/current/employees/${encodeURIComponent(membershipId)}/offboarding/commit`,
          jsonInit(
            "POST",
            {
              reassign_to_membership_id:
                payload.reassign_to_membership_id.trim(),
              deactivate: payload.deactivate ?? true,
              revoke_sessions: payload.revoke_sessions ?? true,
              notify: payload.notify ?? false,
              notes: cleanNullableInput(payload.notes) ?? null,
            },
            signal,
          ),
        ),
      ),
    resendEmployeeSetup: async (membershipId: string, signal?: AbortSignal) => {
      const o = asObj(
        await request(
          `/api/companies/current/employees/${encodeURIComponent(membershipId)}/resend-setup`,
          { method: "POST", signal },
        ),
        "EmployeeTokenDelivery",
      );
      return {
        delivered: asBool(o.delivered, true),
        delivery_error: optStr(o.delivery_error),
      };
    },
    resetEmployeePassword: async (
      membershipId: string,
      signal?: AbortSignal,
    ) => {
      const o = asObj(
        await request(
          `/api/companies/current/employees/${encodeURIComponent(membershipId)}/reset-password`,
          { method: "POST", signal },
        ),
        "EmployeeTokenDelivery",
      );
      return {
        delivered: asBool(o.delivered, true),
        delivery_error: optStr(o.delivery_error),
      };
    },
    teams: async (signal?: AbortSignal) =>
      decodeAdminTeamList(await request("/api/teams/", { signal })),
    getTeamDetail: async (teamId: string, signal?: AbortSignal) =>
      decodeAdminTeamDetail(
        await request(`/api/teams/${encodeURIComponent(teamId)}/detail`, {
          signal,
        }),
      ),
    createTeam: async (
      input: {
        name: string;
        slug: string;
        kind?: TeamKind;
        description?: string;
        department?: string;
        practice_area?: string;
        leader_membership_id?: string | null;
        member_membership_ids?: string[];
      },
      signal?: AbortSignal,
    ) => {
      const body: Record<string, unknown> = {
        name: input.name.trim(),
        slug: input.slug.trim().toLowerCase(),
        kind: input.kind ?? "team",
        description: input.description?.trim() || null,
        practice_area: input.practice_area?.trim() || null,
      };
      if (input.department !== undefined) {
        body.department = input.department.trim() || null;
      }
      if (input.leader_membership_id !== undefined) {
        body.leader_membership_id = input.leader_membership_id?.trim() || null;
      }
      if (input.member_membership_ids !== undefined) {
        body.member_membership_ids = input.member_membership_ids;
      }
      return decodeAdminTeam(
        await request("/api/teams/", jsonInit("POST", body, signal)),
      );
    },
    updateTeam: async (
      teamId: string,
      payload: {
        name?: string;
        slug?: string;
        description?: string | null;
        kind?: TeamKind;
        department?: string | null;
        practice_area?: string | null;
        is_active?: boolean;
      },
      signal?: AbortSignal,
    ) => {
      const body: Record<string, unknown> = {};
      if (payload.name !== undefined) body.name = payload.name.trim();
      if (payload.slug !== undefined) {
        body.slug = payload.slug.trim().toLowerCase();
      }
      if (payload.description !== undefined) {
        body.description = payload.description === null ? "" : payload.description.trim();
      }
      if (payload.kind !== undefined) body.kind = payload.kind;
      if (payload.department !== undefined) {
        body.department = payload.department === null ? "" : payload.department.trim();
      }
      if (payload.practice_area !== undefined) {
        body.practice_area =
          payload.practice_area === null ? "" : payload.practice_area.trim();
      }
      if (payload.is_active !== undefined) body.is_active = payload.is_active;
      return decodeAdminTeam(
        await request(
          `/api/teams/${encodeURIComponent(teamId)}`,
          jsonInit("PATCH", body, signal),
        ),
      );
    },
    setTeamLeader: async (
      teamId: string,
      membershipId: string | null,
      signal?: AbortSignal,
    ) =>
      decodeAdminTeam(
        await request(
          `/api/teams/${encodeURIComponent(teamId)}/leader`,
          jsonInit(
            "PUT",
            { membership_id: cleanNullableInput(membershipId) },
            signal,
          ),
        ),
      ),
    listEligibleTeamMembers: async (
      teamId: string,
      q?: string,
      signal?: AbortSignal,
    ) =>
      decodeAdminTeamEligibleMembers(
        await request(
          `/api/teams/${encodeURIComponent(teamId)}/eligible-members${buildQuery({ q })}`,
          { signal },
        ),
      ),
    addTeamMember: async (
      teamId: string,
      payload: { membership_id: string; is_lead?: boolean },
      signal?: AbortSignal,
    ) =>
      decodeAdminTeam(
        await request(
          `/api/teams/${encodeURIComponent(teamId)}/members`,
          jsonInit(
            "POST",
            {
              membership_id: payload.membership_id.trim(),
              is_lead: Boolean(payload.is_lead),
            },
            signal,
          ),
        ),
      ),
    removeTeamMember: async (
      teamId: string,
      membershipId: string,
      expectedTeamMembershipId?: string,
      signal?: AbortSignal,
    ) =>
      decodeAdminTeam(
        await request(
          `/api/teams/${encodeURIComponent(teamId)}/members/${encodeURIComponent(membershipId)}${buildQuery({
            expected_team_membership_id: expectedTeamMembershipId,
          })}`,
          { method: "DELETE", signal },
        ),
      ),
    setTeamMemberLead: async (
      teamId: string,
      teamMembershipId: string,
      isLead: boolean,
      signal?: AbortSignal,
    ) =>
      decodeAdminTeam(
        await request(
          `/api/teams/${encodeURIComponent(teamId)}/members/${encodeURIComponent(teamMembershipId)}/lead`,
          jsonInit("PATCH", { is_lead: isLead }, signal),
        ),
      ),
    getTeamDeletionImpact: async (teamId: string, signal?: AbortSignal) =>
      decodeAdminTeamDeletionImpact(
        await request(
          `/api/teams/${encodeURIComponent(teamId)}/deletion-impact`,
          { signal },
        ),
      ),
    reassignTeamMatters: async (
      teamId: string,
      targetTeamId: string | null,
      signal?: AbortSignal,
    ) =>
      decodeAdminTeamReassignMatters(
        await request(
          `/api/teams/${encodeURIComponent(teamId)}/reassign-matters`,
          jsonInit(
            "POST",
            { target_team_id: cleanNullableInput(targetTeamId) },
            signal,
          ),
        ),
      ),
    deleteTeam: async (teamId: string, signal?: AbortSignal): Promise<void> => {
      await request(`/api/teams/${encodeURIComponent(teamId)}`, {
        method: "DELETE",
        signal,
      });
    },
    listTeamAssignableMatters: async (
      teamId: string,
      q?: string,
      signal?: AbortSignal,
    ) =>
      decodeAdminTeamAssignableMatters(
        await request(
          `/api/teams/${encodeURIComponent(teamId)}/assignable-matters${buildQuery({ q })}`,
          { signal },
        ),
      ),
    bulkAssignTeamMatters: async (
      teamId: string,
      payload: {
        matter_ids: string[];
        access_level: TeamAccessLevel;
        reason?: string | null;
      },
      signal?: AbortSignal,
    ) =>
      decodeAdminTeamBulkAssignMatters(
        await request(
          `/api/teams/${encodeURIComponent(teamId)}/matters/bulk`,
          jsonInit(
            "POST",
            {
              matter_ids: payload.matter_ids,
              access_level: payload.access_level,
              reason: cleanNullableInput(payload.reason),
            },
            signal,
          ),
        ),
      ),
    updateTeamMatterAccess: async (
      teamId: string,
      matterId: string,
      payload: { access_level: TeamAccessLevel; reason?: string | null },
      signal?: AbortSignal,
    ) =>
      decodeAdminTeamAssignedMatter(
        await request(
          `/api/teams/${encodeURIComponent(teamId)}/matters/${encodeURIComponent(matterId)}`,
          jsonInit(
            "PATCH",
            {
              access_level: payload.access_level,
              reason: cleanNullableInput(payload.reason),
            },
            signal,
          ),
        ),
      ),
    removeTeamMatterAccess: async (
      teamId: string,
      matterId: string,
      signal?: AbortSignal,
    ): Promise<void> => {
      await request(
        `/api/teams/${encodeURIComponent(teamId)}/matters/${encodeURIComponent(matterId)}`,
        { method: "DELETE", signal },
      );
    },
    setTeamScoping: async (enabled: boolean, signal?: AbortSignal) => {
      const o = asObj(
        await request(
          "/api/teams/scoping",
          jsonInit("PUT", { enabled }, signal),
        ),
        "TeamScopingResponse",
      );
      return asBool(o.enabled, enabled);
    },
    ethicalWalls: async (q?: string, signal?: AbortSignal) =>
      decodeAdminEthicalWalls(
        await request(`/api/matters/ethical-walls${buildQuery({ q })}`, {
          signal,
        }),
      ),
    ownerProofWalls: async (signal?: AbortSignal) =>
      decodeOwnerProofWallPolicies(
        await request("/api/enterprise-security/ethical-walls/owner-proof", {
          signal,
        }),
      ),
    initiateOwnerProofWall: async (
      wallId: string,
      enforceOnOwners = true,
      signal?: AbortSignal,
    ) =>
      decodeOwnerProofWallPolicy(
        await request(
          `/api/enterprise-security/ethical-walls/${encodeURIComponent(wallId)}/owner-proof/initiate`,
          jsonInit("POST", { enforce_on_owners: enforceOnOwners }, signal),
        ),
      ),
    cosignOwnerProofWall: async (wallId: string, signal?: AbortSignal) =>
      decodeOwnerProofWallPolicy(
        await request(
          `/api/enterprise-security/ethical-walls/${encodeURIComponent(wallId)}/owner-proof/cosign`,
          { method: "POST", signal },
        ),
      ),
    legalHolds: async (signal?: AbortSignal) =>
      decodeLegalHoldList(
        await request("/api/admin/data-governance/holds?limit=50", { signal }),
      ),
    activateLegalHold: async (
      holdId: string,
      expectedUpdatedAt: string,
      signal?: AbortSignal,
    ) =>
      decodeLegalHold(
        await request(
          `/api/admin/data-governance/holds/${encodeURIComponent(holdId)}/activate`,
          jsonInit("POST", { expected_updated_at: expectedUpdatedAt }, signal),
        ),
      ),
    accessReviewCampaigns: async (signal?: AbortSignal) =>
      decodeAccessReviewPage(
        await request("/api/access-reviews", { signal }),
      ),
    decideAccessReview: async (
      campaignId: string,
      input: {
        expected_version: number;
        grant_id: string;
        decision: "keep" | "revoke";
        reason: string;
      },
      signal?: AbortSignal,
    ) =>
      decodeAccessReviewCampaign(
        await request(
          `/api/access-reviews/${encodeURIComponent(campaignId)}/decisions`,
          jsonInit("POST", input, signal),
        ),
      ),
    finalizeAccessReview: async (
      campaignId: string,
      expectedVersion: number,
      signal?: AbortSignal,
    ) =>
      decodeAccessReviewCampaign(
        await request(
          `/api/access-reviews/${encodeURIComponent(campaignId)}/finalize`,
          jsonInit("POST", { expected_version: expectedVersion }, signal),
        ),
      ),
    storageGovernance: async (signal?: AbortSignal) =>
      decodeStorageGovernance(
        await request("/api/admin/storage-governance", { signal }),
      ),
    aiTokenGovernance: async (signal?: AbortSignal) =>
      decodeAiTokenGovernance(
        await request("/api/admin/ai-token-governance", { signal }),
      ),
    tenantAiPolicy: async (signal?: AbortSignal) =>
      decodeTenantAiPolicy(
        await request("/api/admin/tenant-ai-policy", { signal }),
      ),
    updateTenantAiPolicy: async (
      input: {
        predictive_bench_strategy_enabled?: boolean;
        workspace_assistant_enabled?: boolean;
        expected_version?: number;
      },
      signal?: AbortSignal,
    ) =>
      decodeTenantAiPolicy(
        await request(
          "/api/admin/tenant-ai-policy",
          jsonInit("PATCH", input, signal),
        ),
      ),
  };
}

export type WorkflowsSpacesAdminRepository = ReturnType<
  typeof createWorkflowsSpacesAdminRepository
>;
