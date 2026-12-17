"""Source-bound outcome classification and aggregate snapshots for LI-S7B.

The backfill path classifies only source documents/orders with usable text.
Deterministic rules handle obvious orders first. Optional LLM assistance may
map source text into controlled labels, but never creates probabilities.
Predictive probabilities remain aggregate-derived with sample size, confidence
band, and evidence IDs.
"""
from __future__ import annotations

import hashlib
import json
import logging
import math
import re
from dataclasses import dataclass, field, replace
from datetime import date
from typing import Any

from pydantic import BaseModel, ConfigDict, Field, field_validator
from sqlalchemy import and_, delete, exists, or_, select
from sqlalchemy.orm import Session

from caseops_api.db.models import (
    AuthorityDocument,
    Court,
    JudgeDecisionIndex,
    Matter,
    MatterCourtOrder,
    ModelRun,
    PredictiveOutcomeAggregateSnapshot,
    PredictiveOutcomeClassification,
)
from caseops_api.services.ai_money_budget import AiMoneyBudgetError
from caseops_api.services.authority_sources import (
    BULK_INDEXED_CORPUS_PREDICTIVE_SOURCE_KEYS,
    list_predictive_aggregate_authority_source_keys,
)
from caseops_api.services.judge_aliases import normalise as normalise_name
from caseops_api.services.llm import (
    LLMCallContext,
    LLMCompletion,
    LLMMessage,
    LLMProvider,
    LLMResponseFormatError,
    build_provider,
    generate_structured,
)

logger = logging.getLogger(__name__)

CONTROLLED_OUTCOME_LABELS = {
    "interim_relief_granted",
    "interim_relief_denied",
    "stay_granted",
    "stay_denied",
    "notice_issued",
    "notice_refused",
    "bail_granted",
    "bail_denied",
    "adjourned",
    "adjournment_refused",
    "hearing_proceeded",
    "dismissed",
    "allowed",
    "partly_allowed",
    "remanded",
    "settlement_recorded",
    "settlement_failed",
    "contested_on_merits",
    "procedural_default",
    "protracted_pendency",
    "timely_disposal",
    "insufficient_signal",
}

PREDICTIVE_SIGNAL_TYPES = {
    "bench_outcome_tendency",
    "interim_relief_likelihood",
    "stay_likelihood",
    "notice_issuance_likelihood",
    "adjournment_likelihood",
    "disposal_delay_risk",
    "adverse_order_risk",
    "settlement_inclination_signal",
    "bench_party_side_tendency",
    "forum_practice_pattern",
}

MIN_AGGREGATE_SAMPLE_SIZE = 5
MAX_AGGREGATE_EVIDENCE = 10
DEFAULT_ON_DEMAND_SYNC_LIMIT = 200
PURPOSE = "predictive_outcome_classification"

_POSITIVE_BY_SIGNAL = {
    "bench_outcome_tendency": {"allowed", "partly_allowed", "bail_granted"},
    "interim_relief_likelihood": {"interim_relief_granted"},
    "stay_likelihood": {"stay_granted"},
    "notice_issuance_likelihood": {"notice_issued"},
    "adjournment_likelihood": {"adjourned"},
    "disposal_delay_risk": {"adjourned", "procedural_default", "protracted_pendency"},
    "adverse_order_risk": {
        "interim_relief_denied",
        "stay_denied",
        "notice_refused",
        "bail_denied",
        "dismissed",
        "procedural_default",
    },
    "settlement_inclination_signal": {"settlement_recorded"},
    "bench_party_side_tendency": {"allowed", "partly_allowed", "bail_granted"},
    "forum_practice_pattern": {
        "notice_issued",
        "adjourned",
        "procedural_default",
        "settlement_recorded",
    },
}
_NEGATIVE_BY_SIGNAL = {
    "bench_outcome_tendency": {"dismissed", "bail_denied"},
    "interim_relief_likelihood": {"interim_relief_denied"},
    "stay_likelihood": {"stay_denied"},
    "notice_issuance_likelihood": {"notice_refused"},
    "adjournment_likelihood": {"adjournment_refused", "hearing_proceeded"},
    "disposal_delay_risk": {
        "timely_disposal",
        "hearing_proceeded",
        "allowed",
        "partly_allowed",
        "dismissed",
        "settlement_recorded",
    },
    "adverse_order_risk": {
        "interim_relief_granted",
        "stay_granted",
        "bail_granted",
        "allowed",
        "partly_allowed",
    },
    "settlement_inclination_signal": {"settlement_failed", "contested_on_merits"},
    "bench_party_side_tendency": {"dismissed", "bail_denied"},
    "forum_practice_pattern": {
        "notice_refused",
        "adjournment_refused",
        "hearing_proceeded",
        "settlement_failed",
    },
}
_SIGNALS_FOR_LABEL = {
    "interim_relief_granted": ("interim_relief_likelihood", "adverse_order_risk"),
    "interim_relief_denied": ("interim_relief_likelihood", "adverse_order_risk"),
    "stay_granted": ("stay_likelihood", "adverse_order_risk"),
    "stay_denied": ("stay_likelihood", "adverse_order_risk"),
    "notice_issued": ("notice_issuance_likelihood", "forum_practice_pattern"),
    "notice_refused": (
        "notice_issuance_likelihood",
        "adverse_order_risk",
        "forum_practice_pattern",
    ),
    "bail_granted": (
        "bench_outcome_tendency",
        "bench_party_side_tendency",
        "adverse_order_risk",
    ),
    "bail_denied": (
        "bench_outcome_tendency",
        "bench_party_side_tendency",
        "adverse_order_risk",
    ),
    "adjourned": ("adjournment_likelihood", "disposal_delay_risk", "forum_practice_pattern"),
    "adjournment_refused": ("adjournment_likelihood", "forum_practice_pattern"),
    "hearing_proceeded": (
        "adjournment_likelihood",
        "disposal_delay_risk",
        "forum_practice_pattern",
    ),
    "dismissed": (
        "bench_outcome_tendency",
        "bench_party_side_tendency",
        "adverse_order_risk",
        "disposal_delay_risk",
    ),
    "allowed": (
        "bench_outcome_tendency",
        "bench_party_side_tendency",
        "adverse_order_risk",
        "disposal_delay_risk",
    ),
    "partly_allowed": (
        "bench_outcome_tendency",
        "bench_party_side_tendency",
        "adverse_order_risk",
        "disposal_delay_risk",
    ),
    "remanded": ("bench_outcome_tendency", "bench_party_side_tendency"),
    "settlement_recorded": (
        "settlement_inclination_signal",
        "forum_practice_pattern",
        "disposal_delay_risk",
    ),
    "settlement_failed": ("settlement_inclination_signal", "forum_practice_pattern"),
    "contested_on_merits": ("settlement_inclination_signal",),
    "procedural_default": ("disposal_delay_risk", "adverse_order_risk", "forum_practice_pattern"),
    "protracted_pendency": ("disposal_delay_risk",),
    "timely_disposal": ("disposal_delay_risk",),
    "insufficient_signal": ("insufficient_signal",),
}

_DISPOSITIVE_LABELS = frozenset({"allowed", "partly_allowed", "dismissed", "settlement_recorded"})
_DELAY_POSITIVE_LABELS = frozenset({"adjourned", "procedural_default", "protracted_pendency"})

_RULES: tuple[tuple[str, tuple[str, ...], tuple[str, ...]], ...] = (
    (
        "interim_relief_denied",
        ("interim relief", "interim application", "injunction", "ad-interim"),
        ("denied", "refused", "rejected", "dismissed"),
    ),
    (
        "interim_relief_granted",
        ("interim relief", "interim application", "injunction", "ad-interim"),
        ("granted", "allowed", "status quo", "restrained"),
    ),
    ("stay_denied", ("stay",), ("denied", "refused", "vacated", "no stay", "rejected")),
    ("stay_granted", ("stay", "status quo"), ("granted", "continued", "ordered")),
    ("notice_refused", ("notice",), ("refused", "not issued", "no notice", "declined")),
    ("notice_issued", ("notice",), ("issued", "issue notice", "returnable")),
    ("bail_denied", ("bail",), ("denied", "rejected", "refused", "dismissed")),
    ("bail_granted", ("bail",), ("granted", "released", "enlarged")),
    ("partly_allowed", ("partly allowed", "partially allowed"), ()),
    ("allowed", ("allowed", "petition succeeds", "appeal succeeds"), ()),
    ("dismissed", ("dismissed", "petition fails", "appeal fails"), ()),
    ("remanded", ("remanded", "remit", "remitted"), ()),
    (
        "settlement_failed",
        ("settlement", "mediation", "compromise", "conciliation"),
        (
            "failed",
            "not possible",
            "unsuccessful",
            "declined",
            "refused",
            "no settlement",
            "non-starter",
            "breakdown",
        ),
    ),
    (
        "settlement_recorded",
        (
            "settlement",
            "settled",
            "compromise",
            "consent terms",
            "mediated settlement",
            "referred to mediation",
            "lok adalat",
        ),
        (),
    ),
    (
        "contested_on_merits",
        (
            "contested on merits",
            "no amicable settlement",
            "parties unable to settle",
            "vehemently opposed",
        ),
        (),
    ),
    ("procedural_default", ("non-prosecution", "default", "non appearance", "non-appearance"), ()),
    (
        "protracted_pendency",
        (
            "protracted delay",
            "inordinate delay",
            "repeated adjournments",
            "long pendency",
            "pending for over",
        ),
        (),
    ),
    (
        "adjournment_refused",
        ("adjournment",),
        ("refused", "declined", "denied", "rejected", "disallowed", "no further adjournment"),
    ),
    ("adjourned", ("adjourned", "renotify", "re-notify", "list on", "put up on"), ()),
    (
        "hearing_proceeded",
        (
            "arguments heard",
            "heard at length",
            "matter heard",
            "order reserved",
            "judgment reserved",
            "finally heard",
            "proceeded to hear",
        ),
        (),
    ),
)

_PROBABILITY_RE = re.compile(
    r"(\b\d{1,3}\s*%|\bprobab(?:ility|le)\b|\bchance\b|\bodds\b)",
    re.IGNORECASE,
)
_CASE_YEAR_RE = re.compile(r"(?:/|\bof\s+|\-)((?:19|20)\d{2})\b", re.IGNORECASE)

