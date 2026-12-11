"""Typed contracts for searching the stored official IP India journals."""

from __future__ import annotations

from datetime import date
from typing import Literal

from pydantic import BaseModel, Field

IpJournalSearchSource = Literal["patent_design", "trademark"]
IpJournalNoticeKind = Literal[
    "patent_publication",
    "patent_examination_report",
    "patent_grant",
    "design_registration",
    "trade_mark_advertisement",
]


class IpJournalSearchItem(BaseModel):
    id: str
    source: IpJournalSearchSource
    notice_kind: IpJournalNoticeKind
    application_number: str | None
    patent_number: str | None
    design_number: str | None
    title: str | None
    parties: list[str] = Field(default_factory=list)
    office: str | None
    # The date the notice reports: publication, report, grant or registration.
    event_date: date | None
    classification: str | None
    summary: str | None
    journal_number: str
    journal_date: date
    journal_page: str | None
    pdf_page_start: int
    pdf_page_end: int
    source_url: str


class IpJournalSearchCoverage(BaseModel):
    """What the archive holds, so a result set is never read as the register."""

    files_read: int = Field(ge=0)
    earliest_journal_date: date | None
    latest_journal_date: date | None
    files_pending: int = Field(ge=0)


class IpJournalSearchResponse(BaseModel):
    items: list[IpJournalSearchItem] = Field(default_factory=list)
    has_more: bool
    limit: int = Field(ge=1)
    offset: int = Field(ge=0)
    next_cursor: str | None = None
    coverage: IpJournalSearchCoverage


class IpJournalMatchItem(BaseModel):
    """A stored journal notice that prints a number held on one of your records."""

    record_kind: Literal["patent_application", "design"]
    record_id: str
    docket_id: str
    record_title: str
    matched_on: Literal["application_number", "patent_number", "design_number"]
    matched_value: str
    notice: IpJournalSearchItem


class IpJournalMatchResponse(BaseModel):
    items: list[IpJournalMatchItem] = Field(default_factory=list)
    has_more: bool
    limit: int = Field(ge=1)
    offset: int = Field(ge=0)
    next_cursor: str | None = None
    # How many of the workspace's official numbers were compared.
    tracked_numbers: int = Field(ge=0)
    # True when the workspace holds more records than one pass compares.
    records_truncated: bool
