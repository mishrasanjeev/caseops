from __future__ import annotations

from datetime import date, datetime
from typing import Literal

from pydantic import BaseModel, Field, field_validator, model_validator

from caseops_api.services.field_validation import (
    validate_address_text,
    validate_invoice_prefix,
    validate_meaningful_text,
    validate_person_or_org_name,
    validate_sac_hsn,
)

BillingModeLiteral = Literal["hourly", "fixed_fee", "milestone", "mixed"]
BillingRateScopeLiteral = Literal["user", "role", "practice_area", "default"]

_GST_STATE_CODE_ERROR = (
    "The GST state code must be a valid two-digit GST state code (01 to 38, 97 or 99)."
)
_PLACE_OF_SUPPLY_ERROR = (
    "Select or enter a valid Indian state or Union Territory for Place of Supply."
)
_GSTIN_STATE_MISMATCH_ERROR = (
    "GST state code must match the first two digits of the GSTIN."
)


def _validate_gst_state_code_value(value: str | None) -> str | None:
    if value is None:
        return None
    from caseops_api.services.matter_billing import GSTIN_STATE_CODES

    cleaned = value.strip()
    if not cleaned:
        return None
    if cleaned not in GSTIN_STATE_CODES:
        raise ValueError(_GST_STATE_CODE_ERROR)
    return cleaned


def _validate_place_of_supply_value(value: str | None) -> str | None:
    if value is None:
        return None
    from caseops_api.services.matter_billing import gst_state_code_for_place

    cleaned = " ".join(value.strip().split())
    if not cleaned:
        return None
    if gst_state_code_for_place(cleaned) is None:
        raise ValueError(_PLACE_OF_SUPPLY_ERROR)
    return cleaned


class MatterBillingRateCreateRequest(BaseModel):
    rate_scope: BillingRateScopeLiteral = "default"
    membership_id: str | None = Field(default=None, max_length=36)
    role: str | None = Field(default=None, max_length=32)
    practice_area: str | None = Field(default=None, max_length=120)
    currency: str = Field(default="INR", min_length=3, max_length=8)
    amount_minor_per_hour: int = Field(ge=0)
    effective_from: date | None = None
    effective_to: date | None = None
    is_active: bool = True

    @field_validator("currency", mode="before")
    @classmethod
    def normalize_currency(cls, value: object) -> object:
        if isinstance(value, str):
            return value.strip().upper()
        return value

    @field_validator("role", "practice_area", mode="before")
    @classmethod
    def strip_qualifier(cls, value: object) -> object:
        if isinstance(value, str):
            return value.strip() or None
        return value

    @field_validator("role")
    @classmethod
    def check_role(cls, value: str | None) -> str | None:
        return validate_meaningful_text(
            value,
            field_label="Role",
            required=False,
            min_length=2,
            max_length=32,
        )

    @field_validator("practice_area")
    @classmethod
    def check_practice_area(cls, value: str | None) -> str | None:
        return validate_meaningful_text(
            value,
            field_label="Practice area",
            required=False,
            min_length=2,
            max_length=120,
        )

    @model_validator(mode="after")
    def window_not_reversed(self) -> MatterBillingRateCreateRequest:
        # A reversed window can never match the rate lookup, so the rate would
        # be stored and silently never used.
        if (
            self.effective_from is not None
            and self.effective_to is not None
            and self.effective_to < self.effective_from
        ):
            raise ValueError("Rate end date cannot be earlier than its start date.")
        if self.rate_scope == "role" and not self.role:
            raise ValueError("Role is required when scope is Role.")
        if self.rate_scope == "practice_area" and not self.practice_area:
            raise ValueError("Practice area is required when scope is Practice area.")
        return self


