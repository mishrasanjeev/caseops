"""Pydantic schemas for the Clients module (MOD-TS-009)."""
from __future__ import annotations

import re
from datetime import date, datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, EmailStr, Field, field_validator, model_validator

from caseops_api.services.aadhaar_privacy import reject_full_aadhaar
from caseops_api.services.field_validation import (
    validate_address_text,
    validate_email_address,
    validate_gstin,
    validate_meaningful_text,
    validate_person_or_org_name,
    validate_phone,
    validate_place_name,
    validate_postal_code,
)

ClientTypeLiteral = Literal["individual", "corporate", "government", "nonprofit"]
ClientVerificationStatusLiteral = Literal[
    "not_required",
    "required",
    "requested",
    "submitted",
    "under_review",
    "verified",
    "rejected",
    "expired",
]
ClientKycStatusLiteral = ClientVerificationStatusLiteral
ClientKycStatusInputLiteral = ClientVerificationStatusLiteral
KycDocumentStatusLiteral = Literal[
    "required",
    "requested",
    "submitted",
    "received",
    "verified",
    "rejected",
    "expired",
    "pending",
]
# BUG-003: uploaded KYC document kinds. ``aadhaar_masked`` is the only Aadhaar
# form CaseOps keeps (UIDAI masking rule); ``other`` needs a label.
KycDocumentTypeLiteral = Literal[
    "pan",
    "aadhaar_masked",
    "passport",
    "address_proof",
    "other",
]
KycReviewDecisionLiteral = Literal["approved", "rejected"]


def _no_full_aadhaar(value: str | None) -> str | None:
    return reject_full_aadhaar(value)


# Indian tax identifiers, checked on write only (create, and PATCH for the
# fields sent) so a value stored before this check stays readable and an
# unrelated edit does not trip over it. apps/web/lib/client-identifiers.ts
# mirrors these rules for the create and edit forms.
# PAN: 5 letters, 4 digits, 1 letter. GSTIN: a 2-digit state code and 13
# letters or digits; the tail differs for regular, TDS/TCS, UIN and
# non-resident registrations, so only the shared shape is enforced.
PAN_PATTERN = re.compile(r"^[A-Z]{5}[0-9]{4}[A-Z]$")
GSTIN_PATTERN = re.compile(r"^[0-9]{2}[0-9A-Z]{13}$")


def normalize_tax_identifier(value: str | None, *, label: str, pattern: re.Pattern[str],
                             rule: str) -> str | None:
    """Trim and upper-case; blank clears; anything else must match ``pattern``."""
    if value is None:
        return None
    cleaned = value.strip().upper()
    if not cleaned:
        return None
    if not pattern.fullmatch(cleaned):
        raise ValueError(f"{label} must be {rule}.")
    return cleaned


PAN_RULE = "10 characters: 5 letters, 4 digits, then 1 letter (for example ABCDE1234F)"
GSTIN_RULE = "15 characters: a 2-digit state code, then 13 letters or digits"