_CANONICAL_HIGH_COURT_NAMES: dict[str, str] = {
    "delhi": "High Court of Delhi",
    "bombay": "High Court of Bombay",
    "mumbai": "High Court of Bombay",
    "karnataka": "High Court of Karnataka",
    "telangana": "High Court for the State of Telangana",
    "madras": "High Court of Judicature at Madras",
    "chennai": "High Court of Judicature at Madras",
    "calcutta": "High Court at Calcutta",
    "kolkata": "High Court at Calcutta",
    "allahabad": "High Court of Judicature at Allahabad",
    "gujarat": "High Court of Gujarat",
    "kerala": "High Court of Kerala",
    "punjab and haryana": "High Court of Punjab and Haryana",
    "rajasthan": "High Court of Judicature for Rajasthan",
    "madhya pradesh": "High Court of Madhya Pradesh",
    "patna": "High Court of Judicature at Patna",
    "orissa": "High Court of Orissa",
    "odisha": "High Court of Orissa",
    "andhra pradesh": "High Court of Andhra Pradesh",
    "gauhati": "Gauhati High Court",
    "guwahati": "Gauhati High Court",
    "jharkhand": "High Court of Jharkhand",
    "chhattisgarh": "High Court of Chhattisgarh",
    "uttarakhand": "High Court of Uttarakhand",
    "himachal pradesh": "High Court of Himachal Pradesh",
    "jammu and kashmir": "High Court of Jammu and Kashmir and Ladakh",
    "sikkim": "High Court of Sikkim",
    "tripura": "High Court of Tripura",
    "manipur": "High Court of Manipur",
    "meghalaya": "High Court of Meghalaya",
}

_COURT_STOP_TOKENS = frozenset(
    {"high", "court", "hc", "of", "judicature", "at", "for", "the", "state"}
)


def official_predictive_authority_sources() -> tuple[str, ...]:
    """Authority source IDs permitted for public predictive aggregate jobs."""
    return list_predictive_aggregate_authority_source_keys()


def _empty_excluded_reasons() -> dict[str, int]:
    return {
        "disallowed_source": 0,
        "short_text": 0,
        "unmapped_court": 0,
        "duplicate_skipped": 0,
        "failed_records": 0,
    }


@dataclass(frozen=True)
class ClassificationStats:
    processed: int = 0
    classified: int = 0
    skipped: int = 0
    quarantined: int = 0
    dry_run: bool = False
    aggregate_snapshots: int = 0
    estimated_llm_cost_usd: float = 0.0
    excluded_reasons: dict[str, int] = field(default_factory=_empty_excluded_reasons)


@dataclass(frozen=True)
class _SourceContext:
    source_type: str
    source_id: str
    text: str
    court_name: str | None
    forum_level: str | None
    judge_ids: tuple[str, ...]
    matter_type: str | None
    party_side: str | None
    decision_year: int | None
    filing_year: int | None = None
    company_id: str | None = None
    matter_id: str | None = None


@dataclass(frozen=True)
class _Candidate:
    label: str
    rationale_snippet: str | None
    confidence: float


@dataclass
class _AggregationGroup:
    scope_type: str
    scope_key: str
    signal_type: str
    court_name: str | None = None
    forum_level: str | None = None
    judge_id: str | None = None
    matter_type: str | None = None
    party_side: str | None = None
    year_start: int | None = None
    year_end: int | None = None
    company_id: str | None = None
    matter_id: str | None = None
    rows: list[PredictiveOutcomeClassification] = field(default_factory=list)


class _LLMOutcomeItem(BaseModel):
    model_config = ConfigDict(extra="forbid")

    label: str
    rationale_snippet: str = Field(min_length=1, max_length=500)

    @field_validator("label")
    @classmethod
    def _controlled_label(cls, value: str) -> str:
        if value not in CONTROLLED_OUTCOME_LABELS:
            raise ValueError("unsupported predictive outcome label")
        return value

    @field_validator("rationale_snippet")
    @classmethod
    def _no_probability_language(cls, value: str) -> str:
        if _PROBABILITY_RE.search(value):
            raise ValueError("probability language is not permitted")
        return value


class _LLMOutcomeResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    outcomes: list[_LLMOutcomeItem] = Field(default_factory=list, max_length=8)


def _court_canonical_key(name: str | None) -> str | None:
    """Normalise Indian court name variants so Delhi High Court == High Court of Delhi."""
    norm = normalise_name(name or "")
    if not norm:
        return None
    tokens = norm.split()
    if "supreme" in tokens and "court" in tokens:
        return "sc:supreme_court_of_india"
    if norm == "sci":
        return "sc:supreme_court_of_india"
    is_hc = ("high" in tokens and "court" in tokens) or "hc" in tokens
    if is_hc:
        core_tokens = [token for token in tokens if token not in _COURT_STOP_TOKENS]
        core = " ".join(core_tokens).strip()
        if core:
            canonical_label = _CANONICAL_HIGH_COURT_NAMES.get(core)
            if canonical_label:
                return f"hc:{normalise_name(canonical_label)}"
            return f"hc:{core}"
    return f"other:{norm}"


def resolve_canonical_court(
    session: Session,
    *,
    court_id: str | None = None,
    court_name: str | None = None,
) -> Court | None:
    """Resolve a court ID or free-text court name to an active canonical Court row."""
    if court_id:
        court = session.get(Court, court_id)
        if court is not None and court.is_active:
            return court
    needle = normalise_name(court_name or "")
    if not needle:
        return None
    courts = list(session.scalars(select(Court).where(Court.is_active.is_(True))))
    if not courts:
        return None

    exact = [
        court
        for court in courts
        if needle in {normalise_name(court.name), normalise_name(court.short_name)}
    ]
    if len(exact) == 1:
        return exact[0]

    needle_key = _court_canonical_key(court_name)
    if needle_key:
        by_key = [
            court
            for court in courts
            if _court_canonical_key(court.name) == needle_key
            or _court_canonical_key(court.short_name) == needle_key
        ]
        if len(by_key) == 1:
            return by_key[0]

    contained = [
        court
        for court in courts
        if normalise_name(court.name) in needle or needle in normalise_name(court.name)
    ]
    return contained[0] if len(contained) == 1 else None


def canonical_court_name(
    session: Session,
    *,
    court_id: str | None = None,
    court_name: str | None = None,
) -> str | None:
    """Return a single canonical display name for court aggregation & retrieval."""
    court = resolve_canonical_court(session, court_id=court_id, court_name=court_name)
    if court is not None:
        return court.name
    cleaned = (court_name or "").strip()
    if not cleaned:
        return None
    norm = normalise_name(cleaned)
    tokens = norm.split()
    if ("supreme" in tokens and "court" in tokens) or norm == "sci":
        return "Supreme Court of India"
    if ("high" in tokens and "court" in tokens) or "hc" in tokens:
        core = " ".join(token for token in tokens if token not in _COURT_STOP_TOKENS).strip()
        if core in _CANONICAL_HIGH_COURT_NAMES:
            return _CANONICAL_HIGH_COURT_NAMES[core]
    return cleaned


def court_name_aliases(
    session: Session,
    *,
    court_id: str | None = None,
    court_name: str | None = None,
) -> tuple[str, ...]:
    """Return all known equivalent court_name spellings for querying stored rows."""
    variants: list[str] = []

    def _add(value: str | None) -> None:
        cleaned = (value or "").strip()
        if cleaned and cleaned not in variants:
            variants.append(cleaned)

    _add(court_name)
    court = resolve_canonical_court(session, court_id=court_id, court_name=court_name)
    if court is not None:
        _add(court.name)
        _add(court.short_name)
    canonical = canonical_court_name(session, court_id=court_id, court_name=court_name)
    _add(canonical)

    # Include common Indian High Court / Supreme Court phrasing variants so rows
    # written as "Delhi High Court" match "High Court of Delhi" and vice versa.
    for seed in list(variants):
        norm = normalise_name(seed)
        tokens = norm.split()
        if ("supreme" in tokens and "court" in tokens) or norm == "sci":
            _add("Supreme Court of India")
            _add("Supreme Court")
            continue
        if ("high" in tokens and "court" in tokens) or "hc" in tokens:
            core = " ".join(
                token for token in tokens if token not in _COURT_STOP_TOKENS
            ).strip()
            if core in _CANONICAL_HIGH_COURT_NAMES:
                _add(_CANONICAL_HIGH_COURT_NAMES[core])
                title_core = " ".join(part.capitalize() for part in core.split())
                _add(f"{title_core} High Court")
                _add(f"High Court of {title_core}")
                _add(f"High Court of Judicature at {title_core}")
                _add(f"High Court for the State of {title_core}")
                _add(f"High Court at {title_core}")
    return tuple(variants)


def classify_authority_document(
    session: Session,
    document: AuthorityDocument,
    *,
    use_llm: bool = False,
    force: bool = False,
    only_unclassified: bool = True,
    provider: LLMProvider | None = None,
) -> list[PredictiveOutcomeClassification]:
    text = _usable_authority_text(document)
    if text is None:
        return []
    if not force and only_unclassified and _source_already_classified(
        session, "authority_document", document.id
    ):
        return []

    judge_ids = tuple(
        session.scalars(
            select(JudgeDecisionIndex.judge_id).where(
                JudgeDecisionIndex.authority_document_id == document.id,
                JudgeDecisionIndex.is_analytics_eligible.is_(True),
            )
        )
    )
    resolved_court = canonical_court_name(session, court_name=document.court_name)
    decision_year = document.decision_date.year if document.decision_date else None
    filing_year = _extract_filing_year(
        document.case_reference,
        document.case_number,
        document.title,
    )
    candidates = _deterministic_candidates(
        text,
        filing_year=filing_year,
        decision_year=decision_year,
    )
    primary_outcome = _primary_outcome_for_party_side(candidates)
    source = _SourceContext(
        source_type="authority_document",
        source_id=document.id,
        text=text,
        court_name=resolved_court,
        forum_level=document.forum_level,
        judge_ids=judge_ids,
        matter_type=_derive_matter_type(document.title, document.summary, text),
        party_side=_infer_party_side(text, outcome_category=primary_outcome),
        decision_year=decision_year,
        filing_year=filing_year,
    )
    if not candidates and use_llm:
        candidates, model_run_id, error = _llm_candidates(
            session,
            source=source,
            provider=provider,
        )
        if candidates:
            llm_outcome = _primary_outcome_for_party_side(candidates)
            source = replace(
                source,
                party_side=_infer_party_side(text, outcome_category=llm_outcome),
            )
        if force:
            _delete_source_classifications(session, "authority_document", document.id)
        if error is not None:
            return [_store_quarantine(session, source, model_run_id, error)]
        return _store_candidates(
            session,
            source,
            candidates,
            method="llm",
            model_run_id=model_run_id,
        )
    if force:
        _delete_source_classifications(session, "authority_document", document.id)
    return _store_candidates(session, source, candidates, method="deterministic")


