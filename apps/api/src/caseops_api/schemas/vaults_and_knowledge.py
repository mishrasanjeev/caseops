"""Pydantic schemas for CaseOps Vaults, Review Matrices, Native
OOXML Redliner, and Firm Knowledge."""

from __future__ import annotations

from datetime import date, datetime
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

from caseops_api.services.field_validation import validate_meaningful_text

ReviewColumnDataType = Literal["text", "boolean", "date", "currency", "enum", "risk_rating"]
CellReviewStatus = Literal["pending", "approved", "flagged"]
RiskLevelLiteral = Literal["low", "medium", "high", "critical"]
PartyStanceLiteral = Literal[
    "buyer",
    "seller",
    "customer",
    "vendor",
    "landlord",
    "tenant",
    "licensor",
    "licensee",
    "neutral",
]
ClauseTierLiteral = Literal["preferred", "fallback_1", "fallback_2", "walk_away"]


# ---------------------------------------------------------------------------
# 1. Vaults & Bulk Diligence Review Matrix Schemas
# ---------------------------------------------------------------------------


class ReviewColumnDefinition(BaseModel):
    model_config = ConfigDict(extra="forbid")

    key: str = Field(..., min_length=1, max_length=80)
    label: str = Field(..., min_length=1, max_length=160)
    data_type: ReviewColumnDataType = "text"
    extraction_instructions: str = Field(..., min_length=1, max_length=2000)
    enum_options: list[str] | None = None
    section_hints: list[str] | None = None
    risk_trigger_keywords: list[str] | None = None


class ReviewTableTemplateRecord(BaseModel):
    template_key: str
    name: str
    practice_type: str
    description: str
    default_doc_classifications: list[str]
    columns: list[ReviewColumnDefinition]


class ReviewTableTemplateListResponse(BaseModel):
    templates: list[ReviewTableTemplateRecord]


class VaultCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str = Field(..., min_length=3, max_length=255)
    vault_code: str | None = Field(default=None, max_length=80)
    practice_type: str = Field(default="ma_diligence", max_length=64)
    description: str | None = Field(default=None, max_length=4000)
    linked_matter_id: str | None = Field(default=None, max_length=36)
    is_shared_external: bool = False

    @field_validator("name")
    @classmethod
    def _validate_name(cls, value: str) -> str:
        result = validate_meaningful_text(
            value,
            field_label="Vault name",
            required=True,
            min_length=3,
            max_length=255,
        )
        assert result is not None
        return result

    @field_validator("description")
    @classmethod
    def _validate_description(cls, value: str | None) -> str | None:
        return validate_meaningful_text(
            value,
            field_label="Vault description",
            required=False,
            min_length=2,
            max_length=4000,
            allow_multiline=True,
        )

    @field_validator("practice_type")
    @classmethod
    def _validate_practice_type(cls, value: str) -> str:
        result = validate_meaningful_text(
            value,
            field_label="Practice type",
            required=True,
            min_length=2,
            max_length=64,
        )
        assert result is not None
        return result


class VaultDeleteResponse(BaseModel):
    vault_id: str
    vault_code: str
    name: str
    deleted: bool = True
    linked_matter_preserved: bool = True
    detached_shared_space_count: int = 0
    message: str


class VaultRecord(BaseModel):
    id: str
    company_id: str
    linked_matter_id: str | None = None
    linked_matter_title: str | None = None
    linked_matter_code: str | None = None
    created_by_membership_id: str | None = None
    name: str
    vault_code: str
    practice_type: str
    description: str | None = None
    status: str
    document_count: int
    is_shared_external: bool
    can_delete: bool = False
    created_at: datetime
    updated_at: datetime


class VaultListResponse(BaseModel):
    vaults: list[VaultRecord]


class VaultPageEntry(BaseModel):
    page_number: int
    text: str
    char_start: int
    char_end: int
    headings: list[str] = Field(default_factory=list)


class VaultDocumentRecord(BaseModel):
    id: str
    company_id: str
    vault_id: str
    uploaded_by_membership_id: str | None = None
    folder_path: str
    filename: str
    content_type: str
    byte_size: int
    content_sha256: str
    page_count: int
    char_count: int
    doc_classification: str | None = None
    processing_status: str
    created_at: datetime
    updated_at: datetime


class VaultDocumentDetailResponse(VaultDocumentRecord):
    extracted_text: str
    pages: list[VaultPageEntry] = Field(default_factory=list)


class VaultUploadSkippedItem(BaseModel):
    filename: str
    folder_path: str
    reason: str
    existing_document_id: str | None = None


class VaultUploadResponse(BaseModel):
    vault_id: str
    uploaded: list[VaultDocumentRecord]
    deduplicated_skipped: list[VaultUploadSkippedItem] = Field(default_factory=list)
    rejected: list[VaultUploadSkippedItem] = Field(default_factory=list)
    total_vault_documents: int


class VaultReviewTableCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str = Field(..., min_length=2, max_length=255)
    template_key: str | None = Field(default=None, max_length=64)
    custom_columns: list[ReviewColumnDefinition] | None = None
    auto_run: bool = False

    @field_validator("name")
    @classmethod
    def _validate_name(cls, value: str) -> str:
        result = validate_meaningful_text(
            value,
            field_label="Review table name",
            required=True,
            min_length=2,
            max_length=255,
        )
        assert result is not None
        return result

    @field_validator("custom_columns")
    @classmethod
    def _validate_custom_columns(
        cls, value: list[ReviewColumnDefinition] | None
    ) -> list[ReviewColumnDefinition] | None:
        if not value:
            return value
        for col in value:
            validate_meaningful_text(
                col.label,
                field_label="Column label",
                required=True,
                min_length=2,
                max_length=160,
            )
            validate_meaningful_text(
                col.extraction_instructions,
                field_label="Extraction instructions",
                required=True,
                min_length=3,
                max_length=2000,
                allow_multiline=True,
            )
        return value


class VaultReviewTableRecord(BaseModel):
    id: str
    company_id: str
    vault_id: str
    created_by_membership_id: str | None = None
    name: str
    template_key: str | None = None
    columns: list[ReviewColumnDefinition]
    last_run_status: str
    last_run_at: datetime | None = None
    created_at: datetime
    updated_at: datetime


class VaultDetailResponse(BaseModel):
    vault: VaultRecord
    documents: list[VaultDocumentRecord]
    review_tables: list[VaultReviewTableRecord]


class VaultExtractionCellRecord(BaseModel):
    id: str
    company_id: str
    review_table_id: str
    vault_document_id: str
    reviewed_by_membership_id: str | None = None
    column_key: str
    extracted_value: str | None = None
    normalized_value_json: dict[str, Any] | None = None
    verbatim_quote: str | None = None
    page_number: int | None = None
    section_heading: str | None = None
    confidence: int
    risk_level: str | None = None
    review_status: str
    reviewer_note: str | None = None
    created_at: datetime
    updated_at: datetime


class VaultMatrixSummaryStats(BaseModel):
    total_cells: int
    populated_cells: int
    approved_cells: int
    flagged_cells: int
    pending_cells: int
    high_risk_cells: int
    total_char_indexed: int


class VaultReviewTableMatrixResponse(BaseModel):
    table: VaultReviewTableRecord
    documents: list[VaultDocumentRecord]
    cells: list[VaultExtractionCellRecord]
    summary_stats: VaultMatrixSummaryStats


class VaultCellUpdateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    review_status: CellReviewStatus
    reviewer_note: str | None = Field(default=None, max_length=2000)
    extracted_value: str | None = Field(default=None, max_length=4000)

    @field_validator("reviewer_note")
    @classmethod
    def _validate_reviewer_note(cls, value: str | None) -> str | None:
        return validate_meaningful_text(
            value,
            field_label="Reviewer note",
            required=False,
            min_length=2,
            max_length=2000,
            allow_multiline=True,
        )


class VaultAskRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    question: str = Field(..., min_length=3, max_length=2000)
    document_ids: list[str] | None = None

    @field_validator("question")
    @classmethod
    def _validate_question(cls, value: str) -> str:
        result = validate_meaningful_text(
            value,
            field_label="Question",
            required=True,
            min_length=3,
            max_length=2000,
            allow_multiline=True,
        )
        assert result is not None
        return result


class VaultCitationItem(BaseModel):
    document_id: str
    filename: str
    folder_path: str
    page_number: int
    section_heading: str | None = None
    citation_tag: str
    verbatim_quote: str
    relevance_score: float


class VaultAskResponse(BaseModel):
    vault_id: str
    question: str
    answer: str
    citations: list[VaultCitationItem]
    searched_document_count: int
    total_chars_scanned: int


# ---------------------------------------------------------------------------
# 2. Native Microsoft Word OOXML Track-Changes Redliner & Playbook Schemas
# ---------------------------------------------------------------------------


class WordDiffToken(BaseModel):
    op: Literal["equal", "insert", "delete"]
    text: str


class AuthorityEntry(BaseModel):
    citation: str
    category: Literal["supreme_court", "high_court_tribunal", "statutes_rules"]
    pinpoints: list[str] = Field(default_factory=list)
    occurrences: int = 1
    sample_context: str = ""


class TableOfAuthoritiesRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    text: str | None = Field(default=None, max_length=500_000)
    docx_base64: str | None = Field(default=None, max_length=20_000_000)


