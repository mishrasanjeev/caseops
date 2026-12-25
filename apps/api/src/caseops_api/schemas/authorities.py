from __future__ import annotations

from datetime import date, datetime
from typing import Literal

from pydantic import BaseModel, Field, PrivateAttr, field_validator

from caseops_api.schemas.source_actions import SourceActionRecord

AuthorityForumLevelLiteral = Literal[
    "lower_court",
    "high_court",
    "supreme_court",
    "tribunal",
]
AuthorityDocumentTypeLiteral = Literal[
    "judgment",
    "order",
    "practice_direction",
    "notice",
    "statute",
    "regulation",
    "other",
]
AuthoritySearchModeLiteral = Literal[
    "keyword",
    "contextual",
    "exact_citation",
    "party",
    "court",
    "judge",
    "act_section",
]
AuthoritySearchOutcomeLiteral = Literal[
    "results_found",
    "no_matching_documents",
    "corpus_unavailable",
    "index_stale",
    "provider_unavailable",
    "permission_denied",
    "query_invalid",
    "request_timed_out",
    "offset_out_of_range",
    "unreadable_filtered",
]
AuthorityIndexStateLiteral = Literal["current", "stale", "unavailable"]
JudgmentAlertForumLevelLiteral = Literal[
    "lower_court",
    "high_court",
    "supreme_court",
    "tribunal",
]
JudgmentAlertDocumentTypeLiteral = Literal["judgment", "order"]
JudgmentAlertActionLiteral = Literal["read", "dismiss"]


class AuthoritySourceRecord(BaseModel):
    source: str
    label: str
    description: str
    court_name: str
    forum_level: AuthorityForumLevelLiteral
    document_type: AuthorityDocumentTypeLiteral


class AuthoritySourceListResponse(BaseModel):
    sources: list[AuthoritySourceRecord]


class AuthorityIngestionRequest(BaseModel):
    source: str = Field(min_length=2, max_length=120)
    max_documents: int = Field(default=8, ge=1, le=20)


class AuthorityIngestionRunRecord(BaseModel):
    id: str
    requested_by_membership_id: str | None
    requested_by_name: str | None
    source: str
    adapter_name: str | None
    status: Literal["completed", "failed"]
    summary: str | None
    imported_document_count: int
    started_at: datetime
    completed_at: datetime


class AuthorityDocumentRecord(BaseModel):
    id: str
    source: str
    adapter_name: str
    court_name: str
    forum_level: AuthorityForumLevelLiteral
    document_type: AuthorityDocumentTypeLiteral
    title: str
    case_reference: str | None
    bench_name: str | None
    neutral_citation: str | None
    # Nullable: see AuthorityDocument model for why.
    decision_date: date | None
    source_reference: str | None
    summary: str
    extracted_char_count: int
    ingested_at: datetime
    updated_at: datetime
    provider_document_id: str | None = None
    publisher_name: str | None = None
    jurisdiction: str | None = None
    issuing_body: str | None = None
    source_category: str | None = None
    authority_status: str | None = None
    binding_status: str | None = None
    canonical_url: str | None = None
    content_hash: str | None = None
    source_version: str | None = None
    retrieved_at: datetime | None = None
    source_access_state: str = "available"
    attribution: dict | None = None
    license_policy_version: str | None = None
    legal_review_status: str = "unreviewed"


class AuthorityDocumentListResponse(BaseModel):
    documents: list[AuthorityDocumentRecord]


AuthorityLanguageLiteral = Literal[
    "en",
    "any",
    "hin",
    "pun",
    "ben",
    "tam",
    "guj",
    "mal",
    "mar",
    "tel",
    "ori",
    "kan",
    "asm",
    "urd",
    "nep",
    "san",
    "kok",
    "kha",
    "gar",
]


AuthoritySearchPartyRoleLiteral = Literal["any", "petitioner", "respondent"]


