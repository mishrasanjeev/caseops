import { apiRequest } from "@/lib/api/client";

export type SharedItemType =
  | "document"
  | "vault_review_table"
  | "clause_redline"
  | "deliverable";

export type SharedActorSide = "firm" | "client" | "outside_counsel";

export type SharedItemStatus =
  | "shared"
  | "awaiting_client_review"
  | "awaiting_firm_redline"
  | "agreed";

export type SharedCommentStance =
  | "comment"
  | "accept"
  | "counter_redline"
  | "escalate";

export type BusinessIntakeCategory =
  | "contract_review"
  | "vendor_onboarding"
  | "dispute_notice"
  | "regulatory_query"
  | "employment";

export type BusinessIntakeUrgency = "low" | "medium" | "high" | "urgent";

export type SharedSpaceParticipantRecord = {
  email: string;
  full_name: string;
  organization?: string | null;
  side: SharedActorSide;
};

export type SharedSpaceCommentRecord = {
  comment_id: string;
  item_id: string;
  clause_ref?: string | null;
  stance: SharedCommentStance;
  proposed_redline_text?: string | null;
  body: string;
  author_name: string;
  author_side: SharedActorSide;
  created_at: string;
};

export type SharedSpaceItemRecord = {
  item_id: string;
  item_type: SharedItemType;
  title: string;
  content_text: string;
  clause_ref?: string | null;
  vault_review_table_id?: string | null;
  table_rows_snapshot: Array<Record<string, unknown>>;
  shared_by_name: string;
  shared_by_side: SharedActorSide;
  turnaround_due_on?: string | null;
  status: SharedItemStatus;
  comments: SharedSpaceCommentRecord[];
  shared_at: string;
};

export type SharedClientSpaceRecord = {
  id: string;
  company_id: string;
  matter_id?: string | null;
  matter_code?: string | null;
  matter_title?: string | null;
  vault_id?: string | null;
  vault_name?: string | null;
  client_id?: string | null;
  client_name?: string | null;
  created_by_membership_id?: string | null;
  name: string;
  space_slug: string;
  description?: string | null;
  status: string;
  allow_client_uploads: boolean;
  allow_shared_ai_qa: boolean;
  require_portal_mfa: boolean;
  shared_item_count: number;
  comment_count: number;
  participants: SharedSpaceParticipantRecord[];
  created_at: string;
  updated_at: string;
};

export type SharedClientSpaceDetailResponse = SharedClientSpaceRecord & {
  items: SharedSpaceItemRecord[];
};

export type SharedClientSpaceListResponse = {
  spaces: SharedClientSpaceRecord[];
  total: number;
};

export type SharedClientSpaceCreateRequest = {
  name: string;
  space_slug?: string | null;
  description?: string | null;
  matter_id?: string | null;
  vault_id?: string | null;
  client_id?: string | null;
  allow_client_uploads?: boolean;
  allow_shared_ai_qa?: boolean;
  require_portal_mfa?: boolean;
  participants?: SharedSpaceParticipantRecord[];
};

export type SharedSpaceItemCreateRequest = {
  item_type: SharedItemType;
  title: string;
  content_text?: string;
  vault_review_table_id?: string | null;
  clause_ref?: string | null;
  shared_by_side?: SharedActorSide;
  turnaround_due_on?: string | null;
  status?: SharedItemStatus;
};

export type SharedSpaceCommentCreateRequest = {
  item_id: string;
  clause_ref?: string | null;
  stance?: SharedCommentStance;
  proposed_redline_text?: string | null;
  body: string;
  author_side?: SharedActorSide;
};

export type SharedSpaceCitation = {
  item_id: string;
  citation_label: string;
  title: string;
  item_type: SharedItemType;
  excerpt: string;
};

export type SharedSpaceAskResponse = {
  space_id: string;
  question: string;
  answer: string;
  citations: SharedSpaceCitation[];
  isolated_to_space: boolean;
  excluded_internal_notes: boolean;
  shared_items_evaluated: number;
  generated_at: string;
};