def classify_matter_court_order(
    session: Session,
    order: MatterCourtOrder,
    *,
    matter: Matter,
    judge_ids: tuple[str, ...] = (),
    use_llm: bool = False,
    force: bool = False,
    only_unclassified: bool = True,
    provider: LLMProvider | None = None,
) -> list[PredictiveOutcomeClassification]:
    text = _usable_order_text(order)
    if text is None:
        return []
    if not force and only_unclassified and _source_already_classified(
        session, "matter_court_order", order.id
    ):
        return []

    resolved_court = canonical_court_name(
        session,
        court_id=matter.court_id,
        court_name=matter.court_name,
    )
    decision_year = order.order_date.year
    filing_year = _extract_filing_year(matter.case_number, order.title)
    candidates = _deterministic_candidates(
        text,
        filing_year=filing_year,
        decision_year=decision_year,
    )
    primary_outcome = _primary_outcome_for_party_side(candidates)
    source = _SourceContext(
        source_type="matter_court_order",
        source_id=order.id,
        text=text,
        court_name=resolved_court,
        forum_level=matter.forum_level,
        judge_ids=tuple(dict.fromkeys(judge_ids)),
        matter_type=_normalise_matter_type(matter.practice_area),
        party_side=_infer_party_side(text, outcome_category=primary_outcome),
        decision_year=decision_year,
        filing_year=filing_year,
        company_id=matter.company_id,
        matter_id=matter.id,
    )
    if not candidates and use_llm:
        candidates, model_run_id, error = _llm_candidates(
            session,
            source=source,
            provider=provider,
        )
        if candidates:
            llm_outcome = _primary_outcome_for_party_side(candidates)
            source = replace(
                source,
                party_side=_infer_party_side(text, outcome_category=llm_outcome),
            )
        if force:
            _delete_source_classifications(session, "matter_court_order", order.id)
        if error is not None:
            return [_store_quarantine(session, source, model_run_id, error)]
        return _store_candidates(
            session,
            source,
            candidates,
            method="llm",
            model_run_id=model_run_id,
        )
    if force:
        _delete_source_classifications(session, "matter_court_order", order.id)
    return _store_candidates(session, source, candidates, method="deterministic")


def backfill_predictive_outcomes(
    session: Session,
    *,
    forum_level: str | None = None,
    court_name: str | None = None,
    year_range: tuple[int, int] | None = None,
    judge_id: str | None = None,
    matter_type: str | None = None,
    matter_id: str | None = None,
    include_matter_orders: bool = False,
    judge_ids: tuple[str, ...] = (),
    limit: int | None = None,
    batch_size: int = 100,
    dry_run: bool = False,
    budget_usd: float | None = None,
    use_llm: bool = False,
    force: bool = False,
    only_unclassified: bool = True,
) -> ClassificationStats:
    excluded_reasons = _empty_excluded_reasons()
    documents = _select_authority_documents(
        session,
        forum_level=forum_level,
        court_name=court_name,
        year_range=year_range,
        judge_id=judge_id,
        matter_type=matter_type,
        limit=limit,
        only_unclassified=only_unclassified and not force,
        excluded_reasons=excluded_reasons,
    )

    matter_orders: list[tuple[MatterCourtOrder, Matter]] = []
    if include_matter_orders and matter_id:
        matter = session.get(Matter, matter_id)
        if matter is not None:
            orders = list(
                session.scalars(
                    select(MatterCourtOrder)
                    .where(MatterCourtOrder.matter_id == matter.id)
                    .order_by(MatterCourtOrder.order_date.desc())
                )
            )
            for order in orders:
                if _usable_order_text(order) is None:
                    excluded_reasons["short_text"] += 1
                    continue
                if (
                    only_unclassified
                    and not force
                    and _source_already_classified(session, "matter_court_order", order.id)
                ):
                    excluded_reasons["duplicate_skipped"] += 1
                    continue
                matter_orders.append((order, matter))

    if dry_run:
        total_candidates = len(documents) + len(matter_orders)
        return ClassificationStats(
            processed=total_candidates,
            skipped=total_candidates,
            dry_run=True,
            excluded_reasons=excluded_reasons,
        )

    processed = classified = skipped = quarantined = 0
    estimated_cost = 0.0
    for offset in range(0, len(documents), max(1, batch_size)):
        for document in documents[offset : offset + max(1, batch_size)]:
            if use_llm and budget_usd is not None and estimated_cost + 0.002 > budget_usd:
                skipped += 1
                continue
            try:
                rows = classify_authority_document(
                    session,
                    document,
                    use_llm=use_llm,
                    force=force,
                    only_unclassified=only_unclassified and not force,
                )
            except AiMoneyBudgetError:
                raise
            except Exception as exc:  # noqa: BLE001 — isolate bad record from batch
                logger.warning(
                    "Predictive outcome classification failed for authority_document=%s: %s",
                    document.id,
                    type(exc).__name__,
                )
                excluded_reasons["failed_records"] += 1
                skipped += 1
                continue
            processed += 1
            if rows:
                classified += sum(1 for row in rows if row.status == "classified")
                quarantined += sum(1 for row in rows if row.status == "quarantined")
            else:
                skipped += 1
            if use_llm:
                estimated_cost += 0.002
        session.commit()

    private_classified_matter: Matter | None = None
    for order, order_matter in matter_orders:
        if use_llm and budget_usd is not None and estimated_cost + 0.002 > budget_usd:
            skipped += 1
            continue
        try:
            rows = classify_matter_court_order(
                session,
                order,
                matter=order_matter,
                judge_ids=judge_ids,
                use_llm=use_llm,
                force=force,
                only_unclassified=only_unclassified and not force,
            )
        except AiMoneyBudgetError:
            raise
        except Exception as exc:  # noqa: BLE001 — isolate bad record from batch
            logger.warning(
                "Predictive outcome classification failed for matter_court_order=%s: %s",
                order.id,
                type(exc).__name__,
            )
            excluded_reasons["failed_records"] += 1
            skipped += 1
            continue
        processed += 1
        if rows:
            private_classified_matter = order_matter
            classified += sum(1 for row in rows if row.status == "classified")
            quarantined += sum(1 for row in rows if row.status == "quarantined")
        else:
            skipped += 1
        if use_llm:
            estimated_cost += 0.002
    if matter_orders:
        session.commit()

    resolved_court = (
        canonical_court_name(session, court_name=court_name) if court_name else None
    )
    snapshots = refresh_predictive_aggregate_snapshots(
        session,
        court_name=resolved_court,
        forum_level=forum_level,
        judge_id=judge_id,
        matter_type=_normalise_matter_type(matter_type) if matter_type else None,
        year_range=year_range,
        include_private=False,
    )
    if private_classified_matter is not None:
        snapshots += refresh_private_matter_aggregate_snapshots(
            session,
            matter=private_classified_matter,
        )
    session.commit()
    return ClassificationStats(
        processed=processed,
        classified=classified,
        skipped=skipped,
        quarantined=quarantined,
        dry_run=False,
        aggregate_snapshots=snapshots,
        estimated_llm_cost_usd=round(estimated_cost, 6),
        excluded_reasons=excluded_reasons,
    )


def sync_predictive_outcomes_for_matter(
    session: Session,
    *,
    matter: Matter,
    judge_ids: tuple[str, ...],
    allowed_sources: tuple[str, ...] | None = None,
    max_documents: int = DEFAULT_ON_DEMAND_SYNC_LIMIT,
    include_matter_orders: bool = True,
    commit: bool = False,
) -> ClassificationStats:
    """Bounded on-demand deterministic classification + snapshot refresh for a matter.

    Discovers existing indexed public AuthorityDocuments (e.g. ecourts-hc / ecourts-sc)
    for the matter's resolved court/judge without manual re-upload, and classifies
    private MatterCourtOrders strictly into private matter-scoped snapshots.
    """
    excluded_reasons = _empty_excluded_reasons()
    sources = (
        allowed_sources
        if allowed_sources is not None
        else BULK_INDEXED_CORPUS_PREDICTIVE_SOURCE_KEYS
    )
    resolved_court = canonical_court_name(
        session,
        court_id=matter.court_id,
        court_name=matter.court_name,
    )
    aliases = court_name_aliases(
        session,
        court_id=matter.court_id,
        court_name=matter.court_name,
    )

    candidate_docs: list[AuthorityDocument] = []
    if sources and (judge_ids or aliases or matter.forum_level):
        classified_ids = select(PredictiveOutcomeClassification.source_id).where(
            PredictiveOutcomeClassification.source_type == "authority_document"
        )
        stmt = select(AuthorityDocument).where(
            AuthorityDocument.source.in_(sources),
            AuthorityDocument.source_access_state == "available",
            AuthorityDocument.legal_review_status != "rejected",
            AuthorityDocument.document_text.is_not(None),
            AuthorityDocument.id.not_in(classified_ids),
        )
        scope_filters = []
        if judge_ids:
            scope_filters.append(
                exists(
                    select(JudgeDecisionIndex.id).where(
                        JudgeDecisionIndex.authority_document_id == AuthorityDocument.id,
                        JudgeDecisionIndex.judge_id.in_(judge_ids),
                        JudgeDecisionIndex.is_analytics_eligible.is_(True),
                    )
                )
            )
        if aliases:
            scope_filters.append(AuthorityDocument.court_name.in_(aliases))
        elif matter.forum_level:
            scope_filters.append(AuthorityDocument.forum_level == matter.forum_level)
        if scope_filters:
            stmt = stmt.where(or_(*scope_filters))
        stmt = stmt.order_by(
            AuthorityDocument.decision_date.desc().nullslast(),
            AuthorityDocument.created_at.desc(),
        ).limit(max(1, max_documents))
        candidate_docs = list(session.scalars(stmt))

    processed = classified = skipped = 0
    public_classified = False
    for document in candidate_docs:
        if _usable_authority_text(document) is None:
            excluded_reasons["short_text"] += 1
            skipped += 1
            continue
        if not (document.court_name or "").strip():
            excluded_reasons["unmapped_court"] += 1
            skipped += 1
            continue
        try:
            rows = classify_authority_document(
                session,
                document,
                use_llm=False,
                force=False,
                only_unclassified=True,
            )
        except Exception as exc:  # noqa: BLE001 — isolate bad record
            logger.warning(
                "On-demand classification failed for authority_document=%s: %s",
                document.id,
                type(exc).__name__,
            )
            excluded_reasons["failed_records"] += 1
            skipped += 1
            continue
        processed += 1
        if rows:
            public_classified = True
            classified += sum(1 for row in rows if row.status == "classified")
        else:
            skipped += 1

    private_classified = False
    if include_matter_orders:
        orders = list(
            session.scalars(
                select(MatterCourtOrder)
                .where(MatterCourtOrder.matter_id == matter.id)
                .order_by(MatterCourtOrder.order_date.desc())
                .limit(max(1, max_documents))
            )
        )
        for order in orders:
            if _usable_order_text(order) is None:
                excluded_reasons["short_text"] += 1
                continue
            if _source_already_classified(session, "matter_court_order", order.id):
                excluded_reasons["duplicate_skipped"] += 1
                continue
            try:
                rows = classify_matter_court_order(
                    session,
                    order,
                    matter=matter,
                    judge_ids=judge_ids,
                    use_llm=False,
                    force=False,
                    only_unclassified=True,
                )
            except Exception as exc:  # noqa: BLE001 — isolate bad record
                logger.warning(
                    "On-demand classification failed for matter_court_order=%s: %s",
                    order.id,
                    type(exc).__name__,
                )
                excluded_reasons["failed_records"] += 1
                skipped += 1
                continue
            processed += 1
            if rows:
                private_classified = True
                classified += sum(1 for row in rows if row.status == "classified")
            else:
                skipped += 1

    snapshots = 0
    if public_classified or _has_unaggregated_public_classifications(
        session,
        court_aliases=aliases,
        judge_ids=judge_ids,
        sources=sources,
    ):
        if resolved_court:
            snapshots += refresh_predictive_aggregate_snapshots(
                session,
                court_name=resolved_court,
                forum_level=matter.forum_level,
                include_private=False,
            )
        for judge_id in judge_ids:
            snapshots += refresh_predictive_aggregate_snapshots(
                session,
                judge_id=judge_id,
                include_private=False,
            )
        if not resolved_court and not judge_ids and matter.forum_level:
            snapshots += refresh_predictive_aggregate_snapshots(
                session,
                forum_level=matter.forum_level,
                include_private=False,
            )

    if private_classified:
        snapshots += refresh_private_matter_aggregate_snapshots(session, matter=matter)

    if commit:
        session.commit()
    else:
        session.flush()

    return ClassificationStats(
        processed=processed,
        classified=classified,
        skipped=skipped,
        quarantined=0,
        dry_run=False,
        aggregate_snapshots=snapshots,
        estimated_llm_cost_usd=0.0,
        excluded_reasons=excluded_reasons,
    )