class MatterBillingRateUpdateRequest(BaseModel):
    rate_scope: BillingRateScopeLiteral | None = None
    membership_id: str | None = Field(default=None, max_length=36)
    role: str | None = Field(default=None, max_length=32)
    practice_area: str | None = Field(default=None, max_length=120)
    currency: str | None = Field(default=None, min_length=3, max_length=8)
    amount_minor_per_hour: int | None = Field(default=None, ge=0)
    effective_from: date | None = None
    effective_to: date | None = None
    is_active: bool | None = None

    @field_validator("currency", mode="before")
    @classmethod
    def normalize_currency(cls, value: object) -> object:
        if isinstance(value, str):
            return value.strip().upper()
        return value

    @field_validator("role", "practice_area", mode="before")
    @classmethod
    def strip_qualifier(cls, value: object) -> object:
        if isinstance(value, str):
            return value.strip() or None
        return value

    @field_validator("role")
    @classmethod
    def check_role(cls, value: str | None) -> str | None:
        return validate_meaningful_text(
            value,
            field_label="Role",
            required=False,
            min_length=2,
            max_length=32,
        )

    @field_validator("practice_area")
    @classmethod
    def check_practice_area(cls, value: str | None) -> str | None:
        return validate_meaningful_text(
            value,
            field_label="Practice area",
            required=False,
            min_length=2,
            max_length=120,
        )

    @model_validator(mode="after")
    def window_not_reversed(self) -> MatterBillingRateUpdateRequest:
        if (
            self.effective_from is not None
            and self.effective_to is not None
            and self.effective_to < self.effective_from
        ):
            raise ValueError("Rate end date cannot be earlier than its start date.")
        return self


class MatterBillingRateDeleteResponse(BaseModel):
    deleted: bool = True
    rate_id: str
    billing_profile_id: str


class MatterBillingProfileCreateRequest(BaseModel):
    name: str = Field(min_length=2, max_length=160)
    is_default: bool = False
    currency: str = Field(default="INR", min_length=3, max_length=8)
    firm_legal_name: str | None = Field(default=None, max_length=255)
    firm_address: str | None = Field(default=None, max_length=4000)
    firm_gstin: str | None = Field(default=None, max_length=32)
    firm_pan: str | None = Field(default=None, max_length=16)
    default_place_of_supply: str | None = Field(default=None, max_length=120)
    default_sac_hsn: str | None = Field(default=None, max_length=32)
    gst_applicable: bool = False
    gstin_state_code: str | None = Field(default=None, max_length=8)
    cgst_rate_bps: int = Field(default=0, ge=0, le=10000)
    sgst_rate_bps: int = Field(default=0, ge=0, le=10000)
    igst_rate_bps: int = Field(default=0, ge=0, le=10000)
    tax_rate_bps: int = Field(default=0, ge=0, le=10000)
    invoice_prefix: str = Field(default="INV", min_length=1, max_length=40)
    next_invoice_sequence: int = Field(default=1, ge=1)
    payment_terms_days: int = Field(default=30, ge=0, le=365)
    billing_mode: BillingModeLiteral = "hourly"
    default_rate_minor_per_hour: int | None = Field(default=None, ge=0)
    notes_template: str | None = Field(default=None, max_length=4000)
    footer_text: str | None = Field(default=None, max_length=4000)
    expense_categories: list[str] = Field(default_factory=list, max_length=50)
    retainer_adjustments_enabled: bool = False

    @field_validator("currency", mode="before")
    @classmethod
    def normalize_currency(cls, value: object) -> object:
        if isinstance(value, str):
            return value.strip().upper()
        return value

    @field_validator(
        "firm_legal_name",
        "firm_address",
        "firm_gstin",
        "firm_pan",
        "default_place_of_supply",
        "default_sac_hsn",
        "gstin_state_code",
        "notes_template",
        "footer_text",
        mode="before",
    )
    @classmethod
    def strip_optional_text(cls, value: object) -> object:
        if isinstance(value, str):
            stripped = value.strip()
            return stripped or None
        return value

    @field_validator("name", mode="before")
    @classmethod
    def strip_name(cls, value: object) -> object:
        if isinstance(value, str):
            return value.strip()
        return value

    @field_validator("invoice_prefix", mode="before")
    @classmethod
    def strip_prefix(cls, value: object) -> object:
        if isinstance(value, str):
            return value.strip()
        return value

    @field_validator("name")
    @classmethod
    def validate_name(cls, value: str | None) -> str | None:
        if value is None:
            return None
        return validate_meaningful_text(
            value,
            field_label="Profile name",
            required=True,
            min_length=2,
            max_length=160,
        )

    @field_validator("invoice_prefix")
    @classmethod
    def validate_prefix(cls, value: str | None) -> str | None:
        if value is None:
            return None
        return validate_invoice_prefix(value)

    @field_validator("firm_legal_name")
    @classmethod
    def validate_firm_legal_name(cls, value: str | None) -> str | None:
        return validate_person_or_org_name(
            value,
            field_label="Firm legal name",
            required=False,
            min_length=2,
            max_length=255,
        )

    @field_validator("firm_address")
    @classmethod
    def validate_firm_address(cls, value: str | None) -> str | None:
        return validate_address_text(
            value,
            field_label="Firm address",
            required=False,
            max_length=4000,
        )

    @field_validator("firm_pan")
    @classmethod
    def validate_firm_pan(cls, value: str | None) -> str | None:
        if value is None:
            return None
        from caseops_api.services.matter_billing import normalise_pan

        return normalise_pan(value)

    @field_validator("firm_gstin")
    @classmethod
    def validate_firm_gstin(cls, value: str | None) -> str | None:
        if value is None:
            return None
        from caseops_api.services.matter_billing import normalise_gstin

        return normalise_gstin(value)

    @field_validator("gstin_state_code")
    @classmethod
    def validate_gstin_state_code(cls, value: str | None) -> str | None:
        return _validate_gst_state_code_value(value)

    @field_validator("default_place_of_supply")
    @classmethod
    def validate_default_place_of_supply(cls, value: str | None) -> str | None:
        return _validate_place_of_supply_value(value)

    @field_validator("default_sac_hsn")
    @classmethod
    def validate_default_sac_hsn(cls, value: str | None) -> str | None:
        return validate_sac_hsn(value)

    @model_validator(mode="after")
    def validate_tax_consistency(self) -> MatterBillingProfileCreateRequest:
        from caseops_api.services.matter_billing import normalise_pan

        if self.firm_gstin and self.firm_pan:
            normalise_pan(self.firm_pan, gstin=self.firm_gstin)
        if (
            self.firm_gstin
            and self.gstin_state_code
            and self.firm_gstin[:2] != self.gstin_state_code
        ):
            raise ValueError(_GSTIN_STATE_MISMATCH_ERROR)
        return self