export type GcPanelSpendSummary = {
  currency: string;
  total_budget_minor: number;
  total_billed_minor: number;
  total_approved_minor: number;
  utilization_pct: number;
};

export type GcPanelFirmRow = {
  counsel_id: string;
  firm_name: string;
  firm_city?: string | null;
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
  matter_id?: string | null;
  item_id: string;
  title: string;
  item_type: SharedItemType;
  shared_by_side: SharedActorSide;
  turnaround_due_on?: string | null;
  is_overdue: boolean;
  status: SharedItemStatus;
};

export type GcPanelDashboardResponse = {
  company_slug: string;
  as_of_date: string;
  active_shared_spaces_count: number;
  active_shared_matters_count: number;
  outside_counsel_firms_count: number;
  pending_deliverables_count: number;
  overdue_deliverables_count: number;
  on_track_sla_pct: number;
  avg_redline_turnaround_hours: number;
  spend_summary: GcPanelSpendSummary;
  firms: GcPanelFirmRow[];
  pending_deliverables: GcPanelDeliverableRow[];
};

export type ZeroSeatBusinessIntakeRequest = {
  requester_name: string;
  requester_email: string;
  business_unit: string;
  category: BusinessIntakeCategory;
  title: string;
  counterparty_name?: string | null;
  urgency?: BusinessIntakeUrgency;
  desired_by?: string | null;
  contract_value_inr?: number | null;
  description: string;
  intake_token?: string | null;
};

export type ZeroSeatBusinessIntakeResponse = {
  intake_request_id: string;
  tracking_reference: string;
  company_slug: string;
  company_name: string;
  title: string;
  category: BusinessIntakeCategory;
  assigned_priority: string;
  recommended_practice_area: string;
  target_sla_hours: number;
  conflict_precheck_status:
    | "clear"
    | "potential_match_flagged_for_legal"
    | "pending_legal_review"
    | "not_applicable";
  conflict_precheck_summary: string;
  seat_consumed: boolean;
  submitted_at: string;
};

export type DlpPolicyConfig = {
  enabled: boolean;
  action: "redact" | "block";
  detect_indian_pan: boolean;
  detect_aadhaar: boolean;
  detect_gstin: boolean;
  detect_contact_pii: boolean;
  detect_secrets: boolean;
  detect_mnpi: boolean;
  mnpi_codenames: string[];
};

export type SiemPolicyConfig = {
  enabled: boolean;
  sink_provider: "sentinel" | "splunk" | "datadog" | "custom";
  format: "cef" | "json";
  endpoint_label?: string | null;
};

export type EnterpriseIamPolicyResponse = {
  id: string;
  company_id: string;
  company_slug: string;
  sso_protocol: "disabled" | "saml2" | "oidc";
  idp_provider?: string | null;
  idp_entity_id?: string | null;
  idp_sso_url?: string | null;
  has_idp_x509_cert: boolean;
  oidc_issuer_url?: string | null;
  oidc_client_id?: string | null;
  verified_domains: string[];
  enforce_sso_only: boolean;
  scim_enabled: boolean;
  has_scim_token: boolean;
  scim_last_sync_at?: string | null;
  cmek_enabled: boolean;
  cmek_kms_key_uri?: string | null;
  data_residency_region: string;
  dlp_policy: DlpPolicyConfig;
  ip_allowlist_cidrs: string[];
  siem_config: SiemPolicyConfig;
  sp_entity_id: string;
  sp_acs_url: string;
  sp_metadata_url: string;
  updated_at: string;
};

