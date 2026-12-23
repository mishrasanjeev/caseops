from __future__ import annotations

import re
from datetime import UTC, date, datetime, time, timedelta
from decimal import Decimal, InvalidOperation
from typing import Literal

from pydantic import (
    BaseModel,
    ConfigDict,
    EmailStr,
    Field,
    ValidationInfo,
    field_validator,
    model_validator,
)

from caseops_api.db.models import DEFAULT_MATTER_STATUS
from caseops_api.schemas.billing import InvoiceRecord, TimeEntryRecord
from caseops_api.schemas.conflicts import ConflictCheckRecord
from caseops_api.schemas.document_processing import DocumentProcessingJobRecord
from caseops_api.schemas.matter_tags import MatterTagRecord
from caseops_api.schemas.storage_governance import StorageUploadPolicy
from caseops_api.services.court_vc_links import validate_vc_meeting_url
from caseops_api.services.field_validation import (
    validate_calendar_date,
    validate_case_number,
    validate_cnr_number,
    validate_ip_identifier,
    validate_iso_currency_code,
    validate_meaningful_text,
    validate_person_or_org_name,
    validate_phone,
    validate_place_name,
)

MatterStatusLiteral = Literal["intake", "active", "on_hold", "disposed"]
MatterStatusInputLiteral = Literal["intake", "active", "on_hold", "disposed", "closed"]
MatterForumLevelLiteral = Literal[
    "lower_court",
    "high_court",
    "supreme_court",
    "tribunal",
    "arbitration",
    "advisory",
]
MatterTaskStatusLiteral = Literal[
    "todo",
    "in_progress",
    "blocked",
    "completed",
    "cancelled",
]
MatterTaskWriteStatusLiteral = Literal["todo", "in_progress", "blocked", "completed"]
MatterTaskPriorityLiteral = Literal["low", "medium", "high", "urgent"]
MatterTaskSourceTypeLiteral = Literal["user", "proceeding_intelligence"]
MatterDeadlineStatusLiteral = Literal["open", "done", "cancelled", "missed"]
MatterDeadlineSourceLiteral = Literal["custom"]
MatterNoticeDirectionLiteral = Literal["received", "sent"]
MatterNoticeDocumentRoleLiteral = Literal["notice", "reply", "supporting"]
MatterNoticeReplyStatusLiteral = Literal[
    "not_required",
    "reply_pending",
    "reply_sent",
    "reply_overdue",
    "reply_due_today",
    "reply_due_in_days",
]
MatterCourtOrderKindLiteral = Literal[
    "daily_order",
    "interim_order",
    "stay_order",
    "final_judgment",
    "other",
]
MatterStayStatusLiteral = Literal[
    "none",
    "granted",
    "continued",
    "modified",
    "vacated",
    "unknown",
]
MatterDocumentTypeLiteral = Literal[
    "complaint_petition",
    "notice",
    "vakalatnama",
    "pleading_reply",
    "affidavit",
    "chief_affidavit",
    "counter_affidavit",
    "evidence",
    "written_submission",
    "interim_application",
    "order_judgment",
    "correspondence",
    "research",
    "billing",
    "outside_counsel_submission",
    "other",
]
MatterLifecycleStageLiteral = Literal[
    "initiation",
    "pleadings",
    "interim_applications",
    "evidence",
    "arguments",
    "orders",
    "post_order",
    "administrative",
    "other",
]
MatterTimelineEventTypeLiteral = Literal[
    "hearing",
    "court_order",
    "document",
    "deadline",
    "task",
    "activity",
    "ip_event",
]
_CLAIM_CURRENCY_PATTERN = re.compile(r"^[A-Z]{3}$")
# Claim amounts are stored in minor units (paise) and read by browsers as
# JavaScript numbers, so the ceiling is the largest exactly representable
# integer (about Rs 90 lakh crore). Larger values are refused as 422 instead of
# overflowing the column or being silently rounded on screen.
MAX_CLAIM_AMOUNT_MINOR = 9_007_199_254_740_991
# The Matters list may filter by several tags at once (any of them).
MAX_MATTER_LIST_TAGS = 20
MATTER_CODE_PATTERN = re.compile(r"^[A-Z0-9](?:[A-Z0-9-]*[A-Z0-9])$")
MATTER_CODE_ERROR = (
    "Matter code may use letters, numbers, and hyphens only. "
    "Spaces, underscores, slashes, and other special characters are not allowed."
)


def normalize_matter_code(value: object) -> str:
    if not isinstance(value, str):
        raise ValueError("Matter code must be text.")
    normalized = value.strip().upper()
    if len(normalized) < 2:
        raise ValueError("Matter code must be at least 2 characters.")
    if len(normalized) > 80:
        raise ValueError("Matter code must be at most 80 characters.")
    if "--" in normalized:
        raise ValueError("Matter code cannot contain consecutive hyphens ('--').")
    if not MATTER_CODE_PATTERN.fullmatch(normalized):
        raise ValueError(MATTER_CODE_ERROR)
    return normalized


_SINGLE_HASH_BEFORE_ALNUM_RE = re.compile(r"#(?=[A-Za-z0-9])")


def _validate_court_forum_number(value: str | None) -> str | None:
    if value is None:
        return None
    cleaned = value.strip()
    if not cleaned:
        return None
    if "##" in cleaned:
        raise ValueError(
            "Court / forum number contains unsupported special characters; use letters, "
            "numbers, spaces, or separators (-, /, ., _, :)."
        )
    if len(cleaned) > 120:
        raise ValueError("Court / forum number must be at most 120 characters.")
    # Permit a single '#' immediately before a room/court number (e.g. 'Court #4 / Bench-A').
    probe = _SINGLE_HASH_BEFORE_ALNUM_RE.sub("", cleaned)
    validate_ip_identifier(
        probe,
        field_label="Court / forum number",
        required=False,
        min_length=1,
        max_length=120,
    )
    return cleaned


def _normalize_claim_currency(value: object) -> str:
    if value is None:
        raise ValueError("claim_currency must not be null")
    if not isinstance(value, str):
        raise ValueError("claim_currency must be a 3-letter currency code")
    normalized = value.strip().upper()
    if not _CLAIM_CURRENCY_PATTERN.fullmatch(normalized):
        raise ValueError("claim_currency must be a 3-letter currency code")
    return normalized


# Typed claim text in major units, with the same rules as the web forms'
# parseClaimAmountInput (apps/web/lib/matter-claim.ts): commas and spaces are
# digit grouping ("12,50,000.50"), at most two decimals, never negative. The
# character classes are JavaScript's: ``\d`` is ASCII only and ``\s`` is the
# ECMAScript whitespace set, which differs from Python's. tests/fixtures/
# matter_claim_amount_parity_cases.json pins both parsers to one table.
_CLAIM_AMOUNT_GROUPING = re.compile(
    r"[\t\n\v\f\r \u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff,]"
)
_CLAIM_AMOUNT_TEXT_PATTERN = re.compile(r"([0-9]+)(?:\.([0-9]{0,2}))?")
CLAIM_AMOUNT_TEXT_ERROR = "Enter digits only, with at most two decimals (for example 2,50,000.50)."
CLAIM_AMOUNT_NEGATIVE_ERROR = "Enter a claim of zero or more."
CLAIM_AMOUNT_TOO_LARGE_ERROR = "That claim is larger than CaseOps can store."


def parse_claim_amount_text(text: str) -> int | None:
    """Major-unit claim text to minor units; blank is ``None`` (no claim)."""

    compact = _CLAIM_AMOUNT_GROUPING.sub("", text)
    if not compact:
        return None
    match = _CLAIM_AMOUNT_TEXT_PATTERN.fullmatch(compact)
    if match is None:
        raise ValueError(
            CLAIM_AMOUNT_NEGATIVE_ERROR if compact.startswith("-") else CLAIM_AMOUNT_TEXT_ERROR
        )
    whole = match.group(1).lstrip("0") or "0"
    # Bound the digits before int(): Python refuses very long digit strings
    # with its own message, and nothing that long can fit anyway.
    if len(whole) + 2 > len(str(MAX_CLAIM_AMOUNT_MINOR)):
        raise ValueError(CLAIM_AMOUNT_TOO_LARGE_ERROR)
    minor = int(whole + (match.group(2) or "").ljust(2, "0"))
    if minor > MAX_CLAIM_AMOUNT_MINOR:
        raise ValueError(CLAIM_AMOUNT_TOO_LARGE_ERROR)
    return minor


# A numeric spreadsheet cell is written out in plain digits only while its
# exponent stays within this many places; beyond it the cell keeps its own
# text, which the parser refuses like any other non-digit input.
_CLAIM_CELL_MAX_PLACES = 64


def _claim_decimal_text(value: Decimal, original: str) -> str:
    if not value.is_finite():
        return original
    sign, digits, raw_exponent = value.as_tuple()
    exponent = int(raw_exponent)
    sign_text = "-" if sign else ""
    if not any(digits):
        return f"{sign_text}0"
    places = list(digits)
    while exponent < 0 and places[-1] == 0:
        places.pop()
        exponent += 1
    if abs(exponent) > _CLAIM_CELL_MAX_PLACES or len(places) > _CLAIM_CELL_MAX_PLACES:
        return original
    text = "".join(str(digit) for digit in places)
    if exponent >= 0:
        return f"{sign_text}{text}{'0' * exponent}"
    text = text.rjust(1 - exponent, "0")
    return f"{sign_text}{text[:exponent]}.{text[exponent:]}"


def claim_amount_cell_text(value: object) -> str:
    """The text a spreadsheet cell gives ``parse_claim_amount_text``.

    Text is passed through untouched: the parser removes only the whitespace
    a browser form ignores, so Python's wider ``str.strip`` must not run
    first. A number is written out exactly in plain digits ("1.5E+3" is
    "1500"); XLSX import reads it from the cell text as a Decimal. Booleans,
    dates, times and error values are not amounts and come back as text the
    parser refuses.
    """

    if value is None:
        return ""
    if isinstance(value, bool):
        return "TRUE" if value else "FALSE"
    if isinstance(value, (datetime, date, time)):
        return value.isoformat()
    if isinstance(value, timedelta):
        return str(value)
    if isinstance(value, int):
        return _claim_decimal_text(Decimal(value), str(value))
    if isinstance(value, float):
        # openpyxl has already read the cell as a float; repr() is the shortest
        # text that round-trips, which is the text Excel wrote.
        return _claim_decimal_text(Decimal(repr(value)), repr(value))
    if isinstance(value, Decimal):
        return _claim_decimal_text(value, str(value))
    return str(value)


def claim_amount_number_text(text: str) -> str:
    """Plain digits for the text of a numeric XLSX cell (``<v>1.5E+3</v>``)."""

    try:
        number = Decimal(text)
    except InvalidOperation:
        return text
    return _claim_decimal_text(number, text)


def _clean_judge_names(value: list[str] | None) -> list[str] | None:
    if value is None:
        return None
    cleaned = [str(name).strip() for name in value if str(name).strip()]
    return cleaned or None


def normalize_matter_status(value: object) -> object:
    if isinstance(value, str) and value.strip().lower() == "closed":
        return "disposed"
    return value


