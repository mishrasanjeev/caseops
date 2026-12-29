"""Court, forum catalog, and judge descriptive analytics service."""

from __future__ import annotations

import hashlib
import json
import re
from base64 import urlsafe_b64decode, urlsafe_b64encode
from binascii import Error as BinasciiError
from collections import Counter, OrderedDict
from datetime import date, datetime
from threading import Lock
from time import perf_counter
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import and_, case, func, or_, select
from sqlalchemy.orm import selectinload

from caseops_api.core.errors import NotFoundError, UnprocessableDomainError
from caseops_api.db.models import (
    AuthorityDocument,
    AuthorityDocumentChunk,
    Court,
    ForumCatalogAlias,
    ForumCatalogEntry,
    Judge,
    JudgeAlias,
    JudgeAppointment,
    JudgeDecisionIndex,
    Matter,
)
from caseops_api.schemas.source_actions import SourceActionRecord
from caseops_api.services.corpus_ingest import HC_COURT_CATALOG
from caseops_api.services.forum_catalog import (
    active_verified_aliases,
    normalize_forum_catalog_value,
)
from caseops_api.services.matter_access import visible_matters_filter
from caseops_api.services.session_context import SessionContext
from caseops_api.services.source_actions import (
    authority_source_verified,
    inspect_source_action,
    inspect_source_target_action,
    is_official_source_reference,
    judge_appointment_source_verified,
)

_ANALYTICS_MIN_SAMPLE_SIZE = 5
_ANALYTICS_CASE_LIST_LIMIT = 25
_ANALYTICS_WORKING_SET_LIMIT = 500
_MAX_SUMMARY_PREVIEW_CHARS = 280
_MAX_SECTION_LABEL_CHARS = 100
_COURT_PROFILE_CACHE_TTL_SECONDS = 300.0
_COURT_PROFILE_CACHE_MAX_ENTRIES = 256
_COURT_PROFILE_CACHE_LOCK = Lock()
_COURT_PROFILE_CACHE: OrderedDict[
    tuple[str, str],
    tuple[float, int, Any, list[Any]],
] = OrderedDict()


def clear_court_profile_cache() -> None:
    with _COURT_PROFILE_CACHE_LOCK:
        _COURT_PROFILE_CACHE.clear()


def _court_profile_bind_key(session: Any) -> str | None:
    try:
        bind = (
            session.get_bind()
            if hasattr(session, "get_bind")
            else getattr(session, "bind", None)
        )
        if bind is None or getattr(getattr(bind, "dialect", None), "name", None) != "postgresql":
            return None
        url = str(getattr(bind, "url", "") or "")
        if not url:
            return None
        return hashlib.sha256(url.encode("utf-8")).hexdigest()[:16]
    except Exception:
        return None
_ANALYTICS_DISCLAIMER = (
    "Descriptive historical context from indexed source records only; not legal "
    "advice, not a forecast, and not a forum-selection recommendation."
)
_JUDGE_COVERAGE_DISCLAIMER = (
    "Coverage is limited to source records mapped to this canonical judge identity. "
    "Low-confidence mappings remain visible for review but are excluded from analytics."
)


# Section-header -> practice-area mapping. Narrow on purpose: we'd
# rather label 60 % of authorities accurately than label 100 %
# badly. Users can click through to see actual sections cited.
_PRACTICE_AREAS: list[tuple[str, re.Pattern[str]]] = [
    (
        "Bail / Custody",
        re.compile(
            r"\b(?:bail|438|439|437|482|483|bnss\s+sec(?:tion)?\s+(?:43[789]|48[23])|"
            r"crpc\s+sec(?:tion)?\s+(?:43[789]|48[23]))\b",
            re.IGNORECASE,
        ),
    ),
    (
        "Criminal (other)",
        re.compile(
            r"\b(?:ipc|bns\b|indian\s+penal\s+code|bharatiya\s+nyaya|"
            r"pocso|ndps|pmla|uapa|mcoca)\b",
            re.IGNORECASE,
        ),
    ),
    (
        "Civil / Contract",
        re.compile(
            r"\b(?:specific\s+relief|indian\s+contract\s+act|transfer\s+of\s+property|"
            r"cpc|civil\s+procedure)\b",
            re.IGNORECASE,
        ),
    ),
    (
        "Constitutional",
        re.compile(
            r"\b(?:art(?:icle)?\s*(?:14|19|21|32|226|227)|constitution\s+of\s+india)\b",
            re.IGNORECASE,
        ),
    ),
    (
        "Commercial / Arbitration",
        re.compile(
            r"\b(?:arbitration|commercial\s+courts|companies\s+act|ibc|"
            r"insolvency\s+and\s+bankruptcy)\b",
            re.IGNORECASE,
        ),
    ),
    (
        "Family / Matrimonial",
        re.compile(
            r"\b(?:hindu\s+marriage|special\s+marriage|domestic\s+violence|"
            r"guardian|cpc\s+sec(?:tion)?\s+125|498a|498\-?a)\b",
            re.IGNORECASE,
        ),
    ),
    (
        "Tax / Revenue",
        re.compile(
            r"\b(?:income\s+tax|gst|customs|excise|service\s+tax)\b",
            re.IGNORECASE,
        ),
    ),
    (
        "Service / Employment",
        re.compile(
            r"\b(?:service\s+rules|industrial\s+disputes|id\s+act|"
            r"cat|central\s+administrative\s+tribunal)\b",
            re.IGNORECASE,
        ),
    ),
    (
        "Writ / PIL",
        re.compile(
            r"\b(?:writ\s+petition|public\s+interest\s+litigation|pil)\b",
            re.IGNORECASE,
        ),
    ),
    (
        "Property / Land",
        re.compile(
            r"\b(?:land\s+acquisition|ceiling\s+act|registration\s+act|"
            r"benami|evacuee\s+property)\b",
            re.IGNORECASE,
        ),
    ),
]


