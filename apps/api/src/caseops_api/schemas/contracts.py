from __future__ import annotations

from datetime import date, datetime
from typing import Annotated, Literal

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    StringConstraints,
    field_validator,
    model_validator,
)

from caseops_api.schemas.document_processing import DocumentProcessingJobRecord
from caseops_api.services.field_validation import has_letter, validate_meaningful_text

VALID_CONTRACT_CLAUSE_TYPES: tuple[str, ...] = (
    "limitation_of_liability",
    "indemnity",
    "governing_law",
    "arbitration",
    "term_and_renewal",
    "termination",
    "payment",
    "confidentiality",
    "intellectual_property",
    "data_protection",
    "force_majeure",
    "subcontracting",
    "non_solicit",
    "warranties",
    "notices",
    "other",
)
VALID_CONTRACT_CLAUSE_TYPE_SET: frozenset[str] = frozenset(VALID_CONTRACT_CLAUSE_TYPES)

ContractStatusLiteral = Literal[
    "draft",
    "under_review",
    "negotiation",
    "executed",
    "expired",
    "terminated",
]
ContractClauseRiskLevelLiteral = Literal["low", "medium", "high"]
ContractObligationTitle = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=2, max_length=255)
]
ContractObligationStatusLiteral = Literal["pending", "in_progress", "completed", "waived"]
ContractObligationPriorityLiteral = Literal["low", "medium", "high"]
ContractPlaybookSeverityLiteral = Literal["low", "medium", "high"]
ContractPlaybookHitStatusLiteral = Literal["matched", "flagged", "missing"]
ContractTypeKeyLiteral = Literal[
    "agreement",
    "nda",
    "addendum",
    "purchase_order",
    "master_services_agreement",
    "statement_of_work",
    "lease",
    "employment",
    "settlement",
    "amendment",
    "other",
]
ContractLegalReferenceSourceLiteral = Literal["manual", "ai_suggested", "imported"]
ContractReviewStatusLiteral = Literal["suggested", "accepted", "rejected"]
ContractAttachmentRoleLiteral = Literal[
    "primary_contract",
    "amendment",
    "addendum",
    "annexure",
    "email_approval",
    "board_resolution",
    "purchase_order",
    "statement_of_work",
    "supporting_document",
    "other",
]


# ``contracts.total_value_minor`` is a BIGINT, but the screens hold it as a
# JavaScript number, so the ceiling is the largest exactly representable
# integer (about Rs 90 lakh crore), the same bound as Matter claim amounts.
# Larger values are refused as 422 instead of being silently rounded on screen.
# The list and detail screens format the value with ``Intl.NumberFormat``,
# which throws on anything but a 3-letter currency code.
# apps/web/lib/contract-commercial.ts mirrors both bounds. Surrounding
# whitespace is tolerated (the service strips and upper-cases the code).
MAX_CONTRACT_VALUE_MINOR = 9_007_199_254_740_991
CONTRACT_CURRENCY_PATTERN = r"^\s*[A-Za-z]{3}\s*$"


def _blank_to_none(value: object) -> object:
    if isinstance(value, str):
        cleaned = value.strip()
        return cleaned or None
    return value


def _validate_contract_code(value: str) -> str:
    cleaned = value.strip()
    if not has_letter(cleaned):
        raise ValueError(
            "Contract code must include at least one letter and cannot be only numbers or symbols."
        )
    return cleaned


def _validate_clause_type(value: str) -> str:
    cleaned = value.strip().lower()
    if cleaned not in VALID_CONTRACT_CLAUSE_TYPE_SET:
        raise ValueError(
            "Clause type must match a valid extracted contract clause type."
        )
    return cleaned


def _validate_optional_meaningful(
    value: str | None,
    *,
    field_label: str,
    min_length: int = 2,
    max_length: int | None = None,
    allow_multiline: bool = False,
) -> str | None:
    if value is None:
        return None
    return validate_meaningful_text(
        value,
        field_label=field_label,
        required=False,
        min_length=min_length,
        max_length=max_length,
        allow_multiline=allow_multiline,
    )


def _validate_term_evidence_json(
    value: dict[str, object] | None,
) -> dict[str, object] | None:
    if value is None:
        return None
    cleaned = dict(value)
    quote = cleaned.get("quote")
    if isinstance(quote, str):
        normalized = _validate_optional_meaningful(
            quote,
            field_label="Source evidence",
            min_length=2,
            max_length=2000,
            allow_multiline=True,
        )
        if normalized is None:
            cleaned.pop("quote", None)
        else:
            cleaned["quote"] = normalized
    return cleaned