class TableOfAuthoritiesResponse(BaseModel):
    supreme_court_cases: list[AuthorityEntry]
    high_court_tribunal_cases: list[AuthorityEntry]
    statutes_and_rules: list[AuthorityEntry]
    total_authorities: int
    formatted_markdown: str


class PlaybookDeviationFinding(BaseModel):
    finding_id: str
    rule_name: str
    clause_category: str
    severity: Literal["low", "medium", "high", "critical"]
    party_stance: str
    status: Literal["compliant", "deviation", "missing_protection"]
    matched_paragraph_index: int | None = None
    section_heading: str | None = None
    original_excerpt: str
    proposed_rewrite: str
    negotiation_rationale: str
    word_diff: list[WordDiffToken] = Field(default_factory=list)
    comment_id: int | None = None


class OoxmlRevisionInspectionEntry(BaseModel):
    revision_id: str
    kind: Literal["insertion", "deletion"]
    author: str
    date: str | None = None
    text: str
    paragraph_index: int


class OoxmlCommentInspectionEntry(BaseModel):
    comment_id: str
    author: str
    date: str | None = None
    text: str
    anchored_text: str = ""


class OoxmlRedlineInspectionReport(BaseModel):
    insertion_count: int
    deletion_count: int
    comment_count: int
    has_comments_xml_part: bool
    has_comments_relationship: bool
    has_comments_content_type: bool
    revisions: list[OoxmlRevisionInspectionEntry]
    comments: list[OoxmlCommentInspectionEntry]


class PlaybookRedlineRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    contract_text: str | None = Field(default=None, max_length=500_000)
    docx_base64: str | None = Field(default=None, max_length=20_000_000)
    filename: str = Field(default="contract.docx", max_length=255)
    party_stance: PartyStanceLiteral = "buyer"
    contract_type_key: str = Field(default="spa", max_length=64)
    playbook_id: str | None = Field(default=None, max_length=36)
    author_name: str = Field(default="CaseOps Legal AI", max_length=120)


class PlaybookRedlineResponse(BaseModel):
    filename: str
    party_stance: str
    contract_type_key: str
    overall_risk_score: int
    compliant_count: int
    deviation_count: int
    missing_protection_count: int
    findings: list[PlaybookDeviationFinding]
    ooxml_inspection: OoxmlRedlineInspectionReport
    redlined_docx_base64: str
    table_of_authorities: TableOfAuthoritiesResponse


class DocxImportedParagraph(BaseModel):
    index: int
    style_name: str
    heading_level: int | None = None
    numbering_prefix: str | None = None
    text: str


class DocxImportedTable(BaseModel):
    table_index: int
    rows: list[list[str]]


class DocxImportToDraftRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    docx_base64: str = Field(min_length=4, max_length=20_000_000)
    filename: str = Field(default="imported-agreement.docx", max_length=255)
    title: str | None = Field(default=None, max_length=255)
    matter_id: str | None = Field(default=None, max_length=36)

    @field_validator("title")
    @classmethod
    def _validate_title(cls, value: str | None) -> str | None:
        return validate_meaningful_text(
            value,
            field_label="Draft title",
            required=False,
            min_length=3,
            max_length=255,
        )


class DocxImportToDraftResponse(BaseModel):
    draft_id: str
    version_id: str
    matter_id: str
    title: str
    paragraph_count: int
    heading_count: int
    table_count: int
    defined_terms: list[str]
    paragraphs: list[DocxImportedParagraph]
    tables: list[DocxImportedTable]
    markdown_body: str


# ---------------------------------------------------------------------------
# 3. Firm Clause Bank, 26 Corporate Precedents & Market Standards Schemas
# ---------------------------------------------------------------------------


class FirmClauseCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: str = Field(..., min_length=3, max_length=255)
    clause_category: str = Field(..., min_length=2, max_length=80)
    contract_type_key: str | None = Field(default=None, max_length=64)
    party_stance: PartyStanceLiteral = "neutral"
    tier: ClauseTierLiteral = "preferred"
    jurisdiction: str = Field(default="India", max_length=120)
    clause_text: str = Field(..., min_length=5, max_length=50_000)
    practice_note: str | None = Field(default=None, max_length=4000)
    negotiation_rationale: str | None = Field(default=None, max_length=4000)
    deal_metrics_json: dict[str, Any] | None = None
    tags_json: list[str] | None = None
    is_approved: bool = True

    @field_validator("title")
    @classmethod
    def _validate_title(cls, value: str) -> str:
        result = validate_meaningful_text(
            value,
            field_label="Clause name",
            required=True,
            min_length=3,
            max_length=255,
        )
        assert result is not None
        return result

    @field_validator("clause_category")
    @classmethod
    def _validate_category(cls, value: str) -> str:
        result = validate_meaningful_text(
            value,
            field_label="Clause category",
            required=True,
            min_length=2,
            max_length=80,
        )
        assert result is not None
        return result

    @field_validator("jurisdiction")
    @classmethod
    def _validate_jurisdiction(cls, value: str) -> str:
        result = validate_meaningful_text(
            value,
            field_label="Jurisdiction",
            required=True,
            min_length=2,
            max_length=120,
        )
        assert result is not None
        return result

    @field_validator("clause_text")
    @classmethod
    def _validate_clause_text(cls, value: str) -> str:
        result = validate_meaningful_text(
            value,
            field_label="Operative legal text",
            required=True,
            min_length=5,
            max_length=50_000,
            allow_multiline=True,
        )
        assert result is not None
        return result

    @field_validator("practice_note")
    @classmethod
    def _validate_practice_note(cls, value: str | None) -> str | None:
        return validate_meaningful_text(
            value,
            field_label="Attorney practice guidance",
            required=False,
            min_length=3,
            max_length=4000,
            allow_multiline=True,
        )

    @field_validator("negotiation_rationale")
    @classmethod
    def _validate_negotiation_rationale(cls, value: str | None) -> str | None:
        return validate_meaningful_text(
            value,
            field_label="Negotiation rationale",
            required=False,
            min_length=3,
            max_length=4000,
            allow_multiline=True,
        )


class FirmClauseRecord(BaseModel):
    id: str
    company_id: str
    created_by_membership_id: str | None = None
    title: str
    clause_category: str
    contract_type_key: str | None = None
    party_stance: str
    tier: str
    jurisdiction: str
    clause_text: str
    practice_note: str | None = None
    negotiation_rationale: str | None = None
    deal_metrics_json: dict[str, Any] | None = None
    tags_json: list[str] | None = None
    usage_count: int
    is_approved: bool
    created_at: datetime
    updated_at: datetime


class FirmClauseListResponse(BaseModel):
    clauses: list[FirmClauseRecord]
    total_count: int


class MineClausesRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    document_text: str | None = Field(default=None, max_length=500_000)
    docx_base64: str | None = Field(default=None, max_length=20_000_000)
    filename: str = Field(default="executed-agreement.docx", max_length=255)
    contract_type_key: str | None = Field(default=None, max_length=64)
    party_stance: PartyStanceLiteral = "neutral"
    persist_to_bank: bool = True


class MineClausesResponse(BaseModel):
    detected_contract_type_key: str
    persisted_count: int
    clauses: list[FirmClauseRecord]


class StatutoryChecklistItem(BaseModel):
    statute_or_regulator: str
    requirement: str
    mandatory: bool = True


class PrecedentClauseSection(BaseModel):
    section_number: str
    heading: str
    body: str
    practice_note: str


class CorporatePrecedentSummary(BaseModel):
    precedent_key: str
    title: str
    short_code: str
    practice_group: str
    contract_type_key: str
    default_party_stance: str
    governing_statutes: list[str]
    stamp_duty_summary: str
    section_count: int
    summary: str


class CorporatePrecedentDetail(CorporatePrecedentSummary):
    attorney_practice_notes: list[str]
    statutory_checklist: list[StatutoryChecklistItem]
    sections: list[PrecedentClauseSection]
    rendered_template_markdown: str


class CorporatePrecedentListResponse(BaseModel):
    precedents: list[CorporatePrecedentSummary]
    total_count: int


class InstantiatePrecedentRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    matter_id: str | None = Field(default=None, max_length=36)
    title: str | None = Field(default=None, max_length=255)
    party_a_name: str | None = Field(default=None, max_length=255)
    party_b_name: str | None = Field(default=None, max_length=255)
    governing_city: str = Field(default="Mumbai", max_length=120)


class InstantiatePrecedentResponse(BaseModel):
    draft_id: str
    version_id: str
    matter_id: str
    title: str
    precedent_key: str
    section_count: int
    char_count: int


class MarketMetricPercentile(BaseModel):
    metric_key: str
    metric_label: str
    unit: str
    p25: float
    p50_median: float
    p75: float
    p90: float
    sample_size: int
    firm_average: float | None = None
    market_standard_band: str
    off_market_threshold: str
    rating_guidance: str


class CategoricalDistributionItem(BaseModel):
    label: str
    percentage: float
    is_market_standard: bool


class CategoricalBenchmark(BaseModel):
    metric_key: str
    metric_label: str
    sample_size: int
    distribution: list[CategoricalDistributionItem]


class MarketStandardsResponse(BaseModel):
    contract_type_key: str
    as_of_date: date
    firm_clause_sample_count: int
    vault_cell_sample_count: int
    numeric_benchmarks: list[MarketMetricPercentile]
    categorical_benchmarks: list[CategoricalBenchmark]
