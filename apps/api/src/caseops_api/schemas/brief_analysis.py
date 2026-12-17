"""Schemas for Opposing Brief & Pleading Analyzer (GAP-23, GAP-24, GAP-25)."""

from __future__ import annotations

from datetime import date, datetime
from typing import Literal

from pydantic import BaseModel, Field, field_validator

from caseops_api.schemas.authorities import (
    AuthorityCitationSignalColorLiteral,
    AuthorityForumLevelLiteral,
)
from caseops_api.services.statute_crosswalk import StatuteCrosswalkEntry

MAX_BRIEF_TEXT_CHARS = 250_000
MIN_BRIEF_TEXT_CHARS = 20
MAX_BRIEF_UPLOAD_BYTES = 15 * 1024 * 1024

QuoteVerificationStatusLiteral = Literal[
    "exact_match",
    "ellipsis_omission_risk",
    "quote_mismatch",
    "source_not_in_corpus",
]

CounterAuthorityReasonLiteral = Literal[
    "overrules_opponent_authority",
    "questions_opponent_authority",
    "distinguishes_opponent_authority",
    "binding_counter_precedent",
]


class BriefAnalysisRequest(BaseModel):
    title: str | None = Field(default=None, max_length=240)
    brief_text: str = Field(min_length=MIN_BRIEF_TEXT_CHARS, max_length=MAX_BRIEF_TEXT_CHARS)
    forum_level: AuthorityForumLevelLiteral | None = None
    court_name: str | None = Field(default=None, max_length=255)
    matter_id: str | None = Field(default=None, max_length=64)

    @field_validator("brief_text")
    @classmethod
    def _validate_brief_text(cls, value: str) -> str:
        cleaned = value.strip()
        if len(cleaned) < MIN_BRIEF_TEXT_CHARS:
            raise ValueError(
                f"brief_text must contain at least {MIN_BRIEF_TEXT_CHARS} "
                "non-whitespace characters."
            )
        return cleaned

    @field_validator("title", "court_name", "matter_id", mode="before")
    @classmethod
    def _strip_optional_strings(cls, value: object) -> object:
        if isinstance(value, str):
            stripped = value.strip()
            return stripped or None
        return value


class BriefFileExtractionResponse(BaseModel):
    filename: str
    file_extension: Literal["pdf", "docx", "txt"]
    byte_size: int
    char_count: int
    truncated: bool = False
    virus_scan_status: str
    extracted_text: str


class BriefAnalysisSummaryKpis(BaseModel):
    citations_audited: int = 0
    corpus_resolved_citations: int = 0
    unresolved_external_citations: int = 0
    supra_or_ibid_resolved: int = 0
    adverse_or_caution_signals: int = 0
    overruled_or_adverse_count: int = 0
    quotes_audited: int = 0
    exact_quote_matches: int = 0
    quote_discrepancies: int = 0
    statutes_extracted: int = 0
    new_code_crosswalk_matches: int = 0
    counter_authorities_found: int = 0


class BriefAdverseCitingSample(BaseModel):
    citing_authority_id: str
    citing_title: str
    citing_citation: str | None = None
    citing_court_name: str | None = None
    citing_decision_date: date | None = None
    treatment: str
    treatment_label: str
    evidence_text: str | None = None


class BriefCitedAuthorityAuditItem(BaseModel):
    citation_key: str
    extracted_citation: str
    party_title: str | None = None
    reporter_or_neutral: str | None = None
    occurrence_count: int = 1
    supra_mentions_resolved: int = 0
    context_excerpt: str
    resolved_in_corpus: bool = False
    authority_document_id: str | None = None
    resolved_title: str | None = None
    court_name: str | None = None
    forum_level: AuthorityForumLevelLiteral | None = None
    decision_date: date | None = None
    canonical_citation: str | None = None
    signal_color: AuthorityCitationSignalColorLiteral = "grey"
    signal_label: str = "Not in corpus"
    is_adverse: bool = False
    is_caution: bool = False
    worst_treatment: str | None = None
    adverse_count: int = 0
    total_incoming_citations: int = 0
    adverse_citing_samples: list[BriefAdverseCitingSample] = Field(default_factory=list)
    viewer_href: str | None = None


class BriefQuoteAuditItem(BaseModel):
    quote_index: int
    quoted_text: str
    attributed_citation: str
    authority_document_id: str | None = None
    resolved_authority_title: str | None = None
    verification_status: QuoteVerificationStatusLiteral
    verification_label: str
    similarity_score: float | None = None
    actual_corpus_passage: str | None = None
    paragraph_ref: str | None = None
    omitted_text: str | None = None
    detected_qualifiers: list[str] = Field(default_factory=list)
    finding_note: str
    viewer_href: str | None = None


class BriefStatuteAuditItem(BaseModel):
    statute_id: str
    statute_short_name: str
    section_number: str
    canonical_provision: str
    occurrence_count: int = 1
    is_repealed_code: bool = False
    crosswalk_entries: list[StatuteCrosswalkEntry] = Field(default_factory=list)


class BriefContestedProposition(BaseModel):
    index: int
    proposition_text: str
    related_statutes: list[str] = Field(default_factory=list)
    related_citations: list[str] = Field(default_factory=list)


class BriefCounterAuthorityItem(BaseModel):
    authority_document_id: str
    title: str
    court_name: str
    forum_level: AuthorityForumLevelLiteral
    decision_date: date | None = None
    citation: str | None = None
    signal_color: AuthorityCitationSignalColorLiteral = "grey"
    signal_label: str = "Not checked"
    recommendation_kind: CounterAuthorityReasonLiteral
    recommendation_label: str
    addresses_proposition: str
    targets_opponent_citation: str | None = None
    verbatim_passage: str
    viewer_href: str


class BriefAnalysisResponse(BaseModel):
    title: str
    generated_at: datetime
    char_count: int
    summary: BriefAnalysisSummaryKpis
    contested_propositions: list[BriefContestedProposition] = Field(default_factory=list)
    cited_authorities: list[BriefCitedAuthorityAuditItem] = Field(default_factory=list)
    quote_audits: list[BriefQuoteAuditItem] = Field(default_factory=list)
    statute_references: list[BriefStatuteAuditItem] = Field(default_factory=list)
    counter_authorities: list[BriefCounterAuthorityItem] = Field(default_factory=list)


__all__ = [
    "BriefAdverseCitingSample",
    "BriefAnalysisRequest",
    "BriefAnalysisResponse",
    "BriefAnalysisSummaryKpis",
    "BriefCitedAuthorityAuditItem",
    "BriefContestedProposition",
    "BriefCounterAuthorityItem",
    "BriefFileExtractionResponse",
    "BriefQuoteAuditItem",
    "BriefStatuteAuditItem",
    "CounterAuthorityReasonLiteral",
    "MAX_BRIEF_TEXT_CHARS",
    "MAX_BRIEF_UPLOAD_BYTES",
    "MIN_BRIEF_TEXT_CHARS",
    "QuoteVerificationStatusLiteral",
]