def _has_unaggregated_public_classifications(
    session: Session,
    *,
    court_aliases: tuple[str, ...],
    judge_ids: tuple[str, ...],
    sources: tuple[str, ...],
) -> bool:
    if not sources or (not court_aliases and not judge_ids):
        return False
    stmt = (
        select(PredictiveOutcomeClassification.id)
        .join(
            AuthorityDocument,
            and_(
                PredictiveOutcomeClassification.source_type == "authority_document",
                PredictiveOutcomeClassification.source_id == AuthorityDocument.id,
            ),
        )
        .where(
            PredictiveOutcomeClassification.company_id.is_(None),
            PredictiveOutcomeClassification.matter_id.is_(None),
            PredictiveOutcomeClassification.status == "classified",
            AuthorityDocument.source.in_(sources),
            AuthorityDocument.source_access_state == "available",
            AuthorityDocument.legal_review_status != "rejected",
        )
    )
    filters = []
    if court_aliases:
        filters.append(PredictiveOutcomeClassification.court_name.in_(court_aliases))
    if judge_ids:
        filters.append(
            exists(
                select(JudgeDecisionIndex.id).where(
                    JudgeDecisionIndex.authority_document_id == AuthorityDocument.id,
                    JudgeDecisionIndex.judge_id.in_(judge_ids),
                    JudgeDecisionIndex.is_analytics_eligible.is_(True),
                )
            )
        )
    if filters:
        stmt = stmt.where(or_(*filters))
    return session.scalar(stmt.limit(1)) is not None


def refresh_private_matter_aggregate_snapshots(
    session: Session,
    *,
    matter: Matter,
) -> int:
    """Refresh private matter-scoped snapshots strictly for one matter (no public leakage)."""
    rows = list(
        session.scalars(
            select(PredictiveOutcomeClassification).where(
                PredictiveOutcomeClassification.company_id == matter.company_id,
                PredictiveOutcomeClassification.matter_id == matter.id,
                PredictiveOutcomeClassification.status == "classified",
                PredictiveOutcomeClassification.signal_type.in_(PREDICTIVE_SIGNAL_TYPES),
            )
        )
    )
    groups = _aggregation_groups(rows, year_range=None)
    regenerated_scope_keys = set(groups.keys())
    existing_private = list(
        session.scalars(
            select(PredictiveOutcomeAggregateSnapshot).where(
                PredictiveOutcomeAggregateSnapshot.company_id == matter.company_id,
                PredictiveOutcomeAggregateSnapshot.matter_id == matter.id,
            )
        )
    )
    for snapshot in existing_private:
        if snapshot.scope_key not in regenerated_scope_keys:
            session.delete(snapshot)
    session.flush()

    refreshed = 0
    for group in groups.values():
        snapshot = _build_snapshot(group)
        existing = session.scalar(
            select(PredictiveOutcomeAggregateSnapshot).where(
                PredictiveOutcomeAggregateSnapshot.scope_key == snapshot.scope_key
            )
        )
        if existing is None:
            session.add(snapshot)
        else:
            _copy_snapshot(existing, snapshot)
        refreshed += 1
    session.flush()
    return refreshed


def refresh_predictive_aggregate_snapshots(
    session: Session,
    *,
    court_name: str | None = None,
    forum_level: str | None = None,
    judge_id: str | None = None,
    matter_type: str | None = None,
    party_side: str | None = None,
    year_range: tuple[int, int] | None = None,
    include_private: bool = False,
) -> int:
    court_aliases = (
        court_name_aliases(session, court_name=court_name) if court_name else ()
    )
    resolved_court = (
        canonical_court_name(session, court_name=court_name) if court_name else None
    )
    rows = _select_classifications_for_aggregation(
        session,
        court_name=resolved_court,
        court_aliases=court_aliases,
        forum_level=forum_level,
        judge_id=judge_id,
        matter_type=matter_type,
        party_side=party_side,
        year_range=year_range,
        include_private=include_private,
    )
    canonical_map: dict[str, str] = {}
    for row in rows:
        if row.court_name and row.court_name not in canonical_map:
            canonical_map[row.court_name] = (
                canonical_court_name(session, court_name=row.court_name) or row.court_name
            )
    groups = _aggregation_groups(
        rows,
        year_range=year_range,
        canonical_court_map=canonical_map,
    )
    scoped_refresh = bool(resolved_court or forum_level or judge_id)
    regenerated_scope_keys = {
        key
        for key, group in groups.items()
        if not (scoped_refresh and group.scope_type == "matter_type")
    }
    _delete_stale_aggregate_snapshots(
        session,
        regenerated_scope_keys=regenerated_scope_keys,
        court_name=resolved_court,
        court_aliases=court_aliases,
        forum_level=forum_level,
        judge_id=judge_id,
        matter_type=matter_type,
        party_side=party_side,
        year_range=year_range,
        include_private=include_private,
    )
    refreshed = 0
    for group in groups.values():
        if scoped_refresh and group.scope_type == "matter_type":
            continue
        snapshot = _build_snapshot(group)
        existing = session.scalar(
            select(PredictiveOutcomeAggregateSnapshot).where(
                PredictiveOutcomeAggregateSnapshot.scope_key == snapshot.scope_key
            )
        )
        if existing is None:
            session.add(snapshot)
        else:
            _copy_snapshot(existing, snapshot)
        refreshed += 1
    session.flush()
    return refreshed


def load_predictive_aggregate_snapshots_for_matter(
    session: Session,
    *,
    matter: Matter,
    judge_ids: tuple[str, ...],
) -> list[PredictiveOutcomeAggregateSnapshot]:
    candidates: list[PredictiveOutcomeAggregateSnapshot] = []
    norm_matter_type = _normalise_matter_type(matter.practice_area)
    aliases = court_name_aliases(
        session,
        court_id=matter.court_id,
        court_name=matter.court_name,
    )

    def _matter_type_filter():
        if norm_matter_type:
            return or_(
                PredictiveOutcomeAggregateSnapshot.matter_type.is_(None),
                PredictiveOutcomeAggregateSnapshot.matter_type == norm_matter_type,
            )
        return PredictiveOutcomeAggregateSnapshot.matter_type.is_(None)

    if judge_ids:
        candidates.extend(
            session.scalars(
                select(PredictiveOutcomeAggregateSnapshot)
                .where(
                    PredictiveOutcomeAggregateSnapshot.company_id.is_(None),
                    PredictiveOutcomeAggregateSnapshot.matter_id.is_(None),
                    PredictiveOutcomeAggregateSnapshot.scope_type == "judge",
                    PredictiveOutcomeAggregateSnapshot.judge_id.in_(judge_ids),
                    PredictiveOutcomeAggregateSnapshot.party_side.is_(None),
                    _matter_type_filter(),
                )
                .order_by(PredictiveOutcomeAggregateSnapshot.sample_size.desc())
            )
        )
    if aliases or matter.forum_level:
        stmt = select(PredictiveOutcomeAggregateSnapshot).where(
            PredictiveOutcomeAggregateSnapshot.company_id.is_(None),
            PredictiveOutcomeAggregateSnapshot.matter_id.is_(None),
            PredictiveOutcomeAggregateSnapshot.scope_type == "court_forum",
            PredictiveOutcomeAggregateSnapshot.party_side.is_(None),
            _matter_type_filter(),
        )
        if aliases:
            stmt = stmt.where(PredictiveOutcomeAggregateSnapshot.court_name.in_(aliases))
        if matter.forum_level:
            stmt = stmt.where(
                or_(
                    PredictiveOutcomeAggregateSnapshot.forum_level == matter.forum_level,
                    PredictiveOutcomeAggregateSnapshot.forum_level.is_(None),
                )
            )
        candidates.extend(
            session.scalars(stmt.order_by(PredictiveOutcomeAggregateSnapshot.sample_size.desc()))
        )
    if norm_matter_type:
        candidates.extend(
            session.scalars(
                select(PredictiveOutcomeAggregateSnapshot)
                .where(
                    PredictiveOutcomeAggregateSnapshot.company_id.is_(None),
                    PredictiveOutcomeAggregateSnapshot.matter_id.is_(None),
                    PredictiveOutcomeAggregateSnapshot.scope_type == "matter_type",
                    PredictiveOutcomeAggregateSnapshot.matter_type == norm_matter_type,
                    PredictiveOutcomeAggregateSnapshot.party_side.is_(None),
                )
                .order_by(PredictiveOutcomeAggregateSnapshot.sample_size.desc())
            )
        )
    candidates.extend(
        session.scalars(
            select(PredictiveOutcomeAggregateSnapshot)
            .where(
                PredictiveOutcomeAggregateSnapshot.company_id == matter.company_id,
                PredictiveOutcomeAggregateSnapshot.matter_id == matter.id,
            )
            .order_by(PredictiveOutcomeAggregateSnapshot.sample_size.desc())
        )
    )
    return _dedupe_snapshots(candidates, preferred_matter_type=norm_matter_type)


