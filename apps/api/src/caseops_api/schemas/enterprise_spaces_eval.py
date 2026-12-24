"""Schemas for Phase 5 Shared Client Spaces, Enterprise IAM, DPDP & LegalBench."""

from __future__ import annotations

from datetime import date, datetime
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

from caseops_api.services.field_validation import validate_meaningful_text

SharedItemType = Literal[
    "document",
    "vault_review_table",
    "clause_redline",
    "deliverable",
]
SharedActorSide = Literal["firm", "client", "outside_counsel"]
SharedItemStatus = Literal[
    "shared",
    "awaiting_client_review",
    "awaiting_firm_redline",
    "agreed",
]
SharedCommentStance = Literal["comment", "accept", "counter_redline", "escalate"]
BusinessIntakeCategory = Literal[
    "contract_review",
    "vendor_onboarding",
    "dispute_notice",
    "regulatory_query",
    "employment",
]
BusinessIntakeUrgency = Literal["low", "medium", "high", "urgent"]
SsoProtocolLiteral = Literal["disabled", "saml2", "oidc"]
DpdpJobTypeLiteral = Literal["dsar_export", "subject_erasure"]


# ---------------------------------------------------------------------------
# 1. Shared Client Spaces, Cross-Firm GC Panel & Zero-Seat Business Intake
# ---------------------------------------------------------------------------


class SharedSpaceParticipantRecord(BaseModel):
    email: str = Field(min_length=3, max_length=320)
    full_name: str = Field(min_length=1, max_length=255)
    organization: str | None = Field(default=None, max_length=255)
    side: SharedActorSide = "client"


class SharedSpaceCommentRecord(BaseModel):
    comment_id: str
    item_id: str
    clause_ref: str | None = None
    stance: SharedCommentStance = "comment"
    proposed_redline_text: str | None = None
    body: str
    author_name: str
    author_side: SharedActorSide = "firm"
    created_at: datetime


class SharedSpaceItemRecord(BaseModel):
    item_id: str
    item_type: SharedItemType
    title: str
    content_text: str
    clause_ref: str | None = None
    vault_review_table_id: str | None = None
    table_rows_snapshot: list[dict[str, Any]] = Field(default_factory=list)
    shared_by_name: str
    shared_by_side: SharedActorSide = "firm"
    turnaround_due_on: date | None = None
    status: SharedItemStatus = "shared"
    comments: list[SharedSpaceCommentRecord] = Field(default_factory=list)
    shared_at: datetime


class SharedClientSpaceCreateRequest(BaseModel):
    name: str = Field(min_length=2, max_length=255)
    space_slug: str | None = Field(default=None, max_length=96)
    description: str | None = Field(default=None, max_length=4000)
    matter_id: str | None = Field(default=None, max_length=36)
    vault_id: str | None = Field(default=None, max_length=36)
    client_id: str | None = Field(default=None, max_length=36)
    allow_client_uploads: bool = True
    allow_shared_ai_qa: bool = True
    require_portal_mfa: bool = False
    participants: list[SharedSpaceParticipantRecord] = Field(default_factory=list)

    @field_validator("name")
    @classmethod
    def _validate_name(cls, value: str) -> str:
        result = validate_meaningful_text(
            value, field_label="Shared space name", required=True, min_length=2, max_length=255
        )
        assert result is not None
        return result

    @field_validator("description")
    @classmethod
    def _validate_description(cls, value: str | None) -> str | None:
        return validate_meaningful_text(
            value,
            field_label="Description",
            required=False,
            min_length=2,
            max_length=4000,
            allow_multiline=True,
        )

    @field_validator("participants")
    @classmethod
    def _validate_participants(
        cls,
        values: list[SharedSpaceParticipantRecord],
    ) -> list[SharedSpaceParticipantRecord]:
        from caseops_api.services.field_validation import validate_person_or_org_name

        validated: list[SharedSpaceParticipantRecord] = []
        for row in values:
            cleaned_name = validate_person_or_org_name(
                row.full_name,
                field_label="Participant name",
                required=True,
                min_length=2,
                max_length=255,
            )
            assert cleaned_name is not None
            validated.append(row.model_copy(update={"full_name": cleaned_name}))
        return validated