class AuthoritySearchRequest(BaseModel):
    query: str = Field(default="", max_length=600)
    mode: AuthoritySearchModeLiteral = "keyword"
    # PG-110 (2026-05-01): bump ceiling 10→50 so pagination is useful;
    # 50 is still small enough to keep retrieval+rerank under 10s.
    limit: int = Field(default=10, ge=1, le=50)
    # PG-110: pagination cursor — 0-indexed offset into the ranked
    # result set. The service over-fetches enough to honour offset
    # without re-running retrieval per page.
    offset: int = Field(default=0, ge=0, le=500)
    # PG-110 + BUG-087: language filter. "en" (default) returns English/untagged
    # authorities; "any" returns all supported corpus languages; any specific
    # KNOWN_LANGUAGE_TAGS code (e.g. "hin", "mar", "tam") filters strictly to
    # that language.
    language: AuthorityLanguageLiteral = "en"
    # 2026-12-09 (owner decision D3): a judgment or order under 3,000
    # extracted characters is kept and is left out of a search unless this
    # is true. The rule is services/authority_search_defaults.py.
    include_short: bool = False
    forum_level: AuthorityForumLevelLiteral | None = None
    court_name: str | None = Field(default=None, min_length=2, max_length=255)
    document_type: AuthorityDocumentTypeLiteral | None = None
    # BUG-05 (2026-12-15): optional Act / Section filter usable alongside
    # contextual and keyword searches without overriding contextual relevance.
    act_section: str | None = Field(default=None, max_length=255)
    # Phase 3 (2026-12-25): competitor-grade faceted research filters.
    decision_year_from: int | None = Field(default=None, ge=1947, le=2100)
    decision_year_to: int | None = Field(default=None, ge=1947, le=2100)
    party_role: AuthoritySearchPartyRoleLiteral = "any"
    outcome_label: str | None = Field(default=None, max_length=120)

    @field_validator("query", mode="before")
    @classmethod
    def _strip_query(cls, value: object) -> object:
        if isinstance(value, str):
            return value.strip()
        return value

    @field_validator("court_name", "act_section", "outcome_label", mode="before")
    @classmethod
    def _strip_optional_filter(cls, value: object) -> object:
        if isinstance(value, str):
            stripped = value.strip()
            return stripped or None
        return value

    @field_validator("language", "party_role", mode="before")
    @classmethod
    def _normalize_language(cls, value: object) -> object:
        if isinstance(value, str):
            return value.strip().lower()
        return value


class AuthorityContextualQueryPlan(BaseModel):
    key_facts: list[str] = Field(default_factory=list, max_length=6)
    likely_issues: list[str] = Field(default_factory=list, max_length=6)
    statutes_or_sections: list[str] = Field(default_factory=list, max_length=6)
    procedural_posture: list[str] = Field(default_factory=list, max_length=4)
    jurisdiction_hints: list[str] = Field(default_factory=list, max_length=4)
    timing_signals: list[str] = Field(default_factory=list, max_length=4)
    planned_query: str = Field(max_length=360)


AuthorityCitationTreatmentLiteral = Literal[
    "followed",
    "affirmed",
    "approved",
    "distinguished",
    "limited",
    "criticised",
    "modified",
    "corrected",
    "overruled",
    "reversed",
    "superseded",
    "revoked",
    "obsolete",
    "rescinded",
    "doubted",
    "questioned",
    "dissented",
    "considered",
    "explained",
    "neutral",
    "cited_only",
]

AuthorityCitationSignalColorLiteral = Literal[
    "red",
    "orange",
    "yellow",
    "green",
    "blue_a",
    "blue_i",
    "grey",
    "light_blue",
    "mixed",
]


class AuthoritySearchFacetBucket(BaseModel):
    value: str
    label: str
    count: int


class AuthoritySearchFacets(BaseModel):
    by_forum: list[AuthoritySearchFacetBucket] = Field(default_factory=list)
    by_court: list[AuthoritySearchFacetBucket] = Field(default_factory=list)
    by_year: list[AuthoritySearchFacetBucket] = Field(default_factory=list)
    by_document_type: list[AuthoritySearchFacetBucket] = Field(default_factory=list)
    by_outcome: list[AuthoritySearchFacetBucket] = Field(default_factory=list)


