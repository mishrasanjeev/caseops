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
    # Official cause-list sync metadata (ENH-004).
    official_entry_id: str | None = None
    official_match_status: str | None = None
    official_match_reason: str | None = None
    official_list_type: str | None = None
    official_version: int | None = None
    official_source_name: str | None = None
    official_source_url: str | None = None
    official_published_at: datetime | None = None
    official_retrieved_at: datetime | None = None
    official_manual_override_fields: list[str] = Field(default_factory=list)
    official_original_values: dict[str, str | None] = Field(default_factory=dict)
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


OfficialCauseListTypeLiteral = Literal[
    "daily",
    "supplementary",
    "advance",
    "urgent",
    "revised",
    "civil",
    "criminal",
]


class OfficialCauseListSyncRequest(BaseModel):
    court_name: str = Field(..., min_length=2, max_length=255)
    bench_name: str | None = Field(default=None, max_length=255)
    listing_date: date_type
    list_type: OfficialCauseListTypeLiteral = "daily"


class OfficialCauseListIngestEntryInput(BaseModel):
    cnr_number: str | None = Field(default=None, max_length=64)
    case_type: str | None = Field(default=None, max_length=80)
    case_number: str | None = Field(default=None, max_length=160)
    case_year: int | None = Field(default=None, ge=1900, le=2100)
    case_title: str | None = Field(default=None, max_length=360)
    item_number: str | None = Field(default=None, max_length=80)
    court_number: str | None = Field(default=None, max_length=120)
    judge_name: str | None = Field(default=None, max_length=255)


class OfficialCauseListIngestRequest(BaseModel):
    court_name: str = Field(..., min_length=2, max_length=255)
    bench_name: str | None = Field(default=None, max_length=255)
    listing_date: date_type
    list_type: OfficialCauseListTypeLiteral = "daily"
    source_name: str = Field(default="Official Court Cause List", min_length=2, max_length=160)
    source_url: str | None = Field(default=None, max_length=2048)
    source_title: str | None = Field(default=None, max_length=300)
    published_at: datetime | None = None
    entries: list[OfficialCauseListIngestEntryInput] = Field(default_factory=list, max_length=1000)


class OfficialCauseListEntryOverrideRequest(BaseModel):
    item_number: str | None = Field(default=None, max_length=80)
    court_number: str | None = Field(default=None, max_length=120)
    judge_name: str | None = Field(default=None, max_length=255)
    matter_id: str | None = Field(default=None, max_length=36)


class OfficialCauseListEntryRecord(BaseModel):
    id: str
    snapshot_id: str
    matter_id: str | None = None
    hearing_id: str | None = None
    listing_date: date_type
    cnr_number: str | None = None
    case_type: str | None = None
    case_number: str | None = None
    case_year: int | None = None
    case_title: str | None = None
    item_number: str | None = None
    court_number: str | None = None
    judge_name: str | None = None
    match_status: str
    match_reason: str | None = None
    manual_override_fields: list[str] = Field(default_factory=list)
    original_values: dict[str, str | None] = Field(default_factory=dict)
    updated_at: datetime


class OfficialCauseListSnapshotRecord(BaseModel):
    id: str
    court_name: str
    bench_name: str | None = None
    listing_date: date_type
    list_type: str
    version_number: int
    is_latest: bool
    source_name: str
    source_url: str | None = None
    source_title: str | None = None
    published_at: datetime | None = None
    retrieved_at: datetime
    connector_status: str
    status_detail: str | None = None
    matched_count: int = 0
    needs_review_count: int = 0
    no_match_count: int = 0
    entries: list[OfficialCauseListEntryRecord] = Field(default_factory=list)


class OfficialCauseListSnapshotListResponse(BaseModel):
    snapshots: list[OfficialCauseListSnapshotRecord]


class OfficialCauseListProviderRecord(BaseModel):
    provider_key: str
    display_name: str
    forum_scope: str
    automation_mode: str
    requires_captcha: bool
    configured: bool
    enabled: bool
    cost_note: str
    reason: str | None = None


class OfficialCauseListProvidersResponse(BaseModel):
    live_sync_enabled: bool
    instant_notify_enabled: bool
    default_listing_date: date_type
    peak_schedule_ist: str
    providers: list[OfficialCauseListProviderRecord]