class MatterCreateRequest(BaseModel):
    title: str = Field(min_length=3, max_length=255)
    matter_code: str = Field(
        min_length=2,
        max_length=80,
        json_schema_extra={"pattern": MATTER_CODE_PATTERN.pattern},
    )
    matter_type: str | None = Field(default=None, max_length=120)
    client_name: str | None = Field(default=None, min_length=2, max_length=255)
    # An existing client to link as the Matter's primary client, validated
    # exactly as POST /api/matters/{id}/clients validates it. Its name
    # replaces ``client_name``.
    client_id: str | None = Field(default=None, min_length=1, max_length=36)
    client_code: str | None = Field(default=None, max_length=80)
    client_contact_number: str | None = Field(default=None, max_length=40)
    client_email: EmailStr | None = None
    opposing_party: str | None = Field(default=None, min_length=2, max_length=255)
    opposing_counsel: str | None = Field(default=None, max_length=255)
    case_number: str | None = Field(default=None, max_length=120)
    temporary_e_case_number: str | None = Field(default=None, max_length=120)
    filing_number: str | None = Field(default=None, max_length=120)
    filing_date: date | None = None
    cnr_number: str | None = Field(default=None, max_length=32)
    # New matters are operational by default. Conflict checks remain available
    # as an advisory workflow and are not a prerequisite for creation or later
    # status changes.
    status: MatterStatusInputLiteral = DEFAULT_MATTER_STATUS.value
    practice_area: str = Field(min_length=2, max_length=120)
    forum_level: MatterForumLevelLiteral
    court_id: str | None = Field(default=None, max_length=36)
    court_name: str | None = Field(default=None, min_length=2, max_length=255)
    court_forum_number: str | None = Field(default=None, max_length=120)
    item_number: str | None = Field(default=None, max_length=80)
    forum_catalog_entry_id: str | None = Field(default=None, max_length=120)
    forum_state: str | None = Field(default=None, max_length=120)
    forum_district: str | None = Field(default=None, max_length=120)
    forum_city: str | None = Field(default=None, max_length=120)
    forum_consumer_level: Literal["national", "state", "district"] | None = None
    judge_name: str | None = Field(default=None, min_length=2, max_length=255)
    description: str | None = Field(default=None, max_length=4000)
    next_hearing_on: date | None = None
    next_hearing_manual_lock: bool = False
    claim_amount_minor: int | None = Field(default=None, ge=0, le=MAX_CLAIM_AMOUNT_MINOR)
    claim_currency: str = Field(default="INR", min_length=3, max_length=3)
    claim_amount_notes: str | None = Field(default=None, max_length=2000)
    assignee_membership_id: str | None = Field(default=None, max_length=36)
    responsible_lawyer_membership_id: str | None = Field(default=None, max_length=36)
    team_id: str | None = Field(default=None, max_length=36)
    tag_ids: list[str] = Field(default_factory=list, max_length=50)
    tag_names: list[str] = Field(default_factory=list, max_length=50)

    @field_validator("claim_amount_minor", mode="before")
    @classmethod
    def reject_bool_claim_amount(cls, value: object) -> object:
        if isinstance(value, bool):
            raise ValueError("Claim amount must be a non-negative number.")
        return value

    @field_validator("claim_currency", mode="before")
    @classmethod
    def normalize_claim_currency(cls, value: object) -> str:
        return _normalize_claim_currency(value)

    @field_validator("matter_code", mode="before")
    @classmethod
    def normalize_matter_code(cls, value: object) -> str:
        return normalize_matter_code(value)

    @field_validator("status", mode="before")
    @classmethod
    def normalize_status(cls, value: object) -> object:
        return normalize_matter_status(value)

    @field_validator(
        "case_number",
        "temporary_e_case_number",
        "cnr_number",
        "filing_number",
        "court_forum_number",
        "item_number",
        "matter_type",
        "client_code",
        "client_contact_number",
        "opposing_counsel",
        "client_name",
        "opposing_party",
        "court_name",
        "forum_state",
        "forum_district",
        "forum_city",
        "claim_amount_notes",
        "judge_name",
        "description",
        mode="before",
    )
    @classmethod
    def normalize_identity_fields(cls, value: object) -> object:
        if isinstance(value, str):
            stripped = value.strip()
            return stripped or None
        return value

    @field_validator("title")
    @classmethod
    def validate_title(cls, value: str) -> str:
        result = validate_meaningful_text(
            value, field_label="Matter title", required=True, min_length=3, max_length=255
        )
        assert result is not None
        return result

    @field_validator("practice_area")
    @classmethod
    def validate_practice_area(cls, value: str) -> str:
        result = validate_meaningful_text(
            value, field_label="Practice area", required=True, min_length=2, max_length=120
        )
        assert result is not None
        return result

    @field_validator("matter_type")
    @classmethod
    def validate_matter_type(cls, value: str | None) -> str | None:
        return validate_meaningful_text(
            value, field_label="Matter type", required=False, min_length=2, max_length=120
        )

    @field_validator("client_code")
    @classmethod
    def validate_client_code(cls, value: str | None) -> str | None:
        return validate_ip_identifier(
            value, field_label="Client code", required=False, min_length=2, max_length=60
        )

    @field_validator("client_contact_number")
    @classmethod
    def validate_client_contact_number(cls, value: str | None) -> str | None:
        return validate_phone(value, field_label="Client contact number", required=False)

    @field_validator("client_name")
    @classmethod
    def validate_client_name(cls, value: str | None) -> str | None:
        return validate_person_or_org_name(
            value, field_label="Client name", required=False, min_length=2, max_length=255
        )

    @field_validator("opposing_party")
    @classmethod
    def validate_opposing_party(cls, value: str | None) -> str | None:
        return validate_person_or_org_name(
            value, field_label="Opposing party", required=False, min_length=2, max_length=255
        )

    @field_validator("opposing_counsel")
    @classmethod
    def validate_opposing_counsel(cls, value: str | None) -> str | None:
        return validate_person_or_org_name(
            value, field_label="Opposing counsel", required=False, min_length=2, max_length=255
        )

    @field_validator("court_name")
    @classmethod
    def validate_court_name(cls, value: str | None) -> str | None:
        return validate_meaningful_text(
            value, field_label="Court name", required=False, min_length=2, max_length=255
        )

    @field_validator("court_forum_number")
    @classmethod
    def validate_court_forum_number(cls, value: str | None) -> str | None:
        return _validate_court_forum_number(value)

    @field_validator("forum_state")
    @classmethod
    def validate_forum_state(cls, value: str | None) -> str | None:
        return validate_place_name(
            value, field_label="Forum state", required=False, min_length=2, max_length=120
        )

    @field_validator("forum_district")
    @classmethod
    def validate_forum_district(cls, value: str | None) -> str | None:
        return validate_place_name(
            value, field_label="Forum district", required=False, min_length=2, max_length=120
        )

    @field_validator("forum_city")
    @classmethod
    def validate_forum_city(cls, value: str | None) -> str | None:
        return validate_place_name(
            value, field_label="Forum city", required=False, min_length=2, max_length=120
        )

    @field_validator("judge_name")
    @classmethod
    def validate_judge_name(cls, value: str | None) -> str | None:
        return validate_person_or_org_name(
            value, field_label="Judge / bench", required=False, min_length=2, max_length=255
        )

    @field_validator("claim_amount_notes")
    @classmethod
    def validate_claim_amount_notes(cls, value: str | None) -> str | None:
        return validate_meaningful_text(
            value,
            field_label="Claim amount notes",
            required=False,
            min_length=2,
            max_length=2000,
            allow_multiline=True,
        )

    @field_validator("description")
    @classmethod
    def validate_description(cls, value: str | None) -> str | None:
        return validate_meaningful_text(
            value,
            field_label="Description",
            required=False,
            min_length=2,
            max_length=4000,
            allow_multiline=True,
        )

    @field_validator("next_hearing_on")
    @classmethod
    def validate_next_hearing_on(cls, value: date | None) -> date | None:
        return validate_calendar_date(value, field_label="Next hearing date")

    @field_validator("filing_date")
    @classmethod
    def validate_filing_date(cls, value: date | None) -> date | None:
        return validate_calendar_date(value, field_label="Filing date")

    @field_validator("case_number")
    @classmethod
    def validate_case_num(cls, value: str | None) -> str | None:
        return validate_case_number(value, field_label="Case number")

    @field_validator("temporary_e_case_number")
    @classmethod
    def validate_temp_case_num(cls, value: str | None) -> str | None:
        return validate_case_number(value, field_label="Temporary E-Case number")

    @field_validator("filing_number")
    @classmethod
    def validate_filing_num(cls, value: str | None) -> str | None:
        return validate_case_number(value, field_label="Filing number")

    @field_validator("cnr_number")
    @classmethod
    def validate_cnr(cls, value: str | None) -> str | None:
        return validate_cnr_number(value)

    @field_validator("tag_names")
    @classmethod
    def validate_tag_names(cls, values: list[str]) -> list[str]:
        cleaned: list[str] = []
        for raw in values:
            item = validate_meaningful_text(
                raw, field_label="Tag", required=True, min_length=2, max_length=120
            )
            assert item is not None
            cleaned.append(item)
        return cleaned

    model_config = {
        "json_schema_extra": {
            "examples": [
                {
                    "title": "Bail application — Rahul Verma",
                    "matter_code": "CR-2026-014",
                    "client_name": "Rahul Verma",
                    "opposing_party": "State of NCT of Delhi",
                    "status": "active",
                    "practice_area": "criminal",
                    "forum_level": "high_court",
                    "court_name": "Delhi High Court",
                    "court_forum_number": "Court 7",
                    "description": (
                        "FIR No. 145/2025, P.S. Connaught Place — "
                        "BNS ss.318/319/336/340. Seeking regular bail "
                        "under BNSS s.483."
                    ),
                    "next_hearing_on": "2026-05-02",
                }
            ]
        }
    }


class MatterUpdateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: str | None = Field(default=None, min_length=3, max_length=255)
    matter_code: str | None = Field(
        default=None,
        min_length=2,
        max_length=80,
        json_schema_extra={"pattern": MATTER_CODE_PATTERN.pattern},
    )
    assignee_membership_id: str | None = None
    responsible_lawyer_membership_id: str | None = None
    matter_type: str | None = Field(default=None, max_length=120)
    client_name: str | None = Field(default=None, min_length=2, max_length=255)
    client_code: str | None = Field(default=None, max_length=80)
    client_contact_number: str | None = Field(default=None, max_length=40)
    client_email: EmailStr | None = None
    opposing_party: str | None = Field(default=None, min_length=2, max_length=255)
    opposing_counsel: str | None = Field(default=None, max_length=255)
    case_number: str | None = Field(default=None, max_length=120)
    temporary_e_case_number: str | None = Field(default=None, max_length=120)
    filing_number: str | None = Field(default=None, max_length=120)
    filing_date: date | None = None
    cnr_number: str | None = Field(default=None, max_length=32)
    status: MatterStatusInputLiteral | None = None
    practice_area: str | None = Field(default=None, min_length=2, max_length=120)
    forum_level: MatterForumLevelLiteral | None = None
    court_id: str | None = Field(default=None, max_length=36)
    court_name: str | None = Field(default=None, min_length=2, max_length=255)
    court_forum_number: str | None = Field(default=None, max_length=120)
    item_number: str | None = Field(default=None, max_length=80)
    forum_catalog_entry_id: str | None = Field(default=None, max_length=120)
    forum_state: str | None = Field(default=None, max_length=120)
    forum_district: str | None = Field(default=None, max_length=120)
    forum_city: str | None = Field(default=None, max_length=120)
    forum_consumer_level: Literal["national", "state", "district"] | None = None
    judge_name: str | None = Field(default=None, min_length=2, max_length=255)
    description: str | None = Field(default=None, max_length=4000)
    next_hearing_on: date | None = None
    next_hearing_manual_lock: bool | None = None
    claim_amount_minor: int | None = Field(default=None, ge=0, le=MAX_CLAIM_AMOUNT_MINOR)
    claim_currency: str | None = Field(default=None, min_length=3, max_length=3)
    claim_amount_notes: str | None = Field(default=None, max_length=2000)
    # Optimistic-concurrency token from MatterRecord.updated_at. Empty PATCH
    # bodies remain a harmless no-op; every actual metadata mutation must carry
    # the token returned by the read that the edit was based on.
    # ``is_active`` is deliberately absent: lifecycle state is derived from
    # status and can only be changed through the dedicated lifecycle route.
    expected_updated_at: datetime | None = None
    # Sprint 8c: optional team assignment. Pass null to detach; omit
    # the field to leave unchanged.
    team_id: str | None = None
    # Phase C-3c (MOD-TS-016, 2026-04-25): per-matter cross-counsel
    # visibility flag. When True, every outside-counsel portal user
    # on this matter sees every other OC's submitted work product,
    # invoices, and time entries. Default False — each OC sees only
    # their own.
    oc_cross_visibility_enabled: bool | None = None
    tag_names: list[str] | None = Field(default=None, max_length=50)

    @field_validator("claim_amount_minor", mode="before")
    @classmethod
    def reject_bool_claim_amount(cls, value: object) -> object:
        if isinstance(value, bool):
            raise ValueError("Claim amount must be a non-negative number.")
        return value

    @field_validator("claim_currency", mode="before")
    @classmethod
    def normalize_claim_currency(cls, value: object) -> str:
        return _normalize_claim_currency(value)

    @field_validator("matter_code", mode="before")
    @classmethod
    def normalize_matter_code(cls, value: object) -> object:
        if value is None:
            return None
        return normalize_matter_code(value)

    @field_validator("status", mode="before")
    @classmethod
    def normalize_status(cls, value: object) -> object:
        return normalize_matter_status(value)

    @field_validator(
        "case_number",
        "temporary_e_case_number",
        "cnr_number",
        "filing_number",
        "court_forum_number",
        "item_number",
        "matter_type",
        "client_code",
        "client_contact_number",
        "opposing_counsel",
        "client_name",
        "opposing_party",
        "court_name",
        "forum_state",
        "forum_district",
        "forum_city",
        "claim_amount_notes",
        "judge_name",
        "description",
        mode="before",
    )
    @classmethod
    def normalize_identity_fields(cls, value: object) -> object:
        if isinstance(value, str):
            stripped = value.strip()
            return stripped or None
        return value

    @field_validator("title")
    @classmethod
    def validate_title(cls, value: str | None) -> str | None:
        if value is None:
            return None
        return validate_meaningful_text(
            value, field_label="Matter title", required=True, min_length=3, max_length=255
        )

    @field_validator("practice_area")
    @classmethod
    def validate_practice_area(cls, value: str | None) -> str | None:
        if value is None:
            return None
        return validate_meaningful_text(
            value, field_label="Practice area", required=True, min_length=2, max_length=120
        )

    @field_validator("matter_type")
    @classmethod
    def validate_matter_type(cls, value: str | None) -> str | None:
        return validate_meaningful_text(
            value, field_label="Matter type", required=False, min_length=2, max_length=120
        )

    @field_validator("client_code")
    @classmethod
    def validate_client_code(cls, value: str | None) -> str | None:
        return validate_ip_identifier(
            value, field_label="Client code", required=False, min_length=2, max_length=60
        )

    @field_validator("client_contact_number")
    @classmethod
    def validate_client_contact_number(cls, value: str | None) -> str | None:
        return validate_phone(value, field_label="Client contact number", required=False)

    @field_validator("client_name")
    @classmethod
    def validate_client_name(cls, value: str | None) -> str | None:
        return validate_person_or_org_name(
            value, field_label="Client name", required=False, min_length=2, max_length=255
        )

    @field_validator("opposing_party")
    @classmethod
    def validate_opposing_party(cls, value: str | None) -> str | None:
        return validate_person_or_org_name(
            value, field_label="Opposing party", required=False, min_length=2, max_length=255
        )

    @field_validator("opposing_counsel")
    @classmethod
    def validate_opposing_counsel(cls, value: str | None) -> str | None:
        return validate_person_or_org_name(
            value, field_label="Opposing counsel", required=False, min_length=2, max_length=255
        )

    @field_validator("court_name")
    @classmethod
    def validate_court_name(cls, value: str | None) -> str | None:
        return validate_meaningful_text(
            value, field_label="Court name", required=False, min_length=2, max_length=255
        )

    @field_validator("court_forum_number")
    @classmethod
    def validate_court_forum_number(cls, value: str | None) -> str | None:
        return _validate_court_forum_number(value)

    @field_validator("forum_state")
    @classmethod
    def validate_forum_state(cls, value: str | None) -> str | None:
        return validate_place_name(
            value, field_label="Forum state", required=False, min_length=2, max_length=120
        )

    @field_validator("forum_district")
    @classmethod
    def validate_forum_district(cls, value: str | None) -> str | None:
        return validate_place_name(
            value, field_label="Forum district", required=False, min_length=2, max_length=120
        )

    @field_validator("forum_city")
    @classmethod
    def validate_forum_city(cls, value: str | None) -> str | None:
        return validate_place_name(
            value, field_label="Forum city", required=False, min_length=2, max_length=120
        )

    @field_validator("judge_name")
    @classmethod
    def validate_judge_name(cls, value: str | None) -> str | None:
        return validate_person_or_org_name(
            value, field_label="Judge / bench", required=False, min_length=2, max_length=255
        )

    @field_validator("claim_amount_notes")
    @classmethod
    def validate_claim_amount_notes(cls, value: str | None) -> str | None:
        return validate_meaningful_text(
            value,
            field_label="Claim amount notes",
            required=False,
            min_length=2,
            max_length=2000,
            allow_multiline=True,
        )

    @field_validator("description")
    @classmethod
    def validate_description(cls, value: str | None) -> str | None:
        return validate_meaningful_text(
            value,
            field_label="Description",
            required=False,
            min_length=2,
            max_length=4000,
            allow_multiline=True,
        )

    @field_validator("next_hearing_on")
    @classmethod
    def validate_next_hearing_on(cls, value: date | None) -> date | None:
        return validate_calendar_date(value, field_label="Next hearing date")

    @field_validator("filing_date")
    @classmethod
    def validate_filing_date(cls, value: date | None) -> date | None:
        return validate_calendar_date(value, field_label="Filing date")

    @field_validator("case_number")
    @classmethod
    def validate_case_num(cls, value: str | None) -> str | None:
        return validate_case_number(value, field_label="Case number")

    @field_validator("temporary_e_case_number")
    @classmethod
    def validate_temp_case_num(cls, value: str | None) -> str | None:
        return validate_case_number(value, field_label="Temporary E-Case number")

    @field_validator("filing_number")
    @classmethod
    def validate_filing_num(cls, value: str | None) -> str | None:
        return validate_case_number(value, field_label="Filing number")

    @field_validator("cnr_number")
    @classmethod
    def validate_cnr(cls, value: str | None) -> str | None:
        return validate_cnr_number(value)

    @field_validator("tag_names")
    @classmethod
    def validate_tag_names(cls, values: list[str] | None) -> list[str] | None:
        if values is None:
            return None
        cleaned: list[str] = []
        for raw in values:
            item = validate_meaningful_text(
                raw, field_label="Tag", required=True, min_length=2, max_length=120
            )
            assert item is not None
            cleaned.append(item)
        return cleaned

    @field_validator("expected_updated_at")
    @classmethod
    def require_timezone_for_expected_updated_at(cls, value: datetime | None) -> datetime | None:
        if value is not None and value.tzinfo is None:
            # SQLite-backed deployments/tests serialize DateTime(timezone=True)
            # values without an offset. Treat the API's own naive timestamp as
            # UTC so a read token can always be round-tripped safely.
            return value.replace(tzinfo=UTC)
        return value

    @model_validator(mode="after")
    def require_concurrency_token_for_mutation(self) -> MatterUpdateRequest:
        mutation_fields = self.model_fields_set - {"expected_updated_at"}
        if mutation_fields and self.expected_updated_at is None:
            raise ValueError("expected_updated_at is required for every matter update")
        return self


class MatterLifecycleStatusRequest(BaseModel):
    """Explicit terminal lifecycle transition with compare-and-swap guards."""

    model_config = ConfigDict(extra="forbid")

    to_status: MatterStatusInputLiteral
    expected_from_status: MatterStatusInputLiteral
    expected_updated_at: datetime
    reason: str = Field(min_length=10, max_length=2000)

    @field_validator("to_status", "expected_from_status", mode="before")
    @classmethod
    def normalize_statuses(cls, value: object) -> object:
        return normalize_matter_status(value)

    @field_validator("expected_updated_at")
    @classmethod
    def require_timezone(cls, value: datetime) -> datetime:
        if value.tzinfo is None:
            return value.replace(tzinfo=UTC)
        return value

    @field_validator("reason")
    @classmethod
    def require_nontrivial_reason(cls, value: str) -> str:
        normalized = " ".join(value.split())
        if len(normalized) < 10 or len(re.findall(r"\w+", normalized)) < 2:
            raise ValueError("reason must contain at least two words and 10 characters")
        return normalized


class MatterRecord(BaseModel):
    model_config = ConfigDict(
        from_attributes=True,
        json_schema_extra={
            "examples": [
                {
                    "id": "018f0abc-1234-5678-9abc-def012345678",
                    "company_id": "018f0000-0000-0000-0000-000000000001",
                    "assignee_membership_id": None,
                    "title": "Bail application — Rahul Verma",
                    "matter_code": "CR-2026-014",
                    "client_name": "Rahul Verma",
                    "opposing_party": "State of NCT of Delhi",
                    "status": "intake",
                    "practice_area": "criminal",
                    "forum_level": "high_court",
                    "court_name": "Delhi High Court",
                    "court_forum_number": "Court 7",
                    "judge_name": None,
                    "description": (
                        "FIR No. 145/2025, P.S. Connaught Place — "
                        "BNS ss.318/319/336/340. Seeking regular bail "
                        "under BNSS s.483."
                    ),
                    "next_hearing_on": "2026-05-02",
                    "is_active": True,
                    "created_at": "2026-04-18T05:00:00Z",
                    "updated_at": "2026-04-18T05:00:00Z",
                }
            ]
        },
    )

    id: str
    company_id: str
    assignee_membership_id: str | None
    responsible_lawyer_membership_id: str | None = None
    title: str
    matter_code: str
    matter_type: str | None = None
    client_name: str | None
    client_code: str | None = None
    client_contact_number: str | None = None
    client_email: str | None = None
    opposing_party: str | None
    opposing_counsel: str | None = None
    status: MatterStatusLiteral
    practice_area: str
    forum_level: MatterForumLevelLiteral
    court_id: str | None = None
    court_name: str | None
    # Official website of the matter's court, resolved from its catalogue
    # identity on the server; null renders the court as plain text.
    court_website_url: str | None = None
    court_forum_number: str | None = None
    item_number: str | None = None
    forum_catalog_entry_id: str | None = None
    forum_state: str | None = None
    forum_district: str | None = None
    forum_city: str | None = None
    forum_consumer_level: str | None = None
    judge_name: str | None
    case_number: str | None = None
    temporary_e_case_number: str | None = None
    filing_number: str | None = None
    filing_date: date | None = None
    cnr_number: str | None = None
    description: str | None
    next_hearing_on: date | None
    next_hearing_source: str = "unknown"
    next_hearing_source_ref_type: str | None = None
    next_hearing_source_ref_id: str | None = None
    next_hearing_updated_by_membership_id: str | None = None
    next_hearing_updated_at: datetime | None = None
    next_hearing_manual_lock: bool = False
    billing_profile_id: str | None = None
    claim_amount_minor: int | None = None
    claim_currency: str = "INR"
    claim_amount_notes: str | None = None
    tags: list[MatterTagRecord] = Field(default_factory=list)
    # LW-S1 keeps a stable list column for the LW-S2 stay/order work
    # without inventing stay state before the order model lands.
    has_stay: bool = False
    has_interim_order: bool = False
    is_active: bool
    lifecycle_version: int = 0
    team_id: str | None = None
    # Phase C-3c (MOD-TS-016, 2026-04-25). See MatterUpdateRequest for
    # semantics. Read-side default mirrors the DB default (False).
    oc_cross_visibility_enabled: bool = False
    # BUG-019 (Policy A2): automatic conflict hold projection on create/update/read.
    conflict_status: Literal["clear", "on_hold", "conflicted", "waived"] | None = None
    conflict_check: ConflictCheckRecord | None = None
    created_at: datetime
    updated_at: datetime