class AuthoritySearchResult(BaseModel):
    _grounding_lineage: tuple[object, ...] | None = PrivateAttr(default=None)
    _grounding_chunks: tuple[tuple[str, int, str], ...] = PrivateAttr(default=())
    _cross_lingual_vector_match: bool = PrivateAttr(default=False)
    _dedup_language: str | None = PrivateAttr(default=None)
    _dedup_is_short: bool = PrivateAttr(default=False)
    _has_raw_broken_title: bool = PrivateAttr(default=False)
    _citation_match_kind: str | None = PrivateAttr(default=None)
    _parties_json: str | None = PrivateAttr(default=None)
    authority_document_id: str
    title: str
    court_name: str
    forum_level: AuthorityForumLevelLiteral
    document_type: AuthorityDocumentTypeLiteral
    decision_date: date | None
    case_reference: str | None
    neutral_citation: str | None = None
    bench_name: str | None
    outcome_label: str | None = None
    summary: str
    source: str
    source_reference: str | None
    source_action: SourceActionRecord | None = None
    snippet: str
    score: int
    matched_terms: list[str]
    relevance_reason: str | None = None
    has_ocr_encoding_artifacts: bool = False
    text_quality_warning: str | None = None
    # PG-006 Phase 1B + Shepard's Colour Coding Rules — good-law & treatment signal.
    worst_treatment: AuthorityCitationTreatmentLiteral | None = None
    adverse_count: int = 0
    signal_color: AuthorityCitationSignalColorLiteral = "grey"
    signal_label: str = "Not checked"
    is_mixed_treatment: bool = False
    present_signal_colors: list[AuthorityCitationSignalColorLiteral] = Field(
        default_factory=list
    )
    treatment_counts: dict[str, int] = Field(default_factory=dict)
    total_incoming_citations: int = 0


class AuthoritySearchResponse(BaseModel):
    query: str
    mode: AuthoritySearchModeLiteral = "keyword"
    provider: str
    generated_at: datetime
    results: list[AuthoritySearchResult]
    contextual_plan: AuthorityContextualQueryPlan | None = None
    coverage_notice: str | None = None
    # PG-110 (2026-05-01) — pagination metadata. ``total_after_filter``
    # is the size of the ranked+language-filtered result set; ``offset``
    # echoes back the request so the UI can compute Prev/Next visibility.
    total_after_filter: int = 0
    offset: int = 0
    outcome: AuthoritySearchOutcomeLiteral = "no_matching_documents"
    diagnostics: dict[str, int | bool] = Field(default_factory=dict)
    corpus_coverage: AuthoritySearchCoverage
    facets: AuthoritySearchFacets | None = None


class AuthoritySearchCoverage(BaseModel):
    document_count: int = 0
    chunk_count: int = 0
    embedded_chunk_count: int = 0
    forum_counts: dict[str, int] = Field(default_factory=dict)
    last_ingested_at: datetime | None = None
    last_indexed_at: datetime | None = None
    index_state: AuthorityIndexStateLiteral = "unavailable"
    scope_summary: str


class AuthorityResearchReportCreateRequest(BaseModel):
    name: str = Field(min_length=1, max_length=180)
    query: str = Field(min_length=2, max_length=600)
    mode: AuthoritySearchModeLiteral = "keyword"
    result_ids: list[str] = Field(min_length=1, max_length=50)
    criteria: dict[str, str | int | bool | None] = Field(default_factory=dict)


class AuthorityResearchReportResult(BaseModel):
    authority_document_id: str
    title: str
    court_name: str
    forum_level: str
    document_type: str
    decision_date: date | None
    case_reference: str | None
    neutral_citation: str | None
    source: str
    source_reference: str | None
    source_action: SourceActionRecord


class AuthorityResearchReportRecord(BaseModel):
    id: str
    company_id: str
    created_by_membership_id: str | None
    name: str
    query: str
    mode: AuthoritySearchModeLiteral
    criteria: dict[str, str | int | bool | None]
    results: list[AuthorityResearchReportResult]
    analysis_version: str
    generated_at: datetime
    created_at: datetime
    invalidated_at: datetime | None = None
    invalidation_reason: str | None = None


class AuthorityResearchReportListResponse(BaseModel):
    reports: list[AuthorityResearchReportRecord]


