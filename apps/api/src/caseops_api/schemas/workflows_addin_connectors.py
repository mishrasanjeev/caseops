"""Schemas for Phase 4 Agentic Workflows, Office.js Add-in, DMS/eSign & Audio Transcripts."""

from __future__ import annotations

import re
from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, Field, field_validator

from caseops_api.services.field_validation import has_letter, validate_meaningful_text

_STEP_ID_RE = re.compile(r"^[A-Za-z][A-Za-z0-9_-]{0,79}$")
_WORKFLOW_SLUG_RE = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")

# ---------------------------------------------------------------------------
# 1. Agentic Workflows & No-Code DAG Builder (GAP-30)
# ---------------------------------------------------------------------------

AgentNodeTypeLiteral = Literal[
    "document_ingest",
    "classify",
    "vault_extract",
    "hybrid_research",
    "shepards_verify",
    "playbook_redline",
    "draft_section",
    "conditional_branch",
    "human_approval_checkpoint",
]

AgentWorkflowCategoryLiteral = Literal[
    "litigation",
    "corporate_ma",
    "contracting",
    "ip_prosecution",
    "regulatory_gc",
]


class AgentWorkflowStepSpec(BaseModel):
    step_id: str = Field(..., min_length=1, max_length=80)
    node_type: AgentNodeTypeLiteral
    title: str = Field(..., min_length=2, max_length=200)
    description: str = Field(default="", max_length=1000)
    depends_on: list[str] = Field(default_factory=list)
    config: dict[str, Any] = Field(default_factory=dict)


class BuiltinAgentWorkflowItem(BaseModel):
    key: str
    name: str
    category: AgentWorkflowCategoryLiteral
    category_label: str
    description: str
    has_hitl_checkpoint: bool
    steps: list[AgentWorkflowStepSpec]


class AgentWorkflowCatalogResponse(BaseModel):
    total_builtin_agents: int
    categories: list[str]
    supported_node_types: list[str]
    durable_backend_mode: str
    temporal_workflow_type: str
    agents: list[BuiltinAgentWorkflowItem]


