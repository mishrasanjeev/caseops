from __future__ import annotations

import re
from datetime import date, datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

CaseTrackingUpdateTypeLiteral = Literal[
    "new_order",
    "new_judgment",
    "hearing_update",
    "status_change",
    "case_metadata_change",
]


class CaseTrackingProviderStatusResponse(BaseModel):
    enabled: bool
    provider: str
    configured: bool
    reason: str | None = None
    scheduled_sync_eligible: bool = False
    scheduled_sync_disabled_reason: (
        Literal[
            "tracking_disabled",
            "provider_not_configured",
            "configured_test_tenant",
            "synthetic_test_tenant",
        ]
        | None
    ) = None
    scheduled_sync_local_time: str
    scheduled_sync_window_end_local_time: str
    scheduled_sync_timezone: str
    performs_external_probe: bool = False
    provider_prepaid_balance_checked: bool = False
    workspace_monthly_spend_minor: int = 0
    workspace_monthly_reserved_minor: int = 0
    workspace_monthly_limit_minor: int | None = None
    workspace_monthly_remaining_minor: int | None = None
    workspace_monthly_limit_unlimited: bool = False
    workspace_monthly_budget_scope: Literal["account", "provider"]
    workspace_monthly_limit_currency: str = "INR"
    workspace_monthly_limit_policy_source: str


def _normalized_cnr(value: str | None) -> str | None:
    if not value:
        return None
    normalized = re.sub(r"[^A-Za-z0-9]", "", value).upper()
    return normalized or None


class CaseTrackingSearchRequest(BaseModel):
    query: str | None = Field(default=None, max_length=160)
    cnr_number: str | None = Field(default=None, max_length=32)
    case_number: str | None = Field(default=None, max_length=120)
    filing_number: str | None = Field(default=None, max_length=120)
    year: int | None = Field(default=None, ge=1947, le=2100)
    court_code: str | None = Field(default=None, max_length=80)
    state: str | None = Field(default=None, max_length=80)
    court_name: str | None = Field(default=None, max_length=255)
    matter_id: str | None = Field(default=None, max_length=36)

    @field_validator(
        "query",
        "cnr_number",
        "case_number",
        "filing_number",
        "court_code",
        "state",
        "court_name",
    )
    @classmethod
    def _strip_optional(cls, value: str | None) -> str | None:
        if value is None:
            return None
        stripped = value.strip()
        return stripped or None

    @field_validator("cnr_number")
    @classmethod
    def _validate_cnr(cls, value: str | None) -> str | None:
        return value

    @field_validator("court_code")
    @classmethod
    def _validate_court_code(cls, value: str | None) -> str | None:
        if value is None:
            return None
        normalized = value.upper()
        # eCourtsIndia publishes numeric court identifiers as short as one
        # character (for example, ``2``). Keep the value provider-shaped and
        # bounded, but do not reject a code that the preceding provider lookup
        # returned to the client.
        if not re.fullmatch(r"[A-Z0-9]{1,12}", normalized):
            raise ValueError(
                "Court code must be a provider-published alphanumeric search code "
                "(for example, 2 or DLHC01)."
            )
        return normalized

    @model_validator(mode="after")
    def _require_identity(self) -> CaseTrackingSearchRequest:
        has_other = bool(
            self.query
            or self.case_number
            or self.filing_number
            or self.court_code
            or self.court_name
            or self.state
            or self.year
        )
        normalized_cnr = _normalized_cnr(self.cnr_number)
        if not has_other and not normalized_cnr:
            raise ValueError(
                "Provide a search query, CNR number, case or filing number, court code, "
                "court name, state, or year."
            )
        if not has_other and normalized_cnr is not None and len(normalized_cnr) < 8:
            raise ValueError("CNR number looks too short.")
        return self


class CaseTrackingExistingMatter(BaseModel):
    """A visible CaseOps Matter whose recorded CNR identifies this provider case."""

    matter_id: str
    matter_code: str | None = None
    title: str
    status: str


class CaseTrackingSearchResultRecord(BaseModel):
    provider: str
    cnr_number: str | None
    case_number: str | None
    court_code: str | None
    court_name: str | None
    case_title: str
    party_names: list[str] = Field(default_factory=list)
    current_status: str | None
    current_stage: str | None
    next_hearing_on: date | None
    source_url: str | None = None
    provenance_label: str = "Provider-normalized case status"
    link_token: str | None = None
    # Server-owned context so a search never presents an already-tracked case as
    # unrelated: Matters (visible to this user) that record the same CNR, and
    # whether the scoped Matter already tracks this case.
    existing_matters: list[CaseTrackingExistingMatter] = Field(default_factory=list)
    linked_to_matter: bool = False
    metadata: dict[str, object] = Field(default_factory=dict)