class MatterBillingProfileUpdateRequest(MatterBillingProfileCreateRequest):
    name: str | None = Field(default=None, min_length=2, max_length=160)
    is_default: bool | None = None
    currency: str | None = Field(default=None, min_length=3, max_length=8)
    gst_applicable: bool | None = None
    cgst_rate_bps: int | None = Field(default=None, ge=0, le=10000)
    sgst_rate_bps: int | None = Field(default=None, ge=0, le=10000)
    igst_rate_bps: int | None = Field(default=None, ge=0, le=10000)
    tax_rate_bps: int | None = Field(default=None, ge=0, le=10000)
    invoice_prefix: str | None = Field(default=None, min_length=1, max_length=40)
    next_invoice_sequence: int | None = Field(default=None, ge=1)
    payment_terms_days: int | None = Field(default=None, ge=0, le=365)
    billing_mode: BillingModeLiteral | None = None
    default_rate_minor_per_hour: int | None = Field(default=None, ge=0)
    expense_categories: list[str] | None = Field(default=None, max_length=50)
    retainer_adjustments_enabled: bool | None = None


class MatterBillingRateRecord(BaseModel):
    id: str
    company_id: str
    billing_profile_id: str
    rate_scope: str
    membership_id: str | None
    role: str | None
    practice_area: str | None
    currency: str
    amount_minor_per_hour: int
    effective_from: date | None
    effective_to: date | None
    is_active: bool
    created_at: datetime
    updated_at: datetime


class MatterBillingProfileRecord(BaseModel):
    id: str
    company_id: str
    name: str
    is_default: bool
    currency: str
    firm_legal_name: str | None
    firm_address: str | None
    firm_gstin: str | None
    firm_pan: str | None
    default_place_of_supply: str | None
    default_sac_hsn: str | None
    gst_applicable: bool
    gstin_state_code: str | None
    cgst_rate_bps: int
    sgst_rate_bps: int
    igst_rate_bps: int
    tax_rate_bps: int
    invoice_prefix: str
    next_invoice_sequence: int
    payment_terms_days: int
    billing_mode: str
    default_rate_minor_per_hour: int | None
    notes_template: str | None
    footer_text: str | None
    expense_categories: list[str]
    retainer_adjustments_enabled: bool
    created_at: datetime
    updated_at: datetime
    rates: list[MatterBillingRateRecord] = Field(default_factory=list)


class MatterBillingProfileListResponse(BaseModel):
    profiles: list[MatterBillingProfileRecord]


class InvoiceNumberPreviewResponse(BaseModel):
    invoice_number: str
    next_invoice_sequence: int