class MatterListResponse(BaseModel):
    company_id: str
    matters: list[MatterRecord]
    # Opaque cursor to fetch the next page. Null when there is no next
    # page. Clients pass it back unchanged in `cursor=` on subsequent
    # calls. Keeping it opaque means we can change the encoding later
    # without breaking clients.
    next_cursor: str | None = None
    # Every Matter that matches the same filters and access rules, across
    # all pages. Present only when the caller asks with include_total=true,
    # so a paged list can say "51-100 of 342" instead of presenting the
    # loaded rows as the whole portfolio.
    total_count: int | None = None


class MatterDashboardSummaryResponse(BaseModel):
    company_id: str
    total_visible_count: int
    active_matters_count: int
    intake_matters_count: int
    hearings_next_7_days_count: int
    upcoming_hearings_total_count: int
    upcoming_hearings: list[MatterRecord]
    upcoming_hearings_limit: int
    recent_matters: list[MatterRecord]
    recent_matters_limit: int


class MatterCountBucket(BaseModel):
    # None is a Matter with no value for the grouped field.
    key: str | None
    count: int


class MatterPortfolioHealthResponse(BaseModel):
    """Roll-up of every Matter the reader can see, counted on the server."""

    company_id: str
    total_visible_count: int
    active_matters_count: int
    intake_matters_count: int
    hearings_next_7_days_count: int
    status_counts: list[MatterCountBucket]
    forum_level_counts: list[MatterCountBucket]
    practice_area_counts: list[MatterCountBucket]
    idle_after_days: int
    idle_active_count: int
    # The longest-idle active Matters first, at most `idle_active_limit`.
    idle_active_matters: list[MatterRecord]
    idle_active_limit: int


class MatterHearingPortfolioResponse(BaseModel):
    company_id: str
    matters: list[MatterRecord]
    total_count: int | None = None
    limit: int
    truncated: bool
    next_cursor: str | None = None
    # The tenant's calendar day the read used; clients bucket by this day,
    # never by their own clock.
    today: date | None = None


class MatterHearingFollowUpResponse(BaseModel):
    company_id: str
    overdue_matters: list[MatterRecord]
    missing_date_matters: list[MatterRecord]
    overdue_count: int | None = None
    missing_date_count: int | None = None
    limit: int
    # Rows skipped in each returned queue; page with ``cursor`` or ``offset`` + ``limit``.
    offset: int = 0
    # True when a returned queue has rows after this page.
    truncated: bool
    next_cursor: str | None = None
    # The tenant's calendar day that decides "past listing date".
    today: date | None = None


class MatterNextHearingHistoryRecord(BaseModel):
    id: str
    company_id: str
    matter_id: str
    old_date: date | None
    new_date: date | None
    source: str
    source_ref_type: str | None
    source_ref_id: str | None
    changed_by_membership_id: str | None
    change_reason: str | None
    manual_lock: bool
    created_at: datetime


class MatterNextHearingSuggestionRecord(BaseModel):
    id: str
    company_id: str
    matter_id: str
    suggested_date: date
    existing_date: date | None
    source: str
    source_ref_type: str | None
    source_ref_id: str | None
    confidence_label: str
    reason: str | None
    status: str
    decided_by_membership_id: str | None
    decided_at: datetime | None
    created_at: datetime


class MatterNextHearingHistoryResponse(BaseModel):
    history: list[MatterNextHearingHistoryRecord]
    suggestions: list[MatterNextHearingSuggestionRecord]


class MatterNextHearingSuggestionActionRequest(BaseModel):
    action: Literal["accept", "reject"]


class MatterListFilters(BaseModel):
    # One Matter by id, through the same tenant and ethical-wall filter as the
    # list: a Matter the reader may not see is simply absent (no 404 and no
    # access-denied audit row), so a screen can name a referenced Matter
    # without recording a probe each time it renders.
    id: str | None = Field(default=None, min_length=1, max_length=36)
    q: str | None = Field(default=None, max_length=255)
    client_name: str | None = Field(default=None, max_length=255)
    opposing_party: str | None = Field(default=None, max_length=255)
    forum_level: MatterForumLevelLiteral | None = None
    court_id: str | None = Field(default=None, max_length=36)
    status: MatterStatusInputLiteral | None = None
    exclude_status: MatterStatusInputLiteral | None = None
    created_from: date | None = None
    created_to: date | None = None
    next_hearing_from: date | None = None
    next_hearing_to: date | None = None
    tag: str | None = Field(default=None, max_length=120)
    # Comma-separated tag slugs or ids; a Matter matches when it carries any
    # of them. Tag slugs never contain commas (see services.matter_tags).
    tags: str | None = Field(default=None, max_length=2600)
    has_stay: bool | None = None
    min_claim_amount_minor: int | None = Field(default=None, ge=0, le=MAX_CLAIM_AMOUNT_MINOR)
    max_claim_amount_minor: int | None = Field(default=None, ge=0, le=MAX_CLAIM_AMOUNT_MINOR)
    # BUG-073: filter matters whose updated_at is older than `idle_days` days.
    idle_days: int | None = Field(default=None, ge=1, le=3650)

    @field_validator("status", "exclude_status", mode="before")
    @classmethod
    def normalize_status(cls, value: object) -> object:
        return normalize_matter_status(value)


class MatterResponsibleLawyerCandidatesResponse(BaseModel):
    """Members the Matter save accepts as responsible lawyer right now."""

    matter_id: str
    membership_ids: list[str]


class MatterWorkspaceMembership(BaseModel):
    membership_id: str
    user_id: str
    full_name: str
    email: str
    role: str
    is_active: bool


def _blank_str_to_none(value: object) -> object:
    if isinstance(value, str):
        stripped = value.strip()
        return stripped or None
    return value


def _strip_str(value: object) -> object:
    if isinstance(value, str):
        return value.strip()
    return value


class MatterNoteCreateRequest(BaseModel):
    body: str = Field(min_length=2, max_length=4000)
    expected_lifecycle_version: int | None = Field(default=None, ge=0, strict=True)

    @field_validator("body", mode="before")
    @classmethod
    def _strip_body(cls, value: object) -> object:
        return _strip_str(value)

    @field_validator("body")
    @classmethod
    def _validate_body(cls, value: str) -> str:
        result = validate_meaningful_text(
            value,
            field_label="Note",
            required=True,
            min_length=2,
            max_length=4000,
            allow_multiline=True,
        )
        assert result is not None
        return result


class MatterNoteRecord(BaseModel):
    id: str
    matter_id: str
    author_membership_id: str
    author_name: str
    author_role: str
    body: str
    created_at: datetime


class MatterTaskCreateRequest(BaseModel):
    expected_lifecycle_version: int | None = Field(default=None, ge=0, strict=True)
    title: str = Field(min_length=2, max_length=255)
    description: str | None = Field(default=None, max_length=4000)
    owner_membership_id: str | None = None
    due_on: date | None = None
    status: MatterTaskWriteStatusLiteral = "todo"
    priority: MatterTaskPriorityLiteral = "medium"

    @field_validator("title", mode="before")
    @classmethod
    def _strip_title(cls, value: object) -> object:
        return _strip_str(value)

    @field_validator("description", mode="before")
    @classmethod
    def _coerce_description(cls, value: object) -> object:
        return _blank_str_to_none(value)

    @field_validator("title")
    @classmethod
    def _validate_title(cls, value: str) -> str:
        result = validate_meaningful_text(
            value, field_label="Task title", required=True, min_length=2, max_length=255
        )
        assert result is not None
        return result

    @field_validator("description")
    @classmethod
    def _validate_description(cls, value: str | None) -> str | None:
        return validate_meaningful_text(
            value,
            field_label="Task description",
            required=False,
            min_length=2,
            max_length=4000,
            allow_multiline=True,
        )

    # Note: MatterTask.due_on intentionally admits the full ISO calendar-date range
    # (0001-01-01..9999-12-31) with no year horizon; Pydantic `date` validates calendar validity.


class MatterTaskUpdateRequest(BaseModel):
    expected_lifecycle_version: int | None = Field(default=None, ge=0, strict=True)
    expected_updated_at: datetime | None = None
    title: str | None = Field(default=None, min_length=2, max_length=255)
    description: str | None = Field(default=None, max_length=4000)
    owner_membership_id: str | None = None
    due_on: date | None = None
    status: MatterTaskWriteStatusLiteral | None = None
    priority: MatterTaskPriorityLiteral | None = None

    @field_validator("title", mode="before")
    @classmethod
    def _strip_title(cls, value: object) -> object:
        return _strip_str(value)

    @field_validator("description", mode="before")
    @classmethod
    def _coerce_description(cls, value: object) -> object:
        return _blank_str_to_none(value)

    @field_validator("title")
    @classmethod
    def _validate_title(cls, value: str | None) -> str | None:
        if value is None:
            return None
        return validate_meaningful_text(
            value, field_label="Task title", required=True, min_length=2, max_length=255
        )

    @field_validator("description")
    @classmethod
    def _validate_description(cls, value: str | None) -> str | None:
        return validate_meaningful_text(
            value,
            field_label="Task description",
            required=False,
            min_length=2,
            max_length=4000,
            allow_multiline=True,
        )

    @field_validator("expected_updated_at", mode="before")
    @classmethod
    def require_datetime_token(cls, value: object) -> object:
        if value is not None and not isinstance(value, (str, datetime)):
            raise ValueError("expected_updated_at must be an offset-aware datetime")
        return value

    @field_validator("expected_updated_at")
    @classmethod
    def require_offset_for_task_version(cls, value: datetime | None) -> datetime | None:
        if value is not None:
            if value.tzinfo is None or value.utcoffset() is None:
                raise ValueError("expected_updated_at must include a UTC offset")
            return value.astimezone(UTC)
        return value


class MatterTaskRecord(BaseModel):
    immutable_lifecycle_history: bool = False
    id: str
    matter_id: str
    created_by_membership_id: str | None
    created_by_name: str | None
    owner_membership_id: str | None
    owner_name: str | None
    title: str
    description: str | None
    due_on: date | None
    status: MatterTaskStatusLiteral
    priority: MatterTaskPriorityLiteral
    source_type: MatterTaskSourceTypeLiteral = "user"
    source_ref_id: str | None = None
    source_label: str | None = None
    completed_at: datetime | None
    cancelled_by_matter_disposal: bool = False
    created_at: datetime
    updated_at: datetime


class MatterTaskListResponse(BaseModel):
    matter_id: str
    tasks: list[MatterTaskRecord]