class OfficialCauseListAutoSyncRequest(BaseModel):
    listing_date: date_type | None = None
    court_name: str | None = Field(default=None, max_length=255)
    list_type: OfficialCauseListTypeLiteral = "daily"
    include_supplementary: bool = False
    include_ecourtsindia_batch: bool = True
    include_public_feeds: bool = True
    notify_portal_clients: bool = False


class OfficialCauseListNotificationSummaryRecord(BaseModel):
    changes_detected: int = 0
    change_kinds: dict[str, int] = Field(default_factory=dict)
    intents_enqueued: int = 0
    intents_dispatched: int = 0
    channel_counts: dict[str, int] = Field(default_factory=dict)
    portal_intents_enqueued: int = 0


class OfficialCauseListAutoSyncResponse(BaseModel):
    listing_date: date_type
    snapshots: list[OfficialCauseListSnapshotRecord] = Field(default_factory=list)
    direct_official_covered_cnrs: int = 0
    ecourtsindia_cnrs_checked: int = 0
    ecourtsindia_cache_hits: int = 0
    ecourtsindia_provider_calls: int = 0
    ecourtsindia_skipped_reason: str | None = None
    public_feeds_checked: list[str] = Field(default_factory=list)
    public_feeds_refused: dict[str, str] = Field(default_factory=dict)
    notifications: OfficialCauseListNotificationSummaryRecord = Field(
        default_factory=OfficialCauseListNotificationSummaryRecord
    )
    checked_at: datetime


CauseListWatchKindLiteral = Literal["advocate", "firm", "party"]


class CauseListWatchlistItemInput(BaseModel):
    watch_kind: CauseListWatchKindLiteral = "advocate"
    term: str = Field(..., min_length=3, max_length=120)

    @field_validator("term")
    @classmethod
    def _clean_term(cls, value: str) -> str:
        cleaned = " ".join(value.split())
        if len(cleaned) < 3:
            raise ValueError("Watchlist term must be at least 3 characters.")
        return cleaned


class CauseListWatchlistItemRecord(BaseModel):
    id: str
    watch_kind: CauseListWatchKindLiteral
    term: str
    created_at: datetime


class CauseListWatchlistUpdateRequest(BaseModel):
    items: list[CauseListWatchlistItemInput] = Field(default_factory=list, max_length=50)


class CauseListWatchlistResponse(BaseModel):
    items: list[CauseListWatchlistItemRecord] = Field(default_factory=list)


class CauseListDigestEntryRecord(BaseModel):
    matter_id: str | None = None
    matter_code: str
    case_number: str
    case_title: str
    court_number: str | None = None
    item_number: str | None = None
    judge_name: str | None = None
    list_type: str = "daily"
    source: str = "official_cause_list"


class CauseListDigestCourtGroup(BaseModel):
    court_name: str
    entries: list[CauseListDigestEntryRecord] = Field(default_factory=list)


class CauseListDigestPreviewResponse(BaseModel):
    listing_date: date_type
    slot: Literal["morning", "evening"]
    company_name: str
    total_matters: int
    subject: str
    plain_text_body: str
    groups: list[CauseListDigestCourtGroup] = Field(default_factory=list)


DisplayBoardProximityLiteral = Literal["on_board", "approaching", "waiting", "passed", "unknown"]


class LiveDisplayBoardCourtItem(BaseModel):
    portal_key: str
    court_name: str
    bench_name: str | None = None
    court_number: str
    running_item_number: str | None = None
    running_case_number: str | None = None
    running_case_title: str | None = None
    session_status: str = "in_session"
    source_url: str
    updated_at: datetime


class LiveDisplayBoardMatterMatch(BaseModel):
    matter_id: str
    matter_code: str
    matter_title: str
    court_name: str
    court_number: str
    listed_item_number: str
    running_item_number: str | None = None
    items_away: int | None = None
    proximity_status: DisplayBoardProximityLiteral = "unknown"
    source_url: str


class LiveDisplayBoardResponse(BaseModel):
    listing_date: date_type
    checked_at: datetime
    from_cache: bool = False
    portals_checked: list[str] = Field(default_factory=list)
    portals_unavailable: dict[str, str] = Field(default_factory=dict)
    courtrooms: list[LiveDisplayBoardCourtItem] = Field(default_factory=list)
    matched_matters: list[LiveDisplayBoardMatterMatch] = Field(default_factory=list)
    notifications: OfficialCauseListNotificationSummaryRecord = Field(
        default_factory=OfficialCauseListNotificationSummaryRecord
    )


