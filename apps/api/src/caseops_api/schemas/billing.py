from __future__ import annotations

from datetime import date, datetime
from typing import Literal

from pydantic import BaseModel, Field, field_validator, model_validator

from caseops_api.services.field_validation import (
    validate_address_text,
    validate_calendar_date,
    validate_email_address,
    validate_gstin,
    validate_iso_currency_code,
    validate_meaningful_text,
    validate_person_or_org_name,
    validate_phone,
    validate_place_name,
    validate_sac_hsn,
)

# EH-SGR-02: must admit every InvoiceStatus member. `needs_review` is written by
# the outside-counsel portal on invoice submission; omitting it here made the
# owning matter permanently unreadable rather than merely failing validation.
InvoiceStatusLiteral = Literal[
    "draft",
    "needs_review",
    "issued",
    "partially_paid",
    "paid",
    "rejected",
    "void",
]
PaymentAttemptStatusLiteral = Literal[
    "pending",
    "created",
    "partially_paid",
    "paid",
    # EH-SGR-02: services/pine_labs.py maps a refund_processed webhook to
    # "refunded" and services/payments.py assigns it straight onto the attempt.
    "refunded",
    "failed",
    "cancelled",
    "expired",
    "unknown",
]


def _blank_to_none(value: object) -> object:
    if isinstance(value, str):
        cleaned = value.strip()
        return cleaned or None
    return value


class TimeEntryCreateRequest(BaseModel):
    work_date: date
    description: str = Field(min_length=2, max_length=500)
    duration_minutes: int = Field(ge=1, le=1440)
    billable: bool = True
    rate_currency: str = Field(default="INR", min_length=3, max_length=8)
    rate_amount_minor: int | None = Field(default=None, ge=0)

    @field_validator("description", mode="before")
    @classmethod
    def _strip_description(cls, value: object) -> object:
        if isinstance(value, str):
            return value.strip()
        return value

    @field_validator("work_date")
    @classmethod
    def _validate_work_date(cls, value: date) -> date:
        result = validate_calendar_date(value, field_label="Work date")
        assert result is not None
        return result

    @field_validator("description")
    @classmethod
    def _validate_description(cls, value: str) -> str:
        result = validate_meaningful_text(
            value,
            field_label="Description",
            required=True,
            min_length=2,
            max_length=500,
            allow_multiline=True,
        )
        assert result is not None
        return result

    @field_validator("rate_currency")
    @classmethod
    def _validate_rate_currency(cls, value: str) -> str:
        result = validate_iso_currency_code(value, field_label="Rate currency", required=True)
        assert result is not None
        return result


class TimeEntryRecord(BaseModel):
    id: str
    matter_id: str
    author_membership_id: str | None
    author_name: str | None
    work_date: date
    description: str
    duration_minutes: int
    billable: bool
    rate_currency: str
    rate_amount_minor: int | None
    billing_rate_id: str | None = None
    rate_source: str | None = None
    total_amount_minor: int
    is_invoiced: bool
    created_at: datetime


class InvoiceManualItemCreateRequest(BaseModel):
    description: str = Field(min_length=2, max_length=500)
    amount_minor: int = Field(ge=0)
    category: str | None = Field(default=None, max_length=80)
    sac_hsn: str | None = Field(default=None, max_length=32)

    @field_validator("category", "sac_hsn", mode="before")
    @classmethod
    def _coerce_optional_blank(cls, value: object) -> object:
        return _blank_to_none(value)

    @field_validator("description", mode="before")
    @classmethod
    def _strip_description(cls, value: object) -> object:
        if isinstance(value, str):
            return value.strip()
        return value

    @field_validator("description")
    @classmethod
    def _validate_description(cls, value: str) -> str:
        result = validate_meaningful_text(
            value, field_label="Line item description", required=True, min_length=2, max_length=500
        )
        assert result is not None
        return result

    @field_validator("category")
    @classmethod
    def _validate_category(cls, value: str | None) -> str | None:
        return validate_meaningful_text(
            value, field_label="Category", required=False, min_length=2, max_length=80
        )

    @field_validator("sac_hsn")
    @classmethod
    def _validate_sac_hsn(cls, value: str | None) -> str | None:
        return validate_sac_hsn(value)