class MatterDeadlineCreateRequest(BaseModel):
    source: MatterDeadlineSourceLiteral = "custom"
    kind: str = Field(default="manual", min_length=1, max_length=64)
    title: str = Field(min_length=2, max_length=255)
    notes: str | None = Field(default=None, max_length=4000)
    due_on: date
    assignee_membership_id: str | None = None

    @field_validator("title", mode="before")
    @classmethod
    def _strip_title(cls, value: object) -> object:
        return _strip_str(value)

    @field_validator("notes", mode="before")
    @classmethod
    def _coerce_notes(cls, value: object) -> object:
        return _blank_str_to_none(value)

    @field_validator("title")
    @classmethod
    def _validate_title(cls, value: str) -> str:
        result = validate_meaningful_text(
            value, field_label="Deadline title", required=True, min_length=2, max_length=255
        )
        assert result is not None
        return result

    @field_validator("notes")
    @classmethod
    def _validate_notes(cls, value: str | None) -> str | None:
        return validate_meaningful_text(
            value,
            field_label="Deadline notes",
            required=False,
            min_length=2,
            max_length=4000,
            allow_multiline=True,
        )

    @field_validator("due_on")
    @classmethod
    def _validate_due_on(cls, value: date) -> date:
        result = validate_calendar_date(value, field_label="Due date")
        assert result is not None
        return result


class MatterDeadlineUpdateRequest(BaseModel):
    title: str | None = Field(default=None, min_length=2, max_length=255)
    notes: str | None = Field(default=None, max_length=4000)
    due_on: date | None = None
    status: MatterDeadlineStatusLiteral | None = None
    assignee_membership_id: str | None = None

    @field_validator("title", mode="before")
    @classmethod
    def _strip_title(cls, value: object) -> object:
        return _strip_str(value)

    @field_validator("notes", mode="before")
    @classmethod
    def _coerce_notes(cls, value: object) -> object:
        return _blank_str_to_none(value)

    @field_validator("title")
    @classmethod
    def _validate_title(cls, value: str | None) -> str | None:
        if value is None:
            return None
        return validate_meaningful_text(
            value, field_label="Deadline title", required=True, min_length=2, max_length=255
        )

    @field_validator("notes")
    @classmethod
    def _validate_notes(cls, value: str | None) -> str | None:
        return validate_meaningful_text(
            value,
            field_label="Deadline notes",
            required=False,
            min_length=2,
            max_length=4000,
            allow_multiline=True,
        )

    @field_validator("due_on")
    @classmethod
    def _validate_due_on(cls, value: date | None) -> date | None:
        return validate_calendar_date(value, field_label="Due date")


class MatterDeadlineRecord(BaseModel):
    id: str
    matter_id: str
    source: str
    kind: str
    title: str
    notes: str | None
    due_on: date
    status: MatterDeadlineStatusLiteral
    assignee_membership_id: str | None
    source_ref_type: str | None
    source_ref_id: str | None
    created_by_membership_id: str | None
    completed_at: datetime | None
    cancelled_by_matter_disposal: bool = False
    created_at: datetime
    updated_at: datetime


class MatterDeadlineListResponse(BaseModel):
    matter_id: str
    deadlines: list[MatterDeadlineRecord]


class MatterHearingCreateRequest(BaseModel):
    expected_lifecycle_version: int | None = Field(default=None, ge=0, strict=True)
    hearing_on: date
    forum_name: str = Field(min_length=2, max_length=255)
    judge_name: str | None = Field(default=None, min_length=2, max_length=255)
    purpose: str = Field(min_length=2, max_length=255)
    status: Literal["scheduled", "completed", "adjourned", "cancelled"] = "scheduled"
    outcome_note: str | None = Field(default=None, max_length=4000)
    hearing_mode: Literal["physical", "virtual", "hybrid", "unknown"] = "unknown"
    location_text: str | None = Field(default=None, max_length=500)
    meeting_url: str | None = Field(default=None, max_length=2048)
    court_number: str | None = Field(default=None, max_length=120)
    item_number: str | None = Field(default=None, max_length=80)
    cause_list_notes: str | None = Field(default=None, max_length=4000)
    time_status: Literal["exact", "session", "time_not_published"] = "time_not_published"
    hearing_time: time | None = None
    session_label: str | None = Field(default=None, max_length=80)
    timezone: str = Field(default="Asia/Kolkata", min_length=3, max_length=64)
    reminder_recipient_membership_ids: list[str] = Field(default_factory=list, max_length=50)
    reminder_channels: list[Literal["in_app", "email", "sms", "whatsapp"]] = Field(
        default_factory=lambda: ["in_app", "email"], max_length=4
    )
    reminder_offsets_hours: list[int] | None = Field(default=None, max_length=20)
    escalation_membership_id: str | None = None
    notification_critical: bool = True

    @field_validator("forum_name", "purpose", mode="before")
    @classmethod
    def _strip_required_fields(cls, value: object) -> object:
        return _strip_str(value)

    @field_validator(
        "judge_name",
        "outcome_note",
        "location_text",
        "meeting_url",
        "court_number",
        "item_number",
        "cause_list_notes",
        mode="before",
    )
    @classmethod
    def _coerce_optional_text(cls, value: object) -> object:
        return _blank_str_to_none(value)

    @field_validator("meeting_url")
    @classmethod
    def _validate_meeting_url(cls, value: str | None) -> str | None:
        return validate_vc_meeting_url(value)

    @field_validator("hearing_on")
    @classmethod
    def _validate_hearing_on(cls, value: date) -> date:
        result = validate_calendar_date(value, field_label="Hearing date")
        assert result is not None
        return result

    @field_validator("forum_name")
    @classmethod
    def _validate_forum_name(cls, value: str) -> str:
        result = validate_meaningful_text(
            value, field_label="Forum name", required=True, min_length=2, max_length=255
        )
        assert result is not None
        return result

    @field_validator("judge_name")
    @classmethod
    def _validate_judge_name(cls, value: str | None) -> str | None:
        return validate_person_or_org_name(
            value, field_label="Judge / bench", required=False, min_length=2, max_length=255
        )

    @field_validator("purpose")
    @classmethod
    def _validate_purpose(cls, value: str) -> str:
        result = validate_meaningful_text(
            value, field_label="Purpose", required=True, min_length=2, max_length=255
        )
        assert result is not None
        return result

    @field_validator("outcome_note")
    @classmethod
    def _validate_outcome_note(cls, value: str | None) -> str | None:
        return validate_meaningful_text(
            value,
            field_label="Outcome note",
            required=False,
            min_length=2,
            max_length=4000,
            allow_multiline=True,
        )

    @field_validator("session_label")
    @classmethod
    def _validate_session_label(cls, value: str | None) -> str | None:
        if value is None or not value.strip():
            return value
        return validate_meaningful_text(
            value, field_label="Session label", required=True, min_length=2, max_length=80
        )

    @model_validator(mode="after")
    def validate_time_and_notification_plan(self) -> MatterHearingCreateRequest:
        if self.hearing_mode == "physical" and self.meeting_url is not None:
            raise ValueError("Physical hearings cannot include a video-conferencing link.")
        if self.meeting_url is not None and self.hearing_mode == "unknown":
            self.hearing_mode = "virtual"
        if self.time_status == "exact" and self.hearing_time is None:
            raise ValueError("hearing_time is required when time_status is exact")
        if self.time_status != "exact" and self.hearing_time is not None:
            raise ValueError("hearing_time is only allowed when time_status is exact")
        if self.time_status == "session" and not (self.session_label or "").strip():
            raise ValueError("session_label is required when time_status is session")
        if self.time_status != "session" and self.session_label is not None:
            raise ValueError("session_label is only allowed when time_status is session")
        if len(set(self.reminder_channels)) != len(self.reminder_channels):
            raise ValueError("reminder_channels cannot contain duplicates")
        if self.notification_critical and "in_app" not in self.reminder_channels:
            raise ValueError("Critical hearing reminders must include in_app")
        if self.reminder_offsets_hours is not None and (
            not self.reminder_offsets_hours
            or any(offset <= 0 or offset > 24 * 365 for offset in self.reminder_offsets_hours)
        ):
            raise ValueError("reminder_offsets_hours must contain positive bounded offsets")
        return self


class MatterHearingUpdateRequest(BaseModel):
    expected_lifecycle_version: int | None = Field(default=None, ge=0, strict=True)
    expected_record_version: str | None = Field(default=None, pattern=r"^mhv1:[0-9a-f]{64}$")
    status: Literal["scheduled", "completed", "adjourned", "cancelled"] | None = None
    outcome_note: str | None = Field(default=None, max_length=4000)
    hearing_on: date | None = None
    hearing_mode: Literal["physical", "virtual", "hybrid", "unknown"] | None = None
    location_text: str | None = Field(default=None, max_length=500)
    meeting_url: str | None = Field(default=None, max_length=2048)
    court_number: str | None = Field(default=None, max_length=120)
    item_number: str | None = Field(default=None, max_length=80)
    cause_list_notes: str | None = Field(default=None, max_length=4000)
    # When set, the caller is explicitly asking the server to schedule
    # the default follow-up task generated on completion. Defaults to
    # True so a vanilla `status: completed` always produces a task —
    # surprising the lawyer with a missing task is worse than a
    # surprising extra one.
    create_follow_up: bool | None = None
    time_status: Literal["exact", "session", "time_not_published"] | None = None
    hearing_time: time | None = None
    session_label: str | None = Field(default=None, max_length=80)
    timezone: str | None = Field(default=None, min_length=3, max_length=64)
    responsible_membership_id: str | None = Field(default=None, min_length=1, max_length=36)

    @field_validator(
        "outcome_note",
        "location_text",
        "meeting_url",
        "court_number",
        "item_number",
        "cause_list_notes",
        mode="before",
    )
    @classmethod
    def _coerce_outcome_note(cls, value: object) -> object:
        return _blank_str_to_none(value)

    @field_validator("meeting_url")
    @classmethod
    def _validate_meeting_url(cls, value: str | None) -> str | None:
        return validate_vc_meeting_url(value)

    @field_validator("hearing_on")
    @classmethod
    def _validate_hearing_on(cls, value: date | None) -> date | None:
        return validate_calendar_date(value, field_label="Hearing date")

    @field_validator("outcome_note")
    @classmethod
    def _validate_outcome_note(cls, value: str | None) -> str | None:
        return validate_meaningful_text(
            value,
            field_label="Outcome note",
            required=False,
            min_length=2,
            max_length=4000,
            allow_multiline=True,
        )

    @field_validator("session_label")
    @classmethod
    def _validate_session_label(cls, value: str | None) -> str | None:
        if value is None or not value.strip():
            return value
        return validate_meaningful_text(
            value, field_label="Session label", required=True, min_length=2, max_length=80
        )

    @model_validator(mode="after")
    def _validate_mode_meeting_url(self) -> MatterHearingUpdateRequest:
        if self.hearing_mode == "physical" and self.meeting_url is not None:
            raise ValueError("Physical hearings cannot include a video-conferencing link.")
        return self


class MatterHearingRecord(BaseModel):
    immutable_lifecycle_history: bool = False
    # A keyed content-state fingerprint, not a monotonic history counter.
    # Default preserves older in-process DTO fixtures; authoritative reads populate it.
    record_version: str | None = Field(default=None, pattern=r"^mhv1:[0-9a-f]{64}$")
    id: str
    matter_id: str
    hearing_on: date
    time_status: Literal["exact", "session", "time_not_published"]
    hearing_time: time | None
    session_label: str | None
    timezone: str
    reminder_policy: dict | None
    hearing_mode: str | None = None
    location_text: str | None = None
    meeting_url: str | None = None
    forum_name: str
    court_number: str | None = None
    item_number: str | None = None
    judge_name: str | None
    purpose: str
    status: Literal["scheduled", "completed", "adjourned", "cancelled"]
    outcome_note: str | None
    cause_list_notes: str | None = None
    cancelled_by_matter_disposal: bool = False
    created_at: datetime