class JudgmentAlertRuleBase(BaseModel):
    name: str = Field(min_length=1, max_length=160)
    query_terms: list[str] = Field(default_factory=list, max_length=8)
    court_name: str | None = Field(default=None, min_length=2, max_length=255)
    forum_level: JudgmentAlertForumLevelLiteral | None = None
    judge_name: str | None = Field(default=None, min_length=2, max_length=255)
    practice_area: str | None = Field(default=None, min_length=2, max_length=120)
    statute_terms: list[str] = Field(default_factory=list, max_length=8)
    document_types: list[JudgmentAlertDocumentTypeLiteral] = Field(
        default_factory=lambda: ["judgment", "order"],
        max_length=2,
    )
    since_date: date | None = None
    until_date: date | None = None

    @field_validator(
        "court_name",
        "judge_name",
        "practice_area",
        mode="before",
    )
    @classmethod
    def _strip_optional_text(cls, value: object) -> object:
        if isinstance(value, str):
            stripped = value.strip()
            return stripped or None
        return value

    @field_validator("query_terms", "statute_terms", mode="before")
    @classmethod
    def _split_terms(cls, value: object) -> object:
        if isinstance(value, str):
            return [part.strip() for part in value.split(",") if part.strip()]
        return value


class JudgmentAlertRuleCreateRequest(JudgmentAlertRuleBase):
    pass


class JudgmentAlertRuleUpdateRequest(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=160)
    query_terms: list[str] | None = Field(default=None, max_length=8)
    court_name: str | None = Field(default=None, min_length=2, max_length=255)
    forum_level: JudgmentAlertForumLevelLiteral | None = None
    judge_name: str | None = Field(default=None, min_length=2, max_length=255)
    practice_area: str | None = Field(default=None, min_length=2, max_length=120)
    statute_terms: list[str] | None = Field(default=None, max_length=8)
    document_types: list[JudgmentAlertDocumentTypeLiteral] | None = Field(
        default=None,
        max_length=2,
    )
    since_date: date | None = None
    until_date: date | None = None
    is_archived: bool | None = None

    @field_validator(
        "name",
        "court_name",
        "judge_name",
        "practice_area",
        mode="before",
    )
    @classmethod
    def _strip_optional_text(cls, value: object) -> object:
        if isinstance(value, str):
            stripped = value.strip()
            return stripped or None
        return value

    @field_validator("query_terms", "statute_terms", mode="before")
    @classmethod
    def _split_terms(cls, value: object) -> object:
        if isinstance(value, str):
            return [part.strip() for part in value.split(",") if part.strip()]
        return value


class JudgmentAlertRuleRecord(BaseModel):
    id: str
    company_id: str
    name: str
    query_terms: list[str]
    court_name: str | None
    forum_level: JudgmentAlertForumLevelLiteral | None
    judge_name: str | None
    practice_area: str | None
    statute_terms: list[str]
    document_types: list[JudgmentAlertDocumentTypeLiteral]
    since_date: date | None
    until_date: date | None
    is_archived: bool
    created_by_membership_id: str | None
    created_at: datetime
    updated_at: datetime
    archived_at: datetime | None


class JudgmentAlertRuleListResponse(BaseModel):
    rules: list[JudgmentAlertRuleRecord]


class JudgmentAlertAuthorityRecord(BaseModel):
    authority_document_id: str
    title: str
    court_name: str
    forum_level: str
    document_type: str
    citation_reference: str | None
    decision_date: date | None
    match_reason: str
    source: str
    source_reference: str | None
    snippet: str | None = Field(default=None, max_length=280)


class JudgmentAlertRecord(BaseModel):
    id: str
    company_id: str
    rule_id: str
    is_read: bool
    read_at: datetime | None
    dismissed_at: datetime | None
    created_at: datetime
    authority: JudgmentAlertAuthorityRecord


class JudgmentAlertListResponse(BaseModel):
    alerts: list[JudgmentAlertRecord]


class JudgmentAlertRunRequest(BaseModel):
    preview_only: bool = False
    limit: int = Field(default=20, ge=1, le=50)


class JudgmentAlertRunResponse(BaseModel):
    rule_id: str
    preview_only: bool
    matched_count: int
    created_count: int
    matches: list[JudgmentAlertAuthorityRecord]
    delivery_status: Literal["in_app_only"] = "in_app_only"


class JudgmentAlertUpdateRequest(BaseModel):
    action: JudgmentAlertActionLiteral