class ContractCreateRequest(BaseModel):
    title: str = Field(min_length=3, max_length=255)
    contract_code: str = Field(min_length=2, max_length=80, pattern=r"^[A-Za-z0-9-_/]+$")
    linked_matter_id: str | None = None
    owner_membership_id: str | None = None
    counterparty_name: str | None = Field(default=None, min_length=2, max_length=255)
    contract_type: str = Field(min_length=2, max_length=120)
    contract_type_key: ContractTypeKeyLiteral | None = None
    contract_type_notes: str | None = Field(default=None, max_length=1000)
    status: ContractStatusLiteral = "draft"
    jurisdiction: str | None = Field(default=None, min_length=2, max_length=255)
    effective_on: date | None = None
    expires_on: date | None = None
    renewal_on: date | None = None
    auto_renewal: bool = False
    currency: str = Field(default="INR", pattern=CONTRACT_CURRENCY_PATTERN)
    total_value_minor: int | None = Field(default=None, ge=0, le=MAX_CONTRACT_VALUE_MINOR)
    summary: str | None = Field(default=None, max_length=4000)

    @field_validator(
        "counterparty_name",
        "jurisdiction",
        "summary",
        "contract_type_key",
        "contract_type_notes",
        mode="before",
    )
    @classmethod
    def normalize_optional_text(cls, value: object) -> object:
        return _blank_to_none(value)

    @field_validator("title", mode="after")
    @classmethod
    def validate_title(cls, value: str) -> str:
        result = validate_meaningful_text(
            value,
            field_label="Contract title",
            required=True,
            min_length=3,
            max_length=255,
        )
        assert result is not None
        return result

    @field_validator("contract_code", mode="after")
    @classmethod
    def validate_contract_code(cls, value: str) -> str:
        return _validate_contract_code(value)

    @field_validator("contract_type", mode="after")
    @classmethod
    def validate_contract_type(cls, value: str) -> str:
        result = validate_meaningful_text(
            value,
            field_label="Contract type",
            required=True,
            min_length=2,
            max_length=120,
        )
        assert result is not None
        return result

    @field_validator("contract_type_notes", mode="after")
    @classmethod
    def validate_contract_type_notes(cls, value: str | None) -> str | None:
        return _validate_optional_meaningful(
            value,
            field_label="Other type label",
            min_length=2,
            max_length=1000,
        )

    @field_validator("counterparty_name", mode="after")
    @classmethod
    def validate_counterparty_name(cls, value: str | None) -> str | None:
        return _validate_optional_meaningful(
            value,
            field_label="Counterparty",
            min_length=2,
            max_length=255,
        )

    @field_validator("jurisdiction", mode="after")
    @classmethod
    def validate_jurisdiction(cls, value: str | None) -> str | None:
        return _validate_optional_meaningful(
            value,
            field_label="Jurisdiction",
            min_length=2,
            max_length=255,
        )

    @field_validator("summary", mode="after")
    @classmethod
    def validate_summary(cls, value: str | None) -> str | None:
        return _validate_optional_meaningful(
            value,
            field_label="Summary",
            min_length=2,
            max_length=4000,
            allow_multiline=True,
        )

    @model_validator(mode="after")
    def expiry_not_before_effective(self) -> ContractCreateRequest:
        # Same rule as metadata edits (_apply_contract_metadata); create skipped it.
        if self.effective_on and self.expires_on and self.expires_on < self.effective_on:
            raise ValueError("Expiry date cannot be before the effective date.")
        return self


class ContractUpdateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    expected_updated_at: datetime | None = None
    title: str | None = Field(default=None, min_length=3, max_length=255)
    linked_matter_id: str | None = None
    owner_membership_id: str | None = None
    counterparty_name: str | None = Field(default=None, min_length=2, max_length=255)
    contract_type: str | None = Field(default=None, min_length=2, max_length=120)
    contract_type_key: ContractTypeKeyLiteral | None = None
    contract_type_notes: str | None = Field(default=None, max_length=1000)
    status: ContractStatusLiteral | None = None
    jurisdiction: str | None = Field(default=None, min_length=2, max_length=255)
    effective_on: date | None = None
    expires_on: date | None = None
    renewal_on: date | None = None
    auto_renewal: bool | None = None
    currency: str | None = Field(default=None, pattern=CONTRACT_CURRENCY_PATTERN)
    total_value_minor: int | None = Field(default=None, ge=0, le=MAX_CONTRACT_VALUE_MINOR)
    summary: str | None = Field(default=None, max_length=4000)

    @field_validator(
        "counterparty_name",
        "jurisdiction",
        "summary",
        "contract_type_key",
        "contract_type_notes",
        mode="before",
    )
    @classmethod
    def normalize_optional_text(cls, value: object) -> object:
        return _blank_to_none(value)

    @model_validator(mode="after")
    def validate_metadata_edit(self) -> ContractUpdateRequest:
        for field in ("status", "currency"):
            if field in self.model_fields_set and getattr(self, field) is None:
                raise ValueError(f"{field} cannot be null.")
        metadata_fields = set(ContractMetadataUpdateRequest.model_fields) - {"expected_updated_at"}
        if self.model_fields_set & metadata_fields:
            ContractMetadataUpdateRequest.model_validate(self.model_dump(
                exclude_unset=True, include=metadata_fields | {"expected_updated_at"},
            ))
        return self


ContractArchiveScopeLiteral = Literal["active", "archived", "all"]
ContractActiveStatusLiteral = Literal[
    "draft",
    "under_review",
    "negotiation",
    "executed",
    "expired",
]


class ContractRestoreRequest(BaseModel):
    target_status: ContractActiveStatusLiteral | None = None
    expected_updated_at: datetime | None = None


