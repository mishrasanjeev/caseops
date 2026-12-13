from __future__ import annotations

import re
from datetime import date, datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

from caseops_api.schemas.document_processing import DocumentProcessingJobRecord
from caseops_api.services.field_validation import (
    validate_ip_identifier,
    validate_meaningful_text,
)

_CONTROL_CHAR_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")
_REPEATED_GARBAGE_SYMBOL_RE = re.compile(r"[@#$%!*?]{2,}")
_FILENAME_UNSAFE_ONLY_CHARS = frozenset('<>:"/\\|?*')
_MIN_DOCUMENT_YEAR = 1800
_MAX_DOCUMENT_YEAR = 2100


def _normalize_optional_text_input(value: object, *, field_label: str) -> object:
    if value is None or not isinstance(value, str):
        return value
    if value == "":
        return None
    stripped = value.strip()
    if not stripped:
        raise ValueError(f"{field_label} cannot be blank spaces.")
    return stripped


def _validate_mark_value(
    value: str | None,
    *,
    allow_filename_unsafe_only: bool = False,
) -> str | None:
    if value is None:
        return None
    if _CONTROL_CHAR_RE.search(value):
        raise ValueError("Mark contains unsupported control characters.")
    if len(value) > 160:
        raise ValueError("Mark must be at most 160 characters.")
    if allow_filename_unsafe_only and all(ch in _FILENAME_UNSAFE_ONLY_CHARS for ch in value):
        return value
    if not any(ch.isalnum() for ch in value):
        raise ValueError(
            "Mark must contain at least one letter or number and cannot be only special characters."
        )
    if _REPEATED_GARBAGE_SYMBOL_RE.search(value):
        raise ValueError("Mark contains unsupported repeated special characters.")
    return value


def _validate_document_date(value: date | None) -> date | None:
    if value is None:
        return None
    if value.year < _MIN_DOCUMENT_YEAR or value.year > _MAX_DOCUMENT_YEAR:
        raise ValueError(
            f"Document date must be between {_MIN_DOCUMENT_YEAR}-01-01 "
            f"and {_MAX_DOCUMENT_YEAR}-12-31."
        )
    return value


def _validate_taxonomy_alias_text(value: str) -> str:
    cleaned = validate_meaningful_text(
        value,
        field_label="Alias",
        required=True,
        min_length=2,
        max_length=160,
    )
    assert cleaned is not None
    if _REPEATED_GARBAGE_SYMBOL_RE.search(cleaned):
        raise ValueError("Alias contains unsupported repeated special characters.")
    return cleaned


