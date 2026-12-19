import { apiRequest } from "@/lib/api/client";

export type AgentNodeType =
  | "document_ingest"
  | "classify"
  | "vault_extract"
  | "hybrid_research"
  | "shepards_verify"
  | "playbook_redline"
  | "draft_section"
  | "conditional_branch"
  | "human_approval_checkpoint";

export type AgentWorkflowCategory =
  | "litigation"
  | "corporate_ma"
  | "contracting"
  | "ip_prosecution"
  | "regulatory_gc";

export interface AgentWorkflowStepSpec {
  step_id: string;
  node_type: AgentNodeType;
  title: string;
  description?: string;
  depends_on: string[];
  config?: Record<string, unknown>;
}

export interface BuiltinAgentWorkflowItem {
  key: string;
  name: string;
  category: AgentWorkflowCategory;
  category_label: string;
  description: string;
  has_hitl_checkpoint: boolean;
  steps: AgentWorkflowStepSpec[];
}

export interface AgentWorkflowCatalogResponse {
  total_builtin_agents: number;
  categories: string[];
  supported_node_types: string[];
  durable_backend_mode: string;
  temporal_workflow_type: string;
  agents: BuiltinAgentWorkflowItem[];
}

export interface AgentWorkflowTemplateRecord {
  id: string;
  company_id: string;
  created_by_membership_id: string | null;
  slug: string;
  name: string;
  category: string;
  description: string;
  steps: AgentWorkflowStepSpec[];
  topological_order: string[];
  is_system_seeded: boolean;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface AgentWorkflowStepResultRecord {
  step_id: string;
  node_type: string;
  title: string;
  status: "completed" | "awaiting_approval" | "skipped" | "rejected" | "approved";
  summary: string;
  artifacts: Record<string, unknown>;
  executed_at: string;
}

export interface AgentWorkflowRunRecord {
  id: string;
  company_id: string;
  template_id: string | null;
  matter_id: string | null;
  triggered_by_membership_id: string | null;
  approved_by_membership_id: string | null;
  workflow_name: string;
  builtin_template_key: string | null;
  temporal_workflow_id: string | null;
  durable_dispatch_mode: string;
  status: string;
  current_step_id: string | null;
  inputs_json: Record<string, unknown>;
  step_results: AgentWorkflowStepResultRecord[];
  final_output_markdown: string | null;
  approval_note: string | null;
  started_at: string | null;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
}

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

export interface AudioTranscriptSegment {
  segment_index: number;
  speaker: string;
  start_ms: number;
  end_ms: number;
  timestamp_label: string;
  text: string;
}

export interface AudioTranscriptContradiction {
  contradiction_id: string;
  severity: "high" | "medium";
  timestamp_label: string;
  speaker: string;
  oral_statement: string;
  pleading_excerpt: string;
  conflict_type: string;
  explanation: string;
}

export interface AudioTranscriptRecord {
  id: string;
  company_id: string;
  matter_id: string | null;
  created_by_membership_id: string | null;
  title: string;
  recording_kind: string;
  language_code: string;
  duration_seconds: number;
  media_filename: string | null;
  media_sha256: string | null;
  full_transcript_text: string;
  segments: AudioTranscriptSegment[];
  summary_markdown: string | null;
  contradictions: AudioTranscriptContradiction[];
  created_at: string;
  updated_at: string;
}

export interface AudioTranscriptSearchHit {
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
}

export interface WordPlaybookRedlineFinding {
  clause_id: string;
  clause_heading: string;
  severity: "high" | "medium" | "low";
  original_excerpt: string;
  replacement_text: string;
  rationale: string;
  ooxml_tracked_change: string;
}

export interface WordPlaybookReviewResponse {
  contract_type: string;
  party_stance: string;
  risk_score: number;
  total_findings: number;
  findings: WordPlaybookRedlineFinding[];
  combined_package_ooxml: string;
}

export type WordCitationBadge =
  | "valid_good_law"
  | "adverse_treatment"
  | "repealed_code_caution"
  | "unverified_quote"
  | "unresolved_citation";

export interface WordCitationVerificationItem {
  item_id: string;
  kind: "case_citation" | "statute_reference" | "quoted_passage";
  raw_reference: string;
  badge: WordCitationBadge;
  resolved_title?: string | null;
  authority_id?: string | null;
  crosswalk_replacement?: string | null;
  detail: string;
}

export interface WordVerifyCitationsResponse {
  total_checked: number;
  badge_counts: Record<string, number>;
  items: WordCitationVerificationItem[];
}

export interface WordProofreadIssue {
  issue_id: string;
  category:
    | "undefined_defined_term"
    | "unused_defined_term"
    | "broken_cross_reference"
    | "ambiguous_date_format";
  severity: "high" | "medium" | "low";
  token: string;
  message: string;
  suggested_fix: string;
}

export interface WordProofreadResponse {
  total_issues: number;
  defined_terms_found: string[];
  section_numbers_found: string[];
  issues: WordProofreadIssue[];
  auto_corrected_preview: string;
}

export interface OutlookExtractedDeadlineItem {
  kind: "hearing_date" | "statutory_limitation" | "action_item";
  date_iso: string | null;
  display_date_dmy: string | null;
  title: string;
  source_excerpt: string;
  priority: "high" | "medium" | "normal";
}

export interface OutlookAttachmentRiskItem {
  filename: string;
  extension: string;
  risk_flag: "clean_legal_format" | "macro_or_archive_caution" | "review_required";
  note: string;
}

export interface OutlookFileEmailResponse {
  matter_id: string;
  communication_id: string;
  matter_note_id: string;
  filed_subject: string;
  filed_at_dmy: string;
  extracted_deadlines: OutlookExtractedDeadlineItem[];
  action_items: string[];
  attachment_summaries: OutlookAttachmentRiskItem[];
}

export interface EnterpriseConnectorRecord {
  id: string;
  company_id: string;
  configured_by_membership_id: string | null;
  provider_key: string;
  provider_category: string;
  display_name: string;
  status: string;
  endpoint_url: string | null;
  tenant_external_id: string | null;
  mirror_ethical_walls: boolean;
  settings_json: Record<string, unknown>;
  last_synced_at: string | null;
  last_error: string | null;
  created_at: string;
  updated_at: string;
}

export interface EthicalWallAclPayload {
  matter_id: string;
  restricted_access: boolean;
  excluded_membership_ids: string[];
  excluded_team_ids: string[];
  granted_membership_ids: string[];
  granted_team_ids: string[];
  policy_digest_sha256: string;
}

export interface ConnectorSyncPreviewResponse {
  provider_key: string;
  connector_status: string;
  synced_at: string;
  workspace_target: string;
  ethical_wall_acl: EthicalWallAclPayload | null;
  google_export_resolutions: Array<Record<string, string>>;
  preview_items: Array<Record<string, unknown>>;
}

export interface DmsCheckinResponse {
  provider_key: string;
  matter_id: string;
  dms_document_number: string;
  version_number: number;
  content_sha256: string;
  cabinet_or_library_id: string;
  checked_in_at_dmy: string;
  ethical_wall_acl_mirrored: boolean;
  ethical_wall_acl: EthicalWallAclPayload | null;
}

export interface ESignHandoffResponse {
  provider_key: string;
  envelope_id: string;
  status: string;
  matter_id: string | null;
  document_title: string;
  document_sha256: string;
  signing_ceremony_url: string;
  compliance_profile: Record<string, unknown>;
  signers: Array<Record<string, unknown>>;
  created_at_dmy: string;
}

export interface GoogleWorkspaceExportMapItem {
  source_mime_type: string;
  target_format: string;
  target_mime_type: string;
  file_extension: string;
}

// ---------------------------------------------------------------------------
// Agentic Workflows & Audio Transcripts API Client
// ---------------------------------------------------------------------------

export async function fetchAgentWorkflowCatalog(
  category?: string,
): Promise<AgentWorkflowCatalogResponse> {
  const qs = category && category !== "all" ? `?category=${encodeURIComponent(category)}` : "";
  return apiRequest<AgentWorkflowCatalogResponse>(`/api/agentic-workflows/catalog${qs}`);
}

export async function fetchAgentWorkflowTemplates(): Promise<{
  templates: AgentWorkflowTemplateRecord[];
}> {
  return apiRequest<{ templates: AgentWorkflowTemplateRecord[] }>(
    "/api/agentic-workflows/templates",
  );
}

export async function createAgentWorkflowTemplate(payload: {
  name: string;
  category: AgentWorkflowCategory;
  description: string;
  slug?: string;
  steps: AgentWorkflowStepSpec[];
}): Promise<AgentWorkflowTemplateRecord> {
  return apiRequest<AgentWorkflowTemplateRecord>("/api/agentic-workflows/templates", {
    method: "POST",
    body: payload,
  });
}

export async function fetchAgentWorkflowRuns(
  matterId?: string,
): Promise<{ runs: AgentWorkflowRunRecord[] }> {
  const qs = matterId ? `?matter_id=${encodeURIComponent(matterId)}` : "";
  return apiRequest<{ runs: AgentWorkflowRunRecord[] }>(`/api/agentic-workflows/runs${qs}`);
}

export async function startAgentWorkflowRun(payload: {
  builtin_template_key?: string;
  template_id?: string;
  matter_id?: string;
  inputs?: Record<string, unknown>;
  auto_approve?: boolean;
}): Promise<AgentWorkflowRunRecord> {
  return apiRequest<AgentWorkflowRunRecord>("/api/agentic-workflows/runs", {
    method: "POST",
    body: payload,
  });
}

export async function fetchAgentWorkflowRunDetail(
  runId: string,
): Promise<AgentWorkflowRunRecord> {
  return apiRequest<AgentWorkflowRunRecord>(
    `/api/agentic-workflows/runs/${encodeURIComponent(runId)}`,
  );
}

export async function decideAgentWorkflowRun(
  runId: string,
  payload: { approved: boolean; note?: string },
): Promise<AgentWorkflowRunRecord> {
  return apiRequest<AgentWorkflowRunRecord>(
    `/api/agentic-workflows/runs/${encodeURIComponent(runId)}/decision`,
    {
      method: "POST",
      body: payload,
    },
  );
}

export async function fetchAudioTranscripts(
  matterId?: string,
): Promise<{ transcripts: AudioTranscriptRecord[] }> {
  const qs = matterId ? `?matter_id=${encodeURIComponent(matterId)}` : "";
  return apiRequest<{ transcripts: AudioTranscriptRecord[] }>(
    `/api/agentic-workflows/audio-transcripts${qs}`,
  );
}

export async function ingestAudioTranscript(payload: {
  title: string;
  recording_kind: RecordingKind;
  language_code: IndicLanguageCode;
  transcript_or_caption_text: string;
  media_filename?: string;
  duration_seconds?: number;
  matter_id?: string;
  pleading_reference_text?: string;
}): Promise<AudioTranscriptRecord> {
  return apiRequest<AudioTranscriptRecord>("/api/agentic-workflows/audio-transcripts", {
    method: "POST",
    body: payload,
  });
}

export async function searchAudioTranscripts(
  query: string,
  matterId?: string,
): Promise<{ query: string; total_hits: number; hits: AudioTranscriptSearchHit[] }> {
  const params = new URLSearchParams({ q: query });
  if (matterId) params.set("matter_id", matterId);
  return apiRequest<{ query: string; total_hits: number; hits: AudioTranscriptSearchHit[] }>(
    `/api/agentic-workflows/audio-transcripts/search?${params.toString()}`,
  );
}

// ---------------------------------------------------------------------------
// Microsoft Word & Outlook Office.js Add-in + Enterprise DMS/eSign Client
// ---------------------------------------------------------------------------

export async function fetchOfficeAddinManifestXml(appBaseUrl?: string): Promise<string> {
  const qs = appBaseUrl ? `?app_base_url=${encodeURIComponent(appBaseUrl)}` : "";
  return apiRequest<string>(`/api/office-dms/addin/manifest.xml${qs}`, {
    headers: { Accept: "application/xml" },
  });
}

export async function runWordPlaybookReview(payload: {
  document_text: string;
  party_stance: "customer" | "vendor" | "mutual" | "licensor" | "licensee";
  contract_type: string;
}): Promise<WordPlaybookReviewResponse> {
  return apiRequest<WordPlaybookReviewResponse>("/api/office-dms/addin/word/review", {
    method: "POST",
    body: payload,
  });
}

export async function runWordCitationVerify(payload: {
  document_text: string;
}): Promise<WordVerifyCitationsResponse> {
  return apiRequest<WordVerifyCitationsResponse>(
    "/api/office-dms/addin/word/verify-citations",
    {
      method: "POST",
      body: payload,
    },
  );
}

export async function runWordProofread(payload: {
  document_text: string;
}): Promise<WordProofreadResponse> {
  return apiRequest<WordProofreadResponse>("/api/office-dms/addin/word/proofread", {
    method: "POST",
    body: payload,
  });
}

export async function fileOutlookEmailToMatter(payload: {
  matter_id: string;
  subject: string;
  sender: string;
  received_at_iso?: string;
  body_text: string;
  attachment_names: string[];
  external_message_id?: string;
}): Promise<OutlookFileEmailResponse> {
  return apiRequest<OutlookFileEmailResponse>("/api/office-dms/addin/outlook/file-email", {
    method: "POST",
    body: payload,
  });
}

export async function fetchEnterpriseConnectors(): Promise<{
  connectors: EnterpriseConnectorRecord[];
  supported_providers: Array<Record<string, unknown>>;
}> {
  return apiRequest<{
    connectors: EnterpriseConnectorRecord[];
    supported_providers: Array<Record<string, unknown>>;
  }>("/api/office-dms/connectors");
}

export async function upsertEnterpriseConnector(
  providerKey: string,
  payload: {
    display_name: string;
    status: "configured" | "active" | "paused" | "disabled";
    endpoint_url?: string | null;
    tenant_external_id?: string | null;
    mirror_ethical_walls: boolean;
    settings_json?: Record<string, unknown>;
  },
): Promise<EnterpriseConnectorRecord> {
  return apiRequest<EnterpriseConnectorRecord>(
    `/api/office-dms/connectors/${encodeURIComponent(providerKey)}`,
    {
      method: "PUT",
      body: payload,
    },
  );
}

export async function runEnterpriseConnectorSync(
  providerKey: string,
  payload: {
    matter_id?: string | null;
    folder_or_workspace_ref?: string | null;
    sample_mime_types?: string[];
  },
): Promise<ConnectorSyncPreviewResponse> {
  return apiRequest<ConnectorSyncPreviewResponse>(
    `/api/office-dms/connectors/${encodeURIComponent(providerKey)}/sync`,
    {
      method: "POST",
      body: payload,
    },
  );
}

export async function checkinDocumentToDms(
  providerKey: string,
  payload: {
    matter_id: string;
    document_title: string;
    filename: string;
    content_text_or_ooxml: string;
    version_comment?: string;
    cabinet_or_library_id?: string | null;
  },
): Promise<DmsCheckinResponse> {
  return apiRequest<DmsCheckinResponse>(
    `/api/office-dms/connectors/${encodeURIComponent(providerKey)}/dms-checkin`,
    {
      method: "POST",
      body: payload,
    },
  );
}

export async function createESignHandoff(payload: {
  provider_key: "docusign" | "aadhaar_esign";
  matter_id?: string | null;
  document_title: string;
  document_sha256?: string | null;
  document_text?: string | null;
  estamp_state_code?: string;
  signers: Array<{
    name: string;
    email: string;
    role_label?: string;
    routing_order?: number;
    aadhaar_virtual_id_last4?: string | null;
  }>;
}): Promise<ESignHandoffResponse> {
  return apiRequest<ESignHandoffResponse>("/api/office-dms/esign/handoff", {
    method: "POST",
    body: payload,
  });
}

export async function fetchGoogleWorkspaceExportMap(): Promise<{
  exports: GoogleWorkspaceExportMapItem[];
}> {
  return apiRequest<{ exports: GoogleWorkspaceExportMapItem[] }>(
    "/api/office-dms/gdrive/export-map",
  );
}
