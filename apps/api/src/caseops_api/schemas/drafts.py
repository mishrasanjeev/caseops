from __future__ import annotations

from datetime import UTC, datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

from caseops_api.services.field_validation import validate_meaningful_text

DraftStatusLiteral = Literal[
    "draft",
    "in_review",
    "changes_requested",
    "approved",
    "finalized",
    "filed",
    "filing_rejected",
    "served",
]
DraftTypeLiteral = Literal["brief", "notice", "reply", "memo", "other"]
DraftReviewActionLiteral = Literal[
    "edit",
    "submit",
    "request_changes",
    "approve",
    "finalize",
    "file",
    "reject_filing",
    "serve",
]


class DraftCreateRequest(BaseModel):
    title: str = Field(min_length=3, max_length=255)
    draft_type: DraftTypeLiteral = "brief"
    # R-UI stepper passthrough — the template the user picked and the
    # structured facts they filled in. Both optional so the legacy
    # "empty shell" path (title + draft_type only) keeps working.
    template_type: str | None = Field(default=None, max_length=60)
    facts: dict | None = None
    # REQ-001 (2026-12-21): optional initial manual body for "Create from scratch"
    # drafts. Omitting or passing null preserves the exact legacy empty-shell flow.
    body: str | None = Field(default=None, max_length=524_288)

    @field_validator("title")
    @classmethod
    def _validate_title(cls, value: str) -> str:
        result = validate_meaningful_text(
            value,
            field_label="Draft title",
            required=True,
            min_length=3,
            max_length=255,
        )
        assert result is not None
        return result

    @field_validator("body")
    @classmethod
    def _validate_body(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Draft content must contain meaningful text.")
        validate_meaningful_text(
            cleaned,
            field_label="Draft content",
            required=True,
            min_length=3,
            max_length=524_288,
            allow_multiline=True,
        )
        return value


class DraftGenerateRequest(BaseModel):
    """Options passed when generating or regenerating a draft version."""

    template_key: str | None = Field(default=None, max_length=120)
    focus_note: str | None = Field(default=None, max_length=4000)
    court_profile: str | None = Field(default=None, max_length=64)

    model_config = {
        "json_schema_extra": {
            "examples": [
                {
                    "focus_note": (
                        "Draft a regular bail application under BNSS s.483 "
                        "(earlier CrPC s.439) before the Delhi High Court. "
                        "Cover: cause-title; memo of parties; brief facts; "
                        "triple-test grounds (flight risk, tampering, "
                        "repetition); parity with co-accused already on "
                        "bail; period of custody; applicant's undertakings; "
                        "prayer; verification."
                    ),
                    "court_profile": "delhi_hc",
                }
            ]
        }
    }


class DraftCourtProfileUpdateRequest(BaseModel):
    """BUG-114: update selected court profile and optionally regenerate the draft body."""

    court_profile: str | None = Field(default=None, max_length=64)
    regenerate: bool = False
    focus_note: str | None = Field(default=None, max_length=4000)


class DraftCourtProfileStateResponse(BaseModel):
    """BUG-112/114: persisted court profile state and missing-facts advisory."""

    draft_id: str
    court_profile_key: str | None = None
    generated_court_profile_key: str | None = None
    needs_profile_regeneration: bool = False
    missing_facts: list[str] = Field(default_factory=list)


class DraftReviewRequest(BaseModel):
    notes: str | None = Field(default=None, max_length=4000)
    court_rules_reviewed: bool | None = None


class IpDraftLifecycleRequest(BaseModel):
    reference: str = Field(min_length=1, max_length=255)
    occurred_at: datetime | None = None
    method: str | None = Field(default=None, max_length=120)
    notes: str | None = Field(default=None, max_length=4000)


class DraftEditRequest(BaseModel):
    body: str = Field(min_length=1, max_length=524_288)

    @field_validator("body")
    @classmethod
    def _validate_body(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Draft content must contain meaningful text.")
        validate_meaningful_text(
            cleaned,
            field_label="Draft content",
            required=True,
            min_length=3,
            max_length=524_288,
            allow_multiline=True,
        )
        return value


class DraftTitleUpdateRequest(BaseModel):
    title: str = Field(min_length=3, max_length=255)

    @field_validator("title")
    @classmethod
    def _validate_title(cls, value: str) -> str:
        return (
            validate_meaningful_text(
                value,
                field_label="Draft title",
                required=True,
                min_length=3,
                max_length=255,
            )
            or ""
        )


class _PersistedDraftRecord(BaseModel):
    @field_validator("created_at", "updated_at", mode="after", check_fields=False)
    @classmethod
    def persisted_utc(cls, value: datetime) -> datetime:
        # These persistence columns are UTC. SQLite drops their offset on read;
        # freshly created and reloaded records must have the same wire value.
        return value.replace(tzinfo=UTC) if value.tzinfo is None else value.astimezone(UTC)


class DraftVersionRecord(_PersistedDraftRecord):
    model_config = ConfigDict(from_attributes=True)

    id: str
    draft_id: str
    revision: int
    body: str
    citations: list[str]
    verified_citation_count: int
    summary: str | None
    generated_by_membership_id: str | None
    model_run_id: str | None
    template_manifest: dict
    context_manifest: dict
    source_manifest: list[dict]
    created_at: datetime


class DraftReviewRecord(_PersistedDraftRecord):
    model_config = ConfigDict(from_attributes=True)

    id: str
    draft_id: str
    version_id: str | None
    actor_membership_id: str | None
    action: DraftReviewActionLiteral
    notes: str | None
    metadata: dict
    created_at: datetime


class DraftRecord(_PersistedDraftRecord):
    model_config = ConfigDict(from_attributes=True)

    id: str
    company_id: str
    matter_id: str | None
    ip_docket_id: str | None
    ip_proceeding_id: str | None
    source_recommendation_id: str | None
    created_by_membership_id: str | None
    title: str
    draft_type: DraftTypeLiteral
    template_type: str | None
    status: DraftStatusLiteral
    review_required: bool
    current_version_id: str | None
    court_profile_key: str | None = None
    generated_court_profile_key: str | None = None
    needs_profile_regeneration: bool = False
    missing_facts: list[str] = Field(default_factory=list)
    versions: list[DraftVersionRecord]
    reviews: list[DraftReviewRecord]
    created_at: datetime
    updated_at: datetime


class DraftListResponse(BaseModel):
    drafts: list[DraftRecord]
    next_cursor: str | None = None


class IpPleadingTemplateRecord(BaseModel):
    key: str
    label: str
    version: str
    draft_type: DraftTypeLiteral
    allowed_sides: list[str]
    allowed_stages: list[str]
    jurisdictions: list[str]
    format_profile: str


class IpPleadingTemplateListResponse(BaseModel):
    templates: list[IpPleadingTemplateRecord]


class IpPleadingDraftCreateRequest(BaseModel):
    title: str = Field(min_length=3, max_length=255)
    template_key: str = Field(min_length=3, max_length=60)
    facts: dict | None = None

    @field_validator("title")
    @classmethod
    def _validate_title(cls, value: str) -> str:
        result = validate_meaningful_text(
            value,
            field_label="Draft title",
            required=True,
            min_length=3,
            max_length=255,
        )
        assert result is not None
        return result


class IpDraftValidationFindingRecord(BaseModel):
    code: str
    severity: Literal["warning", "blocker"]
    message: str
    references: list[str]


class IpDraftValidationReportRecord(BaseModel):
    draft_id: str
    version_id: str
    revision: int
    evaluated_at: datetime
    blocker_count: int
    warning_count: int
    placeholder_count: int
    source_count: int
    source_anchor_count: int
    exhibit_anchor_count: int
    can_approve: bool
    can_file: bool
    findings: list[IpDraftValidationFindingRecord]


class DraftDiffLineRecord(BaseModel):
    kind: Literal["equal", "insert", "delete", "replace"]
    prev_line_number: int | None
    next_line_number: int | None
    text: str


class DraftDiffHunkRecord(BaseModel):
    prev_start: int
    prev_length: int
    next_start: int
    next_length: int
    lines: list[DraftDiffLineRecord]


class DraftCompareRecord(BaseModel):
    draft_id: str
    prev_revision: int
    next_revision: int
    prev_version_id: str
    next_version_id: str
    hunks: list[DraftDiffHunkRecord]
    citations_added: list[str]
    citations_removed: list[str]
    citations_kept: list[str]
    lines_added: int
    lines_removed: int
    summary: str