def _select_authority_documents_with_diagnostics(
    session: Session,
    *,
    forum_level: str | None,
    court_name: str | None,
    year_range: tuple[int, int] | None,
    judge_id: str | None,
    matter_type: str | None,
    limit: int | None,
    only_unclassified: bool,
) -> tuple[list[AuthorityDocument], dict[str, int]]:
    excluded = _empty_excluded_reasons()
    allowed_sources = set(official_predictive_authority_sources())
    aliases = court_name_aliases(session, court_name=court_name) if court_name else ()

    stmt = select(AuthorityDocument)
    if forum_level:
        stmt = stmt.where(AuthorityDocument.forum_level == forum_level)
    if aliases:
        stmt = stmt.where(AuthorityDocument.court_name.in_(aliases))
    if year_range:
        start, end = year_range
        stmt = stmt.where(
            AuthorityDocument.decision_date >= date(start, 1, 1),
            AuthorityDocument.decision_date <= date(end, 12, 31),
        )
    if judge_id:
        stmt = stmt.join(
            JudgeDecisionIndex,
            JudgeDecisionIndex.authority_document_id == AuthorityDocument.id,
        ).where(
            JudgeDecisionIndex.judge_id == judge_id,
            JudgeDecisionIndex.is_analytics_eligible.is_(True),
        )
    if matter_type:
        token = f"%{matter_type.lower()}%"
        stmt = stmt.where(
            AuthorityDocument.title.ilike(token)
            | AuthorityDocument.summary.ilike(token)
            | AuthorityDocument.document_text.ilike(token)
        )
    stmt = stmt.order_by(
        AuthorityDocument.decision_date.desc().nullslast(),
        AuthorityDocument.created_at.desc(),
    )

    classified_ids: set[str] = set()
    if only_unclassified:
        classified_ids = set(
            session.scalars(
                select(PredictiveOutcomeClassification.source_id).where(
                    PredictiveOutcomeClassification.source_type == "authority_document"
                )
            )
        )

    eligible: list[AuthorityDocument] = []
    for doc in session.scalars(stmt):
        if (
            doc.source not in allowed_sources
            or doc.source_access_state != "available"
            or doc.legal_review_status == "rejected"
        ):
            excluded["disallowed_source"] += 1
            continue
        if _usable_authority_text(doc) is None:
            excluded["short_text"] += 1
            continue
        if not (doc.court_name or "").strip():
            excluded["unmapped_court"] += 1
            continue
        if only_unclassified and doc.id in classified_ids:
            excluded["duplicate_skipped"] += 1
            continue
        eligible.append(doc)
        if limit is not None and len(eligible) >= limit:
            break
    return eligible, excluded


def _select_authority_documents(
    session: Session,
    *,
    forum_level: str | None,
    court_name: str | None,
    year_range: tuple[int, int] | None,
    judge_id: str | None,
    matter_type: str | None,
    limit: int | None,
    only_unclassified: bool,
    excluded_reasons: dict[str, int] | None = None,
) -> list[AuthorityDocument]:
    docs, doc_exclusions = _select_authority_documents_with_diagnostics(
        session,
        forum_level=forum_level,
        court_name=court_name,
        year_range=year_range,
        judge_id=judge_id,
        matter_type=matter_type,
        limit=limit,
        only_unclassified=only_unclassified,
    )
    if excluded_reasons is not None:
        for reason, count in doc_exclusions.items():
            excluded_reasons[reason] = excluded_reasons.get(reason, 0) + count
    return docs


def _select_classifications_for_aggregation(
    session: Session,
    *,
    court_name: str | None,
    court_aliases: tuple[str, ...] = (),
    forum_level: str | None,
    judge_id: str | None,
    matter_type: str | None,
    party_side: str | None,
    year_range: tuple[int, int] | None,
    include_private: bool,
) -> list[PredictiveOutcomeClassification]:
    stmt = select(PredictiveOutcomeClassification).where(
        PredictiveOutcomeClassification.status == "classified",
        PredictiveOutcomeClassification.signal_type.in_(PREDICTIVE_SIGNAL_TYPES),
    )
    if not include_private:
        allowed_sources = official_predictive_authority_sources()
        if not allowed_sources:
            return []
        stmt = stmt.join(
            AuthorityDocument,
            and_(
                PredictiveOutcomeClassification.source_type == "authority_document",
                PredictiveOutcomeClassification.source_id == AuthorityDocument.id,
            ),
        )
        stmt = stmt.where(
            PredictiveOutcomeClassification.company_id.is_(None),
            PredictiveOutcomeClassification.matter_id.is_(None),
            AuthorityDocument.source.in_(allowed_sources),
            AuthorityDocument.source_access_state == "available",
            AuthorityDocument.legal_review_status != "rejected",
            AuthorityDocument.document_text.is_not(None),
        )
    if court_aliases:
        stmt = stmt.where(PredictiveOutcomeClassification.court_name.in_(court_aliases))
    elif court_name:
        stmt = stmt.where(PredictiveOutcomeClassification.court_name == court_name)
    if forum_level:
        stmt = stmt.where(PredictiveOutcomeClassification.forum_level == forum_level)
    if matter_type:
        stmt = stmt.where(PredictiveOutcomeClassification.matter_type == matter_type)
    if party_side:
        stmt = stmt.where(PredictiveOutcomeClassification.party_side == party_side)
    if year_range:
        start, end = year_range
        stmt = stmt.where(
            PredictiveOutcomeClassification.decision_year >= start,
            PredictiveOutcomeClassification.decision_year <= end,
        )
    if judge_id:
        eligible_authority_mapping = exists(
            select(JudgeDecisionIndex.id).where(
                JudgeDecisionIndex.authority_document_id
                == PredictiveOutcomeClassification.source_id,
                JudgeDecisionIndex.judge_id == judge_id,
                JudgeDecisionIndex.is_analytics_eligible.is_(True),
            )
        )
        stmt = stmt.where(
            or_(
                PredictiveOutcomeClassification.source_type != "authority_document",
                eligible_authority_mapping,
            )
        )
    rows = list(session.scalars(stmt))
    if judge_id:
        rows = [row for row in rows if judge_id in _json_list(row.judge_ids_json)]
    return rows


def _delete_stale_aggregate_snapshots(
    session: Session,
    *,
    regenerated_scope_keys: set[str],
    court_name: str | None,
    court_aliases: tuple[str, ...] = (),
    forum_level: str | None,
    judge_id: str | None,
    matter_type: str | None,
    party_side: str | None,
    year_range: tuple[int, int] | None,
    include_private: bool,
) -> None:
    stmt = select(PredictiveOutcomeAggregateSnapshot)
    if not include_private:
        stmt = stmt.where(
            PredictiveOutcomeAggregateSnapshot.company_id.is_(None),
            PredictiveOutcomeAggregateSnapshot.matter_id.is_(None),
        )
    if matter_type:
        stmt = stmt.where(PredictiveOutcomeAggregateSnapshot.matter_type == matter_type)
    if party_side:
        stmt = stmt.where(PredictiveOutcomeAggregateSnapshot.party_side == party_side)
    if year_range:
        start, end = year_range
        stmt = stmt.where(
            PredictiveOutcomeAggregateSnapshot.year_start == start,
            PredictiveOutcomeAggregateSnapshot.year_end == end,
        )

    scope_clauses = []
    if judge_id:
        scope_clauses.append(
            and_(
                PredictiveOutcomeAggregateSnapshot.scope_type == "judge",
                PredictiveOutcomeAggregateSnapshot.judge_id == judge_id,
            )
        )
    if court_name or court_aliases or forum_level:
        court_clause = PredictiveOutcomeAggregateSnapshot.scope_type.in_(
            ("court_forum", "judge")
        )
        if court_aliases:
            court_clause = and_(
                court_clause,
                PredictiveOutcomeAggregateSnapshot.court_name.in_(court_aliases),
            )
        elif court_name:
            court_clause = and_(
                court_clause,
                PredictiveOutcomeAggregateSnapshot.court_name == court_name,
            )
        if forum_level:
            court_clause = and_(
                court_clause,
                PredictiveOutcomeAggregateSnapshot.forum_level == forum_level,
            )
        scope_clauses.append(court_clause)
    if court_name or court_aliases or forum_level or judge_id:
        scope_clauses.append(
            PredictiveOutcomeAggregateSnapshot.scope_type == "matter_type"
        )
    if scope_clauses:
        stmt = stmt.where(or_(*scope_clauses))

    alias_set = set(court_aliases) | ({court_name} if court_name else set())
    for snapshot in session.scalars(stmt):
        if not _snapshot_matches_refresh_scope(
            snapshot,
            court_aliases=alias_set,
            forum_level=forum_level,
            judge_id=judge_id,
        ):
            continue
        if snapshot.scope_key not in regenerated_scope_keys:
            session.delete(snapshot)
    session.flush()


def _snapshot_matches_refresh_scope(
    snapshot: PredictiveOutcomeAggregateSnapshot,
    *,
    court_aliases: set[str],
    forum_level: str | None,
    judge_id: str | None,
) -> bool:
    if snapshot.scope_type != "matter_type":
        return True
    if not (court_aliases or forum_level or judge_id):
        return True

    feature_summary = _json_object(snapshot.feature_summary_json)
    if court_aliases:
        source_courts = _feature_string_set(feature_summary, "source_court_names")
        if not (source_courts & court_aliases):
            return False
    if forum_level and forum_level not in _feature_string_set(
        feature_summary,
        "source_forum_levels",
    ):
        return False
    if judge_id and judge_id not in _feature_string_set(
        feature_summary,
        "source_judge_ids",
    ):
        return False
    return True


OPERATIVE_WINDOW_FALLBACK_CHARS = 3500

_OPERATIVE_HEADING_OR_MARKER_RE = re.compile(
    r"(?:^|\n)\s*(?:\[?\d{1,3}\]?[.)]\s*)?"
    r"(?:FINAL\s+ORDER|OPERATIVE\s+(?:ORDER|PART|PORTION)|"
    r"ORDER\s+OF\s+THE\s+COURT|ORDER|CONCLUSION|DISPOSITION|RELIEF)\s*(?:[:\-–—]|\n)|"
    r"(?:^|\n|[.;])\s*(?:\[?\d{1,3}\]?[.)]\s*)?"
    r"(?:In\s+the\s+result|In\s+view\s+of\s+the\s+(?:foregoing|above)\s+(?:discussion|reasons?)|"
    r"For\s+the\s+(?:foregoing|aforesaid|above)\s+reasons|Upshot\s+of\s+the\s+above|"
    r"Resultantly|Accordingly|Consequently)\b",
    re.IGNORECASE,
)

_NON_NEGATED_ALLOWED_RE = re.compile(
    r"(?<!\bnot\s)(?<!\bcannot\sbe\s)(?<!\bcould\snot\sbe\s)(?<!\bnever\s)"
    r"(?<!\bnor\s)\ballowed\b",
    re.IGNORECASE,
)

_CONTRADICTORY_OUTCOME_PAIRS: tuple[tuple[str, str], ...] = (
    ("dismissed", "allowed"),
    ("dismissed", "bail_granted"),
    ("stay_denied", "stay_granted"),
    ("bail_denied", "bail_granted"),
    ("bail_denied", "allowed"),
    ("interim_relief_denied", "interim_relief_granted"),
    ("notice_refused", "notice_issued"),
)