class _ClientValidatedFields(BaseModel):
    @field_validator(
        "primary_contact_name",
        "primary_contact_phone",
        "address_line_1",
        "address_line_2",
        "city",
        "state",
        "postal_code",
        "country",
        "internal_notes",
        mode="before",
        check_fields=False,
    )
    @classmethod
    def _blank_to_none(cls, value: object) -> object:
        if isinstance(value, str):
            stripped = value.strip()
            return stripped or None
        return value

    @field_validator("pan", check_fields=False)
    @classmethod
    def _validate_pan(cls, value: str | None) -> str | None:
        _no_full_aadhaar(value)
        return normalize_tax_identifier(value, label="PAN", pattern=PAN_PATTERN, rule=PAN_RULE)

    @field_validator("gstin", check_fields=False)
    @classmethod
    def _validate_gstin(cls, value: str | None) -> str | None:
        _no_full_aadhaar(value)
        return validate_gstin(value, field_label="GSTIN", required=False)

    @field_validator("name", check_fields=False)
    @classmethod
    def _validate_name(cls, value: str | None) -> str | None:
        if value is None:
            return None
        return validate_person_or_org_name(
            value, field_label="Client name", required=True, min_length=2, max_length=255
        )

    @field_validator("primary_contact_name", check_fields=False)
    @classmethod
    def _validate_contact_name(cls, value: str | None) -> str | None:
        return validate_person_or_org_name(
            value, field_label="Contact name", required=False, min_length=2, max_length=255
        )

    @field_validator("primary_contact_email", mode="before", check_fields=False)
    @classmethod
    def _validate_email(cls, value: object) -> object:
        if value is None:
            return None
        if isinstance(value, str):
            return validate_email_address(value, field_label="Email", required=True)
        return value

    @field_validator("primary_contact_phone", check_fields=False)
    @classmethod
    def _validate_phone(cls, value: str | None) -> str | None:
        return validate_phone(value, field_label="Phone", required=False)

    @field_validator("address_line_1", check_fields=False)
    @classmethod
    def _validate_address_1(cls, value: str | None) -> str | None:
        return validate_address_text(
            value, field_label="Address line 1", required=False, max_length=255
        )

    @field_validator("address_line_2", check_fields=False)
    @classmethod
    def _validate_address_2(cls, value: str | None) -> str | None:
        return validate_address_text(
            value, field_label="Address line 2", required=False, max_length=255
        )

    @field_validator("city", check_fields=False)
    @classmethod
    def _validate_city(cls, value: str | None) -> str | None:
        return validate_place_name(
            value, field_label="City", required=False, min_length=2, max_length=255
        )

    @field_validator("state", check_fields=False)
    @classmethod
    def _validate_state(cls, value: str | None) -> str | None:
        return validate_place_name(
            value, field_label="State", required=False, min_length=2, max_length=120
        )

    @field_validator("country", check_fields=False)
    @classmethod
    def _validate_country(cls, value: str | None) -> str | None:
        return validate_place_name(
            value, field_label="Country", required=False, min_length=2, max_length=120
        )

    @field_validator("internal_notes", check_fields=False)
    @classmethod
    def _validate_notes(cls, value: str | None) -> str | None:
        return validate_meaningful_text(
            value,
            field_label="Internal notes",
            required=False,
            min_length=2,
            max_length=4000,
            allow_multiline=True,
        )


class ClientCreateRequest(_ClientValidatedFields):
    name: str = Field(min_length=2, max_length=255)
    client_type: ClientTypeLiteral = "individual"
    primary_contact_name: str | None = Field(default=None, max_length=255)
    primary_contact_email: EmailStr | None = None
    primary_contact_phone: str | None = Field(default=None, max_length=40)
    # Strict Ledger #4 (BUG-022): full street address. Hari's bug
    # treated "address" as a single concept — we model it as
    # line_1 + line_2 + city + state + postal_code + country so the
    # detail page can render every piece of what the user typed.
    address_line_1: str | None = Field(default=None, max_length=255)
    address_line_2: str | None = Field(default=None, max_length=255)
    city: str | None = Field(default=None, max_length=255)
    state: str | None = Field(default=None, max_length=120)
    postal_code: str | None = Field(default=None, max_length=20)
    country: str | None = Field(default="India", max_length=120)
    pan: str | None = Field(default=None, max_length=20)
    gstin: str | None = Field(default=None, max_length=20)
    internal_notes: str | None = Field(default=None, max_length=4000)
    # BUG-013 (Policy A3): every newly created client starts with KYC verification required.
    kyc_status: ClientKycStatusInputLiteral = "required"

    _identifiers_hold_no_aadhaar = field_validator("pan", "gstin")(_no_full_aadhaar)

    @model_validator(mode="after")
    def _validate_postal_with_country(self) -> ClientCreateRequest:
        if self.postal_code is not None:
            self.postal_code = validate_postal_code(
                self.postal_code,
                country=self.country or "India",
                field_label="Postal code",
            )
        return self


class ClientUpdateRequest(_ClientValidatedFields):
    name: str | None = Field(default=None, min_length=2, max_length=255)
    client_type: ClientTypeLiteral | None = None
    primary_contact_name: str | None = Field(default=None, max_length=255)
    primary_contact_email: EmailStr | None = None
    primary_contact_phone: str | None = Field(default=None, max_length=40)
    address_line_1: str | None = Field(default=None, max_length=255)
    address_line_2: str | None = Field(default=None, max_length=255)
    city: str | None = Field(default=None, max_length=255)
    state: str | None = Field(default=None, max_length=120)
    postal_code: str | None = Field(default=None, max_length=20)
    country: str | None = Field(default=None, max_length=120)
    pan: str | None = Field(default=None, max_length=20)
    gstin: str | None = Field(default=None, max_length=20)
    internal_notes: str | None = Field(default=None, max_length=4000)
    kyc_status: ClientKycStatusInputLiteral | None = None
    is_active: bool | None = None

    _identifiers_hold_no_aadhaar = field_validator("pan", "gstin")(_no_full_aadhaar)

    @model_validator(mode="after")
    def _validate_postal_with_country(self) -> ClientUpdateRequest:
        if self.postal_code is not None:
            if "country" in self.model_fields_set:
                self.postal_code = validate_postal_code(
                    self.postal_code,
                    country=self.country or "India",
                    field_label="Postal code",
                )
            else:
                # Country is omitted on PATCH: verify generic postal shape here
                # and enforce country-specific rules (e.g. 6-digit Indian PIN)
                # in services/clients.py against the persisted client.country.
                self.postal_code = validate_postal_code(
                    self.postal_code,
                    country="international",
                    field_label="Postal code",
                )
        return self