class CaseTrackingSearchReplay(BaseModel):
    """How an automated verification search was answered without a provider call.

    Present only when a request carrying both the no-paid-provider automation
    marker and the replay opt-in was answered from a server-owned verification
    fixture's stored, integrity-verified provider lookup retrieved at most
    ``max_age_seconds`` ago. Human requests never receive replayed results.
    """

    status: Literal["served"]
    fixture_key: str
    provider_call_performed: Literal[False] = False
    evidence_captured_at: datetime
    evidence_age_seconds: int = Field(ge=0)
    max_age_seconds: int = Field(gt=0)
    snapshot_sha256: str = Field(pattern=r"^[0-9a-f]{64}$")


class CaseTrackingSearchResponse(BaseModel):
    provider: str
    results: list[CaseTrackingSearchResultRecord]
    replay: CaseTrackingSearchReplay | None = None


class MatterCaseCandidateRecord(CaseTrackingSearchResultRecord):
    link_token: str


class MatterCaseLinkRequest(BaseModel):
    link_token: str = Field(min_length=1, max_length=8192)


class MatterCaseResolutionResponse(BaseModel):
    status: Literal["matched", "multiple_matches", "no_match", "insufficient_identifiers"]
    provider: str = "ecourtsindia"
    results: list[MatterCaseCandidateRecord] = Field(default_factory=list)
    # Why the Matter cannot be matched yet, with the recorded values the user
    # has to correct. Present only with status "insufficient_identifiers".
    reason: (
        Literal[
            "invalid_cnr", "missing_identifiers", "unreadable_case_number", "case_type_required"
        ]
        | None
    ) = None
    case_number: str | None = None
    cnr_number: str | None = None


class CaseTrackingBookmarkCreateRequest(BaseModel):
    provider: str = "ecourtsindia"
    cnr_number: str | None = Field(default=None, max_length=32)
    case_number: str | None = Field(default=None, max_length=120)
    court_code: str | None = Field(default=None, max_length=80)
    court_name: str | None = Field(default=None, max_length=255)
    case_title: str = Field(min_length=1, max_length=500)
    party_names: list[str] = Field(default_factory=list, max_length=20)
    current_status: str | None = Field(default=None, max_length=160)
    current_stage: str | None = Field(default=None, max_length=160)
    next_hearing_on: date | None = None
    matter_id: str | None = Field(default=None, max_length=36)
    name: str | None = Field(default=None, max_length=160)
    notification_enabled: bool = True
    metadata: dict[str, object] = Field(default_factory=dict)

    @field_validator(
        "provider",
        "cnr_number",
        "case_number",
        "court_code",
        "court_name",
        "current_status",
        "current_stage",
        "matter_id",
        "name",
    )
    @classmethod
    def _strip_text(cls, value: str | None) -> str | None:
        if value is None:
            return None
        stripped = value.strip()
        return stripped or None

    @field_validator("cnr_number")
    @classmethod
    def _validate_cnr(cls, value: str | None) -> str | None:
        normalized = _normalized_cnr(value)
        if normalized is not None and len(normalized) < 8:
            raise ValueError("CNR number looks too short.")
        return value

    @model_validator(mode="after")
    def _require_identity(self) -> CaseTrackingBookmarkCreateRequest:
        if not self.cnr_number and not self.case_number:
            raise ValueError("Bookmark requires a CNR number or case number.")
        return self


class TrackedCaseRecord(BaseModel):
    id: str
    provider: str
    cnr_number: str | None
    case_number: str | None
    court_code: str | None
    court_name: str | None
    case_title: str
    party_names: list[str]
    current_status: str | None
    current_stage: str | None
    next_hearing_on: date | None
    last_provider_checked_at: datetime | None
    last_provider_attempted_at: datetime | None = None
    last_provider_successful_at: datetime | None = None
    next_provider_refresh_at: datetime | None = None
    freshness_status: Literal["fresh", "stale", "never_succeeded", "disabled", "quarantined"] = (
        "never_succeeded"
    )
    response_class: str | None = None
    last_operation_id: str | None = None
    provider_health: Literal["healthy", "degraded", "unhealthy", "disabled", "quarantined"] = (
        "unhealthy"
    )
    manual_refresh_allowed: bool = False
    manual_refresh_disabled_reason: str | None = None
    can_search_with_available_details: bool = False
    refresh_cost_minor: int = 0
    refresh_currency: str = "INR"
    last_error: str | None
    metadata: dict[str, object] = Field(default_factory=dict)