class IpDocumentTaxonomyAliasRecord(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    alias: str
    normalized_alias: str
    source: str
    created_at: datetime


class IpDocumentTaxonomyEntryRecord(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    key: str
    label: str
    description: str | None
    sort_order: int
    is_seeded: bool
    is_active: bool
    version: int
    aliases: list[IpDocumentTaxonomyAliasRecord] = Field(default_factory=list)
    created_at: datetime
    updated_at: datetime


class IpDocumentTaxonomyResponse(BaseModel):
    taxonomy_version: str
    entries: list[IpDocumentTaxonomyEntryRecord]


class IpDocumentTaxonomyUpsertRequest(BaseModel):
    expected_version: int | None = Field(default=None, ge=1)
    label: str = Field(min_length=2, max_length=160)
    description: str | None = Field(default=None, max_length=2000)
    sort_order: int = Field(default=0, ge=0, le=10000)
    is_active: bool = True
    aliases: list[str] = Field(default_factory=list, max_length=100)

    @field_validator("label")
    @classmethod
    def strip_label(cls, value: str) -> str:
        stripped = value.strip()
        if len(stripped) < 2:
            raise ValueError("label cannot be blank")
        validated = validate_meaningful_text(
            stripped,
            field_label="Label",
            required=True,
            min_length=2,
            max_length=160,
        )
        assert validated is not None
        return validated

    @field_validator("aliases")
    @classmethod
    def validate_aliases(cls, values: list[str]) -> list[str]:
        stripped = [value.strip() for value in values]
        if any(not value for value in stripped):
            raise ValueError("aliases cannot contain blank values")
        validated = [_validate_taxonomy_alias_text(value) for value in stripped]
        folded = [value.casefold() for value in validated]
        if len(folded) != len(set(folded)):
            raise ValueError("aliases cannot contain duplicates")
        return validated


class IpDocumentNamingPreviewRequest(BaseModel):
    client_code: str | None = Field(default=None, max_length=80)
    asset_type: str | None = Field(default=None, max_length=80)
    mark: str | None = Field(default=None, max_length=160)
    jurisdiction: str | None = Field(default=None, max_length=80)
    application_no: str | None = Field(default=None, max_length=120)
    proceeding_type: str | None = Field(default=None, max_length=80)
    proceeding_no: str | None = Field(default=None, max_length=120)
    document_type: str | None = Field(default=None, max_length=160)
    document_date: date | None = None
    version: int = Field(ge=1)
    extension: str | None = Field(default=None, max_length=20)
    existing_names: list[str] = Field(default_factory=list, max_length=500)

    @field_validator(
        "client_code",
        "asset_type",
        "mark",
        "jurisdiction",
        "application_no",
        "proceeding_type",
        "proceeding_no",
        "document_type",
        mode="before",
    )
    @classmethod
    def _strip_optional_text(cls, value: object, info) -> object:
        labels = {
            "client_code": "Client code",
            "asset_type": "Asset type",
            "mark": "Mark",
            "jurisdiction": "Jurisdiction",
            "application_no": "Application number",
            "proceeding_type": "Proceeding type",
            "proceeding_no": "Proceeding number",
            "document_type": "Document type",
        }
        return _normalize_optional_text_input(
            value,
            field_label=labels.get(info.field_name, "Field"),
        )

    @field_validator("client_code")
    @classmethod
    def _validate_client_code(cls, value: str | None) -> str | None:
        return validate_ip_identifier(
            value, field_label="Client code", required=False, min_length=1, max_length=80
        )

    @field_validator("application_no")
    @classmethod
    def _validate_application_no(cls, value: str | None) -> str | None:
        return validate_ip_identifier(
            value, field_label="Application number", required=False, min_length=1, max_length=120
        )

    @field_validator("proceeding_no")
    @classmethod
    def _validate_proceeding_no(cls, value: str | None) -> str | None:
        return validate_ip_identifier(
            value, field_label="Proceeding number", required=False, min_length=1, max_length=120
        )

    @field_validator("jurisdiction")
    @classmethod
    def _validate_jurisdiction(cls, value: str | None) -> str | None:
        return validate_meaningful_text(
            value, field_label="Jurisdiction", required=False, min_length=2, max_length=80
        )

    @field_validator("proceeding_type")
    @classmethod
    def _validate_proceeding_type(cls, value: str | None) -> str | None:
        return validate_meaningful_text(
            value, field_label="Proceeding type", required=False, min_length=2, max_length=80
        )

    @field_validator("asset_type")
    @classmethod
    def _validate_asset_type(cls, value: str | None) -> str | None:
        return validate_meaningful_text(
            value, field_label="Asset type", required=False, min_length=2, max_length=80
        )

    @field_validator("document_type")
    @classmethod
    def _validate_document_type(cls, value: str | None) -> str | None:
        return validate_meaningful_text(
            value, field_label="Document type", required=False, min_length=2, max_length=160
        )

    @field_validator("mark")
    @classmethod
    def _validate_mark(cls, value: str | None) -> str | None:
        return _validate_mark_value(value, allow_filename_unsafe_only=True)

    @field_validator("document_date")
    @classmethod
    def _validate_date(cls, value: date | None) -> date | None:
        return _validate_document_date(value)

    @field_validator("existing_names")
    @classmethod
    def validate_existing_names(cls, values: list[str]) -> list[str]:
        if any(not value.strip() for value in values):
            raise ValueError("existing_names cannot contain blank values")
        return values


class IpDocumentNamingPreviewResponse(BaseModel):
    pattern: str
    requested_name: str
    resolved_name: str
    conflict_detected: bool
    conflict_suffix: int | None
    sanitized_components: list[str]
    omitted_components: list[str]
    warnings: list[str]
    export_safe_name: str


class IpDocumentFoundationContract(BaseModel):
    identity_owner: Literal["ip_documents"] = "ip_documents"
    version_owner: Literal["ip_document_versions"] = "ip_document_versions"
    link_owner: Literal["ip_document_links"] = "ip_document_links"
    binary_storage_owner: Literal["shared_document_storage"] = "shared_document_storage"
    processing_queue_owner: Literal["document_processing_jobs"] = "document_processing_jobs"
    processing_target_type: Literal["ip_document_version"] = "ip_document_version"
    taxonomy_version: str
    naming_pattern: str
    supported_link_targets: list[str]


IpDocumentTargetType = Literal["docket", "application", "proceeding", "event", "deadline"]
IpDocumentState = Literal[
    "draft",
    "review",
    "approved",
    "filed",
    "served",
    "accepted",
    "rejected",
    "superseded",
]


class IpDocumentLinkTarget(BaseModel):
    target_type: IpDocumentTargetType
    target_id: str = Field(min_length=1, max_length=36)


class IpDocumentUploadMetadata(BaseModel):
    taxonomy_key: str = Field(min_length=2, max_length=80)
    title: str | None = Field(default=None, max_length=255)
    confidentiality: Literal["internal", "confidential", "restricted"] = "internal"
    is_privileged: bool = False
    client_code: str | None = Field(default=None, max_length=80)
    asset_type: str | None = Field(default=None, max_length=80)
    mark: str | None = Field(default=None, max_length=160)
    jurisdiction: str | None = Field(default=None, max_length=80)
    application_no: str | None = Field(default=None, max_length=120)
    proceeding_type: str | None = Field(default=None, max_length=80)
    proceeding_no: str | None = Field(default=None, max_length=120)
    document_date: date | None = None
    links: list[IpDocumentLinkTarget] = Field(default_factory=list, max_length=100)

    @field_validator("taxonomy_key", mode="before")
    @classmethod
    def _strip_taxonomy_key(cls, value: object) -> object:
        return value.strip() if isinstance(value, str) else value

    @field_validator(
        "title",
        "client_code",
        "asset_type",
        "mark",
        "jurisdiction",
        "application_no",
        "proceeding_type",
        "proceeding_no",
        mode="before",
    )
    @classmethod
    def _strip_optional_text(cls, value: object, info) -> object:
        labels = {
            "title": "Document title",
            "client_code": "Client code",
            "asset_type": "Asset type",
            "mark": "Mark",
            "jurisdiction": "Jurisdiction",
            "application_no": "Application number",
            "proceeding_type": "Proceeding type",
            "proceeding_no": "Proceeding number",
        }
        return _normalize_optional_text_input(
            value,
            field_label=labels.get(info.field_name, "Field"),
        )

    @field_validator("title")
    @classmethod
    def _validate_title(cls, value: str | None) -> str | None:
        return validate_meaningful_text(
            value, field_label="Document title", required=False, min_length=2, max_length=255
        )

    @field_validator("client_code")
    @classmethod
    def _validate_client_code(cls, value: str | None) -> str | None:
        return validate_ip_identifier(
            value, field_label="Client code", required=False, min_length=1, max_length=80
        )

    @field_validator("application_no")
    @classmethod
    def _validate_application_no(cls, value: str | None) -> str | None:
        return validate_ip_identifier(
            value, field_label="Application number", required=False, min_length=1, max_length=120
        )

    @field_validator("proceeding_no")
    @classmethod
    def _validate_proceeding_no(cls, value: str | None) -> str | None:
        return validate_ip_identifier(
            value, field_label="Proceeding number", required=False, min_length=1, max_length=120
        )

    @field_validator("jurisdiction")
    @classmethod
    def _validate_jurisdiction(cls, value: str | None) -> str | None:
        return validate_meaningful_text(
            value, field_label="Jurisdiction", required=False, min_length=2, max_length=80
        )

    @field_validator("proceeding_type")
    @classmethod
    def _validate_proceeding_type(cls, value: str | None) -> str | None:
        return validate_meaningful_text(
            value, field_label="Proceeding type", required=False, min_length=2, max_length=80
        )

    @field_validator("asset_type")
    @classmethod
    def _validate_asset_type(cls, value: str | None) -> str | None:
        return validate_meaningful_text(
            value, field_label="Asset type", required=False, min_length=2, max_length=80
        )

    @field_validator("mark")
    @classmethod
    def _validate_mark(cls, value: str | None) -> str | None:
        return _validate_mark_value(value, allow_filename_unsafe_only=False)

    @field_validator("document_date")
    @classmethod
    def _validate_date(cls, value: date | None) -> date | None:
        return _validate_document_date(value)


class IpDocumentNewVersionMetadata(BaseModel):
    expected_current_version: int = Field(ge=1)
    client_code: str | None = Field(default=None, max_length=80)
    asset_type: str | None = Field(default=None, max_length=80)
    mark: str | None = Field(default=None, max_length=160)
    jurisdiction: str | None = Field(default=None, max_length=80)
    application_no: str | None = Field(default=None, max_length=120)
    proceeding_type: str | None = Field(default=None, max_length=80)
    proceeding_no: str | None = Field(default=None, max_length=120)
    document_date: date | None = None

    @field_validator(
        "client_code",
        "asset_type",
        "mark",
        "jurisdiction",
        "application_no",
        "proceeding_type",
        "proceeding_no",
        mode="before",
    )
    @classmethod
    def _strip_optional_text(cls, value: object, info) -> object:
        labels = {
            "client_code": "Client code",
            "asset_type": "Asset type",
            "mark": "Mark",
            "jurisdiction": "Jurisdiction",
            "application_no": "Application number",
            "proceeding_type": "Proceeding type",
            "proceeding_no": "Proceeding number",
        }
        return _normalize_optional_text_input(
            value,
            field_label=labels.get(info.field_name, "Field"),
        )

    @field_validator("client_code")
    @classmethod
    def _validate_client_code(cls, value: str | None) -> str | None:
        return validate_ip_identifier(
            value, field_label="Client code", required=False, min_length=1, max_length=80
        )

    @field_validator("application_no")
    @classmethod
    def _validate_application_no(cls, value: str | None) -> str | None:
        return validate_ip_identifier(
            value, field_label="Application number", required=False, min_length=1, max_length=120
        )

    @field_validator("proceeding_no")
    @classmethod
    def _validate_proceeding_no(cls, value: str | None) -> str | None:
        return validate_ip_identifier(
            value, field_label="Proceeding number", required=False, min_length=1, max_length=120
        )

    @field_validator("jurisdiction")
    @classmethod
    def _validate_jurisdiction(cls, value: str | None) -> str | None:
        return validate_meaningful_text(
            value, field_label="Jurisdiction", required=False, min_length=2, max_length=80
        )

    @field_validator("proceeding_type")
    @classmethod
    def _validate_proceeding_type(cls, value: str | None) -> str | None:
        return validate_meaningful_text(
            value, field_label="Proceeding type", required=False, min_length=2, max_length=80
        )

    @field_validator("asset_type")
    @classmethod
    def _validate_asset_type(cls, value: str | None) -> str | None:
        return validate_meaningful_text(
            value, field_label="Asset type", required=False, min_length=2, max_length=80
        )

    @field_validator("mark")
    @classmethod
    def _validate_mark(cls, value: str | None) -> str | None:
        return _validate_mark_value(value, allow_filename_unsafe_only=False)

    @field_validator("document_date")
    @classmethod
    def _validate_date(cls, value: date | None) -> date | None:
        return _validate_document_date(value)


class IpDocumentLinkRecord(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    version_id: str | None
    target_type: IpDocumentTargetType
    target_id: str
    created_by_membership_id: str
    created_at: datetime


class IpDocumentVersionRecord(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    version: int
    original_filename: str
    display_name: str
    content_type: str | None
    size_bytes: int
    sha256_hex: str
    processing_status: str
    extracted_char_count: int
    extraction_error: str | None
    ocr_quality_score: float | None
    low_ocr_quality: bool
    ai_eligible: bool
    state: IpDocumentState
    uploaded_by_membership_id: str
    locked_by_membership_id: str | None
    locked_at: datetime | None
    created_at: datetime
    latest_processing_job: DocumentProcessingJobRecord | None = None


class IpDocumentRetirementRecord(BaseModel):
    retired_at: datetime
    retired_by_name: str
    reason: str


class IpDocumentRecord(BaseModel):
    id: str
    taxonomy_key: str
    taxonomy_label: str
    title: str
    confidentiality: Literal["internal", "confidential", "restricted"]
    is_privileged: bool
    current_version: int
    created_by_membership_id: str
    created_at: datetime
    updated_at: datetime
    versions: list[IpDocumentVersionRecord]
    links: list[IpDocumentLinkRecord]
    # Present only once the document is retired; a retired document is kept for
    # history and audit but is never offered or accepted as evidence again.
    retirement: IpDocumentRetirementRecord | None = None
    # Why the document is history only: ``retired``, or ``closed_record`` when
    # it is listed only because its record is closed (the history view). Such a
    # document can be downloaded or retired; no state, version or bulk change.
    read_only_reason: Literal["retired", "closed_record"] | None = None


class IpDocumentListResponse(BaseModel):
    items: list[IpDocumentRecord]
    total: int | None = None
    next_cursor: str | None = None


class IpDocumentRetireRequest(BaseModel):
    expected_current_version: int = Field(ge=1)
    reason: str = Field(min_length=10, max_length=1000)

    @field_validator("reason")
    @classmethod
    def _reason_has_text(cls, value: str) -> str:
        stripped = value.strip()
        if len(stripped) < 10:
            raise ValueError("Give a reason of at least 10 characters.")
        return stripped


IpDocumentRetirementBlockerKind = Literal[
    "recordal",
    "foreign_associate_instruction",
    "docket_event",
    "title_interest",
    "renewal_certificate",
    "portal_publication",
    "source_evidence",
]


class IpDocumentRetirementBlocker(BaseModel):
    """A record that still relies on the document as evidence."""

    kind: IpDocumentRetirementBlockerKind
    record_id: str
    label: str
    status: str | None = None
    docket_id: str | None = None
    docket_title: str | None = None
    resolution: str
    href: str | None = None


class IpDocumentRetirementPreview(BaseModel):
    document_id: str
    title: str
    current_version: int
    already_retired: bool
    may_retire: bool
    permission_reason: str | None = None
    blockers: list[IpDocumentRetirementBlocker]
    retirable: bool


class IpDocumentDuplicateCandidate(BaseModel):
    document_id: str
    version_id: str
    display_name: str
    sha256_hex: str
    size_bytes: int
    content_type: str | None
    reuse_action: Literal["link_existing_document"] = "link_existing_document"


class IpDocumentUploadResponse(BaseModel):
    outcome: Literal["created", "duplicate_found"]
    document: IpDocumentRecord | None = None
    duplicate_candidates: list[IpDocumentDuplicateCandidate] = Field(default_factory=list)
    processing_job: DocumentProcessingJobRecord | None = None


class IpDocumentAddLinksRequest(BaseModel):
    expected_current_version: int = Field(ge=1)
    version_id: str | None = Field(default=None, max_length=36)
    links: list[IpDocumentLinkTarget] = Field(min_length=1, max_length=100)


class IpDocumentStateTransitionRequest(BaseModel):
    expected_current_version: int = Field(ge=1)
    expected_state: IpDocumentState
    target_state: IpDocumentState


class IpDocumentPolicyResponse(BaseModel):
    ai_retrieval_allowed: bool
    portal_share_allowed: bool
    export_allowed: bool
    notification_content_allowed: bool
    reasons: list[str]


class IpDocumentPolicyActionRequest(BaseModel):
    action: Literal["ai_retrieval", "portal_share", "export", "notification_content"]


class IpDocumentPolicyActionResponse(BaseModel):
    action: Literal["ai_retrieval", "portal_share", "export", "notification_content"]
    allowed: bool
    reasons: list[str]


class IpDocumentBulkItem(BaseModel):
    document_id: str = Field(min_length=1, max_length=36)
    expected_current_version: int = Field(ge=1)
    expected_taxonomy_key: str = Field(min_length=2, max_length=80)
    taxonomy_key: str = Field(min_length=2, max_length=80)
    naming: IpDocumentNamingPreviewRequest


class IpDocumentBulkPreviewItem(BaseModel):
    document_id: str
    taxonomy_key: str
    current_display_name: str
    proposed_display_name: str
    conflict_detected: bool
    warnings: list[str]


class IpDocumentBulkPreviewRequest(BaseModel):
    items: list[IpDocumentBulkItem] = Field(min_length=1, max_length=200)


class IpDocumentBulkPreviewResponse(BaseModel):
    preview_token: str
    items: list[IpDocumentBulkPreviewItem]
    conflict_count: int


class IpDocumentBulkApplyRequest(IpDocumentBulkPreviewRequest):
    preview_token: str = Field(min_length=64, max_length=64)


class IpDocumentAliasImportEntry(BaseModel):
    taxonomy_key: str = Field(min_length=2, max_length=80)
    aliases: list[str] = Field(min_length=1, max_length=500)

    @field_validator("taxonomy_key", mode="before")
    @classmethod
    def _strip_taxonomy_key(cls, value: object) -> object:
        return value.strip() if isinstance(value, str) else value

    @field_validator("aliases")
    @classmethod
    def validate_import_aliases(cls, values: list[str]) -> list[str]:
        cleaned = [value.strip() for value in values]
        if any(not value for value in cleaned):
            raise ValueError("aliases cannot contain blank values")
        validated = [_validate_taxonomy_alias_text(value) for value in cleaned]
        if len({value.casefold() for value in validated}) != len(validated):
            raise ValueError("aliases cannot contain duplicates")
        return validated


class IpDocumentAliasImportRequest(BaseModel):
    dry_run: bool = True
    entries: list[IpDocumentAliasImportEntry] = Field(min_length=1, max_length=100)


class IpDocumentAliasImportConflict(BaseModel):
    alias: str
    normalized_alias: str
    existing_taxonomy_key: str
    requested_taxonomy_key: str


class IpDocumentAliasImportResponse(BaseModel):
    dry_run: bool
    imported_count: int
    unchanged_count: int
    conflicts: list[IpDocumentAliasImportConflict]