class JudgmentAlertDigestPreviewResponse(BaseModel):
    generated_at: datetime
    unread_count: int
    dismissed_count: int
    alerts: list[JudgmentAlertRecord]
    delivery_status: Literal["in_app_only"] = "in_app_only"
    delivery_note: str = (
        "In-app preview only. External delivery is not configured in this foundation."
    )


class AuthorityCorpusStats(BaseModel):
    document_count: int
    chunk_count: int
    embedded_chunk_count: int
    forum_counts: dict[str, int]
    last_ingested_at: datetime | None


class HighCourtCoverageRecord(BaseModel):
    catalog_key: str
    s3_code: str
    court_name: str
    document_count: int = Field(ge=0)
    chunk_count: int | None = Field(default=None, ge=0)
    embedded_chunk_count: int | None = Field(default=None, ge=0)
    layer2_structured_count: int | None = Field(default=None, ge=0)
    min_decision_date: date | None = None
    max_decision_date: date | None = None
    coverage_status: Literal["missing", "indexed", "embedded"]


class CourtCoverageSummary(BaseModel):
    court_name: str
    document_count: int = Field(ge=0)
    min_decision_date: date | None = None
    max_decision_date: date | None = None


class AuthorityCorpusCoverageResponse(BaseModel):
    total_documents: int = Field(ge=0)
    total_chunks: int = Field(ge=0)
    embedded_chunks: int = Field(ge=0)
    high_court_catalog_count: int = Field(ge=0)
    covered_high_courts_count: int = Field(ge=0)
    missing_high_courts_count: int = Field(ge=0)
    missing_high_courts: list[str]
    high_courts: list[HighCourtCoverageRecord]
    other_courts: list[CourtCoverageSummary]
    chunk_counts_exact: bool


AuthorityAnnotationKindLiteral = Literal["note", "flag", "tag"]


class AuthorityAnnotationRecord(BaseModel):
    id: str
    company_id: str
    authority_document_id: str
    created_by_membership_id: str | None
    kind: AuthorityAnnotationKindLiteral
    title: str
    body: str | None
    is_archived: bool
    created_at: datetime
    updated_at: datetime

    model_config = {
        "json_schema_extra": {
            "examples": [
                {
                    "id": "018f1234-dead-beef-cafe-0123456789ab",
                    "company_id": "018f0000-0000-0000-0000-000000000001",
                    "authority_document_id": "d4ad579f-9b50-49bf-af02-755f14326c55",
                    "created_by_membership_id": "018f1111-2222-3333-4444-555555555555",
                    "kind": "flag",
                    "title": "Parity precedent for bail",
                    "body": "Cite alongside the triple-test paragraph in every bail brief.",
                    "is_archived": False,
                    "created_at": "2026-04-18T13:00:00Z",
                    "updated_at": "2026-04-18T13:00:00Z",
                }
            ]
        }
    }


class AuthorityAnnotationListResponse(BaseModel):
    annotations: list[AuthorityAnnotationRecord]


class AuthorityAnnotationCreateRequest(BaseModel):
    kind: AuthorityAnnotationKindLiteral
    title: str = Field(min_length=1, max_length=255)
    body: str | None = Field(default=None, max_length=8000)

    model_config = {
        "json_schema_extra": {
            "examples": [
                {
                    "kind": "note",
                    "title": "Useful for triple-test framing",
                    "body": (
                        "The ratio at paragraphs 17-21 is the cleanest summary "
                        "of BNSS s.483 requirements we have seen."
                    ),
                }
            ]
        }
    }


class AuthorityAnnotationUpdateRequest(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=255)
    body: str | None = Field(default=None, max_length=8000)
    is_archived: bool | None = None


class SavedAuthorityAnnotationRecord(BaseModel):
    """An annotation joined with the authority preview the saved-research
    history view needs to render a row without a second fetch (BUG-030)."""

    id: str
    authority_document_id: str
    created_by_membership_id: str | None
    kind: AuthorityAnnotationKindLiteral
    title: str
    body: str | None
    is_archived: bool
    created_at: datetime
    updated_at: datetime
    authority_court_name: str
    authority_forum_level: AuthorityForumLevelLiteral
    authority_document_type: AuthorityDocumentTypeLiteral
    authority_title: str
    authority_source: str
    authority_source_reference: str | None
    authority_source_action: SourceActionRecord
    authority_neutral_citation: str | None
    authority_case_reference: str | None
    authority_decision_date: date | None
    authority_summary: str