class MatterActivityRecord(BaseModel):
    id: str
    matter_id: str
    actor_membership_id: str | None
    actor_name: str | None
    event_type: str
    title: str
    detail: str | None
    created_at: datetime


class MatterCauseListSyncItem(BaseModel):
    listing_date: date
    forum_name: str = Field(min_length=2, max_length=255)
    bench_name: str | None = Field(default=None, min_length=2, max_length=255)
    courtroom: str | None = Field(default=None, min_length=1, max_length=120)
    item_number: str | None = Field(default=None, min_length=1, max_length=64)
    stage: str | None = Field(default=None, min_length=2, max_length=255)
    notes: str | None = Field(default=None, max_length=4000)
    source_reference: str | None = Field(default=None, max_length=500)


class MatterCourtOrderSyncItem(BaseModel):
    order_date: date
    title: str = Field(min_length=2, max_length=255)
    summary: str = Field(min_length=2, max_length=6000)
    order_text: str | None = Field(default=None, max_length=12000)
    source_reference: str | None = Field(default=None, max_length=500)
    bench_name: str | None = Field(default=None, min_length=2, max_length=255)
    judge_names: list[str] | None = Field(default=None, max_length=12)
    order_attachment_id: str | None = Field(default=None, max_length=36)
    order_kind: MatterCourtOrderKindLiteral = "daily_order"
    is_interim_order: bool = False
    stay_status: MatterStayStatusLiteral = "none"
    stay_effective_until: date | None = None

    @field_validator("judge_names", mode="before")
    @classmethod
    def clean_judge_names(cls, value: object) -> list[str] | None:
        if value is None:
            return None
        if not isinstance(value, list):
            raise ValueError("judge_names must be a list of names")
        return _clean_judge_names(value)


class MatterCourtSyncImportRequest(BaseModel):
    source: str = Field(min_length=2, max_length=120)
    summary: str | None = Field(default=None, max_length=4000)
    cause_list_entries: list[MatterCauseListSyncItem] = Field(default_factory=list, max_length=10)
    orders: list[MatterCourtOrderSyncItem] = Field(default_factory=list, max_length=10)


class ResolvedBenchMember(BaseModel):
    """Slice B (MOD-TS-001-C, 2026-04-25). One member of a resolved
    bench — surfaces on /app/matters/{id}/hearings as a clickable
    link to the judge profile. judge_id is the canonical Judge.id;
    matched_alias preserves the original spelling for display."""

    judge_id: str
    matched_alias: str
    confidence: str  # 'exact' | 'initial_surname'


class MatterCauseListEntryRecord(BaseModel):
    id: str
    matter_id: str
    sync_run_id: str | None
    listing_date: date
    forum_name: str
    bench_name: str | None
    courtroom: str | None
    item_number: str | None
    stage: str | None
    notes: str | None
    source: str
    source_reference: str | None
    synced_at: datetime
    created_at: datetime
    # Slice B (MOD-TS-001-C, 2026-04-25). Bench resolved into
    # canonical Judge FK rows by services.bench_resolver. NULL when
    # the resolver hasn't processed this row yet; [] when processed
    # but no judge cleared the high-quality confidence floor; populated
    # when at least one judge resolved.
    resolved_bench: list[ResolvedBenchMember] | None = None


class MatterCourtOrderRecord(BaseModel):
    id: str
    matter_id: str
    sync_run_id: str | None
    order_date: date
    title: str
    summary: str
    order_text: str | None
    source: str
    source_reference: str | None
    bench_name: str | None = None
    judge_names: list[str] | None = None
    order_attachment_id: str | None = None
    # The order's source document was deleted (US-075): show it as removed.
    order_attachment_removed: bool = False
    order_kind: MatterCourtOrderKindLiteral | None = None
    is_interim_order: bool = False
    stay_status: MatterStayStatusLiteral | None = None
    stay_effective_until: date | None = None
    synced_at: datetime
    created_at: datetime


class MatterCourtOrderUpdateRequest(BaseModel):
    bench_name: str | None = Field(default=None, min_length=2, max_length=255)
    judge_names: list[str] | None = Field(default=None, max_length=12)
    order_attachment_id: str | None = Field(default=None, max_length=36)
    order_kind: MatterCourtOrderKindLiteral | None = None
    is_interim_order: bool | None = None
    stay_status: MatterStayStatusLiteral | None = None
    stay_effective_until: date | None = None

    @field_validator("bench_name", mode="before")
    @classmethod
    def _coerce_bench_name(cls, value: object) -> object:
        return _blank_str_to_none(value)

    @field_validator("bench_name")
    @classmethod
    def _validate_bench_name(cls, value: str | None) -> str | None:
        return validate_person_or_org_name(
            value, field_label="Bench", required=False, min_length=2, max_length=255
        )

    @field_validator("judge_names", mode="before")
    @classmethod
    def clean_judge_names(cls, value: object) -> list[str] | None:
        if value is None:
            return None
        if not isinstance(value, list):
            raise ValueError("judge_names must be a list of names")
        return _clean_judge_names(value)

    @field_validator("judge_names")
    @classmethod
    def _validate_judge_names(cls, value: list[str] | None) -> list[str] | None:
        if value is None:
            return None
        validated: list[str] = []
        for item in value:
            cleaned = validate_person_or_org_name(
                item, field_label="Judge name", required=True, min_length=2, max_length=255
            )
            assert cleaned is not None
            validated.append(cleaned)
        return validated

    @field_validator("stay_effective_until")
    @classmethod
    def _validate_stay_effective_until(cls, value: date | None) -> date | None:
        return validate_calendar_date(value, field_label="Stay effective until")


# BUG-032 (Hari 2026-05-09) — manual court-order create. The hearings
# page Orders-on-file card needs an explicit Add-order affordance;
# court-sync is the only path that creates ``MatterCourtOrder`` rows
# today, so an order produced by a hand-uploaded PDF or a scanned
# remarks summary cannot exist without first running a sync.
#
# Required fields mirror the backing model's NOT NULL columns
# (``order_date``, ``title``, ``summary``, ``source``); the optional
# fields mirror ``MatterCourtOrderUpdateRequest`` so the create + edit
# surfaces stay aligned. ``source`` defaults to ``"manual_upload"``;
# the frontend may set ``"manual_remarks"`` for orders entered without
# a PDF.
class MatterCourtOrderCreateRequest(BaseModel):
    order_date: date
    title: str = Field(min_length=2, max_length=255)
    summary: str = Field(min_length=2, max_length=4000)
    source: str = Field(default="manual_upload", min_length=2, max_length=120)
    source_reference: str | None = Field(default=None, max_length=500)
    order_text: str | None = Field(default=None, max_length=20000)
    bench_name: str | None = Field(default=None, min_length=2, max_length=255)
    judge_names: list[str] | None = Field(default=None, max_length=12)
    # An attachment uploaded ahead of this call (the dialog uploads
    # the file via the existing ``POST /attachments`` route first,
    # then passes the returned ID here). Validated against the same
    # matter to prevent cross-tenant linkability.
    order_attachment_id: str | None = Field(default=None, max_length=36)
    order_kind: MatterCourtOrderKindLiteral | None = None
    is_interim_order: bool | None = None
    stay_status: MatterStayStatusLiteral | None = None
    stay_effective_until: date | None = None

    @field_validator("title", "summary", mode="before")
    @classmethod
    def _strip_strings(cls, value: object) -> object:
        return _strip_str(value)

    @field_validator("bench_name", "order_text", mode="before")
    @classmethod
    def _coerce_optional_text(cls, value: object) -> object:
        return _blank_str_to_none(value)

    @field_validator("order_date")
    @classmethod
    def _validate_order_date(cls, value: date) -> date:
        result = validate_calendar_date(value, field_label="Order date")
        assert result is not None
        return result

    @field_validator("stay_effective_until")
    @classmethod
    def _validate_stay_effective_until(cls, value: date | None) -> date | None:
        return validate_calendar_date(value, field_label="Stay effective until")

    @field_validator("title")
    @classmethod
    def _validate_title(cls, value: str) -> str:
        result = validate_meaningful_text(
            value, field_label="Order title", required=True, min_length=2, max_length=255
        )
        assert result is not None
        return result

    @field_validator("summary")
    @classmethod
    def _validate_summary(cls, value: str) -> str:
        result = validate_meaningful_text(
            value,
            field_label="Order summary",
            required=True,
            min_length=2,
            max_length=4000,
            allow_multiline=True,
        )
        assert result is not None
        return result

    @field_validator("order_text")
    @classmethod
    def _validate_order_text(cls, value: str | None) -> str | None:
        return validate_meaningful_text(
            value,
            field_label="Order text",
            required=False,
            min_length=2,
            max_length=20000,
            allow_multiline=True,
        )

    @field_validator("bench_name")
    @classmethod
    def _validate_bench_name(cls, value: str | None) -> str | None:
        return validate_person_or_org_name(
            value, field_label="Bench", required=False, min_length=2, max_length=255
        )

    @field_validator("judge_names", mode="before")
    @classmethod
    def clean_judge_names(cls, value: object) -> list[str] | None:
        if value is None:
            return None
        if not isinstance(value, list):
            raise ValueError("judge_names must be a list of names")
        return _clean_judge_names(value)

    @field_validator("judge_names")
    @classmethod
    def _validate_judge_names(cls, value: list[str] | None) -> list[str] | None:
        if value is None:
            return None
        validated: list[str] = []
        for item in value:
            cleaned = validate_person_or_org_name(
                item, field_label="Judge name", required=True, min_length=2, max_length=255
            )
            assert cleaned is not None
            validated.append(cleaned)
        return validated


class MatterTimelineLinkRecord(BaseModel):
    matter: str
    document: str | None = None
    ip_docket: str | None = None


class MatterTimelineItemRecord(BaseModel):
    id: str
    event_type: MatterTimelineEventTypeLiteral
    event_date: date
    event_time: datetime | None = None
    title: str
    status: str | None = None
    summary: str | None = None
    source_type: str
    source_id: str | None = None
    badges: list[str] = Field(default_factory=list)
    links: MatterTimelineLinkRecord
    order_kind: MatterCourtOrderKindLiteral | None = None
    is_interim_order: bool = False
    stay_status: MatterStayStatusLiteral | None = None
    stay_effective_until: date | None = None
    linked_attachment_id: str | None = None
    metadata: dict[str, str | bool | int | None] = Field(default_factory=dict)


class MatterTimelineResponse(BaseModel):
    matter_id: str
    sort: Literal["asc", "desc"]
    items: list[MatterTimelineItemRecord]
    next_cursor: str | None = None
    generated_at: datetime


class MatterCourtSyncRunRecord(BaseModel):
    id: str
    matter_id: str
    triggered_by_membership_id: str | None
    triggered_by_name: str | None
    source: str
    status: Literal["completed", "failed"]
    summary: str | None
    imported_cause_list_count: int
    imported_order_count: int
    started_at: datetime
    completed_at: datetime


class MatterCourtSyncPullRequest(BaseModel):
    # Optional — when omitted, the server derives the adapter key from
    # the matter's court_name via services.court_sync_sources
    # .resolve_source_for_court. This lets the web "Run Sync" button
    # work with no UI picker for matters where the court is already
    # known; a client explicitly passing ``source`` still wins.
    source: str | None = Field(default=None, min_length=2, max_length=120)
    source_reference: str | None = Field(default=None, max_length=500)