class ClientMatterLink(BaseModel):
    """Minimal per-matter summary surfaced on the client profile."""
    matter_id: str
    matter_code: str
    matter_title: str
    role: str | None
    is_primary: bool
    status: str


class KycDocumentRecord(BaseModel):
    """One tracked verification document.

    Stored as JSON on the client. ``attachment_id`` is an optional
    reference to an existing matter attachment; services validate it
    against the matter before accepting it. Payloads, storage keys,
    hashes, and OCR/document text are intentionally not surfaced here.
    """

    name: str = Field(min_length=1, max_length=120)
    document_type: str | None = Field(default=None, max_length=80)
    status: KycDocumentStatusLiteral = "required"
    note: str | None = Field(default=None, max_length=400)
    attachment_id: str | None = Field(default=None, min_length=10, max_length=64)
    expires_on: date | None = None

    _text_holds_no_aadhaar = field_validator("name", "document_type", "note")(
        _no_full_aadhaar
    )


class KycSubmitRequest(BaseModel):
    """Submit a KYC pack - moves the client into ``submitted``.

    ``documents`` is an optional checklist of document names. The pack itself
    is the client's uploaded KYC files; submission is refused until they meet
    the KYC requirements (``ClientKycDocumentListResponse.requirements``).
    """

    documents: list[KycDocumentRecord] = Field(default_factory=list, max_length=20)


class KycVerifyRequest(BaseModel):
    """Approve a submitted pack. ``reviewed_document_ids`` must name every
    file in the client's current pack: an approval records exactly which
    documents the reviewer checked, and a pack that changed since the reviewer
    loaded it is refused."""

    reviewed_document_ids: list[str] = Field(min_length=1, max_length=50)


class KycRejectRequest(BaseModel):
    reason: str = Field(min_length=4, max_length=1000)
    # The files the reviewer checked before rejecting (may be empty when the
    # pack is rejected for missing files). Each must be in the current pack.
    reviewed_document_ids: list[str] = Field(default_factory=list, max_length=50)

    # The reason is stored on the client and shown to the submitter (BUG-003).
    _reason_holds_no_aadhaar = field_validator("reason")(_no_full_aadhaar)

    @field_validator("reason")
    @classmethod
    def _validate_reason(cls, value: str) -> str:
        _no_full_aadhaar(value)
        cleaned = validate_meaningful_text(
            value,
            field_label="Rejection reason",
            required=True,
            min_length=4,
            max_length=1000,
        )
        assert cleaned is not None
        return cleaned


class ClientKycDocumentRecord(BaseModel):
    """One uploaded KYC file. Storage keys and hashes stay server-side."""

    id: str
    client_id: str
    document_type: KycDocumentTypeLiteral
    label: str | None
    original_filename: str
    content_type: str | None
    size_bytes: int
    uploaded_by_membership_id: str | None
    uploaded_by_name: str | None
    uploaded_by_portal: bool
    review_decision: KycReviewDecisionLiteral | None
    reviewed_at: datetime | None
    reviewed_by_membership_id: str | None
    previewable: bool
    created_at: datetime


class KycDocumentTypeOption(BaseModel):
    value: KycDocumentTypeLiteral
    label: str
    hint: str
    requires_label: bool


class KycRequirementRecord(BaseModel):
    key: str
    label: str
    satisfied_by: list[KycDocumentTypeLiteral]
    satisfied: bool


class ClientKycDocumentListResponse(BaseModel):
    client_id: str
    kyc_status: ClientKycStatusLiteral
    documents: list[ClientKycDocumentRecord]
    requirements: list[KycRequirementRecord]
    # True when every requirement has at least one current file.
    requirements_met: bool
    # Uploads and removals are open in these KYC states only.
    upload_allowed: bool
    document_types: list[KycDocumentTypeOption]
    accepted_extensions: list[str]
    max_upload_bytes: int