export type EnterpriseIamPolicyUpdateRequest = {
  sso_protocol: "disabled" | "saml2" | "oidc";
  idp_provider?: string | null;
  idp_entity_id?: string | null;
  idp_sso_url?: string | null;
  idp_x509_cert_pem?: string | null;
  oidc_issuer_url?: string | null;
  oidc_client_id?: string | null;
  verified_domains: string[];
  enforce_sso_only: boolean;
  scim_enabled: boolean;
  cmek_enabled: boolean;
  cmek_kms_key_uri?: string | null;
  data_residency_region: string;
  dlp_policy: DlpPolicyConfig;
  ip_allowlist_cidrs: string[];
  siem_config: SiemPolicyConfig;
};

export type SamlAssertionValidateRequest = {
  saml_xml?: string | null;
  saml_response_b64?: string | null;
  expected_audience?: string | null;
  oidc_id_token_claims?: Record<string, unknown> | null;
};

export type SamlAssertionValidateResponse = {
  valid: boolean;
  protocol: "saml2" | "oidc";
  subject_email: string;
  email_domain: string;
  issuer: string;
  audience: string;
  not_before?: string | null;
  not_on_or_after?: string | null;
  groups: string[];
  domain_verified: boolean;
  xxe_guard_enforced: boolean;
  validated_at: string;
};

export type ScimTokenIssueResponse = {
  token: string;
  token_prefix: string;
  token_sha256: string;
  scim_base_url: string;
  issued_at: string;
};

export type ScimListResponse = {
  schemas: string[];
  totalResults: number;
  startIndex: number;
  itemsPerPage: number;
  Resources: Array<{
    id: string;
    userId: string;
    userName: string;
    displayName: string;
    active: boolean;
    role: string;
  }>;
};

export type OwnerProofWallPolicyRecord = {
  id: string;
  company_id: string;
  ethical_wall_id: string;
  matter_id?: string | null;
  matter_code?: string | null;
  excluded_membership_id?: string | null;
  excluded_email?: string | null;
  excluded_role?: string | null;
  primary_custodian_membership_id?: string | null;
  primary_custodian_name?: string | null;
  secondary_custodian_membership_id?: string | null;
  secondary_custodian_name?: string | null;
  enforce_on_owners: boolean;
  approval_status: string;
  second_approved_at?: string | null;
  created_at: string;
  updated_at: string;
};

export type OwnerProofWallPolicyListResponse = {
  policies: OwnerProofWallPolicyRecord[];
};

export type AccessReviewMemberRecord = {
  membership_id: string;
  user_id: string;
  email: string;
  full_name: string;
  role: string;
  is_active: boolean;
  active_grant_count: number;
  active_wall_count: number;
  created_at: string;
};

export type CursorAccessReviewPageResponse = {
  members: AccessReviewMemberRecord[];
  next_cursor?: string | null;
  has_more: boolean;
  limit: number;
  returned_count: number;
};

export type CmekEnvelopeVerifyResponse = {
  verified: boolean;
  algorithm: string;
  kms_key_uri: string;
  data_residency_region: string;
  mumbai_residency_compliant: boolean;
  aad_tenant_bound: boolean;
  wrapped_dek_sha256: string;
  ciphertext_sha256: string;
  roundtrip_integrity_ok: boolean;
  verified_at: string;
};

export type DlpFindingRecord = {
  category:
    | "indian_pan"
    | "indian_aadhaar"
    | "indian_gstin"
    | "email_pii"
    | "phone_pii"
    | "secret_credential"
    | "mnpi_codename";
  count: number;
  replacement_token: string;
  samples_masked: string[];
};

export type DlpPromptScanResponse = {
  allowed: boolean;
  action_applied: "allow_clean" | "redacted" | "blocked";
  risk_level: "none" | "medium" | "high" | "critical";
  total_findings: number;
  redacted_prompt: string;
  findings: DlpFindingRecord[];
  scanned_at: string;
};

export type SiemPreviewResponse = {
  format: "cef" | "json";
  sink_provider: string;
  event_count: number;
  cef_lines: string[];
  json_events: Array<Record<string, unknown>>;
  generated_at: string;
};