class AgentWorkflowTemplateCreateRequest(BaseModel):
    slug: str | None = Field(default=None, max_length=96)
    name: str = Field(..., min_length=3, max_length=255)
    category: AgentWorkflowCategoryLiteral
    description: str = Field(..., min_length=5, max_length=4000)
    steps: list[AgentWorkflowStepSpec] = Field(..., min_length=1, max_length=40)

    @field_validator("slug")
    @classmethod
    def _validate_slug(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip().lower()
        if not cleaned:
            return None
        if not _WORKFLOW_SLUG_RE.match(cleaned) or not has_letter(cleaned):
            raise ValueError(
                "Workflow slug must use lowercase letters, numbers, and hyphens, "
                "and contain at least one letter."
            )
        return cleaned

    @field_validator("name")
    @classmethod
    def _validate_name(cls, value: str) -> str:
        cleaned = validate_meaningful_text(
            value,
            field_label="Template name",
            required=True,
            min_length=3,
            max_length=255,
            allow_multiline=False,
        )
        assert cleaned is not None
        return cleaned

    @field_validator("description")
    @classmethod
    def _validate_description(cls, value: str) -> str:
        cleaned = validate_meaningful_text(
            value,
            field_label="Workflow description",
            required=True,
            min_length=5,
            max_length=4000,
            allow_multiline=True,
        )
        assert cleaned is not None
        return cleaned

    @field_validator("steps")
    @classmethod
    def _validate_steps(cls, steps: list[AgentWorkflowStepSpec]) -> list[AgentWorkflowStepSpec]:
        validated: list[AgentWorkflowStepSpec] = []
        seen_ids: set[str] = set()
        for idx, step in enumerate(steps, start=1):
            step_id = (step.step_id or "").strip()
            if not _STEP_ID_RE.match(step_id):
                raise ValueError(
                    f"Step {idx} ID must start with a letter and use only letters, numbers, "
                    "underscores, or hyphens."
                )
            if step_id in seen_ids:
                raise ValueError(f"Duplicate step ID '{step_id}' in workflow template.")
            seen_ids.add(step_id)
            title = validate_meaningful_text(
                step.title,
                field_label=f"Step {idx} title",
                required=True,
                min_length=2,
                max_length=200,
                allow_multiline=False,
            )
            assert title is not None
            description = ""
            if step.description and step.description.strip():
                validated_desc = validate_meaningful_text(
                    step.description,
                    field_label=f"Step {idx} description",
                    required=False,
                    min_length=2,
                    max_length=1000,
                    allow_multiline=True,
                )
                description = validated_desc or ""
            validated.append(
                step.model_copy(
                    update={
                        "step_id": step_id,
                        "title": title,
                        "description": description,
                    }
                )
            )
        return validated


class AgentWorkflowTemplateRecord(BaseModel):
    id: str
    company_id: str
    created_by_membership_id: str | None
    slug: str
    name: str
    category: str
    description: str
    steps: list[AgentWorkflowStepSpec]
    topological_order: list[str]
    is_system_seeded: bool
    is_active: bool
    created_at: datetime
    updated_at: datetime


class AgentWorkflowTemplateListResponse(BaseModel):
    templates: list[AgentWorkflowTemplateRecord]


class AgentWorkflowRunCreateRequest(BaseModel):
    builtin_template_key: str | None = Field(default=None, max_length=96)
    template_id: str | None = Field(default=None, max_length=36)
    matter_id: str | None = Field(default=None, max_length=36)
    inputs: dict[str, Any] = Field(default_factory=dict)
    auto_approve: bool = False


class AgentWorkflowStepResultRecord(BaseModel):
    step_id: str
    node_type: str
    title: str
    status: Literal["completed", "awaiting_approval", "skipped", "rejected", "approved"]
    summary: str
    artifacts: dict[str, Any] = Field(default_factory=dict)
    executed_at: str


class AgentWorkflowRunRecord(BaseModel):
    id: str
    company_id: str
    template_id: str | None
    matter_id: str | None
    triggered_by_membership_id: str | None
    approved_by_membership_id: str | None
    workflow_name: str
    builtin_template_key: str | None
    temporal_workflow_id: str | None
    durable_dispatch_mode: str
    status: str
    current_step_id: str | None
    inputs_json: dict[str, Any]
    step_results: list[AgentWorkflowStepResultRecord]
    final_output_markdown: str | None
    approval_note: str | None
    started_at: datetime | None
    completed_at: datetime | None
    created_at: datetime
    updated_at: datetime


class AgentWorkflowRunListResponse(BaseModel):
    runs: list[AgentWorkflowRunRecord]


class AgentWorkflowDecisionRequest(BaseModel):
    approved: bool
    note: str | None = Field(default=None, max_length=2000)


# ---------------------------------------------------------------------------
# 2. Audio, Hearing Recording & Deposition Transcript Intelligence (GAP-05)
# ---------------------------------------------------------------------------

IndicLanguageCodeLiteral = Literal[
    "en-IN",
    "hi-IN",
    "ta-IN",
    "mr-IN",
    "bn-IN",
    "te-IN",
    "kn-IN",
]

RecordingKindLiteral = Literal[
    "court_hearing",
    "deposition",
    "arbitration_sitting",
    "witness_interview",
    "client_conference",
]


class AudioTranscriptSegment(BaseModel):
    segment_index: int
    speaker: str
    start_ms: int
    end_ms: int
    timestamp_label: str
    text: str


class AudioTranscriptContradiction(BaseModel):
    contradiction_id: str
    severity: Literal["high", "medium"]
    timestamp_label: str
    speaker: str
    oral_statement: str
    pleading_excerpt: str
    conflict_type: str
    explanation: str


class AudioTranscriptIngestRequest(BaseModel):
    title: str = Field(..., min_length=2, max_length=255)
    recording_kind: RecordingKindLiteral = "court_hearing"
    language_code: IndicLanguageCodeLiteral = "en-IN"
    transcript_or_caption_text: str = Field(..., min_length=5, max_length=500_000)
    media_filename: str | None = Field(default=None, max_length=255)
    duration_seconds: int = Field(default=0, ge=0, le=86400)
    matter_id: str | None = Field(default=None, max_length=36)
    pleading_reference_text: str | None = Field(default=None, max_length=250_000)


class AudioTranscriptRecordResponse(BaseModel):
    id: str
    company_id: str
    matter_id: str | None
    created_by_membership_id: str | None
    title: str
    recording_kind: str
    language_code: str
    duration_seconds: int
    media_filename: str | None
    media_sha256: str | None
    full_transcript_text: str
    segments: list[AudioTranscriptSegment]
    summary_markdown: str | None
    contradictions: list[AudioTranscriptContradiction]
    created_at: datetime
    updated_at: datetime


class AudioTranscriptListResponse(BaseModel):
    transcripts: list[AudioTranscriptRecordResponse]


class AudioTranscriptSearchHit(BaseModel):
    transcript_id: str
    title: str
    matter_id: str | None
    recording_kind: str
    language_code: str
    segment_index: int
    timestamp_label: str
    start_ms: int
    speaker: str
    matched_text: str


class AudioTranscriptSearchResponse(BaseModel):
    query: str
    total_hits: int
    hits: list[AudioTranscriptSearchHit]


# ---------------------------------------------------------------------------
# 3. CaseOps for Microsoft Word & Outlook Office.js Add-in (GAP-34)
# ---------------------------------------------------------------------------

WordCitationBadgeLiteral = Literal[
    "valid_good_law",
    "adverse_treatment",
    "repealed_code_caution",
    "unverified_quote",
    "unresolved_citation",
]


class WordPlaybookReviewRequest(BaseModel):
    document_text: str = Field(..., min_length=10, max_length=300_000)
    party_stance: Literal["customer", "vendor", "mutual", "licensor", "licensee"] = "customer"
    contract_type: str = Field(default="msa", min_length=2, max_length=64)


class WordPlaybookRedlineFinding(BaseModel):
    clause_id: str
    clause_heading: str
    severity: Literal["high", "medium", "low"]
    original_excerpt: str
    replacement_text: str
    rationale: str
    ooxml_tracked_change: str


class WordPlaybookReviewResponse(BaseModel):
    contract_type: str
    party_stance: str
    risk_score: int
    total_findings: int
    findings: list[WordPlaybookRedlineFinding]
    combined_package_ooxml: str


class WordVerifyCitationsRequest(BaseModel):
    document_text: str = Field(..., min_length=10, max_length=300_000)


class WordCitationVerificationItem(BaseModel):
    item_id: str
    kind: Literal["case_citation", "statute_reference", "quoted_passage"]
    raw_reference: str
    badge: WordCitationBadgeLiteral
    resolved_title: str | None = None
    authority_id: str | None = None
    crosswalk_replacement: str | None = None
    detail: str


class WordVerifyCitationsResponse(BaseModel):
    total_checked: int
    badge_counts: dict[str, int]
    items: list[WordCitationVerificationItem]


class WordProofreadRequest(BaseModel):
    document_text: str = Field(..., min_length=5, max_length=300_000)


class WordProofreadIssue(BaseModel):
    issue_id: str
    category: Literal[
        "undefined_defined_term",
        "unused_defined_term",
        "broken_cross_reference",
        "ambiguous_date_format",
    ]
    severity: Literal["high", "medium", "low"]
    token: str
    message: str
    suggested_fix: str


class WordProofreadResponse(BaseModel):
    total_issues: int
    defined_terms_found: list[str]
    section_numbers_found: list[str]
    issues: list[WordProofreadIssue]
    auto_corrected_preview: str


class OutlookFileEmailRequest(BaseModel):
    matter_id: str = Field(..., min_length=1, max_length=36)
    subject: str = Field(..., min_length=1, max_length=400)
    sender: str = Field(..., min_length=3, max_length=320)
    received_at_iso: str | None = Field(default=None, max_length=64)
    body_text: str = Field(..., min_length=1, max_length=250_000)
    attachment_names: list[str] = Field(default_factory=list)
    external_message_id: str | None = Field(default=None, max_length=120)


class OutlookExtractedDeadlineItem(BaseModel):
    kind: Literal["hearing_date", "statutory_limitation", "action_item"]
    date_iso: str | None = None
    display_date_dmy: str | None = None
    title: str
    source_excerpt: str
    priority: Literal["high", "medium", "normal"]


class OutlookAttachmentRiskItem(BaseModel):
    filename: str
    extension: str
    risk_flag: Literal["clean_legal_format", "macro_or_archive_caution", "review_required"]
    note: str


class OutlookFileEmailResponse(BaseModel):
    matter_id: str
    communication_id: str
    matter_note_id: str
    filed_subject: str
    filed_at_dmy: str
    extracted_deadlines: list[OutlookExtractedDeadlineItem]
    action_items: list[str]
    attachment_summaries: list[OutlookAttachmentRiskItem]


# ---------------------------------------------------------------------------
# 4. Enterprise DMS, Microsoft 365, Google Workspace Export & eSign (GAP-35/36)
# ---------------------------------------------------------------------------

EnterpriseProviderKeyLiteral = Literal[
    "m365_outlook",
    "m365_onedrive",
    "m365_sharepoint",
    "imanage_work",
    "netdocuments",
    "docusign",
    "aadhaar_esign",
]


class EnterpriseConnectorUpsertRequest(BaseModel):
    display_name: str = Field(..., min_length=2, max_length=160)
    status: Literal["configured", "active", "paused", "disabled"] = "active"
    endpoint_url: str | None = Field(default=None, max_length=512)
    tenant_external_id: str | None = Field(default=None, max_length=160)
    mirror_ethical_walls: bool = True
    settings_json: dict[str, Any] = Field(default_factory=dict)


class EnterpriseConnectorRecord(BaseModel):
    id: str
    company_id: str
    configured_by_membership_id: str | None
    provider_key: str
    provider_category: str
    display_name: str
    status: str
    endpoint_url: str | None
    tenant_external_id: str | None
    mirror_ethical_walls: bool
    settings_json: dict[str, Any]
    last_synced_at: datetime | None
    last_error: str | None
    created_at: datetime
    updated_at: datetime


class EnterpriseConnectorListResponse(BaseModel):
    connectors: list[EnterpriseConnectorRecord]
    supported_providers: list[dict[str, Any]]


class EthicalWallAclPayload(BaseModel):
    matter_id: str
    restricted_access: bool
    excluded_membership_ids: list[str]
    excluded_team_ids: list[str]
    granted_membership_ids: list[str]
    granted_team_ids: list[str]
    policy_digest_sha256: str


class ConnectorSyncPreviewRequest(BaseModel):
    matter_id: str | None = Field(default=None, max_length=36)
    folder_or_workspace_ref: str | None = Field(default=None, max_length=255)
    sample_mime_types: list[str] = Field(default_factory=list)


class ConnectorSyncPreviewResponse(BaseModel):
    provider_key: str
    connector_status: str
    synced_at: datetime
    workspace_target: str
    ethical_wall_acl: EthicalWallAclPayload | None
    google_export_resolutions: list[dict[str, str]]
    preview_items: list[dict[str, Any]]


class DmsCheckinRequest(BaseModel):
    matter_id: str = Field(..., min_length=1, max_length=36)
    document_title: str = Field(..., min_length=2, max_length=255)
    filename: str = Field(..., min_length=3, max_length=255)
    content_text_or_ooxml: str = Field(..., min_length=1, max_length=300_000)
    version_comment: str = Field(default="Redlined in CaseOps", max_length=500)
    cabinet_or_library_id: str | None = Field(default=None, max_length=160)


class DmsCheckinResponse(BaseModel):
    provider_key: str
    matter_id: str
    dms_document_number: str
    version_number: int
    content_sha256: str
    cabinet_or_library_id: str
    checked_in_at_dmy: str
    ethical_wall_acl_mirrored: bool
    ethical_wall_acl: EthicalWallAclPayload | None


class ESignSignerSpec(BaseModel):
    name: str = Field(..., min_length=2, max_length=160)
    email: str = Field(..., min_length=3, max_length=320)
    role_label: str = Field(default="Signatory", max_length=80)
    routing_order: int = Field(default=1, ge=1, le=20)
    aadhaar_virtual_id_last4: str | None = Field(default=None, max_length=4)


class ESignHandoffRequest(BaseModel):
    provider_key: Literal["docusign", "aadhaar_esign"]
    matter_id: str | None = Field(default=None, max_length=36)
    document_title: str = Field(..., min_length=2, max_length=255)
    document_sha256: str | None = Field(default=None, max_length=64)
    document_text: str | None = Field(default=None, max_length=300_000)
    signers: list[ESignSignerSpec] = Field(..., min_length=1, max_length=20)
    estamp_state_code: str | None = Field(default="MH", max_length=8)


class ESignHandoffResponse(BaseModel):
    provider_key: str
    envelope_id: str
    status: str
    matter_id: str | None
    document_title: str
    document_sha256: str
    signing_ceremony_url: str
    compliance_profile: dict[str, Any]
    signers: list[dict[str, Any]]
    created_at_dmy: str


class GoogleWorkspaceExportMapItem(BaseModel):
    source_mime_type: str
    target_format: str
    target_mime_type: str
    file_extension: str


class GoogleWorkspaceExportMapResponse(BaseModel):
    exports: list[GoogleWorkspaceExportMapItem]