class CaseTrackingBookmarkRecord(BaseModel):
    id: str
    company_id: str
    tracked_case_id: str
    created_by_membership_id: str
    matter_id: str | None
    # Code of the linked Matter, only while the reader can see that Matter.
    matter_code: str | None = None
    name: str | None
    notification_enabled: bool
    is_archived: bool
    created_at: datetime
    updated_at: datetime
    archived_at: datetime | None
    tracked_case: TrackedCaseRecord
    update_count: int = 0


class CaseTrackingBookmarkListResponse(BaseModel):
    bookmarks: list[CaseTrackingBookmarkRecord]
    # Set only for a paged read (limit or cursor) with more matches after it.
    next_cursor: str | None = None
    # Every bookmark matching `q` across all pages; only with include_total=true.
    total_count: int | None = None


class CaseTrackingBookmarkUpdateRequest(BaseModel):
    name: str | None = Field(default=None, max_length=160)
    notification_enabled: bool | None = None
    is_archived: bool | None = None

    @field_validator("name")
    @classmethod
    def _strip_name(cls, value: str | None) -> str | None:
        if value is None:
            return None
        stripped = value.strip()
        return stripped or None


class CaseTrackingUpdateRecord(BaseModel):
    id: str
    company_id: str
    tracked_case_id: str
    update_type: CaseTrackingUpdateTypeLiteral
    source_record_key: str
    title: str
    summary: str | None
    ai_summary: dict[str, object] | None = None
    source_url: str | None
    order_date: date | None
    hearing_date: date | None
    provider_metadata: dict[str, object] = Field(default_factory=dict)
    created_at: datetime


class CaseTrackingUpdateListResponse(BaseModel):
    updates: list[CaseTrackingUpdateRecord]


class CaseTrackingRefreshResponse(BaseModel):
    bookmark: CaseTrackingBookmarkRecord
    created_updates: list[CaseTrackingUpdateRecord]
    delivery_status: Literal["in_app_only"] = "in_app_only"


class CaseTrackingReleaseSmokeRequest(BaseModel):
    release_sha: str = Field(pattern=r"^[0-9a-f]{40}$")


class CaseTrackingReleaseSmokeResponse(BaseModel):
    release_sha: str
    operation_id: str
    response_class: Literal["success", "no_change", "verified_cached"]
    evidence_mode: Literal["live_provider", "verified_cached"]
    provider_call_performed: bool
    provider_evidence_operation_id: str
    provider_evidence_completed_at: datetime
    provider_evidence_age_seconds: int = Field(ge=0)
    source_text_sha256: str | None = Field(default=None, pattern=r"^[0-9a-f]{64}$")
    bookmark: CaseTrackingBookmarkRecord
    source_update: CaseTrackingUpdateRecord
    reused: bool = False


class CaseTrackingPollRunRecord(BaseModel):
    id: str
    company_id: str | None
    status: str
    started_at: datetime
    completed_at: datetime | None
    checked_count: int
    update_count: int
    error_count: int
    skipped_count: int = 0
    blocked_count: int = 0
    provider_call_count: int = 0
    backlog_remaining_count: int = 0
    metadata: dict[str, object] = Field(default_factory=dict)


class MatterEcourtsLookupRequest(BaseModel):
    cnr_number: str | None = Field(default=None, max_length=32)
    case_number: str | None = Field(default=None, max_length=120)
    court_name: str | None = Field(default=None, max_length=255)
    court_code: str | None = Field(default=None, max_length=64)
    party_name: str | None = Field(default=None, max_length=255)

    @model_validator(mode="after")
    def _require_identifier(self) -> MatterEcourtsLookupRequest:
        cnr = (self.cnr_number or "").strip()
        case_no = (self.case_number or "").strip()
        party = (self.party_name or "").strip()
        if not cnr and not case_no and not party:
            raise ValueError(
                "Provide a CNR number, case number, or party name to fetch eCourts details."
            )
        return self