export type DpdpComplianceJobRecord = {
  id: string;
  company_id: string;
  requested_by_membership_id?: string | null;
  approved_by_membership_id?: string | null;
  job_type: "dsar_export" | "subject_erasure";
  data_principal_identifier: string;
  status: string;
  legal_hold_checked: boolean;
  blocking_hold_ids: string[];
  manifest: Record<string, unknown>;
  receipt_sha256?: string | null;
  executed_at?: string | null;
  created_at: string;
  updated_at: string;
};

export type DpdpComplianceJobListResponse = {
  jobs: DpdpComplianceJobRecord[];
};

export type LegalBenchSuiteInfo = {
  suite_id: string;
  suite_number: number;
  title: string;
  jurisdictions: string[];
  engine_under_test: string;
  task_count: number;
  description: string;
};

export type LegalBenchSuiteCatalogResponse = {
  suites: LegalBenchSuiteInfo[];
  total_golden_tasks: number;
  release_gate_threshold: number;
};

export type LegalBenchTaskResult = {
  task_id: string;
  title: string;
  jurisdiction: string;
  passed: boolean;
  precision: number;
  recall: number;
  f1: number;
  rubric_score: number;
  expected_outcome: string;
  actual_outcome: string;
  diagnostic_note: string;
};

export type LegalBenchSuiteRunResult = {
  suite_id: string;
  suite_number: number;
  title: string;
  jurisdictions: string[];
  task_count: number;
  passed_count: number;
  precision: number;
  recall: number;
  f1: number;
  rubric_score: number;
  latency_ms: number;
  suite_passed: boolean;
  tasks: LegalBenchTaskResult[];
};

export type LegalBenchEvaluationReport = {
  run_id: string;
  release_gate_threshold: number;
  release_gate_passed: boolean;
  aggregate_precision: number;
  aggregate_recall: number;
  aggregate_f1: number;
  aggregate_rubric_score: number;
  total_suites: number;
  total_tasks: number;
  total_passed_tasks: number;
  total_latency_ms: number;
  suites: LegalBenchSuiteRunResult[];
  evaluated_at: string;
};

// ---------------------------------------------------------------------------
// Shared Client Spaces, Cross-Firm GC Panel & Zero-Seat Business Intake API
// ---------------------------------------------------------------------------

export async function listSharedSpaces(
  matterId?: string,
): Promise<SharedClientSpaceListResponse> {
  const qs = matterId ? `?matter_id=${encodeURIComponent(matterId)}` : "";
  return apiRequest<SharedClientSpaceListResponse>(`/api/shared-spaces/${qs}`);
}

export async function createSharedSpace(
  payload: SharedClientSpaceCreateRequest,
): Promise<SharedClientSpaceDetailResponse> {
  return apiRequest<SharedClientSpaceDetailResponse>("/api/shared-spaces/", {
    method: "POST",
    body: payload,
  });
}

export async function getSharedSpaceDetail(
  spaceId: string,
): Promise<SharedClientSpaceDetailResponse> {
  return apiRequest<SharedClientSpaceDetailResponse>(
    `/api/shared-spaces/${encodeURIComponent(spaceId)}`,
  );
}

export async function addSharedSpaceItem(
  spaceId: string,
  payload: SharedSpaceItemCreateRequest,
): Promise<SharedSpaceItemRecord> {
  return apiRequest<SharedSpaceItemRecord>(
    `/api/shared-spaces/${encodeURIComponent(spaceId)}/items`,
    {
      method: "POST",
      body: payload,
    },
  );
}

export async function addSharedSpaceComment(
  spaceId: string,
  payload: SharedSpaceCommentCreateRequest,
): Promise<SharedSpaceCommentRecord> {
  return apiRequest<SharedSpaceCommentRecord>(
    `/api/shared-spaces/${encodeURIComponent(spaceId)}/comments`,
    {
      method: "POST",
      body: payload,
    },
  );
}

