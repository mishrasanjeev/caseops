"""Pydantic v2 schemas for Phase 2 Research Intelligence, Point-in-Time Statutes & Analytics."""

from __future__ import annotations

from datetime import date
from typing import Any

from pydantic import BaseModel, Field


class CitationAliasRecord(BaseModel):
    alias_kind: str
    reporter_code: str
    citation_display: str
    normalized_alias: str
    court_code: str | None = None
    decision_year: int | None = None
    is_primary: bool = False
    confidence: int = 100
    source: str = "header_extractor"


class CitationAliasResolveRequest(BaseModel):
    citation: str = Field(..., min_length=2, max_length=255)


class CitationAliasResolveResponse(BaseModel):
    resolved: bool
    query: str
    normalized_query: str | None = None
    matched_via: str | None = None
    authority_document_id: str | None = None
    title: str | None = None
    court_name: str | None = None
    neutral_citation: str | None = None
    case_reference: str | None = None
    decision_year: int | None = None
    aliases: list[CitationAliasRecord] = Field(default_factory=list)


class CitationAliasSyncResponse(BaseModel):
    authority_document_id: str
    synced_count: int
    point_of_law_citations_updated: int
    aliases: list[CitationAliasRecord] = Field(default_factory=list)


class TribunalForumRecord(BaseModel):
    code: str
    full_name: str
    short_label: str
    parent_statute: str
    appellate_forum: str
    member_composition: str
    principal_seat: str
    benches: list[str]
    docket_prefixes: list[str]
    practice_domain: str


class TribunalRegistryListResponse(BaseModel):
    total_count: int
    tribunals: list[TribunalForumRecord]


class TribunalOrderParseRequest(BaseModel):
    order_text: str = Field(..., min_length=10, max_length=200_000)
    tribunal_hint: str | None = Field(default=None, max_length=32)


class TribunalOrderParseResponse(BaseModel):
    tribunal_code: str
    tribunal_name: str
    bench_location: str | None = None
    docket_number: str | None = None
    coram_judicial_members: list[str] = Field(default_factory=list)
    coram_technical_members: list[str] = Field(default_factory=list)
    statutory_provisions: list[str] = Field(default_factory=list)
    disposition_code: str
    operative_summary: str


class AuthorityEditorialMetadataResponse(BaseModel):
    id: str
    authority_document_id: str
    coram_size: int | None = None
    bench_type: str | None = None
    author_judge_name: str | None = None
    concurring_judges: list[str] = Field(default_factory=list)
    dissenting_judges: list[str] = Field(default_factory=list)
    disposition_code: str | None = None
    prevailing_party_side: str | None = None
    motion_vehicle_code: str | None = None
    filing_date: date | None = None
    disposal_days: int | None = None
    headnotes: list[dict[str, Any]] = Field(default_factory=list)
    counsel_appearances: list[dict[str, Any]] = Field(default_factory=list)
    doctrinal_quotes: list[dict[str, Any]] = Field(default_factory=list)
    pinpoint_page_map: dict[str, Any] = Field(default_factory=dict)
    extraction_method: str


class StatuteVersionRecord(BaseModel):
    id: str
    statute_id: str
    statute_section_id: str | None = None
    section_number: str
    version_label: str
    effective_from: date
    effective_to: date | None = None
    amending_act_title: str | None = None
    gazette_notification_ref: str | None = None
    section_text: str
    change_summary: str | None = None
    source_url: str | None = None
    is_current: bool


class RedlineTokenRecord(BaseModel):
    op: str
    text: str


class RedlineDiffRecord(BaseModel):
    tokens: list[RedlineTokenRecord]
    added_word_count: int
    removed_word_count: int
    unchanged_word_count: int
    similarity_ratio: float


class AvailableStatuteOption(BaseModel):
    statute_id: str
    short_name: str
    long_name: str


class StatutePointInTimeResponse(BaseModel):
    statute_id: str
    statute_short_name: str
    statute_long_name: str
    section_number: str
    as_of_date: date
    compare_to_date: date | None = None
    resolution_status: str
    active_version: StatuteVersionRecord | None = None
    compared_version: StatuteVersionRecord | None = None
    redline: RedlineDiffRecord | None = None
    timeline: list[StatuteVersionRecord] = Field(default_factory=list)
    available_sections: list[str] = Field(default_factory=list)
    available_statutes: list[AvailableStatuteOption] = Field(default_factory=list)


class RegulatoryCircularRecord(BaseModel):
    id: str
    regulator_code: str
    circular_number: str
    title: str
    document_kind: str
    issue_date: date
    effective_from: date | None = None
    legal_status: str
    superseded_by_ref: str | None = None
    supersedes_refs: list[str] = Field(default_factory=list)
    related_statute_codes: list[str] = Field(default_factory=list)
    summary: str
    body_text: str
    source_url: str
    content_sha256: str


class RegulatoryCircularListResponse(BaseModel):
    total_count: int
    circulars: list[RegulatoryCircularRecord]


class CircularSupersessionChainResponse(BaseModel):
    focus_circular: RegulatoryCircularRecord
    ancestors: list[RegulatoryCircularRecord] = Field(default_factory=list)
    successors: list[RegulatoryCircularRecord] = Field(default_factory=list)
    currently_in_force: RegulatoryCircularRecord | None = None
    chain: list[RegulatoryCircularRecord] = Field(default_factory=list)


class JudgeContextProfileRecord(BaseModel):
    judge_name: str
    court_name: str
    total_decisions: int
    authored_count: int
    concurring_count: int
    dissenting_count: int
    dissent_rate: float
    grant_count: int
    grant_rate: float
    wilson_ci_lower: float
    wilson_ci_upper: float
    top_cited_authorities: list[dict[str, Any]] = Field(default_factory=list)
    doctrinal_quotes: list[dict[str, Any]] = Field(default_factory=list)
    motion_breakdown: dict[str, int] = Field(default_factory=dict)
    sample_source: str


class JudgeContextAnalyticsResponse(BaseModel):
    total_count: int
    judges: list[JudgeContextProfileRecord]


class CounselFirmProfileRecord(BaseModel):
    entity_key: str
    display_name: str
    designation: str
    total_appearances: int
    petitioner_appearances: int
    respondent_appearances: int
    petitioner_share: float
    respondent_share: float
    win_count: int
    grant_rate: float
    wilson_ci_lower: float
    wilson_ci_upper: float
    appearances_by_forum: dict[str, int] = Field(default_factory=dict)
    bench_familiarity: list[dict[str, Any]] = Field(default_factory=list)
    top_motion_vehicles: list[str] = Field(default_factory=list)
    sample_source: str


class CounselFirmAnalyticsResponse(BaseModel):
    total_count: int
    counsel_entities: list[CounselFirmProfileRecord]


class MotionVehicleAnalyticsRecord(BaseModel):
    motion_code: str
    motion_label: str
    court_scope: str
    total_decided: int
    granted_count: int
    partial_grant_count: int
    dismissed_count: int
    grant_rate: float
    partial_grant_rate: float
    dismissal_rate: float
    wilson_ci_lower: float
    wilson_ci_upper: float
    duration_sample_size: int
    p25_days: float | None = None
    p50_median_days: float | None = None
    p75_days: float | None = None
    p90_days: float | None = None
    sample_source: str


class MotionVehicleAnalyticsResponse(BaseModel):
    total_count: int
    motions: list[MotionVehicleAnalyticsRecord]