class MatterEcourtsLookupResponse(BaseModel):
    found: bool = False
    source: Literal[
        "ecourts_provider",
        "tracked_case_cache",
        "official_cause_list",
        "authority_catalog",
        "unavailable",
    ] = "unavailable"
    provider_status: str = "no_match"
    message: str | None = None
    title: str | None = None
    judge_name: str | None = None
    client_name: str | None = None
    opposing_party: str | None = None
    court_name: str | None = None
    court_forum_number: str | None = None
    item_number: str | None = None
    practice_area: str | None = None
    next_hearing_on: date | None = None
    cnr_number: str | None = None
    case_number: str | None = None
    filing_number: str | None = None
    filing_date: date | None = None


class BulkOrderImportPreviewItem(BaseModel):
    update_id: str
    source_record_key: str
    source_title: str
    source_order_date: date | None = None
    source_url: str | None = None
    update_type: str
    date_review_required: bool = False
    already_imported: bool = False
    existing_attachment_id: str | None = None
    linked_court_order_id: str | None = None
    linked_hearing_id: str | None = None
    sequence_index: int | None = None


class BulkOrderImportPreviewResponse(BaseModel):
    bookmark_id: str
    tracked_case_id: str
    matter_id: str | None = None
    matter_code: str | None = None
    matter_title: str | None = None
    can_upload_documents: bool = False
    permission_reason: str | None = None
    available_count: int = 0
    already_imported_count: int = 0
    items: list[BulkOrderImportPreviewItem] = Field(default_factory=list)


class BulkOrderImportStartRequest(BaseModel):
    update_ids: list[str] | None = Field(default=None, max_length=500)


class BulkOrderImportItemRecord(BaseModel):
    id: str
    tracked_case_update_id: str | None = None
    source_record_key: str
    dedup_key: str
    provider_name: str
    source_order_id: str | None = None
    source_url: str | None = None
    source_title: str
    source_order_date: date | None = None
    date_review_required: bool = False
    status: str
    attachment_id: str | None = None
    linked_court_order_id: str | None = None
    linked_hearing_id: str | None = None
    sequence_index: int | None = None
    file_sha256: str | None = None
    provider_status_code: int | None = None
    error_message: str | None = None
    retrieved_at: datetime | None = None


class BulkOrderImportJobRecord(BaseModel):
    id: str
    bookmark_id: str | None = None
    tracked_case_id: str
    matter_id: str
    matter_code: str | None = None
    matter_title: str | None = None
    status: str
    total_files: int = 0
    processed_files: int = 0
    imported_files: int = 0
    duplicate_files: int = 0
    failed_files: int = 0
    review_required_files: int = 0
    error_summary: str | None = None
    started_at: datetime | None = None
    completed_at: datetime | None = None
    created_at: datetime
    items: list[BulkOrderImportItemRecord] = Field(default_factory=list)


AssistedCapturePortalKind = Literal[
    "ecourts_district_portal",
    "ecourts_high_court_portal",
    "ipindia_patent_status",
    "ipindia_design_status",
]


class AssistedCapturePortalRecord(BaseModel):
    portal_kind: AssistedCapturePortalKind
    display_name: str
    domain_scope: Literal["ecourts", "ipindia"]
    official_url: str
    requires_captcha: bool = True
    instructions: list[str] = Field(default_factory=list)
    supported_inputs: list[str] = Field(default_factory=list)


class AssistedCapturePortalsResponse(BaseModel):
    portals: list[AssistedCapturePortalRecord] = Field(default_factory=list)


class AssistedCaptureReviewItem(BaseModel):
    field: str
    reason: str


class AssistedCaptureOrderRecord(BaseModel):
    order_number: str | None = None
    order_date: date | None = None
    summary: str


class AssistedCaptureMatterCandidate(BaseModel):
    matter_id: str
    matter_code: str | None = None
    title: str
    cnr_number: str | None = None
    case_number: str | None = None
    court_name: str | None = None
    match_reason: str


class AssistedCaptureIpDocketCandidate(BaseModel):
    docket_id: str
    title: str
    asset_family: str
    identifier_value: str
    match_reason: str


