from __future__ import annotations

from datetime import date as date_type
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field, field_validator, model_validator

CauseListSourceLiteral = Literal["hearings", "cause_list_entries", "both"]
CauseListSortLiteral = Literal["hearing_date", "court", "lawyer", "serial"]
CauseListRowSourceLiteral = Literal["hearings", "cause_list_entries"]

# One cause list can carry at most this many per-row edits; a single day's
# list for a large firm stays well inside it.
MAX_CAUSE_LIST_OVERRIDES = 500


def _clean_override_text(value: str | None) -> str | None:
    if value is None:
        return None
    cleaned = " ".join(value.split())
    return cleaned or None


class CauseListRowOverride(BaseModel):
    """A per-row edit that applies to one generated cause list only.

    BUG-004 (2026-12-21): Court number and Item number are separate fields
    (preserving legacy ``court_item`` for backwards compatibility), alongside
    Lawyer appearing and Hearing notes (REQ-002).
    """

    source: CauseListRowSourceLiteral
    source_ref: str = Field(min_length=1, max_length=64)
    court_item: str | None = Field(default=None, max_length=100)
    court_number: str | None = Field(default=None, max_length=120)
    item_number: str | None = Field(default=None, max_length=80)
    lawyers_appearing: str | None = Field(default=None, max_length=255)
    hearing_notes: str | None = Field(default=None, max_length=2000)

    @field_validator("court_item", "court_number", "item_number", "lawyers_appearing")
    @classmethod
    def _normalise(cls, value: str | None) -> str | None:
        return _clean_override_text(value)

    @field_validator("hearing_notes")
    @classmethod
    def _normalise_notes(cls, value: str | None) -> str | None:
        if value is None:
            return None
        return value.strip()

    @model_validator(mode="after")
    def _requires_a_value(self) -> CauseListRowOverride:
        values = (
            self.court_item,
            self.court_number,
            self.item_number,
            self.lawyers_appearing,
            self.hearing_notes,
        )
        if all(value is None for value in values):
            raise ValueError(
                "An edit must set a court number, item number, lawyer, or hearing note."
            )
        return self


class CauseListRowNoteUpdateRequest(BaseModel):
    """Persist hearing notes and optional court/item numbers on the backing row (REQ-002)."""

    source: CauseListRowSourceLiteral
    source_ref: str = Field(min_length=1, max_length=64)
    court_number: str | None = Field(default=None, max_length=120)
    item_number: str | None = Field(default=None, max_length=80)
    hearing_notes: str | None = Field(default=None, max_length=2000)
    clear_hearing_notes: bool = False


class CauseListRowNoteUpdateResponse(BaseModel):
    source: CauseListRowSourceLiteral
    source_ref: str
    court_number: str | None = None
    item_number: str | None = None
    hearing_notes: str | None = None
    saved: bool = True


class CauseListPreviewRequest(BaseModel):
    date: date_type | None = None
    date_from: date_type | None = None
    date_to: date_type | None = None
    court: str | None = Field(default=None, max_length=255)
    forum_category: str | None = Field(default=None, max_length=40)
    forum_state: str | None = Field(default=None, max_length=120)
    forum_catalog_entry_id: str | None = Field(default=None, max_length=64)
    court_id: str | None = Field(default=None, max_length=64)
    lawyer_membership_id: str | None = Field(default=None, max_length=36)
    practice_area: str | None = Field(default=None, max_length=120)
    matter_status: str | None = Field(default=None, max_length=24)
    include_disposed: bool = False
    source: CauseListSourceLiteral = "both"
    sort: CauseListSortLiteral = "hearing_date"
    overrides: list[CauseListRowOverride] = Field(
        default_factory=list, max_length=MAX_CAUSE_LIST_OVERRIDES
    )

    @model_validator(mode="after")
    def normalize_dates(self) -> CauseListPreviewRequest:
        if self.date is not None:
            self.date_from = self.date
            self.date_to = self.date
        if self.date_from is None or self.date_to is None:
            raise ValueError("Provide date or date_from/date_to.")
        if self.date_from > self.date_to:
            raise ValueError("date_from cannot be after date_to.")
        keys = [(item.source, item.source_ref) for item in self.overrides]
        if len(keys) != len(set(keys)):
            raise ValueError("Each cause-list row can be edited only once per request.")
        return self


class CauseListRow(BaseModel):
    serial_number: int
    file_number: str
    court_name: str
    case_number: str
    case_title: str
    judge_name: str
    court_number: str
    item_number: str
    # Retained for backwards compatibility alongside separate court_number and item_number.
    court_item: str
    lawyers_appearing: str
    hearing_date: date_type
    source: str
    source_ref: str | None = None
    matter_id: str | None = None
    hearing_notes: str | None = None
    meeting_url: str | None = None
    # Fields the user edited for this list only (never written to the Matter).
    overridden_fields: list[str] = Field(default_factory=list)
    missing_field_warnings: list[str] = Field(default_factory=list)


class CauseListPreviewResponse(BaseModel):
    generated_at: datetime
    filters: dict[str, object]
    rows: list[CauseListRow]


class CauseListDownloadResponse(BaseModel):
    file_name: str
    checksum: str
    row_count: int
