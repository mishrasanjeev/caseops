from __future__ import annotations

from datetime import date, datetime
from typing import Literal, Self

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from caseops_api.services.field_validation import validate_meaningful_text

NoticeDirection = Literal["received", "sent"]
NoticeSourceKind = Literal["standalone", "legacy_attachment"]
NoticeReplyStatus = Literal[
    "reply_pending",
    "reply_sent",
    "reply_overdue",
    "reply_due_today",
    "reply_due_in_days",
    "not_required",
]
_MAX_BIGINT = 9_223_372_036_854_775_807

_OPTIONAL_TEXT_FIELDS = (
    "type",
    "authority",
    "received_from",
    "department",
    "mode",
    "summary",
    "remarks",
    "response",
    "internal_spoc",
    "internal_remarks",
    "counsel_engaged",
)


_MULTILINE_TEXT_FIELDS = frozenset({"summary", "remarks", "response", "internal_remarks"})
_FIELD_LABELS: dict[str, str] = {
    "subject": "Subject",
    "status": "Status",
    "type": "Notice type",
    "authority": "Authority",
    "received_from": "Received from",
    "department": "Department",
    "mode": "Delivery mode",
    "summary": "Summary",
    "remarks": "Remarks",
    "response": "Response",
    "internal_spoc": "Internal SPOC",
    "internal_remarks": "Internal remarks",
    "counsel_engaged": "Counsel engaged",
}


def _clean_optional_text(value: object) -> object:
    if not isinstance(value, str):
        return value
    cleaned = value.strip()
    return cleaned or None


def _validate_notice_text(value: str | None, *, field_name: str, required: bool) -> str | None:
    if value is None:
        return None
    return validate_meaningful_text(
        value,
        field_label=_FIELD_LABELS.get(field_name, field_name.replace("_", " ").capitalize()),
        required=required,
        min_length=1,
        allow_multiline=field_name in _MULTILINE_TEXT_FIELDS,
    )


def _clean_matter_ids(value: list[str]) -> list[str]:
    cleaned: list[str] = []
    seen: set[str] = set()
    for raw_id in value:
        matter_id = raw_id.strip()
        if not matter_id:
            raise ValueError("matter_ids cannot contain blank identifiers")
        if matter_id not in seen:
            seen.add(matter_id)
            cleaned.append(matter_id)
    return cleaned


class NoticeMatterLinkSummary(BaseModel):
    matter_id: str
    matter_code: str
    matter_title: str


class NoticeOwnerOption(BaseModel):
    membership_id: str
    name: str
    email: str


class NoticeRecord(BaseModel):
    id: str
    source_kind: NoticeSourceKind
    read_only: bool
    direction: NoticeDirection
    subject: str
    type: str | None = None
    status: str
    authority: str | None = None
    received_from: str | None = None
    department: str | None = None
    mode: str | None = None
    owner_membership_id: str | None = None
    owner_name: str | None = None
    owner_email: str | None = None
    received_on: date | None = None
    sent_on: date | None = None
    reply_due_on: date | None = None
    reply_required: bool
    reply_sent: bool
    reply_sent_on: date | None = None
    summary: str | None = None
    remarks: str | None = None
    response: str | None = None
    internal_spoc: str | None = None
    internal_remarks: str | None = None
    counsel_engaged: str | None = None
    currency: str
    amount_minor: int | None = None
    dispute_amount_minor: int | None = None
    recovered_amount_minor: int | None = None
    matter_links: list[NoticeMatterLinkSummary] = Field(default_factory=list)
    filename: str | None = None
    has_file: bool
    content_type: str | None = None
    size_bytes: int | None = None
    last_emailed_at: datetime | None = None
    last_emailed_to: str | None = None
    last_email_status: str | None = None
    last_email_error: str | None = None
    created_at: datetime
    updated_at: datetime


class NoticeEmailRecipientOption(BaseModel):
    email: str
    name: str | None = None
    source: str
    matter_id: str | None = None
    matter_title: str | None = None
    client_id: str | None = None


class NoticeEmailRecipientsResponse(BaseModel):
    notice_id: str
    default_subject: str
    default_body: str
    has_file: bool
    filename: str | None = None
    recipients: list[NoticeEmailRecipientOption] = Field(default_factory=list)