class SavedAnnotationListResponse(BaseModel):
    annotations: list[SavedAuthorityAnnotationRecord]


# PG-006 Phase 1B + Shepard's Colour Coding Rules — treatment summary surface ----


class AuthorityTreatmentSampleRecord(BaseModel):
    citing_authority_document_id: str
    citing_title: str | None
    citing_neutral_citation: str | None
    citation_text: str
    treatment: AuthorityCitationTreatmentLiteral
    signal_color: AuthorityCitationSignalColorLiteral = "blue_i"
    signal_label: str = "Cited only"
    confidence: float | None
    evidence_text: str | None
    citing_court_name: str | None = None
    citing_forum_level: str | None = None
    citing_bench_name: str | None = None
    citing_bench_strength: int | None = None
    citing_decision_date: date | None = None
    proposition_text: str | None = None
    paragraph_ref: str | None = None
    statute_section_id: str | None = None
    statutory_outcome: str | None = None


class AuthorityTreatmentBucketRecord(BaseModel):
    treatment: AuthorityCitationTreatmentLiteral
    signal_color: AuthorityCitationSignalColorLiteral = "blue_i"
    signal_label: str = "Cited only"
    count: int
    samples: list[AuthorityTreatmentSampleRecord]


class AuthorityPropositionTreatmentRecord(BaseModel):
    proposition_text: str | None = None
    paragraph_ref: str | None = None
    signal_color: AuthorityCitationSignalColorLiteral
    signal_label: str
    is_mixed: bool = False
    present_colors: list[AuthorityCitationSignalColorLiteral] = Field(
        default_factory=list
    )
    treatments: list[str] = Field(default_factory=list)
    citing_count: int
    sample_citing_authority_id: str | None = None
    sample_citing_title: str | None = None


class AuthorityStatutoryTreatmentRecord(BaseModel):
    statute_section_id: str | None = None
    statute_name: str | None = None
    section_number: str | None = None
    statutory_outcome: str
    signal_color: AuthorityCitationSignalColorLiteral
    signal_label: str
    citing_count: int
    sample_citing_authority_id: str | None = None
    sample_citing_title: str | None = None


class AuthorityTreatmentSummaryResponse(BaseModel):
    authority_document_id: str
    total_incoming: int
    adverse_count: int
    has_adverse_treatment: bool
    worst_treatment: AuthorityCitationTreatmentLiteral | None
    signal_color: AuthorityCitationSignalColorLiteral = "grey"
    signal_label: str = "Not checked"
    is_mixed: bool = False
    present_colors: list[AuthorityCitationSignalColorLiteral] = Field(
        default_factory=list
    )
    counts_by_treatment: dict[str, int] = Field(default_factory=dict)
    buckets: list[AuthorityTreatmentBucketRecord]
    proposition_treatments: list[AuthorityPropositionTreatmentRecord] = Field(
        default_factory=list
    )
    statutory_treatments: list[AuthorityStatutoryTreatmentRecord] = Field(
        default_factory=list
    )


class PublicCaseDocketSummary(BaseModel):
    id: str
    canonical_docket_key: str
    cnr_number: str | None = None
    case_number: str | None = None
    case_type: str | None = None
    case_year: int | None = None
    filing_number: str | None = None
    registration_number: str | None = None
    diary_number: str | None = None
    neutral_citation: str | None = None
    court_name: str
    bench_name: str | None = None
    forum_level: str
    state_name: str | None = None
    district_name: str | None = None
    case_title: str | None = None
    current_status: str | None = None
    current_stage: str | None = None
    disposal_nature: str | None = None
    filing_date: str | None = None
    registration_date: str | None = None
    decision_date: str | None = None
    next_hearing_date: str | None = None
    parties: dict | list | None = None
    advocates: dict | list | None = None
    judges: list[str] | None = None
    acts_sections: list[dict] | list[str] | None = None
    fir_details: dict | None = None
    source_key: str
    source_url: str | None = None


class PublicCaseIdentifierRecord(BaseModel):
    identifier_kind: str
    raw_value: str
    normalized_value: str
    is_primary: bool
    source_key: str