class MatterCourtSyncJobRecord(BaseModel):
    id: str
    matter_id: str
    requested_by_membership_id: str | None
    requested_by_name: str | None
    sync_run_id: str | None
    source: str
    source_reference: str | None
    adapter_name: str | None
    status: Literal["queued", "processing", "completed", "failed"]
    imported_cause_list_count: int
    imported_order_count: int
    error_message: str | None
    queued_at: datetime
    started_at: datetime | None
    completed_at: datetime | None
    updated_at: datetime


class MatterAttachmentRecord(BaseModel):
    id: str
    matter_id: str
    uploaded_by_membership_id: str | None
    submitted_by_portal_user_id: str | None = None
    uploaded_by_name: str | None
    original_filename: str
    content_type: str | None
    size_bytes: int
    sha256_hex: str
    processing_status: Literal["pending", "indexed", "needs_ocr", "failed"]
    extracted_char_count: int
    extraction_error: str | None
    processed_at: datetime | None
    latest_job: DocumentProcessingJobRecord | None
    document_type: MatterDocumentTypeLiteral | None = None
    lifecycle_stage: MatterLifecycleStageLiteral | None = None
    document_date: date | None = None
    notice_source: str | None = Field(default=None, max_length=255)
    notice_subject: str | None = Field(default=None, max_length=500)
    notice_received_on: date | None = None
    notice_response: str | None = Field(default=None, max_length=4000)
    notice_direction: MatterNoticeDirectionLiteral | None = None
    notice_type: str | None = Field(default=None, max_length=120)
    notice_mode: str | None = Field(default=None, max_length=80)
    notice_authority: str | None = Field(default=None, max_length=255)
    notice_received_from: str | None = Field(default=None, max_length=120)
    notice_summary: str | None = Field(default=None, max_length=6000)
    notice_remarks: str | None = Field(default=None, max_length=4000)
    notice_status: str | None = Field(default=None, max_length=80)
    notice_department: str | None = Field(default=None, max_length=160)
    notice_internal_spoc: str | None = Field(default=None, max_length=160)
    notice_internal_remarks: str | None = Field(default=None, max_length=4000)
    notice_amount_minor: int | None = Field(default=None, ge=0)
    notice_dispute_amount_minor: int | None = Field(default=None, ge=0)
    notice_recovered_amount_minor: int | None = Field(default=None, ge=0)
    notice_currency: str = Field(default="INR", min_length=3, max_length=3)
    notice_reply_due_on: date | None = None
    notice_reply_required: bool = False
    notice_reply_sent: bool = False
    notice_reply_sent_on: date | None = None
    notice_reply_status: MatterNoticeReplyStatusLiteral | None = None
    notice_reply_days_remaining: int | None = None
    notice_sent_on: date | None = None
    notice_counsel_engaged: str | None = Field(default=None, max_length=255)
    notice_parent_attachment_id: str | None = Field(default=None, max_length=36)
    notice_document_role: MatterNoticeDocumentRoleLiteral = "notice"
    notice_reply_deadline_id: str | None = Field(default=None, max_length=36)
    notice_reminder_offsets: list[int] = Field(default_factory=list)
    sequence_index: int | None = None
    linked_court_order_id: str | None = None
    hearing_id: str | None = None
    outside_counsel_task_id: str | None = None
    outside_counsel_id: str | None = None
    oc_task_title: str | None = None
    oc_counsel_name: str | None = None
    oc_review_status: str | None = None
    oc_submission_version: int | None = None
    oc_submitted_at: datetime | None = None
    created_at: datetime


class MatterAttachmentPreviewResponse(BaseModel):
    attachment_id: str
    filename: str
    content_type: str
    paragraphs: list[str] = Field(default_factory=list)
    table_rows: list[list[str]] = Field(default_factory=list)


_ATTACHMENT_NOTICE_SINGLE_LINE_FIELDS = (
    "notice_source",
    "notice_subject",
    "notice_type",
    "notice_mode",
    "notice_authority",
    "notice_received_from",
    "notice_status",
    "notice_department",
    "notice_internal_spoc",
    "notice_counsel_engaged",
)
_ATTACHMENT_NOTICE_MULTILINE_FIELDS = (
    "notice_response",
    "notice_summary",
    "notice_remarks",
    "notice_internal_remarks",
)


class MatterAttachmentMetadataUpdateRequest(BaseModel):
    document_type: MatterDocumentTypeLiteral | None = None
    lifecycle_stage: MatterLifecycleStageLiteral | None = None
    document_date: date | None = None
    notice_source: str | None = Field(default=None, max_length=255)
    notice_subject: str | None = Field(default=None, max_length=500)
    notice_received_on: date | None = None
    notice_response: str | None = Field(default=None, max_length=4000)
    notice_direction: MatterNoticeDirectionLiteral | None = None
    notice_type: str | None = Field(default=None, max_length=120)
    notice_mode: str | None = Field(default=None, max_length=80)
    notice_authority: str | None = Field(default=None, max_length=255)
    notice_received_from: str | None = Field(default=None, max_length=120)
    notice_summary: str | None = Field(default=None, max_length=6000)
    notice_remarks: str | None = Field(default=None, max_length=4000)
    notice_status: str | None = Field(default=None, max_length=80)
    notice_department: str | None = Field(default=None, max_length=160)
    notice_internal_spoc: str | None = Field(default=None, max_length=160)
    notice_internal_remarks: str | None = Field(default=None, max_length=4000)
    notice_amount_minor: int | None = Field(default=None, ge=0)
    notice_dispute_amount_minor: int | None = Field(default=None, ge=0)
    notice_recovered_amount_minor: int | None = Field(default=None, ge=0)
    notice_currency: str | None = Field(default=None, min_length=3, max_length=3)
    notice_reply_due_on: date | None = None
    notice_reply_required: bool | None = None
    notice_reply_sent: bool | None = None
    notice_reply_sent_on: date | None = None
    notice_sent_on: date | None = None
    notice_counsel_engaged: str | None = Field(default=None, max_length=255)
    notice_parent_attachment_id: str | None = Field(default=None, max_length=36)
    notice_document_role: MatterNoticeDocumentRoleLiteral | None = None
    notice_reply_deadline_id: str | None = Field(default=None, max_length=36)
    notice_reminder_offsets: list[int] | None = None
    sequence_index: int | None = Field(default=None, ge=0)
    linked_court_order_id: str | None = Field(default=None, max_length=36)
    hearing_id: str | None = Field(default=None, max_length=36)
    # Keep an edit whose new notice details match another notice on this
    # matter, as on upload; the override is audited. Never overrides same file.
    allow_duplicate: bool = False

    @field_validator(
        *_ATTACHMENT_NOTICE_SINGLE_LINE_FIELDS,
        *_ATTACHMENT_NOTICE_MULTILINE_FIELDS,
        mode="before",
    )
    @classmethod
    def _coerce_notice_text(cls, value: object) -> object:
        return _blank_str_to_none(value)

    @field_validator(*_ATTACHMENT_NOTICE_SINGLE_LINE_FIELDS)
    @classmethod
    def _validate_notice_single_line(cls, value: str | None, info: ValidationInfo) -> str | None:
        field_name = info.field_name or "notice_field"
        label = field_name.replace("notice_", "").replace("_", " ").capitalize()
        return validate_meaningful_text(
            value, field_label=label, required=False, min_length=1, allow_multiline=False
        )

    @field_validator(*_ATTACHMENT_NOTICE_MULTILINE_FIELDS)
    @classmethod
    def _validate_notice_multiline(cls, value: str | None, info: ValidationInfo) -> str | None:
        field_name = info.field_name or "notice_field"
        label = field_name.replace("notice_", "").replace("_", " ").capitalize()
        return validate_meaningful_text(
            value, field_label=label, required=False, min_length=1, allow_multiline=True
        )

    @field_validator("notice_currency")
    @classmethod
    def _validate_notice_currency(cls, value: str | None) -> str | None:
        return validate_iso_currency_code(value, field_label="Notice currency", required=False)

    @field_validator("document_date")
    @classmethod
    def _validate_document_date(cls, value: date | None) -> date | None:
        return validate_calendar_date(value, field_label="Document date")


class MatterWorkspaceNextAction(BaseModel):
    kind: str  # "hearing" | "task" | "draft" | "invoice" | "deadline"
    label: str
    detail: str
    severity: str  # "urgent" | "soon" | "normal"
    href: str
    due_on_iso: str | None = None


class MatterWorkspaceResponse(BaseModel):
    matter: MatterRecord
    assignee: MatterWorkspaceMembership | None
    available_assignees: list[MatterWorkspaceMembership]
    storage_governance: StorageUploadPolicy
    tasks: list[MatterTaskRecord]
    cause_list_entries: list[MatterCauseListEntryRecord]
    court_orders: list[MatterCourtOrderRecord]
    court_sync_runs: list[MatterCourtSyncRunRecord]
    court_sync_jobs: list[MatterCourtSyncJobRecord]
    attachments: list[MatterAttachmentRecord]
    time_entries: list[TimeEntryRecord]
    invoices: list[InvoiceRecord]
    notes: list[MatterNoteRecord]
    hearings: list[MatterHearingRecord]
    activity: list[MatterActivityRecord]
    responsible_lawyer_name: str | None = None
    responsible_lawyer_email: str | None = None
    next_action: MatterWorkspaceNextAction | None = None


class MatterCourtCardCreateRequest(BaseModel):
    title: str = Field(min_length=2, max_length=160)
    court_name: str | None = Field(default=None, max_length=255)
    forum_level: MatterForumLevelLiteral | None = None
    practice_area: str | None = Field(default=None, max_length=120)

    @field_validator("title", mode="before")
    @classmethod
    def _strip_title(cls, value: object) -> object:
        return _strip_str(value)

    @field_validator("court_name", "practice_area", mode="before")
    @classmethod
    def _coerce_optional(cls, value: object) -> object:
        return _blank_str_to_none(value)

    @field_validator("title")
    @classmethod
    def _validate_title(cls, value: str) -> str:
        result = validate_meaningful_text(
            value, field_label="Card title", required=True, min_length=2, max_length=160
        )
        assert result is not None
        return result

    @field_validator("court_name")
    @classmethod
    def _validate_court_name(cls, value: str | None) -> str | None:
        return validate_meaningful_text(
            value, field_label="Court name", required=False, min_length=2, max_length=255
        )

    @field_validator("practice_area")
    @classmethod
    def _validate_practice_area(cls, value: str | None) -> str | None:
        return validate_meaningful_text(
            value, field_label="Practice area", required=False, min_length=2, max_length=120
        )

    @model_validator(mode="after")
    def _require_criterion(self) -> MatterCourtCardCreateRequest:
        if not (self.court_name or self.forum_level or self.practice_area):
            raise ValueError(
                "Choose at least one filter criterion (court name, forum level, or practice area)."
            )
        return self


class MatterCourtCardUpdateRequest(BaseModel):
    title: str | None = Field(default=None, min_length=2, max_length=160)
    court_name: str | None = Field(default=None, max_length=255)
    forum_level: MatterForumLevelLiteral | None = None
    practice_area: str | None = Field(default=None, max_length=120)
    position: int | None = Field(default=None, ge=0, le=500)

    @field_validator("title", "court_name", "practice_area", mode="before")
    @classmethod
    def _coerce_optional(cls, value: object) -> object:
        return _blank_str_to_none(value)

    @field_validator("title")
    @classmethod
    def _validate_title(cls, value: str | None) -> str | None:
        return validate_meaningful_text(
            value, field_label="Card title", required=False, min_length=2, max_length=160
        )

    @field_validator("court_name")
    @classmethod
    def _validate_court_name(cls, value: str | None) -> str | None:
        return validate_meaningful_text(
            value, field_label="Court name", required=False, min_length=2, max_length=255
        )

    @field_validator("practice_area")
    @classmethod
    def _validate_practice_area(cls, value: str | None) -> str | None:
        return validate_meaningful_text(
            value, field_label="Practice area", required=False, min_length=2, max_length=120
        )