class CourtRecord(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    name: str
    short_name: str
    forum_level: str
    jurisdiction: str | None
    seat_city: str | None
    hc_catalog_key: str | None
    is_active: bool
    created_at: datetime


class JudgeRecord(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    court_id: str
    full_name: str
    honorific: str | None
    current_position: str | None
    is_active: bool


class JudgeListRecord(JudgeRecord):
    mapped_authority_count: int = 0
    analytics_eligible_authority_count: int = 0


class CourtsListResponse(BaseModel):
    courts: list[CourtRecord]


class JudgesListResponse(BaseModel):
    court_id: str
    judges: list[JudgeListRecord]


class ForumCatalogEntryRecord(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    parent_id: str | None
    court_id: str | None
    name: str
    forum_type: str
    forum_level: str
    state: str | None
    district: str | None
    city: str | None
    consumer_level: str | None
    source_name: str
    source_url: str | None
    lineage: str
    display_order: int
    aliases: list[str] = Field(default_factory=list)


class ForumCatalogResolveResponse(BaseModel):
    status: Literal["resolved", "ambiguous", "not_found"]
    normalized_query: str
    resolved_entry: ForumCatalogEntryRecord | None = None
    candidates: list[ForumCatalogEntryRecord] = Field(default_factory=list)


class ForumCatalogResponse(BaseModel):
    entries: list[ForumCatalogEntryRecord]


class AuthorityStub(BaseModel):
    id: str
    title: str
    decision_date: str | None
    case_reference: str | None
    neutral_citation: str | None


class MappedJudgeAuthorityRecord(AuthorityStub):
    court_name: str
    bench_name: str | None
    source: str
    source_reference: str | None
    source_action: SourceActionRecord
    mapping_confidence: str
    mapping_status: str
    mapping_evidence: dict[str, Any] | None = None
    raw_judge_name: str | None
    role: str
    analytics_eligible: bool


JudgeCoverageState = Literal[
    "mapped_results",
    "no_filter_matches",
    "no_judgments_for_judge",
    "no_mapped_corpus",
]


class JudgeAuthoritiesResponse(BaseModel):
    judge_id: str
    authorities: list[MappedJudgeAuthorityRecord]
    returned_count: int
    has_more: bool
    next_cursor: str | None
    mapped_authority_count: int
    analytics_eligible_authority_count: int
    coverage_state: JudgeCoverageState
    coverage_disclaimer: str = _JUDGE_COVERAGE_DISCLAIMER


class AnalyticsCount(BaseModel):
    label: str
    count: int


class PracticeAreaTrendPoint(BaseModel):
    year: int
    area: str
    count: int


class AuthorityAnalyticsCase(BaseModel):
    id: str
    title: str
    court_name: str
    bench_name: str | None
    decision_date: str | None
    case_reference: str | None
    neutral_citation: str | None
    source: str
    source_reference: str | None
    practice_area: str
    statutes_or_sections: list[str] = Field(default_factory=list)
    summary_preview: str | None = None
    source_action: SourceActionRecord


class DescriptiveAnalytics(BaseModel):
    disclaimer: str
    sample_size: int
    analyzed_document_count: int
    sample_size_threshold: int
    sample_size_label: str
    pattern_claims_suppressed: bool
    limitations: list[str] = Field(default_factory=list)
    case_list: list[AuthorityAnalyticsCase] = Field(default_factory=list)
    practice_area_counts: list[AnalyticsCount] = Field(default_factory=list)
    statute_counts: list[AnalyticsCount] = Field(default_factory=list)
    court_counts: list[AnalyticsCount] = Field(default_factory=list)
    practice_area_trends: list[PracticeAreaTrendPoint] = Field(default_factory=list)


class CourtProfileResponse(BaseModel):
    court: CourtRecord
    judges: list[JudgeListRecord]
    portfolio_matter_count: int
    authority_document_count: int
    recent_authorities: list[AuthorityStub]
    analytics: DescriptiveAnalytics | None = None


class PracticeAreaCount(BaseModel):
    area: str
    count: int


class DecisionVolumePoint(BaseModel):
    year: int
    count: int


class JudgeAppointmentRecord(BaseModel):
    """Slice A (MOD-TS-001-B) — one row of a judge's career timeline."""

    model_config = ConfigDict(from_attributes=True)

    id: str
    court_id: str
    court_name: str  # populated by the route from a Court join
    role: str
    start_date: str | None
    end_date: str | None
    source_url: str | None
    source_evidence_text: str | None
    source_action: SourceActionRecord


class JudgeProfileAliasRecord(BaseModel):
    id: str
    alias_text: str
    source: str
    source_url: str | None
    source_action: SourceActionRecord


class JudgeProfileResponse(BaseModel):
    judge: JudgeRecord
    court: CourtRecord
    identity_source_action: SourceActionRecord
    aliases: list[JudgeProfileAliasRecord] = Field(default_factory=list)
    portfolio_matter_count: int
    authority_document_count: int
    analytics_eligible_authority_count: int
    mapping_coverage_percent: int
    coverage_state: JudgeCoverageState
    coverage_disclaimer: str = _JUDGE_COVERAGE_DISCLAIMER
    recent_authorities: list[MappedJudgeAuthorityRecord]
    recent_authorities_has_more: bool = False
    recent_authorities_next_cursor: str | None = None
    analytics: DescriptiveAnalytics | None = None
    # Layer-2 derived tiles. `practice_areas` is a histogram of sections /
    # statutes cited in this judge's judgments (pulled from
    # authority_document_chunks.sections_cited_json). Empty list when
    # no Layer-2-processed authorities match.
    practice_areas: list[PracticeAreaCount] = Field(default_factory=list)
    # Decisions per calendar year over the judge's tenure, oldest-first.
    decision_volume: list[DecisionVolumePoint] = Field(default_factory=list)
    # Earliest / latest decision dates we have for this judge (for a
    # "tenure" tile). ISO yyyy-mm-dd.
    earliest_decision_date: str | None = None
    latest_decision_date: str | None = None
    # Compatibility alias for older web bundles. It now means the share of
    # canonical mappings eligible for descriptive analytics.
    structured_match_coverage_percent: int = 0
    # Slice A (MOD-TS-001-B, 2026-04-25). Career history per
    # judge_appointments table, oldest-first. Empty array when no
    # career data has been backfilled yet (e.g. an HC judge before
    # the per-HC scraper runs). UI shows "Career history not yet
    # recorded" when empty.
    career: list[JudgeAppointmentRecord] = Field(default_factory=list)


class JudgeAliasRecord(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: str
    judge_id: str
    judge_full_name: str
    court_id: str
    court_short_name: str
    alias_text: str
    source: str
    created_at: str


class JudgeAliasListResponse(BaseModel):
    aliases: list[JudgeAliasRecord]
    judge_count: int
    alias_count: int


def _practice_area_histogram(
    session: Any, *, judge_filter: Any, limit: int = 8
) -> list[tuple[str, int]]:
    """Bucket this judge's authorities by practice area.

    Pulls the bounded latest working set's concatenated ``sections_cited_json``
    from the chunks table, classifies against the ``_PRACTICE_AREAS`` patterns,
    and returns (area, count) sorted by count desc. Any unclassifiable document
    rolls up under "Other".
    """
    bounded_authorities = (
        select(AuthorityDocument.id)
        .where(judge_filter)
        .order_by(
            AuthorityDocument.decision_date.desc().nulls_last(),
            AuthorityDocument.id.desc(),
        )
        .limit(_ANALYTICS_WORKING_SET_LIMIT)
        .subquery()
    )
    rows = session.execute(
        select(
            bounded_authorities.c.id,
            func.string_agg(AuthorityDocumentChunk.sections_cited_json, " ").label("sections_blob"),
        )
        .join(
            AuthorityDocumentChunk,
            AuthorityDocumentChunk.authority_document_id == bounded_authorities.c.id,
        )
        .where(AuthorityDocumentChunk.sections_cited_json.is_not(None))
        .group_by(bounded_authorities.c.id)
    ).all()

    tally: Counter[str] = Counter()
    for _doc_id, blob in rows:
        if not blob:
            continue
        hit = False
        for area, rx in _PRACTICE_AREAS:
            if rx.search(blob):
                tally[area] += 1
                hit = True
                break  # one bucket per doc
        if not hit:
            tally["Other"] += 1

    return tally.most_common(limit)


def _collapse_space(value: str | None) -> str:
    return re.sub(r"\s+", " ", value or "").strip()


def _bounded_text(value: str | None, *, max_chars: int) -> str | None:
    text = _collapse_space(value)
    if not text:
        return None
    if len(text) <= max_chars:
        return text
    return f"{text[: max_chars - 1].rstrip()}..."


def _practice_area_from_blob(blob: str | None) -> str:
    text = _collapse_space(blob)
    if not text:
        return "Other"
    for area, rx in _PRACTICE_AREAS:
        if rx.search(text):
            return area
    return "Other"


def _iter_json_strings(value: Any) -> list[str]:
    if value is None:
        return []
    if isinstance(value, str):
        text = _collapse_space(value)
        return [text] if text else []
    if isinstance(value, list):
        labels: list[str] = []
        for item in value:
            labels.extend(_iter_json_strings(item))
        return labels
    if isinstance(value, dict):
        preferred = (
            "label",
            "section",
            "section_name",
            "section_number",
            "statute",
            "act",
            "title",
            "name",
        )
        labels = []
        for key in preferred:
            if key in value:
                labels.extend(_iter_json_strings(value[key]))
        if labels:
            return labels
        for item in value.values():
            labels.extend(_iter_json_strings(item))
        return labels
    return [_collapse_space(str(value))]


def _section_labels(sections_json: str | None, *, limit: int = 12) -> list[str]:
    raw = _collapse_space(sections_json)
    if not raw:
        return []
    try:
        parsed: Any = json.loads(raw)
        candidates = _iter_json_strings(parsed)
    except json.JSONDecodeError:
        candidates = re.split(r"[;\n|]+", raw)

    labels: list[str] = []
    seen: set[str] = set()
    for candidate in candidates:
        label = _bounded_text(candidate, max_chars=_MAX_SECTION_LABEL_CHARS)
        if not label:
            continue
        key = label.casefold()
        if key in seen:
            continue
        seen.add(key)
        labels.append(label)
        if len(labels) >= limit:
            break
    return labels


def _statute_label(section_label: str) -> str:
    text = _collapse_space(section_label)
    if not text:
        return "Unspecified statute"
    act_patterns = (
        (r"negotiable\s+instruments\s+act", "Negotiable Instruments Act"),
        (r"arbitration(?:\s+and\s+conciliation)?\s+act", "Arbitration Act"),
        (r"indian\s+contract\s+act|contract\s+act", "Indian Contract Act"),
        (r"specific\s+relief\s+act", "Specific Relief Act"),
        (r"companies\s+act", "Companies Act"),
        (r"insolvency|bankruptcy|ibc", "Insolvency and Bankruptcy Code"),
        (r"income\s+tax\s+act", "Income Tax Act"),
        (r"goods\s+and\s+services\s+tax|gst", "GST law"),
        (r"constitution\s+of\s+india|article\s+\d+", "Constitution of India"),
        (r"criminal\s+procedure|crpc", "Code of Criminal Procedure"),
        (r"civil\s+procedure|cpc", "Code of Civil Procedure"),
        (r"indian\s+penal\s+code|ipc", "Indian Penal Code"),
        (r"bharatiya\s+nyaya\s+sanhita|bns\b", "Bharatiya Nyaya Sanhita"),
        (r"bnss\b|bharatiya\s+nagarik\s+suraksha", "BNSS"),
        (r"ndps", "NDPS Act"),
        (r"pmla", "PMLA"),
        (r"uapa", "UAPA"),
    )
    for pattern, label in act_patterns:
        if re.search(pattern, text, flags=re.IGNORECASE):
            return label
    return text


def _count_models(counter: Counter[str], *, limit: int = 10) -> list[AnalyticsCount]:
    return [
        AnalyticsCount(label=label, count=count)
        for label, count in sorted(
            counter.items(), key=lambda item: (-item[1], item[0].casefold())
        )[:limit]
    ]


def _analytics_limitations(
    *,
    sample_size: int,
    analyzed_document_count: int,
    missing_source_reference_count: int,
) -> list[str]:
    limitations = ["Counts are descriptive metadata from indexed authority records."]
    if sample_size < _ANALYTICS_MIN_SAMPLE_SIZE:
        limitations.append(
            "Sample size is below the threshold for pattern language; review the "
            "case list rather than inferring tendencies."
        )
    if analyzed_document_count < sample_size:
        limitations.append(
            f"Case and count details use the latest {analyzed_document_count} "
            f"of {sample_size} indexed authorities."
        )
    if missing_source_reference_count:
        limitations.append("Some authorities do not yet have source links in the catalog metadata.")
    return limitations


def _authority_rows_for_filter(session: Any, authority_filter: Any) -> list[Any]:
    return list(
        session.execute(
            select(
                AuthorityDocument.id,
                AuthorityDocument.title,
                AuthorityDocument.court_name,
                AuthorityDocument.bench_name,
                AuthorityDocument.decision_date,
                AuthorityDocument.case_reference,
                AuthorityDocument.neutral_citation,
                AuthorityDocument.source,
                AuthorityDocument.source_reference,
                AuthorityDocument.summary,
                AuthorityDocument.sections_cited_json,
            )
            .where(authority_filter)
            .order_by(AuthorityDocument.decision_date.desc().nulls_last())
            .limit(_ANALYTICS_WORKING_SET_LIMIT)
        ).all()
    )


def _build_descriptive_analytics(
    *,
    rows: list[Any],
    sample_size: int,
    include_court_counts: bool,
) -> DescriptiveAnalytics:
    missing_source_reference_count = sum(1 for row in rows if not row.source_reference)
    pattern_claims_suppressed = sample_size < _ANALYTICS_MIN_SAMPLE_SIZE
    practice_counts: Counter[str] = Counter()
    statute_counts: Counter[str] = Counter()
    court_counts: Counter[str] = Counter()
    trend_counts: Counter[tuple[int, str]] = Counter()
    case_list: list[AuthorityAnalyticsCase] = []

    for index, row in enumerate(rows):
        sections = _section_labels(row.sections_cited_json)
        sections_blob = " ".join(sections) or row.sections_cited_json
        practice_area = _practice_area_from_blob(sections_blob)
        practice_counts[practice_area] += 1
        if row.court_name:
            court_counts[row.court_name] += 1
        for section in sections:
            statute_counts[_statute_label(section)] += 1
        if row.decision_date and not pattern_claims_suppressed:
            trend_counts[(row.decision_date.year, practice_area)] += 1
        if index < _ANALYTICS_CASE_LIST_LIMIT:
            case_list.append(
                AuthorityAnalyticsCase(
                    id=row.id,
                    title=row.title,
                    court_name=row.court_name,
                    bench_name=row.bench_name,
                    decision_date=(row.decision_date.isoformat() if row.decision_date else None),
                    case_reference=row.case_reference,
                    neutral_citation=row.neutral_citation,
                    source=row.source,
                    source_reference=row.source_reference,
                    source_action=inspect_source_target_action(
                        row.source_reference,
                        target_type="authority_document",
                        target_id=row.id,
                        verified=authority_source_verified(row.source, row.source_reference),
                    ),
                    practice_area=practice_area,
                    statutes_or_sections=sections[:6],
                    summary_preview=_bounded_text(
                        row.summary, max_chars=_MAX_SUMMARY_PREVIEW_CHARS
                    ),
                )
            )

    trend_points = [
        PracticeAreaTrendPoint(year=year, area=area, count=count)
        for (year, area), count in sorted(
            trend_counts.items(), key=lambda item: (item[0][0], item[0][1])
        )[:24]
    ]

    return DescriptiveAnalytics(
        disclaimer=_ANALYTICS_DISCLAIMER,
        sample_size=sample_size,
        analyzed_document_count=len(rows),
        sample_size_threshold=_ANALYTICS_MIN_SAMPLE_SIZE,
        sample_size_label=("insufficient" if pattern_claims_suppressed else "descriptive"),
        pattern_claims_suppressed=pattern_claims_suppressed,
        limitations=_analytics_limitations(
            sample_size=sample_size,
            analyzed_document_count=len(rows),
            missing_source_reference_count=missing_source_reference_count,
        ),
        case_list=case_list,
        practice_area_counts=_count_models(practice_counts, limit=8),
        statute_counts=_count_models(statute_counts, limit=10),
        court_counts=_count_models(court_counts, limit=8) if include_court_counts else [],
        practice_area_trends=trend_points,
    )


def _forum_catalog_entry_record(entry: ForumCatalogEntry) -> ForumCatalogEntryRecord:
    aliases = list(active_verified_aliases(entry))
    return ForumCatalogEntryRecord(
        id=entry.id,
        parent_id=entry.parent_id,
        court_id=entry.court_id,
        name=entry.name,
        forum_type=entry.forum_type,
        forum_level=entry.forum_level,
        state=entry.state,
        district=entry.district,
        city=entry.city,
        consumer_level=entry.consumer_level,
        source_name=entry.source_name,
        source_url=entry.source_url,
        lineage=entry.lineage,
        display_order=entry.display_order,
        aliases=aliases,
    )


def list_active_courts(
    session: Any,
    *,
    forum_level: str | None = None,
) -> CourtsListResponse:
    stmt = select(Court).where(Court.is_active.is_(True)).order_by(Court.forum_level, Court.name)
    if forum_level:
        stmt = stmt.where(Court.forum_level == forum_level)
    courts = list(session.scalars(stmt))
    return CourtsListResponse(
        courts=[CourtRecord.model_validate(court) for court in courts],
    )


def list_public_forum_catalog(
    session: Any,
    *,
    forum_type: str | None = None,
    state: str | None = None,
) -> ForumCatalogResponse:
    stmt = (
        select(ForumCatalogEntry)
        .options(selectinload(ForumCatalogEntry.aliases))
        .where(ForumCatalogEntry.is_active.is_(True))
    )
    if forum_type:
        stmt = stmt.where(ForumCatalogEntry.forum_type == forum_type)
    if state:
        stmt = stmt.where(ForumCatalogEntry.state == state)
    stmt = stmt.order_by(
        ForumCatalogEntry.display_order.asc(),
        ForumCatalogEntry.state.asc().nulls_first(),
        ForumCatalogEntry.district.asc().nulls_first(),
        ForumCatalogEntry.name.asc(),
    )
    return ForumCatalogResponse(
        entries=[_forum_catalog_entry_record(entry) for entry in session.scalars(stmt)]
    )


def resolve_public_forum_catalog(
    session: Any,
    *,
    query: str,
    forum_type: str | None = None,
    state: str | None = None,
    district: str | None = None,
) -> ForumCatalogResolveResponse:
    normalized = normalize_forum_catalog_value(query)
    stmt = (
        select(ForumCatalogEntry)
        .options(selectinload(ForumCatalogEntry.aliases))
        .where(
            ForumCatalogEntry.is_active.is_(True),
            or_(
                ForumCatalogEntry.normalized_name == normalized,
                ForumCatalogEntry.id.in_(
                    select(ForumCatalogAlias.forum_catalog_entry_id).where(
                        ForumCatalogAlias.normalized_alias == normalized,
                        ForumCatalogAlias.is_active.is_(True),
                        ForumCatalogAlias.verification_status == "verified",
                    )
                ),
            ),
        )
        .order_by(ForumCatalogEntry.display_order, ForumCatalogEntry.id)
    )
    if forum_type:
        stmt = stmt.where(ForumCatalogEntry.forum_type == forum_type)
    if state:
        stmt = stmt.where(func.lower(ForumCatalogEntry.state) == state.strip().casefold())
    if district:
        stmt = stmt.where(func.lower(ForumCatalogEntry.district) == district.strip().casefold())
    candidates = list(session.scalars(stmt))
    records = [_forum_catalog_entry_record(entry) for entry in candidates]
    if len(records) == 1:
        return ForumCatalogResolveResponse(
            status="resolved",
            normalized_query=normalized,
            resolved_entry=records[0],
            candidates=records,
        )
    return ForumCatalogResolveResponse(
        status="ambiguous" if records else "not_found",
        normalized_query=normalized,
        candidates=records,
    )


def _court_judge_records(session: Any, *, court_id: str) -> list[JudgeListRecord]:
    court_judge_ids = select(Judge.id).where(Judge.court_id == court_id)
    mapping_counts = (
        select(
            JudgeDecisionIndex.judge_id.label("judge_id"),
            func.count(JudgeDecisionIndex.id).label("mapped_count"),
            func.sum(
                case(
                    (JudgeDecisionIndex.is_analytics_eligible.is_(True), 1),
                    else_=0,
                )
            ).label("eligible_count"),
        )
        .where(JudgeDecisionIndex.judge_id.in_(court_judge_ids))
        .group_by(JudgeDecisionIndex.judge_id)
        .subquery()
    )
    rows = session.execute(
        select(
            Judge,
            func.coalesce(mapping_counts.c.mapped_count, 0),
            func.coalesce(mapping_counts.c.eligible_count, 0),
        )
        .outerjoin(mapping_counts, mapping_counts.c.judge_id == Judge.id)
        .where(
            Judge.court_id == court_id,
            Judge.is_active.is_(True),
            Judge.merged_into_judge_id.is_(None),
        )
        .order_by(Judge.full_name)
    ).all()
    return [
        JudgeListRecord(
            **JudgeRecord.model_validate(judge).model_dump(),
            mapped_authority_count=int(mapped_count),
            analytics_eligible_authority_count=int(eligible_count),
        )
        for judge, mapped_count, eligible_count in rows
    ]


def list_judges_for_court(session: Any, *, court_id: str) -> JudgesListResponse:
    return JudgesListResponse(
        court_id=court_id,
        judges=_court_judge_records(session, court_id=court_id),
    )


def list_catalog_judge_aliases(session: Any) -> JudgeAliasListResponse:
    rows = list(
        session.execute(
            select(
                JudgeAlias.id,
                JudgeAlias.judge_id,
                Judge.full_name.label("judge_full_name"),
                Judge.court_id,
                Court.short_name.label("court_short_name"),
                JudgeAlias.alias_text,
                JudgeAlias.source,
                JudgeAlias.created_at,
            )
            .join(Judge, Judge.id == JudgeAlias.judge_id)
            .join(Court, Court.id == Judge.court_id)
            .order_by(
                Court.short_name,
                Judge.full_name,
                JudgeAlias.alias_text,
            )
        ).all()
    )
    judge_ids: set[str] = set()
    aliases: list[JudgeAliasRecord] = []
    for row in rows:
        judge_ids.add(row.judge_id)
        aliases.append(
            JudgeAliasRecord(
                id=row.id,
                judge_id=row.judge_id,
                judge_full_name=row.judge_full_name,
                court_id=row.court_id,
                court_short_name=row.court_short_name,
                alias_text=row.alias_text,
                source=row.source,
                created_at=row.created_at.isoformat(),
            )
        )
    return JudgeAliasListResponse(
        aliases=aliases,
        judge_count=len(judge_ids),
        alias_count=len(aliases),
    )


def _judge_authority_columns() -> tuple[Any, ...]:
    return (
        AuthorityDocument.id,
        AuthorityDocument.title,
        AuthorityDocument.court_name,
        AuthorityDocument.bench_name,
        AuthorityDocument.decision_date,
        AuthorityDocument.case_reference,
        AuthorityDocument.neutral_citation,
        AuthorityDocument.source,
        AuthorityDocument.source_reference,
        JudgeDecisionIndex.match_confidence,
        JudgeDecisionIndex.mapping_status,
        JudgeDecisionIndex.evidence_json,
        JudgeDecisionIndex.raw_judge_name,
        JudgeDecisionIndex.role,
        JudgeDecisionIndex.is_analytics_eligible,
    )


def _serialize_mapped_authority(row: Any) -> MappedJudgeAuthorityRecord:
    return MappedJudgeAuthorityRecord(
        id=row.id,
        title=row.title,
        court_name=row.court_name,
        bench_name=row.bench_name,
        decision_date=row.decision_date.isoformat() if row.decision_date else None,
        case_reference=row.case_reference,
        neutral_citation=row.neutral_citation,
        source=row.source,
        source_reference=row.source_reference,
        source_action=inspect_source_target_action(
            row.source_reference,
            target_type="authority_document",
            target_id=row.id,
            verified=authority_source_verified(row.source, row.source_reference),
        ),
        mapping_confidence=row.match_confidence or "unrated",
        mapping_status=row.mapping_status,
        mapping_evidence=row.evidence_json,
        raw_judge_name=row.raw_judge_name,
        role=row.role,
        analytics_eligible=bool(row.is_analytics_eligible),
    )


def _encode_judge_authority_cursor(row: Any) -> str:
    payload = {
        "decision_date": row.decision_date.isoformat() if row.decision_date else None,
        "authority_id": row.id,
    }
    return (
        urlsafe_b64encode(json.dumps(payload, separators=(",", ":")).encode("utf-8"))
        .decode("ascii")
        .rstrip("=")
    )


def _decode_judge_authority_cursor(cursor: str) -> tuple[date | None, str]:
    try:
        padding = "=" * (-len(cursor) % 4)
        payload = json.loads(urlsafe_b64decode(cursor + padding).decode("utf-8"))
        if not isinstance(payload, dict):
            raise ValueError("payload")
        authority_id = payload["authority_id"]
        raw_date = payload.get("decision_date")
        if not isinstance(authority_id, str) or not authority_id:
            raise ValueError("authority_id")
        return (date.fromisoformat(raw_date) if raw_date else None, authority_id)
    except (
        AttributeError,
        BinasciiError,
        KeyError,
        TypeError,
        ValueError,
        UnicodeDecodeError,
        json.JSONDecodeError,
    ) as exc:
        raise UnprocessableDomainError("Invalid judge-authority cursor.") from exc


def _judge_mapping_counts(session: Any, *, judge: Judge) -> tuple[int, int, int]:
    mapped, eligible = session.execute(
        select(
            func.count(JudgeDecisionIndex.id),
            func.sum(
                case(
                    (JudgeDecisionIndex.is_analytics_eligible.is_(True), 1),
                    else_=0,
                )
            ),
        ).where(JudgeDecisionIndex.judge_id == judge.id)
    ).one()
    court_mapped = int(
        session.scalar(
            select(func.count(JudgeDecisionIndex.id))
            .join(Judge, Judge.id == JudgeDecisionIndex.judge_id)
            .where(Judge.court_id == judge.court_id)
        )
        or 0
    )
    return int(mapped or 0), int(eligible or 0), court_mapped


def _judge_coverage_state(
    *, mapped_count: int, court_mapped_count: int, returned_count: int, filtered: bool
) -> JudgeCoverageState:
    if returned_count:
        return "mapped_results"
    if filtered and mapped_count:
        return "no_filter_matches"
    if court_mapped_count:
        return "no_judgments_for_judge"
    return "no_mapped_corpus"


def _judge_authority_page(
    session: Any,
    *,
    judge: Judge,
    limit: int,
    cursor: str | None = None,
    year_from: int | None = None,
    year_to: int | None = None,
    mapping_confidence: str | None = None,
) -> tuple[list[Any], bool, str | None]:
    stmt = (
        select(*_judge_authority_columns())
        .join(
            JudgeDecisionIndex,
            JudgeDecisionIndex.authority_document_id == AuthorityDocument.id,
        )
        .where(JudgeDecisionIndex.judge_id == judge.id)
    )
    if year_from is not None:
        stmt = stmt.where(AuthorityDocument.decision_date >= date(year_from, 1, 1))
    if year_to is not None:
        stmt = stmt.where(AuthorityDocument.decision_date <= date(year_to, 12, 31))
    if mapping_confidence:
        stmt = stmt.where(JudgeDecisionIndex.match_confidence == mapping_confidence)
    if cursor:
        cursor_date, cursor_id = _decode_judge_authority_cursor(cursor)
        if cursor_date is None:
            stmt = stmt.where(
                AuthorityDocument.decision_date.is_(None),
                AuthorityDocument.id < cursor_id,
            )
        else:
            stmt = stmt.where(
                or_(
                    AuthorityDocument.decision_date < cursor_date,
                    AuthorityDocument.decision_date.is_(None),
                    and_(
                        AuthorityDocument.decision_date == cursor_date,
                        AuthorityDocument.id < cursor_id,
                    ),
                )
            )
    rows = list(
        session.execute(
            stmt.order_by(
                AuthorityDocument.decision_date.desc().nulls_last(),
                AuthorityDocument.id.desc(),
            ).limit(limit + 1)
        ).all()
    )
    has_more = len(rows) > limit
    page = rows[:limit]
    next_cursor = _encode_judge_authority_cursor(page[-1]) if has_more and page else None
    return page, has_more, next_cursor


def list_mapped_judge_authorities(
    session: Any,
    *,
    judge_id: str,
    limit: int = 20,
    cursor: str | None = None,
    year_from: int | None = None,
    year_to: int | None = None,
    mapping_confidence: str | None = None,
) -> JudgeAuthoritiesResponse:
    if year_from is not None and year_to is not None and year_from > year_to:
        raise UnprocessableDomainError("year_from must be less than or equal to year_to.")
    judge = session.scalar(
        select(Judge).where(Judge.id == judge_id, Judge.merged_into_judge_id.is_(None))
    )
    if judge is None:
        raise NotFoundError("Judge not found.")
    mapped_count, eligible_count, court_mapped_count = _judge_mapping_counts(session, judge=judge)
    rows, has_more, next_cursor = _judge_authority_page(
        session,
        judge=judge,
        limit=limit,
        cursor=cursor,
        year_from=year_from,
        year_to=year_to,
        mapping_confidence=mapping_confidence,
    )
    filtered = bool(cursor or year_from or year_to or mapping_confidence)
    return JudgeAuthoritiesResponse(
        judge_id=judge.id,
        authorities=[_serialize_mapped_authority(row) for row in rows],
        returned_count=len(rows),
        has_more=has_more,
        next_cursor=next_cursor,
        mapped_authority_count=mapped_count,
        analytics_eligible_authority_count=eligible_count,
        coverage_state=_judge_coverage_state(
            mapped_count=mapped_count,
            court_mapped_count=court_mapped_count,
            returned_count=len(rows),
            filtered=filtered,
        ),
    )


def build_judge_profile(
    session: Any,
    *,
    company_id: str,
    judge_id: str,
    context: Any | None = None,
) -> JudgeProfileResponse:
    judge = session.scalar(
        select(Judge).where(Judge.id == judge_id, Judge.merged_into_judge_id.is_(None))
    )
    if judge is None:
        raise NotFoundError("Judge not found.")
    court = session.scalar(select(Court).where(Court.id == judge.court_id))
    if court is None:
        raise NotFoundError("Court for judge not found.")
    portfolio_stmt = (
        select(func.count())
        .select_from(Matter)
        .where(Matter.company_id == company_id)
        .where(Matter.judge_name == judge.full_name)
    )
    if context is not None:
        portfolio_stmt = portfolio_stmt.where(visible_matters_filter(session, context=context))
    portfolio_count = session.scalar(portfolio_stmt) or 0
    authority_count, eligible_count, court_mapped_count = _judge_mapping_counts(
        session, judge=judge
    )
    coverage_pct = int(round(100 * eligible_count / authority_count)) if authority_count else 0
    analytics_authority_ids = select(JudgeDecisionIndex.authority_document_id).where(
        JudgeDecisionIndex.judge_id == judge.id,
        JudgeDecisionIndex.is_analytics_eligible.is_(True),
    )
    analytics_filter = AuthorityDocument.id.in_(analytics_authority_ids)
    analytics_rows = _authority_rows_for_filter(session, analytics_filter)
    analytics = _build_descriptive_analytics(
        rows=analytics_rows,
        sample_size=eligible_count,
        include_court_counts=True,
    )
    recent_authorities, recent_has_more, recent_next_cursor = _judge_authority_page(
        session, judge=judge, limit=10
    )
    earliest, latest = session.execute(
        select(
            func.min(AuthorityDocument.decision_date),
            func.max(AuthorityDocument.decision_date),
        )
        .join(
            JudgeDecisionIndex,
            JudgeDecisionIndex.authority_document_id == AuthorityDocument.id,
        )
        .where(
            JudgeDecisionIndex.judge_id == judge.id,
            JudgeDecisionIndex.is_analytics_eligible.is_(True),
        )
    ).one()
    volume_rows = session.execute(
        select(
            func.extract("year", AuthorityDocument.decision_date).label("yr"),
            func.count(AuthorityDocument.id),
        )
        .join(
            JudgeDecisionIndex,
            JudgeDecisionIndex.authority_document_id == AuthorityDocument.id,
        )
        .where(
            JudgeDecisionIndex.judge_id == judge.id,
            JudgeDecisionIndex.is_analytics_eligible.is_(True),
            AuthorityDocument.decision_date.is_not(None),
        )
        .group_by("yr")
        .order_by("yr")
    ).all()
    practice_rows = _practice_area_histogram(session, judge_filter=analytics_filter, limit=8)
    alias_rows = list(
        session.scalars(
            select(JudgeAlias)
            .where(JudgeAlias.judge_id == judge.id, JudgeAlias.is_active.is_(True))
            .order_by(JudgeAlias.alias_text)
            .limit(100)
        )
    )
    career_rows = list(
        session.execute(
            select(
                JudgeAppointment.id,
                JudgeAppointment.court_id,
                Court.name.label("court_name"),
                JudgeAppointment.role,
                JudgeAppointment.start_date,
                JudgeAppointment.end_date,
                JudgeAppointment.source_url,
                JudgeAppointment.source_evidence_text,
            )
            .join(Court, Court.id == JudgeAppointment.court_id)
            .where(JudgeAppointment.judge_id == judge.id)
            .order_by(
                JudgeAppointment.start_date.is_(None),
                JudgeAppointment.start_date,
            )
        ).all()
    )
    return JudgeProfileResponse(
        judge=JudgeRecord.model_validate(judge),
        court=CourtRecord.model_validate(court),
        identity_source_action=inspect_source_action(
            judge.source_url or judge.source_reference,
            verified=is_official_source_reference(judge.source_url or judge.source_reference),
        ),
        aliases=[
            JudgeProfileAliasRecord(
                id=alias.id,
                alias_text=alias.alias_text,
                source=alias.source,
                source_url=alias.source_url,
                source_action=inspect_source_action(
                    alias.source_url,
                    verified=is_official_source_reference(alias.source_url),
                ),
            )
            for alias in alias_rows
        ],
        portfolio_matter_count=int(portfolio_count),
        authority_document_count=authority_count,
        analytics_eligible_authority_count=eligible_count,
        mapping_coverage_percent=coverage_pct,
        coverage_state=_judge_coverage_state(
            mapped_count=authority_count,
            court_mapped_count=court_mapped_count,
            returned_count=len(recent_authorities),
            filtered=False,
        ),
        analytics=analytics,
        recent_authorities=[_serialize_mapped_authority(row) for row in recent_authorities],
        recent_authorities_has_more=recent_has_more,
        recent_authorities_next_cursor=recent_next_cursor,
        practice_areas=[PracticeAreaCount(area=area, count=count) for area, count in practice_rows],
        decision_volume=[
            DecisionVolumePoint(year=int(yr), count=int(cnt)) for yr, cnt in volume_rows
        ],
        career=[
            JudgeAppointmentRecord(
                id=row.id,
                court_id=row.court_id,
                court_name=row.court_name,
                role=row.role,
                start_date=row.start_date.isoformat() if row.start_date else None,
                end_date=row.end_date.isoformat() if row.end_date else None,
                source_url=row.source_url,
                source_evidence_text=row.source_evidence_text,
                source_action=inspect_source_target_action(
                    row.source_url,
                    target_type="judge_appointment",
                    target_id=row.id,
                    verified=judge_appointment_source_verified(row.source_url),
                ),
            )
            for row in career_rows
        ],
        earliest_decision_date=earliest.isoformat() if earliest else None,
        latest_decision_date=latest.isoformat() if latest else None,
        structured_match_coverage_percent=coverage_pct,
    )


_HC_SYNONYM_STEMS: dict[str, tuple[str, ...]] = {
    "orissa": ("Odisha",),
    "odisha": ("Orissa",),
    "calcutta": ("Kolkata",),
    "kolkata": ("Calcutta",),
    "bombay": ("Mumbai",),
    "mumbai": ("Bombay",),
    "madras": ("Chennai",),
    "chennai": ("Madras",),
    "gauhati": ("Guwahati",),
    "guwahati": ("Gauhati",),
}


def _expand_high_court_name_variants(
    name: str,
    *,
    seat_city: str | None = None,
) -> set[str]:
    """Generate canonical High Court & Supreme Court name forms used across corpus & matters.

    Keeps the candidate set finite and exact so AuthorityDocument queries use
    the B-tree composite index ``(court_name, decision_date)``.
    """

    cleaned = _collapse_space(name)
    if not cleaned:
        return set()
    variants: set[str] = {cleaned}
    lower = cleaned.casefold()
    if lower in {"supreme court of india", "supreme court", "hon'ble supreme court of india"}:
        variants.update(
            {
                "Supreme Court of India",
                "Supreme Court",
                "Hon'ble Supreme Court of India",
                "SCI",
                "SC",
            }
        )
        return variants

    stems: set[str] = set()
    if lower.endswith(" high court"):
        stems.add(cleaned[: -len(" High Court")].strip())
    for prefix in (
        "high court of judicature at ",
        "high court of judicature for ",
        "high court for the state of ",
        "high court for state of ",
        "high court at ",
        "high court of ",
    ):
        if lower.startswith(prefix):
            stems.add(cleaned[len(prefix) :].strip())

    expanded_stems: set[str] = set()

    def _add_stem_variants(raw_stem: str) -> None:
        s = _collapse_space(raw_stem)
        if not s:
            return
        expanded_stems.add(s)
        if " & " in s:
            expanded_stems.add(s.replace(" & ", " and "))
            expanded_stems.add(s.replace(" & ", "-"))
        if " and " in s:
            expanded_stems.add(s.replace(" and ", " & "))
            expanded_stems.add(s.replace(" and ", "-"))
        if "-" in s and " - " not in s:
            expanded_stems.add(s.replace("-", " and "))
            expanded_stems.add(s.replace("-", " & "))
        for alt in _HC_SYNONYM_STEMS.get(s.casefold(), ()):
            expanded_stems.add(alt)

    for stem in stems:
        if not stem:
            continue
        _add_stem_variants(stem)
        if stem.casefold().endswith(" and ladakh"):
            short = stem[: -len(" and ladakh")].strip()
            if short:
                _add_stem_variants(short)

    clean_city = _collapse_space(seat_city) if seat_city else ""
    for stem in expanded_stems:
        variants.add(f"{stem} High Court")
        variants.add(f"High Court of {stem}")
        variants.add(f"High Court at {stem}")
        variants.add(f"High Court of Judicature at {stem}")
        variants.add(f"High Court of Judicature for {stem}")
        variants.add(f"High Court for the State of {stem}")
        if clean_city:
            variants.add(f"High Court of {stem} at {clean_city}")
            variants.add(f"{stem} High Court at {clean_city}")
            variants.add(f"{stem} High Court, {clean_city}")
    return variants


def _court_name_variants(session: Any, court: Court) -> tuple[list[str], list[str]]:
    """Return concrete exact court name strings and linked ForumCatalogEntry IDs."""

    names: set[str] = set()
    names.update(_expand_high_court_name_variants(court.name, seat_city=court.seat_city))
    if court.short_name:
        clean_short = _collapse_space(court.short_name)
        if clean_short:
            names.add(clean_short)
            names.update(_expand_high_court_name_variants(clean_short, seat_city=court.seat_city))
    if court.hc_catalog_key:
        catalog_meta = HC_COURT_CATALOG.get(court.hc_catalog_key.strip().lower())
        if catalog_meta and catalog_meta.get("display"):
            names.update(
                _expand_high_court_name_variants(
                    catalog_meta["display"],
                    seat_city=court.seat_city,
                )
            )

    catalog_entries = list(
        session.scalars(
            select(ForumCatalogEntry)
            .options(selectinload(ForumCatalogEntry.aliases))
            .where(
                ForumCatalogEntry.court_id == court.id,
                ForumCatalogEntry.is_active.is_(True),
            )
        )
    )
    catalog_entry_ids: list[str] = []
    for entry in catalog_entries:
        catalog_entry_ids.append(entry.id)
        names.update(_expand_high_court_name_variants(entry.name, seat_city=court.seat_city))
        for alias in active_verified_aliases(entry):
            cleaned_alias = _collapse_space(alias)
            if cleaned_alias:
                names.add(cleaned_alias)
                names.update(
                    _expand_high_court_name_variants(cleaned_alias, seat_city=court.seat_city)
                )

    return sorted(names), catalog_entry_ids


def build_court_profile(
    session: Any,
    *,
    company_id: str,
    court_id: str,
    context: SessionContext | None = None,
) -> CourtProfileResponse:
    court = session.scalar(select(Court).where(Court.id == court_id))
    if court is None:
        raise NotFoundError("Court not found.")
    judges = _court_judge_records(session, court_id=court_id)
    court_names, catalog_entry_ids = _court_name_variants(session, court)
    lowered_names = sorted({name.casefold() for name in court_names})

    # Matters visible to this actor that reference the court via structured FK,
    # forum catalog entry, or canonical/alias court_name (BUG-075).
    matter_court_predicates = [
        Matter.court_id == court.id,
        func.lower(Matter.court_name).in_(lowered_names),
    ]
    if catalog_entry_ids:
        matter_court_predicates.append(Matter.forum_catalog_entry_id.in_(catalog_entry_ids))
    matter_filters: list[Any] = [
        Matter.company_id == company_id,
        or_(*matter_court_predicates),
    ]
    if context is not None:
        matter_filters.append(visible_matters_filter(session, context=context))
    portfolio_count = (
        session.scalar(
            select(func.count()).select_from(Matter).where(*matter_filters)
        )
        or 0
    )

    # Global corpus authority counts, analytics, and recent authorities are
    # shared across tenants and expensive to aggregate on PostgreSQL. Cache
    # them per (bind_url_hash, court_id) for 5 minutes while keeping
    # tenant-scoped portfolio_matter_count live on every request.
    bind_key = _court_profile_bind_key(session)
    cache_key = (bind_key, court.id) if bind_key is not None else None
    cached_corpus: tuple[int, DescriptiveAnalytics, list[AuthorityStub]] | None = None
    if cache_key is not None:
        now = perf_counter()
        with _COURT_PROFILE_CACHE_LOCK:
            entry = _COURT_PROFILE_CACHE.get(cache_key)
            if entry is not None and (now - entry[0]) <= _COURT_PROFILE_CACHE_TTL_SECONDS:
                _COURT_PROFILE_CACHE.move_to_end(cache_key)
                cached_corpus = (
                    entry[1],
                    entry[2].model_copy(deep=True),
                    [stub.model_copy() for stub in entry[3]],
                )
            elif entry is not None:
                _COURT_PROFILE_CACHE.pop(cache_key, None)

    if cached_corpus is not None:
        authority_count, analytics, recent_authority_stubs = cached_corpus
    else:
        # Exact equality / IN list preserves B-tree index usage on
        # ix_authority_documents_court_name_decision_date (BUG-074, BUG-075).
        court_authority_filter = (
            AuthorityDocument.court_name == court_names[0]
            if len(court_names) == 1
            else AuthorityDocument.court_name.in_(court_names)
        )
        authority_count = int(
            session.scalar(
                select(func.count())
                .select_from(AuthorityDocument)
                .where(court_authority_filter)
            )
            or 0
        )
        analytics_rows = _authority_rows_for_filter(session, court_authority_filter)
        analytics = _build_descriptive_analytics(
            rows=analytics_rows,
            sample_size=authority_count,
            include_court_counts=False,
        )
        # BUG-074: reuse the already-sorted latest working set instead of executing
        # a duplicate ORDER BY decision_date DESC LIMIT 10 query.
        recent_authority_stubs = [
            AuthorityStub(
                id=row.id,
                title=row.title,
                decision_date=row.decision_date.isoformat() if row.decision_date else None,
                case_reference=row.case_reference,
                neutral_citation=row.neutral_citation,
            )
            for row in analytics_rows[:10]
        ]
        if cache_key is not None:
            with _COURT_PROFILE_CACHE_LOCK:
                _COURT_PROFILE_CACHE[cache_key] = (
                    perf_counter(),
                    authority_count,
                    analytics.model_copy(deep=True),
                    [stub.model_copy() for stub in recent_authority_stubs],
                )
                _COURT_PROFILE_CACHE.move_to_end(cache_key)
                while len(_COURT_PROFILE_CACHE) > _COURT_PROFILE_CACHE_MAX_ENTRIES:
                    _COURT_PROFILE_CACHE.popitem(last=False)

    return CourtProfileResponse(
        court=CourtRecord.model_validate(court),
        judges=judges,
        portfolio_matter_count=int(portfolio_count),
        authority_document_count=int(authority_count),
        analytics=analytics,
        recent_authorities=recent_authority_stubs,
    )


__all__ = [
    "AnalyticsCount",
    "AuthorityAnalyticsCase",
    "AuthorityStub",
    "CourtProfileResponse",
    "CourtRecord",
    "CourtsListResponse",
    "DecisionVolumePoint",
    "DescriptiveAnalytics",
    "ForumCatalogEntryRecord",
    "ForumCatalogResolveResponse",
    "ForumCatalogResponse",
    "JudgeAliasListResponse",
    "JudgeAliasRecord",
    "JudgeAppointmentRecord",
    "JudgeAuthoritiesResponse",
    "JudgeCoverageState",
    "JudgeListRecord",
    "JudgeProfileAliasRecord",
    "JudgeProfileResponse",
    "JudgeRecord",
    "JudgesListResponse",
    "MappedJudgeAuthorityRecord",
    "PracticeAreaCount",
    "PracticeAreaTrendPoint",
    "_judge_authority_page",
    "_judge_mapping_counts",
    "_practice_area_histogram",
    "build_court_profile",
    "build_judge_profile",
    "clear_court_profile_cache",
    "list_active_courts",
    "list_catalog_judge_aliases",
    "list_judges_for_court",
    "list_mapped_judge_authorities",
    "list_public_forum_catalog",
    "resolve_public_forum_catalog",
]
