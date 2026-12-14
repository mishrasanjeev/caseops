"""Pydantic shapes for the GC intake queue (Sprint 8b BG-025)."""
from __future__ import annotations

from datetime import date, datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, EmailStr, Field, field_validator

from caseops_api.schemas.matters import (
    MATTER_CODE_ERROR,
    MATTER_CODE_PATTERN,
    normalize_matter_code,
)
from caseops_api.services.field_validation import (
    validate_calendar_date,
    validate_meaningful_text,
    validate_person_or_org_name,
)

IntakeStatusLiteral = Literal[
    "new", "triaging", "in_progress", "completed", "rejected"
]
IntakePriorityLiteral = Literal["low", "medium", "high", "urgent"]

# Common intake categories for corporate legal teams. Kept as a free
# string on the backend so firms can add their own; the literal here
# is the UI's default picklist.
IntakeCategoryLiteral = Literal[
    "contract_review",
    "policy_question",
    "litigation_support",
    "compliance",
    "employment",
    "ip_trademark",
    "m_and_a",
    "regulatory",
    "other",
]


def _blank_to_none(value: object) -> object:
    if isinstance(value, str):
        cleaned = value.strip()
        return cleaned or None
    return value


class IntakeRequestCreateRequest(BaseModel):
    title: str = Field(min_length=3, max_length=255)
    category: IntakeCategoryLiteral = "other"
    priority: IntakePriorityLiteral = "medium"
    requester_name: str = Field(min_length=2, max_length=255)
    requester_email: EmailStr | None = None
    business_unit: str | None = Field(default=None, min_length=2, max_length=120)
    description: str = Field(min_length=10, max_length=8000)
    desired_by: date | None = None

    @field_validator("business_unit", mode="before")
    @classmethod
    def _coerce_optional_blank(cls, value: object) -> object:
        return _blank_to_none(value)

    @field_validator("title", "requester_name", "description", mode="before")
    @classmethod
    def _strip_required(cls, value: object) -> object:
        if isinstance(value, str):
            return value.strip()
        return value

    @field_validator("title")
    @classmethod
    def _validate_title(cls, value: str) -> str:
        result = validate_meaningful_text(
            value, field_label="Title", required=True, min_length=3, max_length=255
        )
        assert result is not None
        return result

    @field_validator("requester_name")
    @classmethod
    def _validate_requester_name(cls, value: str) -> str:
        result = validate_person_or_org_name(
            value, field_label="Requester name", required=True, min_length=2, max_length=255
        )
        assert result is not None
        return result

    @field_validator("business_unit")
    @classmethod
    def _validate_business_unit(cls, value: str | None) -> str | None:
        return validate_meaningful_text(
            value, field_label="Business unit", required=False, min_length=2, max_length=120
        )

    @field_validator("description")
    @classmethod
    def _validate_description(cls, value: str) -> str:
        result = validate_meaningful_text(
            value,
            field_label="Description",
            required=True,
            min_length=10,
            max_length=8000,
            allow_multiline=True,
        )
        assert result is not None
        return result

    @field_validator("desired_by")
    @classmethod
    def _validate_desired_by(cls, value: date | None) -> date | None:
        return validate_calendar_date(value, field_label="Desired by date")


class IntakeRequestUpdateRequest(BaseModel):
    status: IntakeStatusLiteral | None = None
    priority: IntakePriorityLiteral | None = None
    assigned_to_membership_id: str | None = Field(default=None, min_length=0)
    triage_notes: str | None = Field(default=None, max_length=8000)

    @field_validator("triage_notes", mode="before")
    @classmethod
    def _coerce_triage_notes(cls, value: object) -> object:
        return _blank_to_none(value)

    @field_validator("triage_notes")
    @classmethod
    def _validate_triage_notes(cls, value: str | None) -> str | None:
        return validate_meaningful_text(
            value,
            field_label="Triage notes",
            required=False,
            min_length=2,
            max_length=8000,
            allow_multiline=True,
        )


class IntakeRequestPromoteRequest(BaseModel):
    """Promote an intake request into a real Matter. Status flips to
    ``in_progress`` and ``linked_matter_id`` is set.
    """

    matter_code: str = Field(
        min_length=2,
        max_length=40,
        json_schema_extra={"pattern": MATTER_CODE_PATTERN.pattern},
    )
    matter_title: str | None = Field(default=None, min_length=3, max_length=255)
    practice_area: str | None = Field(default=None, max_length=120)
    forum_level: Literal["lower_court", "high_court", "supreme_court", "tribunal"] = (
        "high_court"
    )

    @field_validator("matter_title", "practice_area", mode="before")
    @classmethod
    def _coerce_optional_promote_text(cls, value: object) -> object:
        return _blank_to_none(value)

    @field_validator("matter_title")
    @classmethod
    def _validate_matter_title(cls, value: str | None) -> str | None:
        return validate_meaningful_text(
            value, field_label="Matter title", required=False, min_length=3, max_length=255
        )

    @field_validator("practice_area")
    @classmethod
    def _validate_practice_area(cls, value: str | None) -> str | None:
        return validate_meaningful_text(
            value, field_label="Practice area", required=False, min_length=2, max_length=120
        )

    @field_validator("matter_code", mode="before")
    @classmethod
    def normalize_intake_matter_code(cls, value: object) -> str:
        normalized = normalize_matter_code(value)
        if len(normalized) > 40:
            raise ValueError("Matter code must be at most 40 characters.")
        if not MATTER_CODE_PATTERN.fullmatch(normalized):
            raise ValueError(MATTER_CODE_ERROR)
        return normalized


class IntakeRequestRecord(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    company_id: str
    submitted_by_membership_id: str | None
    submitted_by_name: str | None
    assigned_to_membership_id: str | None
    assigned_to_name: str | None
    linked_matter_id: str | None
    linked_matter_code: str | None
    # True only when POST .../promote would accept this request now.
    promotable: bool
    title: str
    category: str
    priority: IntakePriorityLiteral
    status: IntakeStatusLiteral
    requester_name: str
    requester_email: str | None
    business_unit: str | None
    description: str
    desired_by: date | None
    triage_notes: str | None
    created_at: datetime
    updated_at: datetime


class IntakeRequestListResponse(BaseModel):
    requests: list[IntakeRequestRecord]