class NoticeEmailPreviewRequest(BaseModel):
    recipient_email: str = Field(min_length=5, max_length=320)
    recipient_name: str | None = Field(default=None, max_length=160)
    subject: str | None = Field(default=None, max_length=400)
    body: str | None = Field(default=None, max_length=20_000)
    include_attachment: bool = True
    matter_id: str | None = Field(default=None, max_length=36)
    client_id: str | None = Field(default=None, max_length=36)

    @field_validator("recipient_email")
    @classmethod
    def _validate_recipient_email(cls, value: str) -> str:
        cleaned = value.strip()
        if "@" not in cleaned or "." not in cleaned.split("@", 1)[-1] or " " in cleaned:
            raise ValueError("Enter a valid recipient email address.")
        return cleaned

    @field_validator("recipient_name", "subject", "body", mode="before")
    @classmethod
    def _clean_optional(cls, value: object) -> object:
        if isinstance(value, str):
            stripped = value.strip()
            return stripped or None
        return value


class NoticeEmailPreviewResponse(BaseModel):
    notice_id: str
    source_kind: NoticeSourceKind
    recipient_email: str
    recipient_name: str | None = None
    subject: str
    body: str
    include_attachment: bool
    attachment_filename: str | None = None
    attachment_size_bytes: int | None = None
    matter_id: str | None = None
    preview_token: str
    expires_at: datetime


class NoticeEmailSendRequest(NoticeEmailPreviewRequest):
    preview_token: str = Field(min_length=16, max_length=512)


class NoticeEmailSendResponse(BaseModel):
    notice_id: str
    source_kind: NoticeSourceKind
    recipient_email: str
    recipient_name: str | None = None
    subject: str
    status: Literal["sent", "failed"]
    communication_id: str | None = None
    matter_id: str | None = None
    attachment_filename: str | None = None
    provider_message_id: str | None = None
    sent_at: datetime
    detail: str


class NoticeListResponse(BaseModel):
    notices: list[NoticeRecord]
    total: int | None = None
    next_cursor: str | None = None


class NoticeSummaryResponse(BaseModel):
    received_count: int = 0
    sent_count: int = 0
    pending_reply_count: int = 0
    overdue_reply_count: int = 0
    due_today_reply_count: int = 0
    due_this_week_reply_count: int = 0
    statuses: list[str] = Field(default_factory=list)


class NoticeListFilters(BaseModel):
    query: str | None = Field(default=None, max_length=500)
    direction: NoticeDirection | None = None
    source_kind: NoticeSourceKind | None = None
    status: str | None = Field(default=None, max_length=80)
    reply_status: NoticeReplyStatus | None = None
    authority: str | None = Field(default=None, max_length=200)
    department: str | None = Field(default=None, max_length=200)
    matter_id: str | None = Field(default=None, max_length=36)
    owner_membership_id: str | None = Field(default=None, max_length=36)
    due_from: date | None = None
    due_to: date | None = None
    cursor: str | None = Field(default=None, max_length=1024)
    limit: int = Field(default=100, ge=1, le=100)
    include_total: bool = True

    @field_validator(
        "query",
        "status",
        "authority",
        "department",
        "matter_id",
        "owner_membership_id",
        "cursor",
        mode="before",
    )
    @classmethod
    def clean_filter_text(cls, value: object) -> object:
        return _clean_optional_text(value)


class NoticeCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    direction: NoticeDirection = "received"
    subject: str = Field(min_length=1, max_length=500)
    type: str | None = Field(default=None, max_length=120)
    status: str = Field(default="Open", min_length=1, max_length=80)
    authority: str | None = Field(default=None, max_length=255)
    received_from: str | None = Field(default=None, max_length=255)
    department: str | None = Field(default=None, max_length=160)
    mode: str | None = Field(default=None, max_length=80)
    owner_membership_id: str | None = Field(default=None, max_length=36)
    received_on: date | None = None
    sent_on: date | None = None
    reply_due_on: date | None = None
    reply_required: bool = False
    reply_sent: bool = False
    reply_sent_on: date | None = None
    summary: str | None = Field(default=None, max_length=6000)
    remarks: str | None = Field(default=None, max_length=4000)
    response: str | None = Field(default=None, max_length=4000)
    internal_spoc: str | None = Field(default=None, max_length=160)
    internal_remarks: str | None = Field(default=None, max_length=4000)
    counsel_engaged: str | None = Field(default=None, max_length=255)
    currency: str = Field(default="INR", min_length=3, max_length=3)
    amount_minor: int | None = Field(default=None, ge=0, le=_MAX_BIGINT)
    dispute_amount_minor: int | None = Field(default=None, ge=0, le=_MAX_BIGINT)
    recovered_amount_minor: int | None = Field(default=None, ge=0, le=_MAX_BIGINT)
    matter_ids: list[str] = Field(default_factory=list, max_length=100)
    # Record a notice whose direction, date, subject and counterparty match an
    # existing visible notice. Identical file bytes are never overridable.
    allow_duplicate: bool = False

    @field_validator("subject", "status", mode="before")
    @classmethod
    def clean_required_text(cls, value: object) -> object:
        if isinstance(value, str):
            return value.strip()
        return value

    @field_validator("subject", "status", mode="after")
    @classmethod
    def validate_required_meaningful_text(cls, value: str, info) -> str:
        validated = _validate_notice_text(value, field_name=info.field_name, required=True)
        assert validated is not None
        return validated

    @field_validator(*_OPTIONAL_TEXT_FIELDS, mode="before")
    @classmethod
    def clean_optional_text(cls, value: object) -> object:
        return _clean_optional_text(value)

    @field_validator(*_OPTIONAL_TEXT_FIELDS, mode="after")
    @classmethod
    def validate_optional_meaningful_text(cls, value: str | None, info) -> str | None:
        return _validate_notice_text(value, field_name=info.field_name, required=False)

    @field_validator("owner_membership_id", mode="before")
    @classmethod
    def clean_owner_membership_id(cls, value: object) -> object:
        return _clean_optional_text(value)

    @field_validator("currency", mode="before")
    @classmethod
    def validate_currency(cls, value: object) -> object:
        if not isinstance(value, str):
            return value
        currency = value.strip().upper()
        if len(currency) != 3 or not currency.isalpha():
            raise ValueError("currency must be a three-letter alphabetic code")
        return currency

    @field_validator("matter_ids")
    @classmethod
    def clean_matter_ids(cls, value: list[str]) -> list[str]:
        return _clean_matter_ids(value)

    @model_validator(mode="after")
    def validate_reply_state(self) -> Self:
        if self.direction == "received" and self.sent_on is not None:
            raise ValueError("sent_on is only valid for sent notices")
        if self.direction == "sent":
            if self.received_on is not None:
                raise ValueError("received_on is only valid for received notices")
            if self.received_from is not None:
                raise ValueError("received_from is only valid for received notices")
            if (
                self.reply_due_on is not None
                or self.reply_required
                or self.reply_sent
                or self.reply_sent_on is not None
            ):
                raise ValueError("reply tracking is only valid for received notices")
        if self.reply_due_on is not None:
            self.reply_required = True
        if self.reply_sent_on is not None:
            self.reply_sent = True
            self.reply_required = True
        if self.reply_sent:
            self.reply_required = True
        return self


class NoticeUpdateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    expected_updated_at: datetime
    direction: NoticeDirection | None = None
    subject: str | None = Field(default=None, min_length=1, max_length=500)
    type: str | None = Field(default=None, max_length=120)
    status: str | None = Field(default=None, min_length=1, max_length=80)
    authority: str | None = Field(default=None, max_length=255)
    received_from: str | None = Field(default=None, max_length=255)
    department: str | None = Field(default=None, max_length=160)
    mode: str | None = Field(default=None, max_length=80)
    owner_membership_id: str | None = Field(default=None, max_length=36)
    received_on: date | None = None
    sent_on: date | None = None
    reply_due_on: date | None = None
    reply_required: bool | None = None
    reply_sent: bool | None = None
    reply_sent_on: date | None = None
    summary: str | None = Field(default=None, max_length=6000)
    remarks: str | None = Field(default=None, max_length=4000)
    response: str | None = Field(default=None, max_length=4000)
    internal_spoc: str | None = Field(default=None, max_length=160)
    internal_remarks: str | None = Field(default=None, max_length=4000)
    counsel_engaged: str | None = Field(default=None, max_length=255)
    currency: str | None = Field(default=None, min_length=3, max_length=3)
    amount_minor: int | None = Field(default=None, ge=0, le=_MAX_BIGINT)
    dispute_amount_minor: int | None = Field(default=None, ge=0, le=_MAX_BIGINT)
    recovered_amount_minor: int | None = Field(default=None, ge=0, le=_MAX_BIGINT)
    matter_ids: list[str] | None = Field(default=None, max_length=100)
    # Keep an edit whose new direction, date, subject or counterparty match
    # another visible notice, as on create; the override is audited.
    allow_duplicate: bool = False

    @field_validator("subject", "status", mode="before")
    @classmethod
    def clean_required_text(cls, value: object) -> object:
        if isinstance(value, str):
            return value.strip()
        return value

    @field_validator("subject", "status", mode="after")
    @classmethod
    def validate_required_meaningful_text(cls, value: str | None, info) -> str | None:
        return _validate_notice_text(value, field_name=info.field_name, required=False)

    @field_validator(*_OPTIONAL_TEXT_FIELDS, mode="before")
    @classmethod
    def clean_optional_text(cls, value: object) -> object:
        return _clean_optional_text(value)

    @field_validator(*_OPTIONAL_TEXT_FIELDS, mode="after")
    @classmethod
    def validate_optional_meaningful_text(cls, value: str | None, info) -> str | None:
        return _validate_notice_text(value, field_name=info.field_name, required=False)

    @field_validator("owner_membership_id", mode="before")
    @classmethod
    def clean_owner_membership_id(cls, value: object) -> object:
        return _clean_optional_text(value)

    @field_validator("currency", mode="before")
    @classmethod
    def validate_currency(cls, value: object) -> object:
        if value is None:
            return None
        if not isinstance(value, str):
            return value
        currency = value.strip().upper()
        if len(currency) != 3 or not currency.isalpha():
            raise ValueError("currency must be a three-letter alphabetic code")
        return currency

    @field_validator("matter_ids")
    @classmethod
    def clean_matter_ids(cls, value: list[str] | None) -> list[str] | None:
        if value is None:
            return None
        return _clean_matter_ids(value)

    @model_validator(mode="after")
    def validate_patch_state(self) -> Self:
        required_non_null = {
            "expected_updated_at",
            "direction",
            "subject",
            "status",
            "currency",
            "matter_ids",
            "reply_required",
            "reply_sent",
        }
        for field_name in required_non_null & self.model_fields_set:
            if getattr(self, field_name) is None:
                raise ValueError(f"{field_name} cannot be null when supplied")
        if self.direction == "received" and self.sent_on is not None:
            raise ValueError("sent_on is only valid for sent notices")
        if self.direction == "sent":
            if self.received_on is not None:
                raise ValueError("received_on is only valid for received notices")
            if self.received_from is not None:
                raise ValueError("received_from is only valid for received notices")
            if (
                self.reply_due_on is not None
                or self.reply_required is True
                or self.reply_sent is True
                or self.reply_sent_on is not None
            ):
                raise ValueError("reply tracking is only valid for received notices")
        if self.reply_required is False and (
            self.reply_due_on is not None
            or self.reply_sent is True
            or self.reply_sent_on is not None
        ):
            raise ValueError("reply fields cannot be set when reply_required is false")
        if (
            "reply_sent" in self.model_fields_set
            and self.reply_sent is False
            and "reply_sent_on" in self.model_fields_set
            and self.reply_sent_on is not None
        ):
            raise ValueError("reply_sent_on cannot be set when reply_sent is false")
        return self


__all__ = [
    "NoticeCreateRequest",
    "NoticeDirection",
    "NoticeListFilters",
    "NoticeListResponse",
    "NoticeMatterLinkSummary",
    "NoticeOwnerOption",
    "NoticeRecord",
    "NoticeSourceKind",
    "NoticeUpdateRequest",
]