export async function askSharedSpace(
  spaceId: string,
  question: string,
): Promise<SharedSpaceAskResponse> {
  return apiRequest<SharedSpaceAskResponse>(
    `/api/shared-spaces/${encodeURIComponent(spaceId)}/ask`,
    {
      method: "POST",
      body: { question },
    },
  );
}

export async function getGcPanelDashboard(): Promise<GcPanelDashboardResponse> {
  return apiRequest<GcPanelDashboardResponse>("/api/shared-spaces/gc-panel");
}

export async function submitZeroSeatBusinessIntake(
  companySlug: string,
  payload: ZeroSeatBusinessIntakeRequest,
): Promise<ZeroSeatBusinessIntakeResponse> {
  const bearerToken =
    payload.intake_token?.trim() || "zero-seat-portal-intake";
  return apiRequest<ZeroSeatBusinessIntakeResponse>(
    `/api/shared-spaces/business-intake/${encodeURIComponent(companySlug.trim().toLowerCase())}`,
    {
      method: "POST",
      body: payload,
      token: bearerToken,
    },
  );
}

// ---------------------------------------------------------------------------
// Enterprise IAM, Owner-Proof Walls, CMEK/DLP/SIEM/DPDP & LegalBench API
// ---------------------------------------------------------------------------

export async function getEnterpriseIamPolicy(): Promise<EnterpriseIamPolicyResponse> {
  return apiRequest<EnterpriseIamPolicyResponse>(
    "/api/enterprise-security/iam-policy",
  );
}

export async function updateEnterpriseIamPolicy(
  payload: EnterpriseIamPolicyUpdateRequest,
): Promise<EnterpriseIamPolicyResponse> {
  return apiRequest<EnterpriseIamPolicyResponse>(
    "/api/enterprise-security/iam-policy",
    {
      method: "PUT",
      body: payload,
    },
  );
}

export async function getSamlMetadataXml(): Promise<string> {
  return apiRequest<string>("/api/enterprise-security/saml/metadata.xml");
}

export async function validateSamlOrOidcAssertion(
  payload: SamlAssertionValidateRequest,
): Promise<SamlAssertionValidateResponse> {
  return apiRequest<SamlAssertionValidateResponse>(
    "/api/enterprise-security/saml/validate-assertion",
    {
      method: "POST",
      body: payload,
    },
  );
}

export async function issueScimBearerToken(): Promise<ScimTokenIssueResponse> {
  return apiRequest<ScimTokenIssueResponse>(
    "/api/enterprise-security/scim/token",
    {
      method: "POST",
    },
  );
}

export async function listScimUsers(filterExpr?: string): Promise<ScimListResponse> {
  const qs = filterExpr ? `?filter=${encodeURIComponent(filterExpr)}` : "";
  return apiRequest<ScimListResponse>(
    `/api/enterprise-security/scim/v2/Users${qs}`,
  );
}

export async function provisionScimUser(payload: {
  userName: string;
  displayName?: string;
  role?: string;
  department?: string;
  active?: boolean;
}): Promise<{ id: string; userName: string; displayName: string; active: boolean; role: string }> {
  return apiRequest(
    "/api/enterprise-security/scim/v2/Users",
    {
      method: "POST",
      body: payload,
    },
  );
}

export async function patchScimUserStatus(
  membershipId: string,
  active: boolean,
): Promise<{ id: string; userName: string; active: boolean; role: string }> {
  return apiRequest(
    `/api/enterprise-security/scim/v2/Users/${encodeURIComponent(membershipId)}`,
    {
      method: "PATCH",
      body: {
        Operations: [{ op: "Replace", path: "active", value: active }],
      },
    },
  );
}

export async function listOwnerProofWallPolicies(): Promise<OwnerProofWallPolicyListResponse> {
  return apiRequest<OwnerProofWallPolicyListResponse>(
    "/api/enterprise-security/ethical-walls/owner-proof",
  );
}