class SharedClientSpaceRecord(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    company_id: str
    matter_id: str | None = None
    matter_code: str | None = None
    matter_title: str | None = None
    vault_id: str | None = None
    vault_name: str | None = None
    client_id: str | None = None
    client_name: str | None = None
    created_by_membership_id: str | None = None
    name: str
    space_slug: str
    description: str | None = None
    status: str
    allow_client_uploads: bool
    allow_shared_ai_qa: bool
    require_portal_mfa: bool
    shared_item_count: int = 0
    comment_count: int = 0
    participants: list[SharedSpaceParticipantRecord] = Field(default_factory=list)
    created_at: datetime
    updated_at: datetime


class SharedClientSpaceDetailResponse(SharedClientSpaceRecord):
    items: list[SharedSpaceItemRecord] = Field(default_factory=list)


class SharedClientSpaceListResponse(BaseModel):
    spaces: list[SharedClientSpaceRecord]
    total: int


class SharedSpaceItemCreateRequest(BaseModel):
    item_type: SharedItemType = "document"
    title: str = Field(min_length=2, max_length=255)
    content_text: str = Field(default="", max_length=120_000)
    vault_review_table_id: str | None = Field(default=None, max_length=36)
    clause_ref: str | None = Field(default=None, max_length=120)
    shared_by_side: SharedActorSide = "firm"
    turnaround_due_on: date | None = None
    status: SharedItemStatus = "shared"

    @field_validator("title")
    @classmethod
    def _validate_title(cls, value: str) -> str:
        result = validate_meaningful_text(
            value, field_label="Item title", required=True, min_length=2, max_length=255
        )
        assert result is not None
        return result


class SharedSpaceCommentCreateRequest(BaseModel):
    item_id: str = Field(min_length=1, max_length=64)
    clause_ref: str | None = Field(default=None, max_length=120)
    stance: SharedCommentStance = "comment"
    proposed_redline_text: str | None = Field(default=None, max_length=20_000)
    body: str = Field(min_length=1, max_length=10_000)
    author_side: SharedActorSide = "firm"

    @field_validator("body")
    @classmethod
    def _validate_body(cls, value: str) -> str:
        result = validate_meaningful_text(
            value,
            field_label="Comment",
            required=True,
            min_length=2,
            max_length=10_000,
            allow_multiline=True,
        )
        assert result is not None
        return result


class SharedSpaceCitation(BaseModel):
    item_id: str
    citation_label: str
    title: str
    item_type: SharedItemType
    excerpt: str


class SharedSpaceAskRequest(BaseModel):
    question: str = Field(min_length=3, max_length=4000)


class SharedSpaceAskResponse(BaseModel):
    space_id: str
    question: str
    answer: str
    citations: list[SharedSpaceCitation]
    isolated_to_space: bool = True
    excluded_internal_notes: bool = True
    shared_items_evaluated: int
    generated_at: datetime


class GcPanelSpendSummary(BaseModel):
    currency: str = "INR"
    total_budget_minor: int = 0
    total_billed_minor: int = 0
    total_approved_minor: int = 0
    utilization_pct: float = 0.0


class GcPanelFirmRow(BaseModel):
    counsel_id: str
    firm_name: str
    firm_city: str | None = None
    panel_status: str
    active_assignments: int = 0
    budget_minor: int = 0
    billed_minor: int = 0
    approved_minor: int = 0
    currency: str = "INR"


class GcPanelDeliverableRow(BaseModel):
    space_id: str
    space_name: str
    matter_id: str | None = None
    item_id: str
    title: str
    item_type: SharedItemType
    shared_by_side: SharedActorSide
    turnaround_due_on: date | None = None
    is_overdue: bool = False
    status: SharedItemStatus


class GcPanelDashboardResponse(BaseModel):
    company_slug: str
    as_of_date: date
    active_shared_spaces_count: int
    active_shared_matters_count: int
    outside_counsel_firms_count: int
    pending_deliverables_count: int
    overdue_deliverables_count: int
    on_track_sla_pct: float
    avg_redline_turnaround_hours: float
    spend_summary: GcPanelSpendSummary
    firms: list[GcPanelFirmRow]
    pending_deliverables: list[GcPanelDeliverableRow]


class ZeroSeatBusinessIntakeRequest(BaseModel):
    requester_name: str = Field(min_length=2, max_length=255)
    requester_email: str = Field(min_length=5, max_length=320)
    business_unit: str = Field(min_length=2, max_length=120)
    category: BusinessIntakeCategory = "contract_review"
    title: str = Field(min_length=3, max_length=255)
    counterparty_name: str | None = Field(default=None, max_length=255)
    urgency: BusinessIntakeUrgency = "medium"
    desired_by: date | None = None
    contract_value_inr: int | None = Field(default=None, ge=0)
    description: str = Field(min_length=10, max_length=20_000)
    intake_token: str | None = Field(default=None, max_length=255)


class ZeroSeatBusinessIntakeResponse(BaseModel):
    intake_request_id: str
    tracking_reference: str
    company_slug: str
    company_name: str
    title: str
    category: BusinessIntakeCategory
    assigned_priority: str
    recommended_practice_area: str
    target_sla_hours: int
    conflict_precheck_status: Literal[
        "clear",
        "potential_match_flagged_for_legal",
        "pending_legal_review",
        "not_applicable",
    ]
    conflict_precheck_summary: str
    seat_consumed: bool = False
    submitted_at: datetime


# ---------------------------------------------------------------------------
# 2. Enterprise IAM (SAML 2.0 / OIDC / SCIM 2.0), Owner-Proof Walls & Cursor Reviews
# ---------------------------------------------------------------------------


class DlpPolicyConfig(BaseModel):
    enabled: bool = True
    action: Literal["redact", "block"] = "redact"
    detect_indian_pan: bool = True
    detect_aadhaar: bool = True
    detect_gstin: bool = True
    detect_contact_pii: bool = True
    detect_secrets: bool = True
    detect_mnpi: bool = True
    mnpi_codenames: list[str] = Field(default_factory=list)


class SiemPolicyConfig(BaseModel):
    enabled: bool = False
    sink_provider: Literal["sentinel", "splunk", "datadog", "custom"] = "sentinel"
    format: Literal["cef", "json"] = "cef"
    endpoint_label: str | None = None


class EnterpriseIamPolicyUpdateRequest(BaseModel):
    sso_protocol: SsoProtocolLiteral = "disabled"
    idp_provider: str | None = Field(default=None, max_length=48)
    idp_entity_id: str | None = Field(default=None, max_length=512)
    idp_sso_url: str | None = Field(default=None, max_length=512)
    idp_x509_cert_pem: str | None = Field(default=None, max_length=16_000)
    oidc_issuer_url: str | None = Field(default=None, max_length=512)
    oidc_client_id: str | None = Field(default=None, max_length=255)
    verified_domains: list[str] = Field(default_factory=list)
    enforce_sso_only: bool = False
    scim_enabled: bool = False
    cmek_enabled: bool = False
    cmek_kms_key_uri: str | None = Field(default=None, max_length=512)
    data_residency_region: str = Field(default="asia-south1", max_length=32)
    dlp_policy: DlpPolicyConfig = Field(default_factory=DlpPolicyConfig)
    ip_allowlist_cidrs: list[str] = Field(default_factory=list)
    siem_config: SiemPolicyConfig = Field(default_factory=SiemPolicyConfig)


class EnterpriseIamPolicyResponse(BaseModel):
    id: str
    company_id: str
    company_slug: str
    sso_protocol: str
    idp_provider: str | None = None
    idp_entity_id: str | None = None
    idp_sso_url: str | None = None
    has_idp_x509_cert: bool = False
    oidc_issuer_url: str | None = None
    oidc_client_id: str | None = None
    verified_domains: list[str]
    enforce_sso_only: bool
    scim_enabled: bool
    has_scim_token: bool
    scim_last_sync_at: datetime | None = None
    cmek_enabled: bool
    cmek_kms_key_uri: str | None = None
    data_residency_region: str
    dlp_policy: DlpPolicyConfig
    ip_allowlist_cidrs: list[str]
    siem_config: SiemPolicyConfig
    sp_entity_id: str
    sp_acs_url: str
    sp_metadata_url: str
    updated_at: datetime


class SamlAssertionValidateRequest(BaseModel):
    saml_xml: str | None = Field(default=None, max_length=200_000)
    saml_response_b64: str | None = Field(default=None, max_length=300_000)
    expected_audience: str | None = Field(default=None, max_length=512)
    oidc_id_token_claims: dict[str, Any] | None = None


class SamlAssertionValidateResponse(BaseModel):
    valid: bool
    protocol: Literal["saml2", "oidc"]
    subject_email: str
    email_domain: str
    issuer: str
    audience: str
    not_before: datetime | None = None
    not_on_or_after: datetime | None = None
    groups: list[str] = Field(default_factory=list)
    domain_verified: bool
    xxe_guard_enforced: bool = True
    validated_at: datetime


class ScimTokenIssueResponse(BaseModel):
    token: str
    token_prefix: str
    token_sha256: str
    scim_base_url: str
    issued_at: datetime


class ScimNameInput(BaseModel):
    givenName: str | None = None
    familyName: str | None = None
    formatted: str | None = None


class ScimEmailEntry(BaseModel):
    value: str
    primary: bool = True
    type: str = "work"


class ScimRoleEntry(BaseModel):
    value: str
    primary: bool = True


class ScimUserCreateRequest(BaseModel):
    schemas: list[str] = Field(
        default_factory=lambda: ["urn:ietf:params:scim:schemas:core:2.0:User"]
    )
    userName: str = Field(min_length=3, max_length=320)
    displayName: str | None = Field(default=None, max_length=255)
    name: ScimNameInput | None = None
    emails: list[ScimEmailEntry] = Field(default_factory=list)
    active: bool = True
    roles: list[ScimRoleEntry] = Field(default_factory=list)
    role: str | None = Field(default=None, max_length=32)
    department: str | None = Field(default=None, max_length=160)
    externalId: str | None = Field(default=None, max_length=120)


class ScimPatchOperation(BaseModel):
    op: str = "Replace"
    path: str | None = None
    value: Any = None


class ScimUserPatchRequest(BaseModel):
    schemas: list[str] = Field(
        default_factory=lambda: ["urn:ietf:params:scim:api:messages:2.0:PatchOp"]
    )
    Operations: list[ScimPatchOperation] = Field(default_factory=list)
    active: bool | None = None
    role: str | None = None


class ScimUserResource(BaseModel):
    schemas: list[str] = Field(
        default_factory=lambda: ["urn:ietf:params:scim:schemas:core:2.0:User"]
    )
    id: str
    userId: str
    userName: str
    displayName: str
    name: ScimNameInput
    emails: list[ScimEmailEntry]
    active: bool
    role: str
    roles: list[ScimRoleEntry]
    meta: dict[str, Any]


class ScimListResponse(BaseModel):
    schemas: list[str] = Field(
        default_factory=lambda: ["urn:ietf:params:scim:api:messages:2.0:ListResponse"]
    )
    totalResults: int
    startIndex: int = 1
    itemsPerPage: int
    Resources: list[dict[str, Any]]


class OwnerProofWallInitiateRequest(BaseModel):
    enforce_on_owners: bool = True


class OwnerProofWallPolicyRecord(BaseModel):
    id: str
    company_id: str
    ethical_wall_id: str
    matter_id: str | None = None
    matter_code: str | None = None
    excluded_membership_id: str | None = None
    excluded_email: str | None = None
    excluded_role: str | None = None
    primary_custodian_membership_id: str | None = None
    primary_custodian_name: str | None = None
    secondary_custodian_membership_id: str | None = None
    secondary_custodian_name: str | None = None
    enforce_on_owners: bool
    approval_status: str
    second_approved_at: datetime | None = None
    created_at: datetime
    updated_at: datetime


class OwnerProofWallPolicyListResponse(BaseModel):
    policies: list[OwnerProofWallPolicyRecord]


class AccessReviewMemberRecord(BaseModel):
    membership_id: str
    user_id: str
    email: str
    full_name: str
    role: str
    is_active: bool
    active_grant_count: int
    active_wall_count: int
    created_at: datetime


class CursorAccessReviewPageResponse(BaseModel):
    members: list[AccessReviewMemberRecord]
    next_cursor: str | None = None
    has_more: bool
    limit: int
    returned_count: int


# ---------------------------------------------------------------------------
# 3. Cloud KMS CMEK, Outbound Prompt DLP, SIEM & India DPDP Act 2023
# ---------------------------------------------------------------------------


class CmekEnvelopeVerifyRequest(BaseModel):
    kms_key_uri: str | None = Field(default=None, max_length=512)
    data_residency_region: str = Field(default="asia-south1", max_length=32)


class CmekEnvelopeVerifyResponse(BaseModel):
    verified: bool
    algorithm: str = "AES-256-GCM"
    kms_key_uri: str
    data_residency_region: str
    mumbai_residency_compliant: bool
    aad_tenant_bound: bool = True
    wrapped_dek_sha256: str
    ciphertext_sha256: str
    roundtrip_integrity_ok: bool
    verified_at: datetime


class DlpFindingRecord(BaseModel):
    category: Literal[
        "indian_pan",
        "indian_aadhaar",
        "indian_gstin",
        "email_pii",
        "phone_pii",
        "secret_credential",
        "mnpi_codename",
    ]
    count: int
    replacement_token: str
    samples_masked: list[str] = Field(default_factory=list)


class DlpPromptScanRequest(BaseModel):
    prompt_text: str = Field(min_length=1, max_length=50_000)
    action_override: Literal["redact", "block"] | None = None


class DlpPromptScanResponse(BaseModel):
    allowed: bool
    action_applied: Literal["allow_clean", "redacted", "blocked"]
    risk_level: Literal["none", "medium", "high", "critical"]
    total_findings: int
    redacted_prompt: str
    findings: list[DlpFindingRecord]
    scanned_at: datetime


class SiemPreviewResponse(BaseModel):
    format: Literal["cef", "json"]
    sink_provider: str
    event_count: int
    cef_lines: list[str]
    json_events: list[dict[str, Any]]
    generated_at: datetime


class DpdpJobCreateRequest(BaseModel):
    job_type: DpdpJobTypeLiteral
    data_principal_identifier: str = Field(min_length=3, max_length=255)
    reason: str | None = Field(default=None, max_length=1000)


class DpdpComplianceJobRecord(BaseModel):
    id: str
    company_id: str
    requested_by_membership_id: str | None = None
    approved_by_membership_id: str | None = None
    job_type: str
    data_principal_identifier: str
    status: str
    legal_hold_checked: bool
    blocking_hold_ids: list[str] = Field(default_factory=list)
    manifest: dict[str, Any] = Field(default_factory=dict)
    receipt_sha256: str | None = None
    executed_at: datetime | None = None
    created_at: datetime
    updated_at: datetime


class DpdpComplianceJobListResponse(BaseModel):
    jobs: list[DpdpComplianceJobRecord]


# ---------------------------------------------------------------------------
# 4. CaseOps LegalBench Continuous Substantive Evaluation Suite (GAP-40)
# ---------------------------------------------------------------------------


class LegalBenchSuiteInfo(BaseModel):
    suite_id: str
    suite_number: int
    title: str
    jurisdictions: list[str]
    engine_under_test: str
    task_count: int
    description: str


class LegalBenchSuiteCatalogResponse(BaseModel):
    suites: list[LegalBenchSuiteInfo]
    total_golden_tasks: int
    release_gate_threshold: float = 0.90


class LegalBenchRunRequest(BaseModel):
    suite_ids: list[str] | None = None
    release_gate_threshold: float = Field(default=0.90, ge=0.50, le=1.0)


class LegalBenchTaskResult(BaseModel):
    task_id: str
    title: str
    jurisdiction: str
    passed: bool
    precision: float
    recall: float
    f1: float
    rubric_score: float
    expected_outcome: str
    actual_outcome: str
    diagnostic_note: str


class LegalBenchSuiteRunResult(BaseModel):
    suite_id: str
    suite_number: int
    title: str
    jurisdictions: list[str]
    task_count: int
    passed_count: int
    precision: float
    recall: float
    f1: float
    rubric_score: float
    latency_ms: float
    suite_passed: bool
    tasks: list[LegalBenchTaskResult]


class LegalBenchEvaluationReport(BaseModel):
    run_id: str
    release_gate_threshold: float
    release_gate_passed: bool
    aggregate_precision: float
    aggregate_recall: float
    aggregate_f1: float
    aggregate_rubric_score: float
    total_suites: int
    total_tasks: int
    total_passed_tasks: int
    total_latency_ms: float
    suites: list[LegalBenchSuiteRunResult]
    evaluated_at: datetime