class InvoiceCreateRequest(BaseModel):
    invoice_number: str | None = Field(
        default=None,
        min_length=2,
        max_length=80,
        pattern=r"^[A-Za-z0-9-_/]+$",
    )
    issued_on: date
    due_on: date | None = None
    client_name: str | None = Field(default=None, min_length=2, max_length=255)
    client_billing_name: str | None = Field(default=None, min_length=2, max_length=255)
    client_billing_address: str | None = Field(default=None, max_length=4000)
    client_gstin: str | None = Field(default=None, max_length=32)
    place_of_supply: str | None = Field(default=None, max_length=120)
    sac_hsn: str | None = Field(default=None, max_length=32)
    status: InvoiceStatusLiteral = "draft"
    notes: str | None = Field(default=None, max_length=4000)
    tax_amount_minor: int = Field(default=0, ge=0)
    tds_deducted_minor: int = Field(default=0, ge=0)
    payment_adjustment_minor: int = Field(default=0)
    include_uninvoiced_time_entries: bool = True
    manual_items: list[InvoiceManualItemCreateRequest] = Field(default_factory=list)

    @field_validator(
        "invoice_number",
        "client_name",
        "client_billing_name",
        "client_billing_address",
        "client_gstin",
        "place_of_supply",
        "sac_hsn",
        "notes",
        mode="before",
    )
    @classmethod
    def _coerce_optional_blank(cls, value: object) -> object:
        return _blank_to_none(value)

    @field_validator("issued_on")
    @classmethod
    def _validate_issued_on(cls, value: date) -> date:
        result = validate_calendar_date(value, field_label="Invoice date")
        assert result is not None
        return result

    @field_validator("due_on")
    @classmethod
    def _validate_due_on(cls, value: date | None) -> date | None:
        return validate_calendar_date(value, field_label="Due date")

    @field_validator("client_name")
    @classmethod
    def _validate_client_name(cls, value: str | None) -> str | None:
        return validate_person_or_org_name(
            value, field_label="Client name", required=False, min_length=2, max_length=255
        )

    @field_validator("client_billing_name")
    @classmethod
    def _validate_client_billing_name(cls, value: str | None) -> str | None:
        return validate_person_or_org_name(
            value, field_label="Client billing name", required=False, min_length=2, max_length=255
        )

    @field_validator("client_billing_address")
    @classmethod
    def _validate_client_billing_address(cls, value: str | None) -> str | None:
        return validate_address_text(
            value,
            field_label="Client billing address",
            required=False,
            min_length=2,
            max_length=4000,
        )

    @field_validator("client_gstin")
    @classmethod
    def _validate_client_gstin(cls, value: str | None) -> str | None:
        return validate_gstin(value, field_label="Client GSTIN", required=False)

    @field_validator("place_of_supply")
    @classmethod
    def _validate_place_of_supply(cls, value: str | None) -> str | None:
        return validate_place_name(
            value, field_label="Place of supply", required=False, min_length=2, max_length=120
        )

    @field_validator("sac_hsn")
    @classmethod
    def _validate_sac_hsn(cls, value: str | None) -> str | None:
        return validate_sac_hsn(value)

    @field_validator("notes")
    @classmethod
    def _validate_notes(cls, value: str | None) -> str | None:
        return validate_meaningful_text(
            value,
            field_label="Notes",
            required=False,
            min_length=2,
            max_length=4000,
            allow_multiline=True,
        )

    @model_validator(mode="after")
    def due_not_before_issue(self) -> InvoiceCreateRequest:
        if self.due_on is not None and self.due_on < self.issued_on:
            raise ValueError("Due date cannot be earlier than the issue date.")
        return self


class InvoiceLineItemRecord(BaseModel):
    id: str
    invoice_id: str
    time_entry_id: str | None
    description: str
    duration_minutes: int | None
    unit_rate_amount_minor: int | None
    line_total_amount_minor: int
    category: str | None = None
    sac_hsn: str | None = None
    created_at: datetime