def _extract_operative_disposition_window(text: str) -> str:
    """Extract the operative disposition window for long judgments.

    For documents longer than ``OPERATIVE_WINDOW_FALLBACK_CHARS`` (3,500 chars),
    returns text starting at the last operative heading/conclusion marker
    (``ORDER``, ``CONCLUSION``, ``OPERATIVE PART``, ``In the result``,
    ``Accordingly``, etc.) in the final 35% of the document, or the last
    3,500 chars when no heading is present. Short orders ``<= 3,500`` chars
    fall back to full text unless an explicit operative conclusion in the
    second half directly contradicts historical procedural narration.
    """
    if len(text) <= OPERATIVE_WINDOW_FALLBACK_CHARS:
        return text

    tail_search_start = int(len(text) * 0.65)
    last_marker_pos: int | None = None
    for m in _OPERATIVE_HEADING_OR_MARKER_RE.finditer(text, tail_search_start):
        if len(text) - m.start() >= 35:
            last_marker_pos = m.start()
    if last_marker_pos is not None:
        return text[last_marker_pos:].lstrip(". ;\n")
    return text[-OPERATIVE_WINDOW_FALLBACK_CHARS:]


def _scan_rules_on_window(window_text: str) -> list[_Candidate]:
    haystack = _normalise_text(window_text)
    candidates: list[_Candidate] = []
    seen: set[str] = set()
    for label, include_tokens, context_tokens in _RULES:
        if label in seen:
            continue
        if label == "allowed":
            if "partly allowed" in haystack or "partially allowed" in haystack:
                continue
            has_non_negated_allow = bool(_NON_NEGATED_ALLOWED_RE.search(haystack))
            has_succeeds = any(
                tok in haystack for tok in ("petition succeeds", "appeal succeeds")
            )
            if not (has_non_negated_allow or has_succeeds):
                continue
        if label == "interim_relief_granted" and "interim_relief_denied" in seen:
            continue
        if label == "stay_granted" and "stay_denied" in seen:
            continue
        if label == "notice_issued" and "notice_refused" in seen:
            continue
        if label == "bail_granted" and "bail_denied" in seen:
            continue
        if label == "settlement_recorded" and "settlement_failed" in seen:
            continue
        if label == "adjourned" and "adjournment_refused" in seen:
            if not any(
                token in haystack for token in ("adjourned to", "renotify", "re-notify")
            ):
                continue
        if label == "hearing_proceeded" and "adjourned" in seen:
            continue
        matched_token: str | None = None
        for token in include_tokens:
            if _token_present(haystack, token):
                matched_token = token
                break
        if matched_token is None:
            continue
        if context_tokens and not any(
            _token_present(haystack, token) for token in context_tokens
        ):
            continue
        seen.add(label)
        candidates.append(
            _Candidate(
                label=label,
                rationale_snippet=_snippet(window_text, matched_token),
                confidence=0.88,
            )
        )
    return candidates


def _deterministic_candidates(
    text: str,
    *,
    filing_year: int | None = None,
    decision_year: int | None = None,
) -> list[_Candidate]:
    operative_window = _extract_operative_disposition_window(text)
    candidates = _scan_rules_on_window(operative_window)

    # Even on medium-length judgments <= 3,500 chars, if an explicit operative
    # conclusion marker in the latter half contradicts historical procedural
    # narration from the opening paragraphs, let the operative conclusion govern.
    if len(text) <= OPERATIVE_WINDOW_FALLBACK_CHARS and len(text) >= 180 and candidates:
        mid_start = int(len(text) * 0.45)
        last_marker: int | None = None
        for m in _OPERATIVE_HEADING_OR_MARKER_RE.finditer(text, mid_start):
            if len(text) - m.start() >= 30:
                last_marker = m.start()
        if last_marker is not None:
            tail_candidates = _scan_rules_on_window(text[last_marker:].lstrip(". ;\n"))
            tail_labels = {c.label for c in tail_candidates}
            full_labels = {c.label for c in candidates}
            has_contradiction = any(
                (a in tail_labels and b in full_labels and b not in tail_labels)
                or (b in tail_labels and a in full_labels and a not in tail_labels)
                for a, b in _CONTRADICTORY_OUTCOME_PAIRS
            )
            if tail_candidates and has_contradiction:
                candidates = tail_candidates

    seen = {c.label for c in candidates}

    # Incorporate actual proceeding duration (filing year -> decision year) into
    # disposal_delay_risk without fabricating dates or contradicting explicit text.
    if (
        filing_year is not None
        and decision_year is not None
        and 1950 <= filing_year <= decision_year <= 2100
    ):
        duration_years = decision_year - filing_year
        if duration_years >= 3 and "protracted_pendency" not in seen:
            seen.add("protracted_pendency")
            candidates.append(
                _Candidate(
                    label="protracted_pendency",
                    rationale_snippet=(
                        f"Proceeding spanned {duration_years} years "
                        f"({filing_year} to {decision_year})."
                    ),
                    confidence=0.9,
                )
            )
        elif (
            duration_years <= 1
            and bool(seen & _DISPOSITIVE_LABELS)
            and not bool(seen & _DELAY_POSITIVE_LABELS)
            and "timely_disposal" not in seen
        ):
            seen.add("timely_disposal")
            candidates.append(
                _Candidate(
                    label="timely_disposal",
                    rationale_snippet=(
                        f"Disposed within {duration_years} year(s) "
                        f"({filing_year} to {decision_year})."
                    ),
                    confidence=0.88,
                )
            )
    return candidates


def _llm_candidates(
    session: Session,
    *,
    source: _SourceContext,
    provider: LLMProvider | None,
) -> tuple[list[_Candidate], str | None, str | None]:
    llm = provider or build_provider(purpose="metadata_extract")
    messages = _classification_messages(source)
    model_run: ModelRun | None = None
    context = LLMCallContext(
        tenant_id=source.company_id,
        matter_id=source.matter_id,
        purpose=PURPOSE,
        metadata={"source_type": source.source_type, "source_id": source.source_id},
    )

    def on_model_run(
        completion: LLMCompletion,
        call_context: LLMCallContext,
        prompt_messages: list[LLMMessage],
    ) -> None:
        nonlocal model_run
        model_run = _write_model_run(
            session,
            completion=completion,
            context=call_context,
            messages=prompt_messages,
            status_label="ok",
            error=None,
        )

    last_error: str | None = None
    for _attempt in range(2):
        try:
            response, _completion = generate_structured(
                llm,
                schema=_LLMOutcomeResponse,
                messages=messages,
                context=context,
                temperature=0.0,
                max_tokens=700,
                on_model_run=on_model_run,
                session=session,
            )
            candidates = [
                _Candidate(
                    label=item.label,
                    rationale_snippet=item.rationale_snippet,
                    confidence=0.72,
                )
                for item in response.outcomes
                if item.label != "insufficient_signal"
            ]
            return candidates, model_run.id if model_run else None, None
        except AiMoneyBudgetError:
            # Admission denial says nothing about the source or prior model output.
            raise
        except (LLMResponseFormatError, ValueError) as exc:
            last_error = f"malformed_output:{type(exc).__name__}"
            if model_run is not None:
                model_run.status = "malformed_output"
                model_run.error = last_error
            else:
                model_run = _write_error_model_run(
                    session,
                    provider=llm,
                    context=context,
                    messages=messages,
                    status_label="malformed_output",
                    error=last_error,
                )
        except Exception as exc:
            last_error = f"provider_error:{type(exc).__name__}"
            if model_run is None:
                model_run = _write_error_model_run(
                    session,
                    provider=llm,
                    context=context,
                    messages=messages,
                    status_label="error",
                    error=last_error,
                )
            else:
                model_run.status = "error"
                model_run.error = last_error
            break
    return [], model_run.id if model_run else None, last_error or "malformed_output"


def _store_candidates(
    session: Session,
    source: _SourceContext,
    candidates: list[_Candidate],
    *,
    method: str,
    model_run_id: str | None = None,
) -> list[PredictiveOutcomeClassification]:
    if not candidates:
        candidates = [
            _Candidate(
                label="insufficient_signal",
                rationale_snippet="No controlled source-backed outcome marker was found.",
                confidence=0.0,
            )
        ]
    candidate_labels = {candidate.label for candidate in candidates}
    has_delay_positive = bool(candidate_labels & _DELAY_POSITIVE_LABELS)
    has_timely_disposal = "timely_disposal" in candidate_labels

    rows: list[PredictiveOutcomeClassification] = []
    emitted_disposal_delay = False
    for candidate in candidates:
        for signal_type in _SIGNALS_FOR_LABEL[candidate.label]:
            # bench_party_side_tendency requires an explicit party side in the source;
            # overall bench_outcome_tendency evaluates dispositive outcomes independently.
            if signal_type == "bench_party_side_tendency" and source.party_side is None:
                continue
            # Avoid conflicting or duplicate disposal_delay_risk rows for one source doc:
            # explicit delay markers (adjourned/default/protracted_pendency) take precedence,
            # and timely_disposal takes precedence over generic dispositive labels.
            if signal_type == "disposal_delay_risk":
                if has_delay_positive and candidate.label not in _DELAY_POSITIVE_LABELS:
                    continue
                if has_timely_disposal and candidate.label != "timely_disposal":
                    continue
                if emitted_disposal_delay:
                    continue
                emitted_disposal_delay = True
            row = _classification_row(
                source,
                label=candidate.label,
                signal_type=signal_type,
                rationale_snippet=candidate.rationale_snippet,
                method=method,
                status="insufficient_signal"
                if candidate.label == "insufficient_signal"
                else "classified",
                confidence=candidate.confidence,
                model_run_id=model_run_id,
            )
            existing = _existing_classification(session, row)
            if existing is not None:
                rows.append(existing)
                continue
            session.add(row)
            rows.append(row)
    session.flush()
    return rows


def _store_quarantine(
    session: Session,
    source: _SourceContext,
    model_run_id: str | None,
    error: str,
) -> PredictiveOutcomeClassification:
    row = _classification_row(
        source,
        label="insufficient_signal",
        signal_type="insufficient_signal",
        rationale_snippet="LLM output could not be validated into controlled labels.",
        method="llm",
        status="quarantined",
        confidence=0.0,
        model_run_id=model_run_id,
        error_message=error,
    )
    existing = _existing_classification(session, row)
    if existing is not None:
        existing.status = "quarantined"
        existing.error_message = error
        return existing
    session.add(row)
    session.flush()
    return row