class ClientRecord(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    company_id: str
    name: str
    client_type: ClientTypeLiteral
    primary_contact_name: str | None
    primary_contact_email: str | None
    primary_contact_phone: str | None
    address_line_1: str | None
    address_line_2: str | None
    city: str | None
    state: str | None
    postal_code: str | None
    country: str | None
    pan: str | None
    gstin: str | None
    internal_notes: str | None
    kyc_status: ClientKycStatusLiteral
    # Phase B M11 slice 3 — KYC audit trail surface.
    kyc_submitted_at: datetime | None = None
    kyc_verified_at: datetime | None = None
    kyc_verified_by_membership_id: str | None = None
    kyc_rejection_reason: str | None = None
    kyc_documents: list[KycDocumentRecord] = Field(default_factory=list)
    is_active: bool
    active_matters_count: int = 0
    total_matters_count: int = 0
    matters: list[ClientMatterLink] = Field(default_factory=list)
    created_at: datetime
    updated_at: datetime


class ClientListResponse(BaseModel):
    clients: list[ClientRecord]
    next_cursor: str | None = None


class MatterClientAssignRequest(BaseModel):
    client_id: str = Field(min_length=1, max_length=36)
    role: str | None = Field(default=None, max_length=60)
    # ``None`` means "primary only when the Matter has no primary client yet"
    # for a new link, and "keep the current flag" for an existing link. True
    # makes this client the Matter's only primary client.
    is_primary: bool | None = None

    @field_validator("role")
    @classmethod
    def _validate_role(cls, value: str | None) -> str | None:
        return validate_meaningful_text(
            value,
            field_label="Role",
            required=False,
            min_length=2,
            max_length=60,
        )


class MatterClientAssignmentRecord(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    matter_id: str
    client_id: str
    role: str | None
    is_primary: bool
    created_at: datetime
    # ``Matter.client_name`` after the write. A primary link copies the
    # client's name into it; unlinking keeps the last name.
    matter_client_name: str | None = None


class ClientVerificationUpdateRequest(BaseModel):
    status: ClientKycStatusInputLiteral | None = None
    documents: list[KycDocumentRecord] | None = Field(default=None, max_length=20)
    rejection_reason: str | None = Field(default=None, max_length=1000)
    # Required to approve (every current KYC file) and recorded on reject;
    # the same rule as /clients/{id}/kyc/verify|reject (BUG-003).
    reviewed_document_ids: list[str] | None = Field(default=None, max_length=50)

    @field_validator("rejection_reason")
    @classmethod
    def _validate_rejection_reason(cls, value: str | None) -> str | None:
        if value is None:
            return None
        _no_full_aadhaar(value)
        return validate_meaningful_text(
            value,
            field_label="Rejection reason",
            required=False,
            min_length=4,
            max_length=1000,
        )


class MatterClientVerificationRecord(BaseModel):
    client_id: str
    client_name: str
    client_type: ClientTypeLiteral
    client_is_active: bool = True
    role: str | None = None
    is_primary: bool = False
    # The client record's contact details, shown on the Matter's Clients card.
    primary_contact_name: str | None = None
    primary_contact_email: str | None = None
    primary_contact_phone: str | None = None
    city: str | None = None
    status: ClientVerificationStatusLiteral
    submitted_at: datetime | None = None
    reviewed_at: datetime | None = None
    reviewer_membership_id: str | None = None
    rejection_reason: str | None = None
    documents: list[KycDocumentRecord] = Field(default_factory=list)


class MatterClientVerificationListResponse(BaseModel):
    matter_id: str
    clients: list[MatterClientVerificationRecord] = Field(default_factory=list)


__all__ = [
    "ClientCreateRequest",
    "ClientKycStatusLiteral",
    "ClientKycStatusInputLiteral",
    "ClientListResponse",
    "ClientMatterLink",
    "ClientRecord",
    "ClientTypeLiteral",
    "ClientVerificationStatusLiteral",
    "ClientVerificationUpdateRequest",
    "ClientUpdateRequest",
    "ClientKycDocumentListResponse",
    "ClientKycDocumentRecord",
    "KycDocumentRecord",
    "KycDocumentTypeLiteral",
    "KycDocumentTypeOption",
    "KycRejectRequest",
    "KycRequirementRecord",
    "KycSubmitRequest",
    "KycVerifyRequest",
    "MatterClientAssignRequest",
    "MatterClientAssignmentRecord",
    "MatterClientVerificationListResponse",
    "MatterClientVerificationRecord",
]