class PublicCaseLinkedAuthorityRecord(BaseModel):
    id: str
    title: str
    court_name: str
    forum_level: str
    document_type: str
    decision_date: str | None = None
    neutral_citation: str | None = None
    case_reference: str | None = None
    cnr_number: str | None = None
    is_substantive_judgment: bool = True
    ocr_provider: str | None = None
    source: str


class PublicCaseLineageEdgeRecord(BaseModel):
    id: str
    direction: Literal["outgoing", "incoming"]
    relation_type: str
    target_identifier_kind: str
    target_identifier_raw: str
    target_court_name: str | None = None
    target_order_date: str | None = None
    confidence: int
    resolved_docket_id: str | None = None
    resolved_cnr_number: str | None = None
    resolved_case_number: str | None = None
    resolved_case_title: str | None = None


class PublicCaseDocketLookupResponse(BaseModel):
    docket: PublicCaseDocketSummary
    identifiers: list[PublicCaseIdentifierRecord] = Field(default_factory=list)
    authorities: list[PublicCaseLinkedAuthorityRecord] = Field(default_factory=list)
    lineage: list[PublicCaseLineageEdgeRecord] = Field(default_factory=list)


class CorpusPipelineStageBudgetRecord(BaseModel):
    stage: str
    limit_minor: int
    admitted_minor: int
    remaining_minor: int
    units_admitted: int


class CorpusPipelineBudgetResponse(BaseModel):
    month: str
    currency: str
    monthly_ceiling_minor: int
    total_admitted_minor: int
    total_remaining_minor: int
    stages: list[CorpusPipelineStageBudgetRecord] = Field(default_factory=list)


class CorpusRtbfTakedownRequest(BaseModel):
    docket_id: str | None = Field(default=None, max_length=64)
    authority_document_id: str | None = Field(default=None, max_length=64)
    cnr_number: str | None = Field(default=None, max_length=32)
    reason: str = Field(min_length=5, max_length=1000)


class CorpusRtbfTakedownResponse(BaseModel):
    dockets_removed: int
    documents_removed: int
    chunks_deleted: int
    archive_objects_purged: int
    affected_docket_ids: list[str] = Field(default_factory=list)
    affected_document_ids: list[str] = Field(default_factory=list)


class JudgmentCrawlerSourceRecord(BaseModel):
    source_key: str
    display_name: str
    court_name: str
    forum_level: AuthorityForumLevelLiteral
    document_type: AuthorityDocumentTypeLiteral
    issuing_body: str
    source_domain: str
    zero_captcha: bool = True
    robots_compliant: bool = True
    ingested_count: int = 0
    latest_decision_date: date | None = None
    last_ingested_at: datetime | None = None


class JudgmentCrawlerSourcesResponse(BaseModel):
    sources: list[JudgmentCrawlerSourceRecord] = Field(default_factory=list)
    total_crawler_documents: int = 0
    policy_note: str


class JudgmentCrawlerSyncRequest(BaseModel):
    sources: list[str] | None = Field(default=None, max_length=30)
    max_per_source: int = Field(default=3, ge=1, le=50)
    max_pages: int = Field(default=1, ge=1, le=20)
    force_refresh: bool = False
    embed_documents: bool = True
    allow_ocr: bool = False


class JudgmentCrawlerSyncSourceResult(BaseModel):
    source_key: str
    display_name: str
    status: Literal[
        "synced",
        "no_new_documents",
        "refused_captcha_or_robots",
        "budget_capped",
        "time_budget_reached",
        "error",
    ]
    discovered_count: int = 0
    pages_fetched: int = 0
    ingested_count: int = 0
    skipped_existing_count: int = 0
    deferred_ocr_count: int = 0
    failed_count: int = 0
    chunks_created: int = 0
    served_listing_from_cache: bool = False
    detail: str | None = None


class JudgmentCrawlerSyncResponse(BaseModel):
    started_at: datetime
    completed_at: datetime
    sources_requested: list[str] = Field(default_factory=list)
    total_discovered: int = 0
    total_ingested: int = 0
    total_skipped_existing: int = 0
    total_deferred_ocr: int = 0
    total_failed: int = 0
    total_chunks_created: int = 0
    results: list[JudgmentCrawlerSyncSourceResult] = Field(default_factory=list)