class AssistedCaptureParseResponse(BaseModel):
    portal_kind: AssistedCapturePortalKind
    domain_scope: Literal["ecourts", "ipindia"]
    official_url: str
    attribution: str
    input_kind: Literal["html", "pdf", "text"]
    original_filename: str | None = None
    byte_size: int
    capture_sha256: str
    parser_version: str
    parse_status: Literal["parsed", "needs_review", "unreadable"]
    extracted_fields: dict[str, object] = Field(default_factory=dict)
    orders: list[AssistedCaptureOrderRecord] = Field(default_factory=list)
    review_items: list[AssistedCaptureReviewItem] = Field(default_factory=list)
    candidate_matters: list[AssistedCaptureMatterCandidate] = Field(default_factory=list)
    candidate_ip_dockets: list[AssistedCaptureIpDocketCandidate] = Field(default_factory=list)
    parsed_at: datetime


class AssistedCaptureApplyRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    portal_kind: AssistedCapturePortalKind
    capture_sha256: str = Field(..., min_length=64, max_length=64, pattern=r"^[0-9a-f]{64}$")
    matter_id: str | None = Field(default=None, max_length=36)
    ip_docket_id: str | None = Field(default=None, max_length=36)
    cnr_number: str | None = Field(default=None, max_length=32)
    case_number: str | None = Field(default=None, max_length=120)
    case_title: str | None = Field(default=None, max_length=500)
    court_name: str | None = Field(default=None, max_length=255)
    court_number: str | None = Field(default=None, max_length=120)
    judge_name: str | None = Field(default=None, max_length=255)
    case_status: str | None = Field(default=None, max_length=160)
    case_stage: str | None = Field(default=None, max_length=160)
    next_hearing_on: date | None = None
    filing_date: date | None = None
    application_number: str | None = Field(default=None, max_length=64)
    ip_status: str | None = Field(default=None, max_length=160)
    ip_title: str | None = Field(default=None, max_length=300)
    orders: list[AssistedCaptureOrderRecord] = Field(default_factory=list, max_length=50)
    apply_next_hearing: bool = True
    create_tracked_case_bookmark: bool = True
    notes: str | None = Field(default=None, max_length=1000)

    @model_validator(mode="after")
    def _require_single_target(self) -> AssistedCaptureApplyRequest:
        has_matter = bool((self.matter_id or "").strip())
        has_docket = bool((self.ip_docket_id or "").strip())
        if has_matter == has_docket:
            raise ValueError("Specify exactly one target: either matter_id or ip_docket_id.")
        return self


class AssistedCaptureApplyResponse(BaseModel):
    applied: bool = True
    portal_kind: AssistedCapturePortalKind
    official_url: str
    capture_sha256: str
    target_kind: Literal["matter", "ip_docket"]
    matter_id: str | None = None
    tracked_case_id: str | None = None
    bookmark_id: str | None = None
    tracked_update_id: str | None = None
    next_hearing_outcome: str | None = None
    ip_docket_id: str | None = None
    ip_docket_event_id: str | None = None
    updated_fields: list[str] = Field(default_factory=list)
    applied_at: datetime


CompanyLitigationRoleFilter = Literal["all", "filed_against", "filed_by", "both", "mentioned"]
CompanyLitigationStatusFilter = Literal["all", "pending", "disposed"]
CompanyLitigationForumFilter = Literal[
    "all", "supreme_court", "high_court", "lower_court", "tribunal"
]
CompanyLitigationSourceKind = Literal[
    "live_ecourts",
    "judgments_corpus",
    "official_cause_list",
    "workspace_matter",
    "tracked_case",
]


class CompanyLitigationSearchRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    company_name: str = Field(..., min_length=2, max_length=200)
    aliases: list[str] = Field(default_factory=list, max_length=5)
    party_role: CompanyLitigationRoleFilter = "all"
    status: CompanyLitigationStatusFilter = "all"
    forum_level: CompanyLitigationForumFilter = "all"
    state: str | None = Field(default=None, max_length=80)
    court_name: str | None = Field(default=None, max_length=200)
    case_type: str | None = Field(default=None, max_length=80)
    year_from: int | None = Field(default=None, ge=1947, le=2100)
    year_to: int | None = Field(default=None, ge=1947, le=2100)
    advocate_name: str | None = Field(default=None, max_length=160)
    judge_name: str | None = Field(default=None, max_length=160)
    act_section: str | None = Field(default=None, max_length=160)
    include_live_ecourts: bool = True
    include_judgments_corpus: bool = True
    include_official_cause_lists: bool = True
    include_workspace: bool = True
    page: int = Field(default=1, ge=1, le=200)
    page_size: int = Field(default=25, ge=1, le=50)

    @field_validator(
        "company_name",
        "state",
        "court_name",
        "case_type",
        "advocate_name",
        "judge_name",
        "act_section",
    )
    @classmethod
    def _strip_optional_text(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = " ".join(value.strip().split())
        return cleaned or None

    @field_validator("aliases")
    @classmethod
    def _clean_aliases(cls, value: list[str]) -> list[str]:
        cleaned: list[str] = []
        seen: set[str] = set()
        for item in value:
            text = " ".join(str(item or "").strip().split())[:200]
            if len(text) < 2:
                continue
            folded = text.casefold()
            if folded in seen:
                continue
            seen.add(folded)
            cleaned.append(text)
        return cleaned

    @model_validator(mode="after")
    def _validate_bounds(self) -> CompanyLitigationSearchRequest:
        if not self.company_name or len(self.company_name) < 2:
            raise ValueError("Provide a company or litigant name (at least 2 characters).")
        if (
            self.year_from is not None
            and self.year_to is not None
            and self.year_from > self.year_to
        ):
            raise ValueError("Start year cannot be greater than end year.")
        return self


class CompanyLitigationFacetItem(BaseModel):
    key: str
    label: str
    count: int = Field(ge=0)


class CompanyLitigationFacets(BaseModel):
    by_forum: list[CompanyLitigationFacetItem] = Field(default_factory=list)
    by_status: list[CompanyLitigationFacetItem] = Field(default_factory=list)
    by_party_role: list[CompanyLitigationFacetItem] = Field(default_factory=list)
    by_state: list[CompanyLitigationFacetItem] = Field(default_factory=list)
    by_court: list[CompanyLitigationFacetItem] = Field(default_factory=list)
    by_year: list[CompanyLitigationFacetItem] = Field(default_factory=list)


class CompanyLitigationSummary(BaseModel):
    total_records_returned: int = Field(ge=0)
    total_filtered_records: int = Field(ge=0)
    live_ecourts_total_hits: int = Field(ge=0)
    live_ecourts_has_next_page: bool = False
    live_ecourts_served_from_cache: bool = False
    live_ecourts_status: Literal[
        "live",
        "cached",
        "disabled",
        "unconfigured",
        "blocked_by_policy",
        "unavailable",
        "skipped",
    ] = "skipped"
    live_ecourts_message: str | None = None
    filed_against_count: int = Field(ge=0)
    filed_by_count: int = Field(ge=0)
    both_roles_count: int = Field(ge=0)
    mentioned_count: int = Field(ge=0)
    pending_count: int = Field(ge=0)
    disposed_count: int = Field(ge=0)
    workspace_tracked_count: int = Field(ge=0)
    source_counts: dict[str, int] = Field(default_factory=dict)


class CompanyLitigationRecord(BaseModel):
    record_id: str
    sources: list[CompanyLitigationSourceKind] = Field(default_factory=list)
    primary_source: CompanyLitigationSourceKind
    case_title: str
    cnr_number: str | None = None
    case_number: str | None = None
    case_type: str | None = None
    court_name: str
    court_code: str | None = None
    state: str | None = None
    forum_level: Literal["supreme_court", "high_court", "lower_court", "tribunal"]
    party_role: Literal["filed_against", "filed_by", "both", "mentioned"]
    matched_variants: list[str] = Field(default_factory=list)
    petitioners: list[str] = Field(default_factory=list)
    respondents: list[str] = Field(default_factory=list)
    status_bucket: Literal["pending", "disposed", "unknown"]
    current_status: str | None = None
    current_stage: str | None = None
    filing_date: date | None = None
    decision_date: date | None = None
    next_hearing_on: date | None = None
    case_year: int | None = None
    judge_name: str | None = None
    advocates: list[str] = Field(default_factory=list)
    acts: list[str] = Field(default_factory=list)
    outcome_label: str | None = None
    workspace_matter_id: str | None = None
    workspace_matter_code: str | None = None
    tracked_case_id: str | None = None
    authority_document_id: str | None = None
    source_label: str
    source_url: str | None = None


class CompanyLitigationSearchResponse(BaseModel):
    company_name: str
    searched_variants: list[str] = Field(default_factory=list)
    page: int = Field(ge=1)
    page_size: int = Field(ge=1)
    total_pages: int = Field(ge=1)
    has_next_page: bool = False
    summary: CompanyLitigationSummary
    facets: CompanyLitigationFacets
    results: list[CompanyLitigationRecord] = Field(default_factory=list)
    generated_at: datetime
