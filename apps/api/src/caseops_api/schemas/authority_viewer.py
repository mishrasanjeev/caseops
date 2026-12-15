"""Read contract for the in-app judgment viewer (J05/J06, US-014G, FT-023B)."""

from __future__ import annotations

from datetime import date, datetime
from typing import Literal

from pydantic import BaseModel, Field

from caseops_api.schemas.source_actions import SourceActionRecord

AuthorityTextState = Literal["available", "withheld", "not_extracted"]
AuthorityPageBoundaries = Literal["source_page_markers", "not_preserved"]


class AuthorityDocumentPage(BaseModel):
    """One printed page of the judgment, or the whole text when pages are unknown."""

    page_number: int | None = Field(
        default=None,
        description=(
            "The page number printed in the judgment ('Page N of M'); null when the "
            "extracted text kept no page boundaries."
        ),
    )
    text: str


class AuthorityDocumentViewResponse(BaseModel):
    id: str
    title: str
    court_name: str
    forum_level: str
    document_type: str
    bench_name: str | None
    judges: list[str] = Field(default_factory=list)
    decision_date: date | None
    case_reference: str | None
    case_number: str | None
    neutral_citation: str | None
    sections_cited: list[str] = Field(default_factory=list)
    summary: str | None
    source: str
    source_label: str
    source_file_name: str | None = Field(
        default=None,
        description="The court PDF the text was extracted from, when that is all the "
        "record holds. Display text only; it is never a link.",
    )
    original_file_retained: bool
    provenance_note: str
    source_action: SourceActionRecord
    legal_review_status: str
    text_state: AuthorityTextState
    text_withheld_reason: str | None = None
    page_boundaries: AuthorityPageBoundaries
    stated_page_count: int | None = None
    pages: list[AuthorityDocumentPage] = Field(default_factory=list)
    text_char_count: int
    text_truncated: bool
    has_ocr_encoding_artifacts: bool = False
    text_quality_warning: str | None = None
    ingested_at: datetime
    retrieved_at: datetime | None = None


__all__ = [
    "AuthorityDocumentPage",
    "AuthorityDocumentViewResponse",
    "AuthorityPageBoundaries",
    "AuthorityTextState",
]