class MatterCourtCardRecord(BaseModel):
    id: str
    title: str
    court_name: str | None = None
    forum_level: str | None = None
    practice_area: str | None = None
    position: int = 0
    pending_count: int = 0
    disposed_count: int = 0
    intake_count: int = 0
    total_count: int = 0
    created_at: datetime
    updated_at: datetime


class MatterCourtCardListResponse(BaseModel):
    cards: list[MatterCourtCardRecord]
    available_courts: list[str]


class WorkspaceActiveAlertRecord(BaseModel):
    id: str
    alert_type: Literal[
        "new_order",
        "hearing_update",
        "related_matter",
        "court_update",
        "hearing_suggestion",
        "status_changed",
        "cause_list_update",
        "new_notice",
        "new_related_case",
    ]
    severity: Literal["high", "medium", "info"]
    title: str
    summary: str
    matter_id: str | None = None
    matter_code: str | None = None
    matter_title: str | None = None
    court_name: str | None = None
    forum_state: str | None = None
    case_number: str | None = None
    cnr_number: str | None = None
    matched_party: str | None = None
    match_confidence: Literal["confirmed", "possible"] = "confirmed"
    match_reason: str | None = None
    source: Literal["ecourts", "workspace", "court_order", "official_cause_list"]
    source_name: str | None = None
    source_url: str | None = None
    order_pdf_url: str | None = None
    occurred_at: datetime
    last_checked_at: datetime | None = None
    is_read: bool = False
    acknowledged_at: datetime | None = None
    dismissed_at: datetime | None = None
    is_muted: bool = False
    href: str


class WorkspaceActiveAlertsResponse(BaseModel):
    alerts: list[WorkspaceActiveAlertRecord]
    tracked_matter_count: int = 0
    ecourts_sync_enabled: bool = False
    unread_count: int = 0
    filtered_unread_count: int = 0
    total_count: int = 0
    offset: int = 0
    limit: int = 30
    has_more: bool = False
    last_checked_at: datetime | None = None
    source_status_note: str | None = None


class WorkspaceAlertActionRequest(BaseModel):
    action: Literal["mark_read", "mark_unread", "acknowledge", "dismiss", "restore", "mute_party"]
    matter_id: str | None = Field(default=None, max_length=36)
    event_type: str | None = Field(default=None, max_length=60)
    title: str | None = Field(default=None, max_length=300)
    matched_party: str | None = Field(default=None, max_length=255)
    case_number: str | None = Field(default=None, max_length=160)
    cnr_number: str | None = Field(default=None, max_length=64)
    court_name: str | None = Field(default=None, max_length=255)


class WorkspaceAlertActionResponse(BaseModel):
    alert_key: str
    action: str
    is_read: bool = False
    acknowledged_at: datetime | None = None
    dismissed_at: datetime | None = None
    muted_rule_id: str | None = None
    unread_count: int | None = None


class WorkspaceAlertPartyRuleCreateRequest(BaseModel):
    matter_id: str | None = Field(default=None, max_length=36)
    rule_kind: Literal["alias", "muted"] = "alias"
    canonical_party: str = Field(..., min_length=2, max_length=255)
    alias_name: str = Field(..., min_length=2, max_length=255)

    @field_validator("canonical_party")
    @classmethod
    def _validate_canonical_party(cls, value: str) -> str:
        result = validate_meaningful_text(
            value, field_label="Canonical party name", required=True, min_length=2, max_length=255
        )
        assert result is not None
        return result

    @field_validator("alias_name")
    @classmethod
    def _validate_alias_name(cls, value: str) -> str:
        result = validate_meaningful_text(
            value, field_label="Alias or muted name", required=True, min_length=2, max_length=255
        )
        assert result is not None
        return result


class WorkspaceAlertPartyRuleRecord(BaseModel):
    id: str
    matter_id: str | None = None
    rule_kind: Literal["alias", "muted"]
    canonical_party: str
    alias_name: str
    created_at: datetime


class WorkspaceAlertPartyRuleListResponse(BaseModel):
    rules: list[WorkspaceAlertPartyRuleRecord]


class RelatedWorkspaceMatterRecord(BaseModel):
    matter_id: str
    matter_code: str
    title: str
    status: str
    court_name: str | None = None
    case_number: str | None = None
    cnr_number: str | None = None
    client_name: str | None = None
    opposing_party: str | None = None
    next_hearing_on: date | None = None
    match_reason: str


class RelatedTrackedCaseRecord(BaseModel):
    tracked_case_id: str
    case_title: str
    case_number: str | None = None
    cnr_number: str | None = None
    court_name: str | None = None
    current_status: str | None = None
    next_hearing_on: date | None = None
    linked_matter_id: str | None = None
    provider: str


class RelatedIndianCourtRecord(BaseModel):
    authority_id: str | None = None
    title: str
    court_name: str
    forum_level: str | None = None
    state: str | None = None
    bench_name: str | None = None
    case_type: str | None = None
    case_number: str | None = None
    case_year: int | None = None
    filing_number: str | None = None
    cnr_number: str | None = None
    petitioner: str | None = None
    respondent: str | None = None
    status: str | None = None
    filing_date: date | None = None
    next_hearing_on: date | None = None
    last_order_date: date | None = None
    judge_name: str | None = None
    courtroom: str | None = None
    citation: str | None = None
    decision_date: date | None = None
    source: str
    source_url: str | None = None
    retrieved_at: datetime | None = None
    summary: str | None = None
    href: str | None = None
    existing_matter_id: str | None = None
    existing_matter_code: str | None = None
    is_duplicate_in_workspace: bool = False


class RelatedMattersSearchResponse(BaseModel):
    query: str
    workspace_matters: list[RelatedWorkspaceMatterRecord]
    tracked_cases: list[RelatedTrackedCaseRecord]
    indian_court_records: list[RelatedIndianCourtRecord]
    ecourts_live_status: Literal["available", "provider_not_configured", "unavailable"]
    ecourts_portal_note: str
    connector_name: str | None = None
    requires_manual_portal: bool = False
    official_portal_url: str | None = None
    last_checked_at: datetime | None = None


class AddExternalCaseToWorkspaceRequest(BaseModel):
    title: str = Field(..., min_length=2, max_length=255)
    court_name: str = Field(..., min_length=2, max_length=255)
    forum_level: str | None = Field(default=None, max_length=40)
    bench_name: str | None = Field(default=None, max_length=255)
    case_type: str | None = Field(default=None, max_length=80)
    case_number: str | None = Field(default=None, max_length=120)
    case_year: int | None = Field(default=None, ge=1900, le=2100)
    filing_number: str | None = Field(default=None, max_length=120)
    cnr_number: str | None = Field(default=None, max_length=64)
    petitioner: str | None = Field(default=None, max_length=255)
    respondent: str | None = Field(default=None, max_length=255)
    judge_name: str | None = Field(default=None, max_length=255)
    courtroom: str | None = Field(default=None, max_length=120)
    status: str | None = Field(default=None, max_length=80)
    filing_date: date | None = None
    next_hearing_on: date | None = None
    practice_area: str | None = Field(default=None, max_length=120)
    source_name: str = Field(default="Indian Court Record", max_length=160)
    source_url: str | None = Field(default=None, max_length=2048)
    refresh_existing: bool = False


class AddExternalCaseToWorkspaceResponse(BaseModel):
    outcome: Literal["imported", "already_exists", "refreshed"]
    matter_id: str
    matter_code: str
    matter_title: str
    tracked_case_id: str | None = None
    bookmark_id: str | None = None
    practice_area: str
    practice_area_is_caseops_classification: bool = False
    message: str


class CourtRegistryHierarchyOption(BaseModel):
    value: str
    label: str


class CourtRegistryEntryRecord(BaseModel):
    court_id: str
    forum_hierarchy: str
    state: str
    court_name: str
    benches: list[str]
    case_types: list[str]
    connector_name: str
    automation_mode: str
    requires_captcha: bool
    official_portal_url: str
    vc_portal_url: str | None = None
    cause_list_portal_url: str | None = None
    capabilities: dict[str, bool]


class CourtRegistryResponse(BaseModel):
    hierarchies: list[CourtRegistryHierarchyOption]
    states: list[str]
    courts: list[CourtRegistryEntryRecord]
    partner_api_configured: bool = False
    refresh_cycle_minutes: int = 30
    checked_at: str


class CourtVcDirectoryItem(BaseModel):
    id: str
    court_name: str
    platform: str
    url: str
    notes: str
    source_name: str | None = None
    source_url: str | None = None
    is_portal_only: bool = True
    verification_status: str = "verified"


class CourtVcDirectoryResponse(BaseModel):
    entries: list[CourtVcDirectoryItem]
    suggested_url: str | None = None


class CourtVcEndpointCreateRequest(BaseModel):
    court_name: str = Field(..., min_length=2, max_length=255)
    bench_name: str | None = Field(default=None, max_length=255)
    courtroom_number: str | None = Field(default=None, max_length=80)
    meeting_url: str = Field(..., min_length=8, max_length=2048)
    meeting_id: str | None = Field(default=None, max_length=120)
    access_instructions: str | None = Field(default=None, max_length=2000)
    is_portal_only: bool = False
    source_name: str = Field(default="Admin-entered VC link", min_length=2, max_length=160)
    source_url: str | None = Field(default=None, max_length=2048)
    source_published_on: date | None = None
    verified: bool = False
    effective_from: date | None = None
    effective_to: date | None = None


class CourtVcEndpointRecord(BaseModel):
    id: str | None = None
    court_name: str
    bench_name: str | None = None
    courtroom_number: str | None = None
    platform_name: str
    meeting_url: str | None = None
    meeting_id: str | None = None
    access_instructions: str | None = None
    is_portal_only: bool = False
    action_label: str = "Join virtual hearing"
    source_name: str
    source_url: str | None = None
    source_published_on: date | None = None
    last_verified_at: datetime | None = None
    verification_status: str
    needs_verification_warning: bool = False
    warning_message: str | None = None
    effective_from: date | None = None
    effective_to: date | None = None
    is_active: bool = True
    superseded_by_id: str | None = None
    resolution_source: str | None = None


class CourtVcEndpointListResponse(BaseModel):
    endpoints: list[CourtVcEndpointRecord]


class PortfolioReportColumnSpec(BaseModel):
    key: str
    label: str
    default_enabled: bool = True
    enabled: bool = True


class PortfolioReportColumnsResponse(BaseModel):
    columns: list[PortfolioReportColumnSpec]
    selected_columns: list[str]


class PortfolioReportColumnsUpdateRequest(BaseModel):
    selected_columns: list[str] = Field(..., min_length=1, max_length=30)


class PortfolioReportQueryRequest(BaseModel):
    selected_columns: list[str] | None = Field(default=None, max_length=30)
    status: str | None = Field(default=None, max_length=24)
    court_name: str | None = Field(default=None, max_length=255)
    practice_area: str | None = Field(default=None, max_length=120)
    q: str | None = Field(default=None, max_length=200)
    include_disposed: bool = True
    format: Literal["pdf", "xlsx", "csv"] = "pdf"


class PortfolioReportPreviewResponse(BaseModel):
    generated_at: datetime
    columns: list[PortfolioReportColumnSpec]
    selected_columns: list[str]
    total_rows: int
    rows: list[dict[str, str]]