class ContractRecord(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    company_id: str
    linked_matter_id: str | None
    owner_membership_id: str | None
    title: str
    contract_code: str
    counterparty_name: str | None
    contract_type: str
    contract_type_key: ContractTypeKeyLiteral | None = None
    contract_type_notes: str | None = None
    status: ContractStatusLiteral
    previous_status: ContractStatusLiteral | None = None
    archived_at: datetime | None = None
    is_archived: bool = False
    jurisdiction: str | None
    effective_on: date | None
    expires_on: date | None
    renewal_on: date | None
    auto_renewal: bool
    currency: str
    total_value_minor: int | None
    summary: str | None
    created_at: datetime
    updated_at: datetime


class ContractListResponse(BaseModel):
    company_id: str
    contracts: list[ContractRecord]
    next_cursor: str | None = None
    # Every contract matching `q` across all pages; only with include_total=true.
    total_count: int | None = None
    archived_count: int | None = None


class ContractWorkspaceMembership(BaseModel):
    membership_id: str
    user_id: str
    full_name: str
    email: str
    role: str
    is_active: bool


class ContractLinkedMatterRecord(BaseModel):
    id: str
    matter_code: str
    title: str
    status: str
    forum_level: str


class ContractAttachmentRecord(BaseModel):
    id: str
    contract_id: str
    uploaded_by_membership_id: str | None
    uploaded_by_name: str | None
    original_filename: str
    content_type: str | None
    size_bytes: int
    sha256_hex: str
    processing_status: Literal["pending", "indexed", "needs_ocr", "failed"]
    extracted_char_count: int
    extraction_error: str | None
    attachment_role: ContractAttachmentRoleLiteral | None = None
    parent_attachment_id: str | None = None
    document_date: date | None = None
    notes: str | None = None
    processed_at: datetime | None
    latest_job: DocumentProcessingJobRecord | None
    created_at: datetime


class ContractClauseCreateRequest(BaseModel):
    title: str = Field(min_length=2, max_length=255)
    clause_type: str = Field(min_length=2, max_length=120)
    clause_text: str = Field(min_length=5, max_length=10000)
    risk_level: ContractClauseRiskLevelLiteral = "medium"
    notes: str | None = Field(default=None, max_length=4000)


class ContractClauseRecord(BaseModel):
    id: str
    contract_id: str
    created_by_membership_id: str | None
    created_by_name: str | None
    title: str
    clause_type: str
    clause_text: str
    risk_level: ContractClauseRiskLevelLiteral
    notes: str | None
    created_at: datetime


class ContractObligationCreateRequest(BaseModel):
    owner_membership_id: str | None = None
    title: ContractObligationTitle
    description: str | None = Field(default=None, max_length=4000)
    due_on: date | None = None
    status: ContractObligationStatusLiteral = "pending"
    priority: ContractObligationPriorityLiteral = "medium"

    @field_validator("owner_membership_id", "description", mode="before")
    @classmethod
    def normalize_optional_fields(cls, value: object) -> object:
        return _blank_to_none(value)

    @field_validator("title", mode="after")
    @classmethod
    def validate_title(cls, value: str) -> str:
        result = validate_meaningful_text(
            value,
            field_label="Obligation title",
            required=True,
            min_length=2,
            max_length=255,
        )
        assert result is not None
        return result

    @field_validator("description", mode="after")
    @classmethod
    def validate_description(cls, value: str | None) -> str | None:
        return _validate_optional_meaningful(
            value,
            field_label="Description",
            min_length=2,
            max_length=4000,
            allow_multiline=True,
        )


class ContractObligationUpdateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    owner_membership_id: str | None = None
    title: ContractObligationTitle | None = None
    description: str | None = Field(default=None, max_length=4000)
    due_on: date | None = None
    status: ContractObligationStatusLiteral | None = None
    priority: ContractObligationPriorityLiteral | None = None

    @field_validator("owner_membership_id", "description", mode="before")
    @classmethod
    def normalize_optional_fields(cls, value: object) -> object:
        return _blank_to_none(value)

    @field_validator("title", mode="after")
    @classmethod
    def validate_title(cls, value: str | None) -> str | None:
        if value is None:
            return None
        return validate_meaningful_text(
            value,
            field_label="Obligation title",
            required=True,
            min_length=2,
            max_length=255,
        )

    @field_validator("description", mode="after")
    @classmethod
    def validate_description(cls, value: str | None) -> str | None:
        return _validate_optional_meaningful(
            value,
            field_label="Description",
            min_length=2,
            max_length=4000,
            allow_multiline=True,
        )

    @model_validator(mode="after")
    def reject_null_required_fields(self) -> ContractObligationUpdateRequest:
        for field in ("title", "status", "priority"):
            if field in self.model_fields_set and getattr(self, field) is None:
                raise ValueError(f"{field} cannot be null.")
        return self


class ContractObligationRecord(BaseModel):
    id: str
    contract_id: str
    owner_membership_id: str | None
    owner_name: str | None
    title: str
    description: str | None
    due_on: date | None
    status: ContractObligationStatusLiteral
    priority: ContractObligationPriorityLiteral
    completed_at: datetime | None
    created_at: datetime


class ContractPlaybookRuleCreateRequest(BaseModel):
    rule_name: str = Field(min_length=2, max_length=255)
    clause_type: str = Field(min_length=2, max_length=120)
    expected_position: str = Field(min_length=5, max_length=4000)
    severity: ContractPlaybookSeverityLiteral = "medium"
    keyword_pattern: str | None = Field(default=None, min_length=2, max_length=255)
    fallback_text: str | None = Field(default=None, max_length=4000)

    @field_validator("keyword_pattern", "fallback_text", mode="before")
    @classmethod
    def normalize_optional_fields(cls, value: object) -> object:
        return _blank_to_none(value)

    @field_validator("rule_name", mode="after")
    @classmethod
    def validate_rule_name(cls, value: str) -> str:
        result = validate_meaningful_text(
            value,
            field_label="Rule name",
            required=True,
            min_length=2,
            max_length=255,
        )
        assert result is not None
        return result

    @field_validator("clause_type", mode="after")
    @classmethod
    def validate_clause_type(cls, value: str) -> str:
        return _validate_clause_type(value)

    @field_validator("expected_position", mode="after")
    @classmethod
    def validate_expected_position(cls, value: str) -> str:
        result = validate_meaningful_text(
            value,
            field_label="Expected position",
            required=True,
            min_length=5,
            max_length=4000,
            allow_multiline=True,
        )
        assert result is not None
        return result

    @field_validator("keyword_pattern", mode="after")
    @classmethod
    def validate_keyword_pattern(cls, value: str | None) -> str | None:
        return _validate_optional_meaningful(
            value,
            field_label="Expected wording",
            min_length=2,
            max_length=255,
            allow_multiline=True,
        )

    @field_validator("fallback_text", mode="after")
    @classmethod
    def validate_fallback_text(cls, value: str | None) -> str | None:
        return _validate_optional_meaningful(
            value,
            field_label="Fallback position",
            min_length=2,
            max_length=4000,
            allow_multiline=True,
        )


class ContractPlaybookRuleRecord(BaseModel):
    id: str
    contract_id: str
    created_by_membership_id: str | None
    created_by_name: str | None
    rule_name: str
    clause_type: str
    expected_position: str
    severity: ContractPlaybookSeverityLiteral
    keyword_pattern: str | None
    fallback_text: str | None
    created_at: datetime


class ContractPlaybookHitRecord(BaseModel):
    rule_id: str
    rule_name: str
    clause_type: str
    severity: ContractPlaybookSeverityLiteral
    expected_position: str
    keyword_pattern: str | None
    fallback_text: str | None
    matched_clause_id: str | None
    matched_clause_title: str | None
    status: ContractPlaybookHitStatusLiteral
    detail: str


class ContractActivityRecord(BaseModel):
    id: str
    contract_id: str
    actor_membership_id: str | None
    actor_name: str | None
    event_type: str
    title: str
    detail: str | None
    created_at: datetime


class ContractMetadataUpdateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    expected_updated_at: datetime
    title: str | None = Field(default=None, min_length=3, max_length=255)
    counterparty_name: str | None = Field(default=None, min_length=2, max_length=255)
    jurisdiction: str | None = Field(default=None, min_length=2, max_length=255)
    summary: str | None = Field(default=None, max_length=4000)
    contract_type: str | None = Field(default=None, min_length=2, max_length=120)
    contract_type_key: ContractTypeKeyLiteral | None = None
    contract_type_notes: str | None = Field(default=None, max_length=1000)
    effective_on: date | None = None
    expires_on: date | None = None
    renewal_on: date | None = None
    auto_renewal: bool | None = None

    @field_validator(
        "counterparty_name",
        "jurisdiction",
        "summary",
        "contract_type_key",
        "contract_type_notes",
        mode="before",
    )
    @classmethod
    def normalize_optional_text(cls, value: object) -> object:
        return _blank_to_none(value)

    @field_validator("title", mode="after")
    @classmethod
    def validate_title(cls, value: str | None) -> str | None:
        if value is None:
            return None
        return validate_meaningful_text(
            value,
            field_label="Contract title",
            required=True,
            min_length=3,
            max_length=255,
        )

    @field_validator("contract_type", mode="after")
    @classmethod
    def validate_contract_type(cls, value: str | None) -> str | None:
        if value is None:
            return None
        return validate_meaningful_text(
            value,
            field_label="Contract type",
            required=True,
            min_length=2,
            max_length=120,
        )

    @field_validator("contract_type_notes", mode="after")
    @classmethod
    def validate_contract_type_notes(cls, value: str | None) -> str | None:
        return _validate_optional_meaningful(
            value,
            field_label="Other type label",
            min_length=2,
            max_length=1000,
        )

    @field_validator("counterparty_name", mode="after")
    @classmethod
    def validate_counterparty_name(cls, value: str | None) -> str | None:
        return _validate_optional_meaningful(
            value,
            field_label="Counterparty",
            min_length=2,
            max_length=255,
        )

    @field_validator("jurisdiction", mode="after")
    @classmethod
    def validate_jurisdiction(cls, value: str | None) -> str | None:
        return _validate_optional_meaningful(
            value,
            field_label="Jurisdiction",
            min_length=2,
            max_length=255,
        )

    @field_validator("summary", mode="after")
    @classmethod
    def validate_summary(cls, value: str | None) -> str | None:
        return _validate_optional_meaningful(
            value,
            field_label="Summary",
            min_length=2,
            max_length=4000,
            allow_multiline=True,
        )

    @model_validator(mode="after")
    def reject_null_required_fields(self) -> ContractMetadataUpdateRequest:
        for field in ("title", "contract_type", "auto_renewal", "expected_updated_at"):
            if field in self.model_fields_set and getattr(self, field) is None:
                raise ValueError(f"{field} cannot be null.")
        if self.effective_on and self.expires_on and self.expires_on < self.effective_on:
            raise ValueError("Expiry date cannot be before the effective date.")
        return self


class ContractLegalReferenceCreateRequest(BaseModel):
    act_name: str = Field(min_length=2, max_length=255)
    section_label: str | None = Field(default=None, max_length=120)
    clause_label: str | None = Field(default=None, max_length=120)
    authority_id: str | None = Field(default=None, max_length=36)
    statute_id: str | None = Field(default=None, max_length=64)
    source: ContractLegalReferenceSourceLiteral = "manual"
    confidence: float | None = Field(default=None, ge=0, le=1)
    evidence_attachment_id: str | None = Field(default=None, max_length=36)
    evidence_quote: str | None = Field(default=None, max_length=1000)
    status: ContractReviewStatusLiteral | None = None

    @field_validator(
        "section_label",
        "clause_label",
        "authority_id",
        "statute_id",
        "evidence_attachment_id",
        "evidence_quote",
        mode="before",
    )
    @classmethod
    def normalize_optional_text(cls, value: object) -> object:
        return _blank_to_none(value)


class ContractLegalReferenceUpdateRequest(BaseModel):
    act_name: str | None = Field(default=None, min_length=2, max_length=255)
    section_label: str | None = Field(default=None, max_length=120)
    clause_label: str | None = Field(default=None, max_length=120)
    authority_id: str | None = Field(default=None, max_length=36)
    statute_id: str | None = Field(default=None, max_length=64)
    source: ContractLegalReferenceSourceLiteral | None = None
    confidence: float | None = Field(default=None, ge=0, le=1)
    evidence_attachment_id: str | None = Field(default=None, max_length=36)
    evidence_quote: str | None = Field(default=None, max_length=1000)
    status: ContractReviewStatusLiteral | None = None

    @field_validator(
        "section_label",
        "clause_label",
        "authority_id",
        "statute_id",
        "evidence_attachment_id",
        "evidence_quote",
        mode="before",
    )
    @classmethod
    def normalize_optional_text(cls, value: object) -> object:
        return _blank_to_none(value)


class ContractLegalReferenceRecord(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    company_id: str
    contract_id: str
    act_name: str
    section_label: str | None
    clause_label: str | None
    authority_id: str | None
    statute_id: str | None
    source: ContractLegalReferenceSourceLiteral
    confidence: float | None
    evidence_attachment_id: str | None
    evidence_attachment_name: str | None = None
    evidence_quote: str | None
    status: ContractReviewStatusLiteral
    created_by_membership_id: str | None
    reviewed_by_membership_id: str | None
    reviewed_at: datetime | None
    created_at: datetime
    updated_at: datetime


class ContractTermSuggestionCreateRequest(BaseModel):
    source_attachment_id: str | None = Field(default=None, max_length=36)
    suggested_effective_on: date | None = None
    suggested_expires_on: date | None = None
    suggested_renewal_on: date | None = None
    suggested_duration_months: int | None = Field(default=None, ge=1, le=1200)
    evidence_json: dict[str, object] = Field(default_factory=dict)

    @field_validator("source_attachment_id", mode="before")
    @classmethod
    def normalize_optional_text(cls, value: object) -> object:
        return _blank_to_none(value)

    @field_validator("evidence_json", mode="after")
    @classmethod
    def validate_evidence(cls, value: dict[str, object]) -> dict[str, object]:
        validated = _validate_term_evidence_json(value)
        return validated if validated is not None else {}

    @model_validator(mode="after")
    def require_suggested_term(self) -> ContractTermSuggestionCreateRequest:
        if not any(
            (
                self.suggested_effective_on,
                self.suggested_expires_on,
                self.suggested_renewal_on,
            )
        ):
            raise ValueError(
                "Enter at least one suggested date (effective, expiry, or renewal)."
            )
        if (
            self.suggested_effective_on
            and self.suggested_expires_on
            and self.suggested_expires_on < self.suggested_effective_on
        ):
            raise ValueError(
                "Suggested expiry date cannot be before the suggested effective date."
            )
        if (
            self.suggested_effective_on
            and self.suggested_renewal_on
            and self.suggested_renewal_on < self.suggested_effective_on
        ):
            raise ValueError(
                "Suggested renewal date cannot be before the suggested effective date."
            )
        return self


class ContractTermSuggestionUpdateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    expected_updated_at: datetime
    source_attachment_id: str | None = Field(default=None, max_length=36)
    suggested_effective_on: date | None = None
    suggested_expires_on: date | None = None
    suggested_renewal_on: date | None = None
    suggested_duration_months: int | None = Field(default=None, ge=1, le=1200)
    evidence_json: dict[str, object] | None = None

    @field_validator("source_attachment_id", mode="before")
    @classmethod
    def normalize_optional_text(cls, value: object) -> object:
        return _blank_to_none(value)

    @field_validator("evidence_json", mode="after")
    @classmethod
    def validate_evidence(
        cls, value: dict[str, object] | None
    ) -> dict[str, object] | None:
        return _validate_term_evidence_json(value)

    @model_validator(mode="after")
    def validate_date_order(self) -> ContractTermSuggestionUpdateRequest:
        if (
            self.suggested_effective_on
            and self.suggested_expires_on
            and self.suggested_expires_on < self.suggested_effective_on
        ):
            raise ValueError(
                "Suggested expiry date cannot be before the suggested effective date."
            )
        if (
            self.suggested_effective_on
            and self.suggested_renewal_on
            and self.suggested_renewal_on < self.suggested_effective_on
        ):
            raise ValueError(
                "Suggested renewal date cannot be before the suggested effective date."
            )
        return self


class ContractTermReviewRequest(BaseModel):
    expected_updated_at: datetime


class ContractTermRejectRequest(BaseModel):
    expected_updated_at: datetime | None = None


class ContractTermSuggestionRecord(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    company_id: str
    contract_id: str
    source_attachment_id: str | None
    source_attachment_name: str | None = None
    suggested_effective_on: date | None
    suggested_expires_on: date | None
    suggested_renewal_on: date | None
    suggested_duration_months: int | None
    evidence_json: dict[str, object]
    status: ContractReviewStatusLiteral
    created_by_membership_id: str | None
    reviewed_by_membership_id: str | None
    reviewed_at: datetime | None
    created_at: datetime
    updated_at: datetime


class ContractAttachmentMetadataUpdateRequest(BaseModel):
    attachment_role: ContractAttachmentRoleLiteral | None = None
    parent_attachment_id: str | None = Field(default=None, max_length=36)
    document_date: date | None = None
    notes: str | None = Field(default=None, max_length=2000)

    @field_validator("parent_attachment_id", "notes", mode="before")
    @classmethod
    def normalize_optional_text(cls, value: object) -> object:
        return _blank_to_none(value)


class ContractWorkspaceResponse(BaseModel):
    contract: ContractRecord
    linked_matter: ContractLinkedMatterRecord | None
    owner: ContractWorkspaceMembership | None
    available_owners: list[ContractWorkspaceMembership]
    attachments: list[ContractAttachmentRecord]
    clauses: list[ContractClauseRecord]
    obligations: list[ContractObligationRecord]
    playbook_rules: list[ContractPlaybookRuleRecord]
    playbook_hits: list[ContractPlaybookHitRecord]
    legal_references: list[ContractLegalReferenceRecord] = Field(default_factory=list)
    term_suggestions: list[ContractTermSuggestionRecord] = Field(default_factory=list)
    activity: list[ContractActivityRecord]


# --- Sprint 5 BG-011: contract intelligence responses ------------------


class ClauseExtractionResponse(BaseModel):
    contract_id: str
    inserted: int
    removed: int
    provider: str
    model: str


class ObligationExtractionResponse(BaseModel):
    contract_id: str
    inserted: int
    removed: int
    provider: str
    model: str


# --- ADP-13: party-perspective contract clause extraction ---------------

PartyClauseCategoryLiteral = Literal[
    "obligation",
    "indemnity",
    "payment",
    "notice",
    "termination",
    "liability_cap",
    "confidentiality",
    "dispute_resolution",
]
PartyClauseAssignedPartyLiteral = Literal["first", "second", "both"]
PartyClausePerspectiveLiteral = Literal["first", "second"]


class PartyClauseExtractionRequest(BaseModel):
    first_party_name: str = Field(min_length=2, max_length=255)
    second_party_name: str = Field(min_length=2, max_length=255)
    first_party_aliases: list[str] = Field(default_factory=list, max_length=20)
    second_party_aliases: list[str] = Field(default_factory=list, max_length=20)
    represented_party: PartyClausePerspectiveLiteral

    @field_validator("first_party_aliases", "second_party_aliases", mode="after")
    @classmethod
    def _bounded_aliases(cls, value: list[str]) -> list[str]:
        cleaned: list[str] = []
        for alias in value:
            stripped = alias.strip()
            if not stripped:
                continue
            if len(stripped) > 120:
                raise ValueError("Party alias must be 120 characters or fewer.")
            cleaned.append(stripped)
        return cleaned


class PartyClauseSourceEvidence(BaseModel):
    attachment_id: str | None = None
    locator: str | None = Field(default=None, max_length=120)
    snippet: str = Field(min_length=1, max_length=280)


class PartyClauseItem(BaseModel):
    category: PartyClauseCategoryLiteral
    summary: str = Field(min_length=1, max_length=280)
    assigned_party: PartyClauseAssignedPartyLiteral
    source: PartyClauseSourceEvidence


class PartyClauseAmbiguousItem(BaseModel):
    category: PartyClauseCategoryLiteral
    summary: str = Field(min_length=1, max_length=280)
    ambiguity_reason: str = Field(min_length=1, max_length=280)
    source: PartyClauseSourceEvidence


class PartyClauseExtractionResponse(BaseModel):
    contract_id: str
    represented_party: PartyClausePerspectiveLiteral
    first_party_name: str
    second_party_name: str
    represented_items: list[PartyClauseItem] = Field(default_factory=list)
    counterparty_items: list[PartyClauseItem] = Field(default_factory=list)
    ambiguous_items: list[PartyClauseAmbiguousItem] = Field(default_factory=list)
    dropped_source_unverified_count: int = 0
    provider: str
    model: str


class PlaybookInstallResponse(BaseModel):
    contract_id: str
    installed: int


class PlaybookComparisonFindingRecord(BaseModel):
    rule_id: str
    rule_name: str
    clause_type: str
    severity: str
    status: str
    found_clause_id: str | None = None
    summary: str


class PlaybookComparisonResponse(BaseModel):
    contract_id: str
    findings: list[PlaybookComparisonFindingRecord]
    provider: str
    model: str


RedlineChangeKindLiteral = Literal[
    "insertion",
    "deletion",
    "move_from",
    "move_to",
    "formatting",
]


class RedlineChangeRecord(BaseModel):
    index: int
    kind: RedlineChangeKindLiteral
    author: str | None
    timestamp: str | None
    text: str
    paragraph_index: int
    context_before: str
    context_after: str


class RedlineParseResponse(BaseModel):
    attachment_id: str
    attachment_name: str
    paragraph_count: int
    insertion_count: int
    deletion_count: int
    move_count: int
    uninterpreted_revision_count: int
    author_counts: dict[str, int]
    changes: list[RedlineChangeRecord]


# --- ADP-14: tenant-managed contract playbooks + compare ----------------

TenantPlaybookCompareStatusLiteral = Literal[
    "matched",
    "missing",
    "deviation",
    "needs_review",
]


class TenantPlaybookCreateRequest(BaseModel):
    name: str = Field(min_length=2, max_length=255)
    description: str | None = Field(default=None, max_length=2000)
    contract_type_key: str | None = Field(default=None, max_length=80)
    jurisdiction: str | None = Field(default=None, max_length=120)
    party_perspective: Literal["first", "second"] | None = None

    @field_validator("description", "contract_type_key", "jurisdiction", mode="before")
    @classmethod
    def normalize_optional_fields(cls, value: object) -> object:
        return _blank_to_none(value)

    @field_validator("name", mode="after")
    @classmethod
    def validate_name(cls, value: str) -> str:
        result = validate_meaningful_text(
            value,
            field_label="Playbook name",
            required=True,
            min_length=2,
            max_length=255,
        )
        assert result is not None
        return result

    @field_validator("description", mode="after")
    @classmethod
    def validate_description(cls, value: str | None) -> str | None:
        return _validate_optional_meaningful(
            value,
            field_label="Description",
            min_length=2,
            max_length=2000,
            allow_multiline=True,
        )

    @field_validator("jurisdiction", mode="after")
    @classmethod
    def validate_jurisdiction(cls, value: str | None) -> str | None:
        return _validate_optional_meaningful(
            value,
            field_label="Jurisdiction",
            min_length=2,
            max_length=120,
        )


class TenantPlaybookUpdateRequest(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=255)
    description: str | None = Field(default=None, max_length=2000)
    contract_type_key: str | None = Field(default=None, max_length=80)
    jurisdiction: str | None = Field(default=None, max_length=120)
    party_perspective: Literal["first", "second"] | None = None
    is_archived: bool | None = None

    @field_validator("description", "contract_type_key", "jurisdiction", mode="before")
    @classmethod
    def normalize_optional_fields(cls, value: object) -> object:
        return _blank_to_none(value)

    @field_validator("name", mode="after")
    @classmethod
    def validate_name(cls, value: str | None) -> str | None:
        if value is None:
            return None
        return validate_meaningful_text(
            value,
            field_label="Playbook name",
            required=True,
            min_length=2,
            max_length=255,
        )

    @field_validator("description", mode="after")
    @classmethod
    def validate_description(cls, value: str | None) -> str | None:
        return _validate_optional_meaningful(
            value,
            field_label="Description",
            min_length=2,
            max_length=2000,
            allow_multiline=True,
        )

    @field_validator("jurisdiction", mode="after")
    @classmethod
    def validate_jurisdiction(cls, value: str | None) -> str | None:
        return _validate_optional_meaningful(
            value,
            field_label="Jurisdiction",
            min_length=2,
            max_length=120,
        )


class TenantPlaybookRuleCreateRequest(BaseModel):
    rule_name: str = Field(min_length=2, max_length=255)
    clause_type: str = Field(min_length=2, max_length=120)
    expected_position: str = Field(min_length=2, max_length=2000)
    fallback_text: str | None = Field(default=None, max_length=2000)
    rationale: str | None = Field(default=None, max_length=2000)
    keyword_pattern: str | None = Field(default=None, max_length=255)
    severity: ContractPlaybookSeverityLiteral = "medium"

    @field_validator("fallback_text", "rationale", "keyword_pattern", mode="before")
    @classmethod
    def normalize_optional_fields(cls, value: object) -> object:
        return _blank_to_none(value)

    @field_validator("rule_name", mode="after")
    @classmethod
    def validate_rule_name(cls, value: str) -> str:
        result = validate_meaningful_text(
            value,
            field_label="Rule name",
            required=True,
            min_length=2,
            max_length=255,
        )
        assert result is not None
        return result

    @field_validator("clause_type", mode="after")
    @classmethod
    def validate_clause_type(cls, value: str) -> str:
        return _validate_clause_type(value)

    @field_validator("expected_position", mode="after")
    @classmethod
    def validate_expected_position(cls, value: str) -> str:
        result = validate_meaningful_text(
            value,
            field_label="Expected position",
            required=True,
            min_length=2,
            max_length=2000,
            allow_multiline=True,
        )
        assert result is not None
        return result

    @field_validator("keyword_pattern", mode="after")
    @classmethod
    def validate_keyword_pattern(cls, value: str | None) -> str | None:
        return _validate_optional_meaningful(
            value,
            field_label="Expected wording",
            min_length=2,
            max_length=255,
            allow_multiline=True,
        )

    @field_validator("fallback_text", mode="after")
    @classmethod
    def validate_fallback_text(cls, value: str | None) -> str | None:
        return _validate_optional_meaningful(
            value,
            field_label="Fallback position",
            min_length=2,
            max_length=2000,
            allow_multiline=True,
        )

    @field_validator("rationale", mode="after")
    @classmethod
    def validate_rationale(cls, value: str | None) -> str | None:
        return _validate_optional_meaningful(
            value,
            field_label="Rationale",
            min_length=2,
            max_length=2000,
            allow_multiline=True,
        )


class TenantPlaybookRuleUpdateRequest(BaseModel):
    rule_name: str | None = Field(default=None, min_length=2, max_length=255)
    clause_type: str | None = Field(default=None, min_length=2, max_length=120)
    expected_position: str | None = Field(default=None, min_length=2, max_length=2000)
    fallback_text: str | None = Field(default=None, max_length=2000)
    rationale: str | None = Field(default=None, max_length=2000)
    keyword_pattern: str | None = Field(default=None, max_length=255)
    severity: ContractPlaybookSeverityLiteral | None = None
    is_archived: bool | None = None

    @field_validator("fallback_text", "rationale", "keyword_pattern", mode="before")
    @classmethod
    def normalize_optional_fields(cls, value: object) -> object:
        return _blank_to_none(value)

    @field_validator("rule_name", mode="after")
    @classmethod
    def validate_rule_name(cls, value: str | None) -> str | None:
        if value is None:
            return None
        return validate_meaningful_text(
            value,
            field_label="Rule name",
            required=True,
            min_length=2,
            max_length=255,
        )

    @field_validator("clause_type", mode="after")
    @classmethod
    def validate_clause_type(cls, value: str | None) -> str | None:
        if value is None:
            return None
        return _validate_clause_type(value)

    @field_validator("expected_position", mode="after")
    @classmethod
    def validate_expected_position(cls, value: str | None) -> str | None:
        if value is None:
            return None
        return validate_meaningful_text(
            value,
            field_label="Expected position",
            required=True,
            min_length=2,
            max_length=2000,
            allow_multiline=True,
        )

    @field_validator("keyword_pattern", mode="after")
    @classmethod
    def validate_keyword_pattern(cls, value: str | None) -> str | None:
        return _validate_optional_meaningful(
            value,
            field_label="Expected wording",
            min_length=2,
            max_length=255,
            allow_multiline=True,
        )

    @field_validator("fallback_text", mode="after")
    @classmethod
    def validate_fallback_text(cls, value: str | None) -> str | None:
        return _validate_optional_meaningful(
            value,
            field_label="Fallback position",
            min_length=2,
            max_length=2000,
            allow_multiline=True,
        )

    @field_validator("rationale", mode="after")
    @classmethod
    def validate_rationale(cls, value: str | None) -> str | None:
        return _validate_optional_meaningful(
            value,
            field_label="Rationale",
            min_length=2,
            max_length=2000,
            allow_multiline=True,
        )

    @model_validator(mode="after")
    def reject_null_required_fields(self) -> TenantPlaybookRuleUpdateRequest:
        for field in ("rule_name", "clause_type", "expected_position", "severity", "is_archived"):
            if field in self.model_fields_set and getattr(self, field) is None:
                raise ValueError(f"{field} cannot be null.")
        return self


class TenantPlaybookRuleRecord(BaseModel):
    id: str
    playbook_id: str
    rule_name: str
    clause_type: str
    expected_position: str
    fallback_text: str | None = None
    rationale: str | None = None
    keyword_pattern: str | None = None
    severity: ContractPlaybookSeverityLiteral
    is_archived: bool
    created_at: datetime
    updated_at: datetime


class TenantPlaybookRecord(BaseModel):
    id: str
    company_id: str
    name: str
    description: str | None = None
    contract_type_key: str | None = None
    jurisdiction: str | None = None
    party_perspective: Literal["first", "second"] | None = None
    is_archived: bool
    rule_count: int
    active_rule_count: int
    created_at: datetime
    updated_at: datetime


class TenantPlaybookDetail(TenantPlaybookRecord):
    rules: list[TenantPlaybookRuleRecord] = Field(default_factory=list)


class TenantPlaybookListResponse(BaseModel):
    playbooks: list[TenantPlaybookRecord]


class TenantPlaybookCompareSource(BaseModel):
    clause_id: str
    clause_type: str
    snippet: str = Field(max_length=280)


class TenantPlaybookCompareFinding(BaseModel):
    rule_id: str
    rule_name: str
    clause_type: str
    severity: ContractPlaybookSeverityLiteral
    status: TenantPlaybookCompareStatusLiteral
    expected_position: str = Field(max_length=2000)
    fallback_text: str | None = None
    rationale: str | None = None
    source: TenantPlaybookCompareSource | None = None
    note: str | None = Field(default=None, max_length=280)


class TenantPlaybookCompareSummary(BaseModel):
    total_rules: int
    matched: int
    missing: int
    deviation: int
    needs_review: int


class TenantPlaybookCompareRequest(BaseModel):
    playbook_id: str = Field(min_length=1, max_length=36)


class TenantPlaybookCompareResponse(BaseModel):
    contract_id: str
    playbook_id: str
    playbook_name: str
    findings: list[TenantPlaybookCompareFinding]
    summary: TenantPlaybookCompareSummary