export async function initiateOwnerProofWallPolicy(
  wallId: string,
  enforceOnOwners = true,
): Promise<OwnerProofWallPolicyRecord> {
  return apiRequest<OwnerProofWallPolicyRecord>(
    `/api/enterprise-security/ethical-walls/${encodeURIComponent(wallId)}/owner-proof/initiate`,
    {
      method: "POST",
      body: { enforce_on_owners: enforceOnOwners },
    },
  );
}

export async function cosignOwnerProofWallPolicy(
  wallId: string,
): Promise<OwnerProofWallPolicyRecord> {
  return apiRequest<OwnerProofWallPolicyRecord>(
    `/api/enterprise-security/ethical-walls/${encodeURIComponent(wallId)}/owner-proof/cosign`,
    {
      method: "POST",
    },
  );
}

export async function listAccessReviewMembersCursor(params?: {
  limit?: number;
  cursor?: string | null;
}): Promise<CursorAccessReviewPageResponse> {
  const search = new URLSearchParams();
  if (params?.limit) search.set("limit", String(params.limit));
  if (params?.cursor) search.set("cursor", params.cursor);
  const qs = search.toString() ? `?${search.toString()}` : "";
  return apiRequest<CursorAccessReviewPageResponse>(
    `/api/enterprise-security/access-reviews/members-cursor${qs}`,
  );
}

export async function verifyCmekEnvelope(payload: {
  kms_key_uri?: string | null;
  data_residency_region?: string;
}): Promise<CmekEnvelopeVerifyResponse> {
  return apiRequest<CmekEnvelopeVerifyResponse>(
    "/api/enterprise-security/cmek/verify-envelope",
    {
      method: "POST",
      body: payload,
    },
  );
}

export async function scanPromptDlp(payload: {
  prompt_text: string;
  action_override?: "redact" | "block" | null;
}): Promise<DlpPromptScanResponse> {
  return apiRequest<DlpPromptScanResponse>(
    "/api/enterprise-security/dlp/scan",
    {
      method: "POST",
      body: payload,
    },
  );
}

export async function getSiemPreview(
  format: "cef" | "json" = "cef",
  limit = 25,
): Promise<SiemPreviewResponse> {
  return apiRequest<SiemPreviewResponse>(
    `/api/enterprise-security/siem/preview?format=${encodeURIComponent(format)}&limit=${limit}`,
  );
}

export async function listDpdpJobs(): Promise<DpdpComplianceJobListResponse> {
  return apiRequest<DpdpComplianceJobListResponse>(
    "/api/enterprise-security/dpdp/jobs",
  );
}

export async function createDpdpJob(payload: {
  job_type: "dsar_export" | "subject_erasure";
  data_principal_identifier: string;
  reason?: string;
}): Promise<DpdpComplianceJobRecord> {
  return apiRequest<DpdpComplianceJobRecord>(
    "/api/enterprise-security/dpdp/jobs",
    {
      method: "POST",
      body: payload,
    },
  );
}

export async function executeDpdpJob(
  jobId: string,
): Promise<DpdpComplianceJobRecord> {
  return apiRequest<DpdpComplianceJobRecord>(
    `/api/enterprise-security/dpdp/jobs/${encodeURIComponent(jobId)}/execute`,
    {
      method: "POST",
    },
  );
}

export async function listLegalBenchSuites(): Promise<LegalBenchSuiteCatalogResponse> {
  return apiRequest<LegalBenchSuiteCatalogResponse>(
    "/api/enterprise-security/legalbench/suites",
  );
}

export async function runLegalBenchEvaluation(payload?: {
  suite_ids?: string[] | null;
  release_gate_threshold?: number;
}): Promise<LegalBenchEvaluationReport> {
  return apiRequest<LegalBenchEvaluationReport>(
    "/api/enterprise-security/legalbench/run",
    {
      method: "POST",
      body: payload ?? {},
    },
  );
}