def _classification_row(
    source: _SourceContext,
    *,
    label: str,
    signal_type: str,
    rationale_snippet: str | None,
    method: str,
    status: str,
    confidence: float,
    model_run_id: str | None = None,
    error_message: str | None = None,
) -> PredictiveOutcomeClassification:
    return PredictiveOutcomeClassification(
        source_type=source.source_type,
        source_id=source.source_id,
        source_hash=_source_hash(source.text),
        company_id=source.company_id,
        matter_id=source.matter_id,
        classification_label=label,
        signal_type=signal_type,
        court_name=source.court_name,
        forum_level=source.forum_level,
        judge_ids_json=json.dumps(list(source.judge_ids)),
        matter_type=source.matter_type,
        party_side=source.party_side,
        decision_year=source.decision_year,
        rationale_snippet=rationale_snippet,
        method=method,
        status=status,
        confidence=confidence,
        model_run_id=model_run_id,
        error_message=error_message,
    )


def _aggregation_groups(
    rows: list[PredictiveOutcomeClassification],
    *,
    year_range: tuple[int, int] | None,
    canonical_court_map: dict[str, str] | None = None,
) -> dict[str, _AggregationGroup]:
    groups: dict[str, _AggregationGroup] = {}
    year_start, year_end = year_range if year_range is not None else (None, None)
    for row in rows:
        court_name = (
            canonical_court_map.get(row.court_name, row.court_name)
            if canonical_court_map and row.court_name
            else row.court_name
        )
        keys: list[_AggregationGroup] = []
        context_pairs = _context_pairs(row.matter_type, row.party_side)
        if court_name or row.forum_level:
            for matter_type, party_side in context_pairs:
                keys.append(
                    _make_group(
                        "court_forum",
                        row.signal_type,
                        court_name=court_name,
                        forum_level=row.forum_level,
                        matter_type=matter_type,
                        party_side=party_side,
                        year_start=year_start,
                        year_end=year_end,
                        company_id=row.company_id,
                        matter_id=row.matter_id,
                    )
                )
        for judge_id in _json_list(row.judge_ids_json):
            for matter_type, party_side in context_pairs:
                keys.append(
                    _make_group(
                        "judge",
                        row.signal_type,
                        court_name=court_name,
                        forum_level=row.forum_level,
                        judge_id=judge_id,
                        matter_type=matter_type,
                        party_side=party_side,
                        year_start=year_start,
                        year_end=year_end,
                        company_id=row.company_id,
                        matter_id=row.matter_id,
                    )
                )
        if row.matter_type:
            for party_side in tuple(dict.fromkeys((None, row.party_side))):
                keys.append(
                    _make_group(
                        "matter_type",
                        row.signal_type,
                        matter_type=row.matter_type,
                        party_side=party_side,
                        year_start=year_start,
                        year_end=year_end,
                        company_id=row.company_id,
                        matter_id=row.matter_id,
                    )
                )
        for group in keys:
            existing = groups.setdefault(group.scope_key, group)
            existing.rows.append(row)
    return groups


def _context_pairs(
    matter_type: str | None,
    party_side: str | None,
) -> tuple[tuple[str | None, str | None], ...]:
    pairs = [(None, None)]
    if matter_type:
        pairs.append((matter_type, None))
    if party_side:
        pairs.append((None, party_side))
    if matter_type and party_side:
        pairs.append((matter_type, party_side))
    return tuple(dict.fromkeys(pairs))


def _make_group(
    scope_type: str,
    signal_type: str,
    *,
    court_name: str | None = None,
    forum_level: str | None = None,
    judge_id: str | None = None,
    matter_type: str | None = None,
    party_side: str | None = None,
    year_start: int | None = None,
    year_end: int | None = None,
    company_id: str | None = None,
    matter_id: str | None = None,
) -> _AggregationGroup:
    parts = {
        "scope": scope_type,
        "signal": signal_type,
        "court": court_name or "",
        "forum": forum_level or "",
        "judge": judge_id or "",
        "matter_type": matter_type or "",
        "party_side": party_side or "",
        "year_start": year_start or "",
        "year_end": year_end or "",
        "company": company_id or "",
        "matter": matter_id or "",
    }
    scope_key = "|".join(f"{key}:{value}" for key, value in parts.items())
    return _AggregationGroup(
        scope_type=scope_type,
        scope_key=scope_key,
        signal_type=signal_type,
        court_name=court_name,
        forum_level=forum_level,
        judge_id=judge_id,
        matter_type=matter_type,
        party_side=party_side,
        year_start=year_start,
        year_end=year_end,
        company_id=company_id,
        matter_id=matter_id,
    )


def _build_snapshot(group: _AggregationGroup) -> PredictiveOutcomeAggregateSnapshot:
    positive = negative = neutral = 0
    evidence: list[dict[str, str]] = []
    seen_evidence_sources: set[tuple[str, str]] = set()
    unique_rows: list[PredictiveOutcomeClassification] = []
    seen_row_keys: set[tuple[str, str, str]] = set()
    for row in group.rows:
        row_key = (row.source_type, row.source_id, row.classification_label)
        if row_key in seen_row_keys:
            continue
        seen_row_keys.add(row_key)
        unique_rows.append(row)

    for row in unique_rows:
        polarity = _polarity(row.signal_type, row.classification_label)
        if polarity == "positive":
            positive += 1
        elif polarity == "negative":
            negative += 1
        else:
            neutral += 1
        source_key = (row.source_type, row.source_id)
        if len(evidence) < MAX_AGGREGATE_EVIDENCE and source_key not in seen_evidence_sources:
            seen_evidence_sources.add(source_key)
            evidence.append(
                {
                    "classification_id": row.id,
                    "source_type": row.source_type,
                    "source_id": row.source_id,
                }
            )
    sample_size = len(unique_rows)
    consistency = max(positive, negative, neutral) / sample_size if sample_size else 0.0
    low, high = _wilson_band(positive, sample_size)
    status = "supported" if sample_size >= MIN_AGGREGATE_SAMPLE_SIZE else "insufficient_evidence"
    confidence_label = _aggregate_confidence_label(sample_size, consistency)
    observed_rate = round(positive / sample_size, 4) if sample_size else None

    row_years = [row.decision_year for row in unique_rows if row.decision_year is not None]
    resolved_year_start = (
        group.year_start
        if group.year_start is not None
        else (min(row_years) if row_years else None)
    )
    resolved_year_end = (
        group.year_end
        if group.year_end is not None
        else (max(row_years) if row_years else None)
    )
    source_authority_document_ids = sorted(
        {
            row.source_id
            for row in unique_rows
            if row.source_type == "authority_document" and row.source_id
        }
    )
    source_matter_order_ids = sorted(
        {
            row.source_id
            for row in unique_rows
            if row.source_type == "matter_court_order" and row.source_id
        }
    )
    party_side_breakdown: dict[str, int] = {}
    for row in unique_rows:
        if row.party_side:
            party_side_breakdown[row.party_side] = (
                party_side_breakdown.get(row.party_side, 0) + 1
            )

    return PredictiveOutcomeAggregateSnapshot(
        scope_type=group.scope_type,
        scope_key=group.scope_key,
        company_id=group.company_id,
        matter_id=group.matter_id,
        court_name=group.court_name,
        forum_level=group.forum_level,
        judge_id=group.judge_id,
        matter_type=group.matter_type,
        party_side=group.party_side,
        year_start=resolved_year_start,
        year_end=resolved_year_end,
        signal_type=group.signal_type,
        sample_size=sample_size,
        positive_count=positive,
        negative_count=negative,
        neutral_count=neutral,
        consistency=round(consistency, 4),
        confidence_label=confidence_label if status == "supported" else "insufficient",
        confidence_band_low=round(low, 4) if status == "supported" else None,
        confidence_band_high=round(high, 4) if status == "supported" else None,
        evidence_source_ids_json=json.dumps(evidence),
        feature_summary_json=json.dumps(
            {
                "method": "source_outcome_label_frequency",
                "wilson_z": 1.96,
                "observed_rate": observed_rate,
                "positive_count": positive,
                "negative_count": negative,
                "neutral_count": neutral,
                "consistency": round(consistency, 4),
                "confidence_band_low": round(low, 4) if status == "supported" else None,
                "confidence_band_high": round(high, 4) if status == "supported" else None,
                "source_authority_document_ids": source_authority_document_ids,
                "source_matter_order_ids": source_matter_order_ids,
                "party_side_breakdown": party_side_breakdown,
                "source_court_names": sorted(
                    {row.court_name for row in unique_rows if row.court_name}
                ),
                "source_forum_levels": sorted(
                    {row.forum_level for row in unique_rows if row.forum_level}
                ),
                "source_judge_ids": sorted(
                    {
                        judge_id
                        for row in unique_rows
                        for judge_id in _json_list(row.judge_ids_json)
                    }
                ),
            }
        ),
        status=status,
    )


def _copy_snapshot(
    target: PredictiveOutcomeAggregateSnapshot,
    source: PredictiveOutcomeAggregateSnapshot,
) -> None:
    for attr in (
        "scope_type",
        "company_id",
        "matter_id",
        "court_name",
        "forum_level",
        "judge_id",
        "matter_type",
        "party_side",
        "year_start",
        "year_end",
        "signal_type",
        "sample_size",
        "positive_count",
        "negative_count",
        "neutral_count",
        "consistency",
        "confidence_label",
        "confidence_band_low",
        "confidence_band_high",
        "evidence_source_ids_json",
        "feature_summary_json",
        "status",
    ):
        setattr(target, attr, getattr(source, attr))


def _write_model_run(
    session: Session,
    *,
    completion: LLMCompletion,
    context: LLMCallContext,
    messages: list[LLMMessage],
    status_label: str,
    error: str | None,
) -> ModelRun:
    run = ModelRun(
        company_id=context.tenant_id,
        matter_id=context.matter_id,
        purpose=PURPOSE,
        provider=completion.provider,
        model=completion.model,
        prompt_hash=_prompt_hash(messages),
        prompt_tokens=completion.prompt_tokens,
        completion_tokens=completion.completion_tokens,
        latency_ms=completion.latency_ms,
        status=status_label,
        error=error,
    )
    session.add(run)
    session.flush()
    return run


def _write_error_model_run(
    session: Session,
    *,
    provider: LLMProvider,
    context: LLMCallContext,
    messages: list[LLMMessage],
    status_label: str,
    error: str,
) -> ModelRun:
    run = ModelRun(
        company_id=context.tenant_id,
        matter_id=context.matter_id,
        purpose=PURPOSE,
        provider=getattr(provider, "name", "unknown"),
        model=getattr(provider, "model", "unknown"),
        prompt_hash=_prompt_hash(messages),
        prompt_tokens=0,
        completion_tokens=0,
        latency_ms=0,
        status=status_label,
        error=error,
    )
    session.add(run)
    session.flush()
    return run