class PaymentLinkCreateRequest(BaseModel):
    customer_name: str | None = Field(default=None, min_length=2, max_length=255)
    customer_email: str | None = Field(default=None, min_length=5, max_length=320)
    customer_phone: str | None = Field(default=None, min_length=7, max_length=40)
    description: str | None = Field(default=None, max_length=500)
    amount_minor: int | None = Field(default=None, ge=1)

    @field_validator(
        "customer_name", "customer_email", "customer_phone", "description", mode="before"
    )
    @classmethod
    def _coerce_optional_blank(cls, value: object) -> object:
        return _blank_to_none(value)

    @field_validator("customer_name")
    @classmethod
    def _validate_customer_name(cls, value: str | None) -> str | None:
        return validate_person_or_org_name(
            value, field_label="Customer name", required=False, min_length=2, max_length=255
        )

    @field_validator("customer_email")
    @classmethod
    def _validate_customer_email(cls, value: str | None) -> str | None:
        return validate_email_address(value, field_label="Customer email", required=False)

    @field_validator("customer_phone")
    @classmethod
    def _validate_customer_phone(cls, value: str | None) -> str | None:
        return validate_phone(value, field_label="Customer phone", required=False)

    @field_validator("description")
    @classmethod
    def _validate_description(cls, value: str | None) -> str | None:
        return validate_meaningful_text(
            value, field_label="Description", required=False, min_length=2, max_length=500
        )


class InvoicePaymentAttemptRecord(BaseModel):
    id: str
    invoice_id: str
    initiated_by_membership_id: str | None
    initiated_by_name: str | None
    provider: str
    merchant_order_id: str
    provider_order_id: str | None
    status: PaymentAttemptStatusLiteral
    amount_minor: int
    amount_received_minor: int
    currency: str
    customer_name: str | None
    customer_email: str | None
    customer_phone: str | None
    payment_url: str | None
    provider_reference: str | None
    last_webhook_at: datetime | None
    created_at: datetime
    updated_at: datetime


class InvoiceRecord(BaseModel):
    id: str
    company_id: str
    matter_id: str
    issued_by_membership_id: str | None
    issued_by_name: str | None
    invoice_number: str
    client_name: str | None
    client_billing_name: str | None = None
    client_billing_address: str | None = None
    client_gstin: str | None = None
    place_of_supply: str | None = None
    sac_hsn: str | None = None
    firm_legal_name: str | None = None
    firm_address: str | None = None
    firm_gstin: str | None = None
    firm_pan: str | None = None
    status: InvoiceStatusLiteral
    currency: str
    subtotal_amount_minor: int
    taxable_value_minor: int = 0
    cgst_amount_minor: int = 0
    sgst_amount_minor: int = 0
    igst_amount_minor: int = 0
    tax_amount_minor: int
    total_amount_minor: int
    amount_received_minor: int
    tds_deducted_minor: int = 0
    payment_adjustment_minor: int = 0
    balance_due_minor: int
    issued_on: date
    due_on: date | None
    notes: str | None
    pine_labs_payment_url: str | None
    pine_labs_order_id: str | None
    created_at: datetime
    updated_at: datetime
    line_items: list[InvoiceLineItemRecord]
    payment_attempts: list[InvoicePaymentAttemptRecord]


class PaymentWebhookAckResponse(BaseModel):
    accepted: bool
    provider: str
    provider_order_id: str | None
    already_processed: bool = False


class InvoiceNotificationRecord(BaseModel):
    id: str
    invoice_id: str
    event_type: Literal[
        "invoice_issued",
        "invoice_partial_payment",
        "invoice_full_payment",
    ]
    recipient_email: str
    recipient_name: str | None = None
    subject: str
    status: str
    has_pdf_attachment: bool = False
    attachment_filename: str | None = None
    created_at: datetime
    dispatched_at: str | None = None
    dispatch_error: str | None = None


class InvoiceNotificationListResponse(BaseModel):
    items: list[InvoiceNotificationRecord]

