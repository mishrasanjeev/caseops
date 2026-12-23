from __future__ import annotations

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

from caseops_api.services.field_validation import validate_meaningful_text

MatterTagColorKeyLiteral = Literal["slate", "red", "amber", "green", "blue", "violet"]
MatterTagAssignmentSourceLiteral = Literal["manual", "suggested", "bulk", "import"]


class MatterTagCreateRequest(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    slug: str | None = Field(
        default=None,
        min_length=2,
        max_length=120,
        pattern=r"^[a-z0-9-]+$",
    )
    color_key: MatterTagColorKeyLiteral | None = None

    @field_validator("name")
    @classmethod
    def _validate_name(cls, value: str) -> str:
        result = validate_meaningful_text(
            value, field_label="Tag name", required=True, min_length=2, max_length=120
        )
        assert result is not None
        return result


class MatterTagUpdateRequest(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=120)
    color_key: MatterTagColorKeyLiteral | None = None

    @field_validator("name")
    @classmethod
    def _validate_name(cls, value: str | None) -> str | None:
        return validate_meaningful_text(
            value, field_label="Tag name", required=False, min_length=2, max_length=120
        )


class MatterTagRecord(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    company_id: str
    name: str
    slug: str
    color_key: str | None
    created_at: datetime


class MatterTagListResponse(BaseModel):
    tags: list[MatterTagRecord]


class MatterTagAssignmentCreateRequest(BaseModel):
    tag_id: str = Field(min_length=1)
    source: MatterTagAssignmentSourceLiteral = "manual"


class MatterTagAssignmentRecord(BaseModel):
    id: str
    matter_id: str
    tag: MatterTagRecord
    source: MatterTagAssignmentSourceLiteral
    created_at: datetime


class MatterBulkTagAssignRequest(BaseModel):
    matter_ids: list[str] = Field(min_length=1, max_length=200)
    tag_id: str = Field(min_length=1)
    source: MatterTagAssignmentSourceLiteral = "bulk"


class MatterBulkTagAssignResponse(BaseModel):
    assigned_count: int
    skipped_count: int
    assignments: list[MatterTagAssignmentRecord]


class MatterTagSuggestionRecord(BaseModel):
    name: str
    slug: str
    source: Literal["client_name", "opposing_party", "known_client"]
    existing_tag_id: str | None = None


class MatterTagSuggestionsResponse(BaseModel):
    matter_id: str
    suggestions: list[MatterTagSuggestionRecord]