def _classification_messages(source: _SourceContext) -> list[LLMMessage]:
    labels = ", ".join(sorted(CONTROLLED_OUTCOME_LABELS))
    return [
        LLMMessage(
            role="system",
            content=(
                "You classify legal source text into controlled outcome labels. "
                "Use only the provided source text. Do not infer probabilities, "
                "odds, win/loss predictions, emotions, or legal advice."
            ),
        ),
        LLMMessage(
            role="user",
            content=(
                "Respond with JSON matching this shape exactly: "
                '{"outcomes":[{"label":"<controlled_label>",'
                '"rationale_snippet":"<short copied source phrase>"}]}.\n'
                f"Allowed labels: {labels}.\n"
                "If the source does not clearly support a label, return "
                '{"outcomes":[{"label":"insufficient_signal",'
                '"rationale_snippet":"no controlled outcome marker found"}]}.\n'
                f"SOURCE_TYPE: {source.source_type}\n"
                f"SOURCE_ID: {source.source_id}\n"
                f"SOURCE_TEXT:\n{source.text[:6000]}"
            ),
        ),
    ]


def _usable_authority_text(document: AuthorityDocument) -> str | None:
    text = document.document_text
    if not text or len(text.strip()) < 40:
        return None
    return text


def _usable_order_text(order: MatterCourtOrder) -> str | None:
    text = order.order_text
    if not text or len(text.strip()) < 40:
        return None
    return text


def _extract_filing_year(*parts: str | None) -> int | None:
    for part in parts:
        if not part:
            continue
        match = _CASE_YEAR_RE.search(part)
        if match:
            year = int(match.group(1))
            if 1950 <= year <= 2100:
                return year
    return None


def _delete_source_classifications(session: Session, source_type: str, source_id: str) -> None:
    session.execute(
        delete(PredictiveOutcomeClassification).where(
            PredictiveOutcomeClassification.source_type == source_type,
            PredictiveOutcomeClassification.source_id == source_id,
        )
    )
    session.flush()


def _source_already_classified(session: Session, source_type: str, source_id: str) -> bool:
    return (
        session.scalar(
            select(PredictiveOutcomeClassification.id)
            .where(
                PredictiveOutcomeClassification.source_type == source_type,
                PredictiveOutcomeClassification.source_id == source_id,
            )
            .limit(1)
        )
        is not None
    )


def _existing_classification(
    session: Session,
    row: PredictiveOutcomeClassification,
) -> PredictiveOutcomeClassification | None:
    return session.scalar(
        select(PredictiveOutcomeClassification)
        .where(
            PredictiveOutcomeClassification.source_type == row.source_type,
            PredictiveOutcomeClassification.source_id == row.source_id,
            PredictiveOutcomeClassification.classification_label == row.classification_label,
            PredictiveOutcomeClassification.signal_type == row.signal_type,
        )
        .limit(1)
    )


def _source_hash(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def _prompt_hash(messages: list[LLMMessage]) -> str:
    h = hashlib.sha256()
    for message in messages:
        h.update(message.role.encode("utf-8"))
        h.update(b"\x00")
        h.update(message.content.encode("utf-8"))
        h.update(b"\x00")
    return h.hexdigest()


def _derive_matter_type(*parts: str | None) -> str:
    text = _normalise_text(" ".join(part for part in parts if part))
    mapping = {
        "bail": "criminal",
        "criminal": "criminal",
        "arbitration": "arbitration",
        "writ": "writ",
        "cheque": "commercial",
        "insolvency": "commercial",
        "company": "commercial",
        "commercial": "commercial",
        "family": "family",
        "divorce": "family",
        "consumer": "consumer",
    }
    for token, matter_type in mapping.items():
        if token in text:
            return matter_type
    return "general"


def _normalise_matter_type(value: str | None) -> str | None:
    if not value:
        return None
    return value.strip().lower().replace(" ", "_")


_MOVING_PARTY_SIDES: tuple[str, ...] = (
    "petitioner",
    "appellant",
    "applicant",
    "plaintiff",
)
_OPPOSING_PARTY_SIDES: tuple[str, ...] = (
    "respondent",
    "defendant",
)
_POSITIVE_PREVAILING_OUTCOMES: frozenset[str] = frozenset({
    "allowed",
    "bail_granted",
    "stay_granted",
    "interim_relief_granted",
    "decree_granted",
})
_ADVERSE_PREVAILING_OUTCOMES: frozenset[str] = frozenset({
    "dismissed",
    "rejected",
    "bail_denied",
    "stay_denied",
    "stay_vacated",
    "interim_relief_denied",
    "notice_refused",
})
_OUTCOME_SIDE_PRIORITY: tuple[str, ...] = (
    "partly_allowed",
    "allowed",
    "dismissed",
    "bail_granted",
    "bail_denied",
    "interim_relief_granted",
    "interim_relief_denied",
    "stay_granted",
    "stay_denied",
    "notice_refused",
)


def _primary_outcome_for_party_side(candidates: list[_Candidate]) -> str | None:
    if not candidates:
        return None
    labels = {c.label for c in candidates}
    if "allowed" in labels and "dismissed" in labels:
        return "partly_allowed"
    for preferred in _OUTCOME_SIDE_PRIORITY:
        if preferred in labels:
            return preferred
    return candidates[0].label


def _infer_party_side(
    text: str,
    outcome_category: str | None = None,
) -> str | None:
    lowered = _normalise_text(text)
    outcome = (outcome_category or "").strip().lower() or None

    if outcome in _POSITIVE_PREVAILING_OUTCOMES:
        for side in _MOVING_PARTY_SIDES:
            if side in lowered:
                return side
        for side in _OPPOSING_PARTY_SIDES:
            if side in lowered:
                return side
        return None

    if outcome in _ADVERSE_PREVAILING_OUTCOMES:
        for side in _OPPOSING_PARTY_SIDES:
            if side in lowered:
                return side
        for side in _MOVING_PARTY_SIDES:
            if side in lowered:
                return side
        return None

    for side in (*_MOVING_PARTY_SIDES, *_OPPOSING_PARTY_SIDES):
        if side in lowered:
            return side
    return None


def _normalise_text(text: str) -> str:
    return " ".join(text.lower().split())


def _token_present(haystack: str, token: str) -> bool:
    return token.lower() in haystack


def _snippet(text: str, token: str, limit: int = 360) -> str:
    lowered = text.lower()
    index = lowered.find(token.lower())
    if index < 0:
        compact = " ".join(text.split())
        return compact[:limit]
    start = max(0, index - 120)
    end = min(len(text), index + len(token) + 220)
    return " ".join(text[start:end].split())[:limit]


def _json_list(raw: str | None) -> tuple[str, ...]:
    if not raw:
        return ()
    try:
        payload = json.loads(raw)
    except json.JSONDecodeError:
        return ()
    if not isinstance(payload, list):
        return ()
    return tuple(item for item in payload if isinstance(item, str) and item)


def _json_object(raw: str | None) -> dict[str, Any]:
    if not raw:
        return {}
    try:
        payload = json.loads(raw)
    except json.JSONDecodeError:
        return {}
    return payload if isinstance(payload, dict) else {}


def _feature_string_set(payload: dict[str, Any], key: str) -> set[str]:
    value = payload.get(key)
    if not isinstance(value, list):
        return set()
    return {item for item in value if isinstance(item, str) and item}


def _year_window(year: int | None) -> tuple[int | None, int | None]:
    if year is None:
        return (None, None)
    return (year - 4, year)


def _polarity(signal_type: str, label: str) -> str:
    if label in _POSITIVE_BY_SIGNAL.get(signal_type, set()):
        return "positive"
    if label in _NEGATIVE_BY_SIGNAL.get(signal_type, set()):
        return "negative"
    return "neutral"


def _aggregate_confidence_label(sample_size: int, consistency: float) -> str:
    if sample_size < MIN_AGGREGATE_SAMPLE_SIZE:
        return "insufficient"
    if sample_size >= 20 and consistency >= 0.75:
        return "high"
    if sample_size >= 10 and consistency >= 0.6:
        return "medium"
    return "low"


def _wilson_band(successes: int, sample_size: int) -> tuple[float, float]:
    if sample_size <= 0:
        return (0.0, 0.0)
    z = 1.96
    phat = successes / sample_size
    denominator = 1 + (z**2 / sample_size)
    centre = (phat + (z**2 / (2 * sample_size))) / denominator
    margin = (
        z
        * math.sqrt((phat * (1 - phat) + (z**2 / (4 * sample_size))) / sample_size)
        / denominator
    )
    return (max(0.0, centre - margin), min(1.0, centre + margin))


def _dedupe_snapshots(
    snapshots: list[PredictiveOutcomeAggregateSnapshot],
    *,
    preferred_matter_type: str | None = None,
) -> list[PredictiveOutcomeAggregateSnapshot]:
    by_key: dict[str, PredictiveOutcomeAggregateSnapshot] = {}
    for snapshot in snapshots:
        existing = by_key.get(snapshot.scope_key)
        if existing is None or snapshot.sample_size > existing.sample_size:
            by_key[snapshot.scope_key] = snapshot
    by_signal: dict[str, PredictiveOutcomeAggregateSnapshot] = {}
    for snapshot in by_key.values():
        existing = by_signal.get(snapshot.signal_type)
        if existing is None or _snapshot_rank(
            snapshot, preferred_matter_type=preferred_matter_type
        ) > _snapshot_rank(existing, preferred_matter_type=preferred_matter_type):
            by_signal[snapshot.signal_type] = snapshot
    return list(by_signal.values())


def _snapshot_rank(
    snapshot: PredictiveOutcomeAggregateSnapshot,
    *,
    preferred_matter_type: str | None = None,
) -> tuple[int, int, int, int]:
    supported_score = 1 if snapshot.status == "supported" else 0
    scope_score = {"judge": 3, "court_forum": 2, "matter_type": 1}.get(
        snapshot.scope_type,
        0,
    )
    matter_type_match = (
        1
        if preferred_matter_type and snapshot.matter_type == preferred_matter_type
        else 0
    )
    return (supported_score, scope_score, matter_type_match, snapshot.sample_size)


def stats_to_dict(stats: ClassificationStats) -> dict[str, Any]:
    return {
        "processed": stats.processed,
        "classified": stats.classified,
        "skipped": stats.skipped,
        "quarantined": stats.quarantined,
        "dry_run": stats.dry_run,
        "aggregate_snapshots": stats.aggregate_snapshots,
        "estimated_llm_cost_usd": stats.estimated_llm_cost_usd,
        "excluded_reasons": dict(stats.excluded_reasons),
    }


__all__ = [
    "CONTROLLED_OUTCOME_LABELS",
    "PREDICTIVE_SIGNAL_TYPES",
    "backfill_predictive_outcomes",
    "canonical_court_name",
    "classify_authority_document",
    "classify_matter_court_order",
    "court_name_aliases",
    "load_predictive_aggregate_snapshots_for_matter",
    "official_predictive_authority_sources",
    "refresh_predictive_aggregate_snapshots",
    "refresh_private_matter_aggregate_snapshots",
    "resolve_canonical_court",
    "stats_to_dict",
    "sync_predictive_outcomes_for_matter",
]
