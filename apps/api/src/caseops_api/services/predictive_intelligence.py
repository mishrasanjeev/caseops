"""Controlled predictive litigation intelligence foundation.

LI-S7A/LI-S7B is deliberately deterministic on the read path: no LLM is asked
to estimate probabilities, and every supported signal must carry source IDs,
sample size, Wilson 95% confidence band, feature explanation, limitation note,
tenant policy gate, and audit.
"""
from __future__ import annotations

import json
import math
import re
from collections.abc import Iterable, Sequence
from contextvars import ContextVar
from dataclasses import dataclass

from fastapi import HTTPException, status
from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from caseops_api.db.models import (
    AffidavitStatement,
    AffidavitStatementType,
    AuthorityDocument,
    Court,
    Judge,
    JudgeDecisionIndex,
    Matter,
    MatterCauseListEntry,
    MatterComplianceItem,
    MatterComplianceReviewStatus,
    MatterComplianceStatus,
    MatterCourtOrder,
    MatterDeadline,
    MatterDeadlineStatus,
    MatterHearing,
    MatterHearingStatus,
    MatterProceedingReviewStatus,
    MatterProceedingSignal,
    MatterProceedingSignalType,
    MatterStayStatus,
    MockHearingQuestion,
    MockHearingResponse,
    MockHearingSession,
    MockHearingSessionStatus,
    PredictiveOutcomeAggregateSnapshot,
    PredictiveOutcomeClassification,
    PredictiveSignalEvidence,
    PredictiveSignalItem,
    PredictiveSignalRun,
)
from caseops_api.schemas.predictive_intelligence import (
    BenchContextScope,
    BenchContextSummary,
    BenchPredictiveSummary,
    CalibratedPredictiveSignal,
    CalibratedSignalScope,
    HearingPrepScorecard,
    MatterRiskSummary,
    ObservedSignalDistribution,
    PredictionConfidence,
    PredictionFeatureContribution,
    PredictiveEvidence,
    PredictiveIntelligenceResponse,
    PredictiveSignal,
)
from caseops_api.services.audit import record_from_context
from caseops_api.services.authority_sources import (
    BULK_INDEXED_CORPUS_PREDICTIVE_SOURCE_KEYS,
    is_source_allowed_for_predictive_aggregates,
)
from caseops_api.services.bench_resolver import parse_bench_name
from caseops_api.services.judge_aliases import (
    _HONORIFIC_RE,
    match_candidates,
)
from caseops_api.services.judge_aliases import (
    normalise as normalise_judge_text,
)
from caseops_api.services.judge_mapping import resolve_authority_court
from caseops_api.services.matter_access import assert_access
from caseops_api.services.matter_operational_guard import require_operational_matter
from caseops_api.services.predictive_outcomes import (
    canonical_court_name,
    load_predictive_aggregate_snapshots_for_matter,
    resolve_canonical_court,
    sync_predictive_outcomes_for_matter,
)
from caseops_api.services.session_context import SessionContext
from caseops_api.services.tenant_ai_policy import resolve_tenant_policy
from caseops_api.services.tenant_time import company_id_today

DISCLAIMER = (
    "Predictive intelligence is statistical decision support based on indexed "
    "sources only, not legal advice. Verify against primary sources and apply "
    "lawyer review before relying on it."
)
LIMITATION_NOTE = (
    "This signal reflects only the indexed source sample available to CaseOps "
    "for this tenant-scoped matter. It is not a legal-advice opinion and must "
    "be reviewed by a lawyer before use."
)
MIN_SAMPLE_SIZE = 5
MAX_EVIDENCE_PER_SIGNAL = 10

# Preserves single-argument `_build_hearing_scorecard(matter_id)` call compatibility
# for existing monkeypatched concurrency tests while allowing session access.
_ACTIVE_SESSION: ContextVar[Session | None] = ContextVar(
    "predictive_intelligence_active_session",
    default=None,
)

_EXTRA_HONORIFIC_PREFIX_RE = re.compile(
    r"^(?:hon[\u2019']?ble\s+)?(?:the\s+)?(?:acting\s+|former\s+)?"
    r"(?:mr\.?|ms\.?|mrs\.?|shri\.?|smt\.?|dr\.?|sri\.?)?\s*"
    r"(?:chief\s+justice|justice|j\.\s+|j\.|j)?\s*",
    flags=re.IGNORECASE,
)
_TRAILING_JUDGE_SUFFIX_RE = re.compile(
    r"(?:,\s*|\s+)(?:c\.?\s*j\.?|j\.?)$",
    flags=re.IGNORECASE,
)

_POSITIVE_OUTCOME_TOKENS = (
    "allowed",
    "allow",
    "granted",
    "grant",
    "relief granted",
    "quashed",
    "set aside",
    "accepted",
    "partly allowed",
    "partly granted",
)
_ADVERSE_OUTCOME_TOKENS = (
    "dismissed",
    "dismiss",
    "rejected",
    "reject",
    "refused",
    "denied",
    "adverse",
)
_SETTLEMENT_TOKENS = ("settled", "settlement", "compromise", "mediation", "consent")
_INTERIM_TOKENS = ("interim", "temporary", "ad-interim", "injunction", "status quo")
_NOTICE_TOKENS = ("notice", "issue notice", "notice issued")
_ADJOURNMENT_TOKENS = ("adjourn", "adjourned", "renotify", "re-notify")
_STAY_TOKENS = ("stay", "stayed", "status quo")
_STAY_REFUSED_TOKENS = ("stay refused", "stay denied", "stay vacated", "no stay", "vacated stay")
_AGGREGATE_SIGNAL_LABELS = {
    "bench_outcome_tendency": "Bench/forum outcome tendency",
    "interim_relief_likelihood": "Interim relief likelihood",
    "stay_likelihood": "Stay likelihood",
    "notice_issuance_likelihood": "Notice issuance likelihood",
    "adjournment_likelihood": "Adjournment likelihood",
    "disposal_delay_risk": "Disposal/delay risk",
    "adverse_order_risk": "Adverse order risk",
    "settlement_inclination_signal": "Settlement inclination signal",
    "bench_party_side_tendency": "Bench/party-side tendency",
    "forum_practice_pattern": "Forum practice pattern",
}
_AGGREGATE_SIGNAL_ORDER = tuple(_AGGREGATE_SIGNAL_LABELS)


@dataclass(frozen=True)
class _BenchDocument:
    document: AuthorityDocument
    judge_id: str


@dataclass(frozen=True)
class _OutcomeStats:
    sample_size: int
    positive_count: int
    adverse_count: int
    neutral_count: int
    docs: tuple[AuthorityDocument, ...]


@dataclass(frozen=True)
class _BenchIdentityResolution:
    court_id: str | None
    canonical_court_name: str | None
    judge_ids: tuple[str, ...]
    unresolved_judge_names: tuple[str, ...]


@dataclass(frozen=True)
class _CourtLookupProxy:
    court_name: str


def build_predictive_intelligence(
    session: Session,
    *,
    context: SessionContext,
    matter_id: str,
) -> PredictiveIntelligenceResponse:
    matter = session.scalar(
        select(Matter).where(
            Matter.id == matter_id,
            Matter.company_id == context.company.id,
        )
    )
    if matter is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Matter not found.",
        )
    assert_access(session, context=context, matter=matter)

    policy = resolve_tenant_policy(session, company_id=context.company.id)
    if not policy.predictive_bench_strategy_enabled:
        record_from_context(
            session,
            context,
            action="predictive_intelligence.viewed",
            target_type="matter",
            target_id=matter.id,
            matter_id=matter.id,
            result="denied",
            metadata={"reason": "tenant_policy_disabled"},
            commit=True,
        )
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Predictive intelligence is disabled by tenant AI policy.",
        )

    matter = require_operational_matter(
        session,
        matter=matter,
        operation="build predictive intelligence",
        lock_for_write=False,
    )
    bench_identity = _resolve_bench_identity(session, matter)
    bench_judge_ids = bench_identity.judge_ids
    aggregate_snapshots = load_predictive_aggregate_snapshots_for_matter(
        session,
        matter=matter,
        judge_ids=bench_judge_ids,
    )
    if not any(snapshot.status == "supported" for snapshot in aggregate_snapshots):
        sync_stats = sync_predictive_outcomes_for_matter(
            session,
            matter=matter,
            judge_ids=bench_judge_ids,
            allowed_sources=BULK_INDEXED_CORPUS_PREDICTIVE_SOURCE_KEYS,
            include_matter_orders=True,
            commit=False,
        )
        if sync_stats.processed > 0 or sync_stats.aggregate_snapshots > 0:
            aggregate_snapshots = load_predictive_aggregate_snapshots_for_matter(
                session,
                matter=matter,
                judge_ids=bench_judge_ids,
            )

    signals = _build_aggregate_signals(
        session,
        matter=matter,
        snapshots=aggregate_snapshots,
    )
    calibrated_signals = _build_calibrated_signals(
        session,
        matter=matter,
        snapshots=aggregate_snapshots,
    )
    bench_context = _build_bench_context_summary(
        session,
        matter=matter,
        bench_identity=bench_identity,
        snapshots=aggregate_snapshots,
        signals=signals,
    )
    evidence_quality = _evidence_quality(
        max((signal.sample_size for signal in signals), default=0)
    )
    matter_risk = _build_matter_risk_summary(session, matter, signals)

    session_token = _ACTIVE_SESSION.set(session)
    try:
        hearing_scorecard = _build_hearing_scorecard(matter.id)
    finally:
        _ACTIVE_SESSION.reset(session_token)

    matter = require_operational_matter(
        session,
        matter=matter,
        operation="build predictive intelligence",
    )
    run = _persist_run(
        session,
        context=context,
        matter=matter,
        evidence_quality=evidence_quality,
        signals=signals,
        matter_risk=matter_risk,
        hearing_scorecard=hearing_scorecard,
    )

    record_from_context(
        session,
        context,
        action="predictive_intelligence.generated",
        target_type="predictive_signal_run",
        target_id=run.id,
        matter_id=matter.id,
        metadata={
            "supported_signal_types": [
                signal.signal_type for signal in signals if signal.status == "supported"
            ],
            "insufficient_signal_types": [
                signal.signal_type
                for signal in signals
                if signal.status == "insufficient_evidence"
            ],
            "sample_size": run.sample_size,
            "evidence_quality": evidence_quality,
            "supported_calibrated_signal_types": [
                signal.signal_type
                for signal in calibrated_signals
                if signal.status == "supported"
            ],
            "resolved_judge_ids": list(bench_judge_ids),
            "unresolved_judge_names": list(bench_identity.unresolved_judge_names),
        },
    )
    session.commit()

    return PredictiveIntelligenceResponse(
        matter_id=matter.id,
        mode="predictive",
        tenant_policy_enabled=True,
        generated_at=run.created_at,
        run_id=run.id,
        bench_summary=BenchPredictiveSummary(
            matter_id=matter.id,
            bench_judge_ids=list(bench_judge_ids),
            evidence_quality=evidence_quality,
            signals=signals,
            disclaimer=DISCLAIMER,
        ),
        bench_context=bench_context,
        calibrated_signals=calibrated_signals,
        matter_risk_summary=matter_risk,
        hearing_prep_scorecard=hearing_scorecard,
        disclaimer=DISCLAIMER,
    )


def _strip_judge_honorifics(raw: str) -> str:
    cleaned = raw.replace("\u2019", "'").replace("\u00a0", " ").strip()
    cleaned = _HONORIFIC_RE.sub("", cleaned).strip()
    cleaned = _EXTRA_HONORIFIC_PREFIX_RE.sub("", cleaned).strip()
    cleaned = _TRAILING_JUDGE_SUFFIX_RE.sub("", cleaned).strip()
    return cleaned


def _resolve_court_for_matter(session: Session, matter: Matter) -> Court | None:
    if matter.court_id:
        court = session.get(Court, matter.court_id)
        if court is not None and court.is_active:
            return court
    if matter.court_name:
        court = resolve_authority_court(
            session,
            _CourtLookupProxy(court_name=matter.court_name),  # type: ignore[arg-type]
        )
        if court is not None:
            return court
        return resolve_canonical_court(session, court_name=matter.court_name)
    return None


def _resolve_single_judge_candidate(
    session: Session,
    *,
    raw_name: str,
    court_id: str | None,
) -> tuple[str | None, bool]:
    """Resolve one judge name candidate without guessing on ambiguity.

    Returns ``(judge_id, is_resolved)``. Returns ``(None, False)`` when zero or
    multiple competing judges match (e.g. surname-only or colliding initials).
    """
    stripped = _strip_judge_honorifics(raw_name)
    normalised_stripped = normalise_judge_text(stripped)
    if not normalised_stripped:
        return None, False
    tokens = normalised_stripped.split()

    # 1. Exact normalised full-name match (honorific-stripped on both sides)
    # against active, non-merged master Judge rows. Distinguishes "Amit Mahajan"
    # from "Anil Mahajan" even before JudgeAlias rows are backfilled.
    if len(tokens) >= 2:
        judge_stmt = select(Judge).where(
            Judge.is_active.is_(True),
            Judge.merged_into_judge_id.is_(None),
        )
        if court_id is not None:
            judge_stmt = judge_stmt.where(Judge.court_id == court_id)
        exact_matches = [
            judge
            for judge in session.scalars(judge_stmt)
            if normalise_judge_text(_strip_judge_honorifics(judge.full_name or ""))
            == normalised_stripped
            or normalise_judge_text(judge.full_name or "") == normalised_stripped
        ]
        if len(exact_matches) == 1:
            return exact_matches[0].id, True
        if len(exact_matches) > 1:
            return None, False

    # 2. Canonical JudgeAlias / tolerant initial+surname matcher scoped to court.
    if court_id is None:
        return None, False

    candidates = match_candidates(
        session,
        raw_text=stripped or raw_name,
        court_id=court_id,
    )
    if not candidates and stripped != raw_name:
        candidates = match_candidates(
            session,
            raw_text=raw_name,
            court_id=court_id,
        )
    if not candidates:
        return None, False

    # Filter out any merged judges defensively.
    candidate_ids = list(dict.fromkeys(item.judge_id for item in candidates))
    active_ids = set(
        session.scalars(
            select(Judge.id).where(
                Judge.id.in_(candidate_ids),
                Judge.is_active.is_(True),
                Judge.merged_into_judge_id.is_(None),
            )
        )
    )
    valid_candidates = [item for item in candidates if item.judge_id in active_ids]
    unique_ids = list(dict.fromkeys(item.judge_id for item in valid_candidates))
    if len(unique_ids) == 1:
        return unique_ids[0], True
    # Ambiguous (multiple judges matched) -> reject instead of guessing.
    return None, False


def _resolve_bench_identity(
    session: Session,
    matter: Matter,
) -> _BenchIdentityResolution:
    court = _resolve_court_for_matter(session, matter)
    resolved_court_id = court.id if court is not None else matter.court_id
    resolved_court_name = (
        court.name
        if court is not None
        else canonical_court_name(
            session,
            court_id=matter.court_id,
            court_name=matter.court_name,
        )
    )

    entries = list(
        session.scalars(
            select(MatterCauseListEntry)
            .where(MatterCauseListEntry.matter_id == matter.id)
            .order_by(
                MatterCauseListEntry.listing_date.desc(),
                MatterCauseListEntry.created_at.desc(),
            )
            .limit(20)
        )
    )
    resolved: list[str] = []
    unresolved: list[str] = []

    for entry in entries:
        entry_ids = _judge_ids_from_json(entry.judges_json)
        if entry_ids:
            for judge_id in entry_ids:
                if judge_id not in resolved:
                    resolved.append(judge_id)
            return _BenchIdentityResolution(
                court_id=resolved_court_id,
                canonical_court_name=resolved_court_name,
                judge_ids=tuple(resolved),
                unresolved_judge_names=(),
            )
        if entry.bench_name:
            entry_court_id = resolved_court_id
            if entry_court_id is None and entry.forum_name:
                entry_court = resolve_canonical_court(session, court_name=entry.forum_name)
                entry_court_id = entry_court.id if entry_court is not None else None
            for candidate_name in parse_bench_name(entry.bench_name):
                judge_id, matched = _resolve_single_judge_candidate(
                    session,
                    raw_name=candidate_name,
                    court_id=entry_court_id,
                )
                if matched and judge_id is not None:
                    if judge_id not in resolved:
                        resolved.append(judge_id)
                elif candidate_name not in unresolved:
                    unresolved.append(candidate_name)
            if resolved or unresolved:
                break

    if not resolved and matter.judge_name:
        candidates = parse_bench_name(matter.judge_name) or [matter.judge_name.strip()]
        for candidate_name in candidates:
            if not candidate_name:
                continue
            judge_id, matched = _resolve_single_judge_candidate(
                session,
                raw_name=candidate_name,
                court_id=resolved_court_id,
            )
            if matched and judge_id is not None:
                if judge_id not in resolved:
                    resolved.append(judge_id)
            elif candidate_name not in unresolved:
                unresolved.append(candidate_name)

    return _BenchIdentityResolution(
        court_id=resolved_court_id,
        canonical_court_name=resolved_court_name,
        judge_ids=tuple(resolved),
        unresolved_judge_names=tuple(unresolved),
    )


def _resolve_bench_judge_ids(session: Session, matter: Matter) -> tuple[str, ...]:
    return _resolve_bench_identity(session, matter).judge_ids


def _judge_ids_from_json(raw: str | None) -> tuple[str, ...]:
    if not raw:
        return ()
    try:
        parsed = json.loads(raw)
    except json.JSONDecodeError:
        return ()
    if not isinstance(parsed, list):
        return ()
    ids: list[str] = []
    for item in parsed:
        if isinstance(item, dict) and isinstance(item.get("judge_id"), str):
            ids.append(item["judge_id"])
    return tuple(ids)


def _load_bench_documents(
    session: Session,
    bench_judge_ids: Sequence[str],
) -> tuple[_BenchDocument, ...]:
    if not bench_judge_ids:
        return ()
    rows = session.execute(
        select(JudgeDecisionIndex, AuthorityDocument)
        .join(
            AuthorityDocument,
            AuthorityDocument.id == JudgeDecisionIndex.authority_document_id,
        )
        .where(JudgeDecisionIndex.judge_id.in_(bench_judge_ids))
        .where(JudgeDecisionIndex.is_analytics_eligible.is_(True))
        .where(AuthorityDocument.source_access_state == "available")
        .where(AuthorityDocument.legal_review_status != "rejected")
        .order_by(
            AuthorityDocument.decision_date.desc().nullslast(),
            AuthorityDocument.created_at.desc(),
        )
        .limit(200)
    ).all()
    seen_docs: set[str] = set()
    docs: list[_BenchDocument] = []
    for index_row, document in rows:
        if document.id in seen_docs:
            continue
        if not is_source_allowed_for_predictive_aggregates(document.source):
            continue
        seen_docs.add(document.id)
        docs.append(_BenchDocument(document=document, judge_id=index_row.judge_id))
    return tuple(docs)


def _load_court_orders(session: Session, matter_id: str) -> tuple[MatterCourtOrder, ...]:
    return tuple(
        session.scalars(
            select(MatterCourtOrder)
            .where(MatterCourtOrder.matter_id == matter_id)
            .order_by(
                MatterCourtOrder.order_date.desc(),
                MatterCourtOrder.created_at.desc(),
            )
            .limit(200)
        )
    )


def _load_cause_list_entries(
    session: Session,
    matter_id: str,
) -> tuple[MatterCauseListEntry, ...]:
    return tuple(
        session.scalars(
            select(MatterCauseListEntry)
            .where(MatterCauseListEntry.matter_id == matter_id)
            .order_by(
                MatterCauseListEntry.listing_date.desc(),
                MatterCauseListEntry.created_at.desc(),
            )
            .limit(200)
        )
    )


def _build_bench_context_summary(
    session: Session,
    *,
    matter: Matter,
    bench_identity: _BenchIdentityResolution,
    snapshots: Sequence[PredictiveOutcomeAggregateSnapshot],
    signals: Sequence[PredictiveSignal],
) -> BenchContextSummary:
    bench_judge_ids = bench_identity.judge_ids
    judge_names = _judge_names(session, bench_judge_ids)
    bench_documents = _load_bench_documents(session, bench_judge_ids)
    distributions = _observed_distributions(snapshots)
    supported_signals = [signal for signal in signals if signal.status == "supported"]
    evidence = _dedupe_evidence(
        [item for signal in supported_signals for item in signal.evidence]
    )
    if not evidence and bench_documents:
        evidence = _evidence_from_authority_docs(
            [item.document for item in bench_documents[:MAX_EVIDENCE_PER_SIGNAL]]
        )

    sample_size = max(
        [len(bench_documents), *(distribution.sample_size for distribution in distributions)],
        default=0,
    )
    years = _bench_context_year_window(bench_documents, snapshots)
    scope = BenchContextScope(
        court_name=bench_identity.canonical_court_name or matter.court_name,
        forum_level=matter.forum_level,
        bench_name=matter.judge_name or ", ".join(judge_names) or None,
        judge_ids=list(bench_judge_ids),
        judge_names=judge_names,
        unresolved_judge_names=list(bench_identity.unresolved_judge_names),
        matter_type=matter.practice_area,
        year_start=years[0],
        year_end=years[1],
    )

    missing_data: list[str] = []
    if bench_identity.unresolved_judge_names:
        missing_data.append(
            "Unresolved or ambiguous judge name(s) excluded from bench matching: "
            f"{', '.join(bench_identity.unresolved_judge_names)}."
        )
    if not bench_judge_ids:
        missing_data.append("Resolved bench or judge IDs for this matter.")
    if sample_size < MIN_SAMPLE_SIZE:
        missing_data.append("At least five indexed source judgments/orders for this bench.")
    if not distributions:
        missing_data.append("LI-S7B outcome aggregate snapshots for the matched bench/forum.")
    if not evidence:
        missing_data.append("Cited source judgment/order IDs for bench context evidence.")

    if supported_signals and evidence and distributions:
        status_label = "supported"
        confidence = _strongest_signal_confidence(supported_signals)
        limitation = (
            "Bench context is derived from indexed source classifications and cited "
            "judgments/orders. It is decision support only, not legal advice or a "
            "personal reputation claim."
        )
    elif evidence:
        status_label = "limited_context"
        confidence = _insufficient_confidence(sample_size)
        limitation = (
            "Bench context is limited to source-linked indexed judgments/orders. "
            "No supported predictive distribution is available for this matter yet."
        )
    else:
        status_label = "insufficient_evidence"
        confidence = _insufficient_confidence(sample_size)
        limitation = (
            "Bench context cannot be generated until source-linked bench history "
            "and aggregate outcome evidence are available."
        )

    return BenchContextSummary(
        matter_id=matter.id,
        status=status_label,  # type: ignore[arg-type]
        scope=scope,
        sample_size=sample_size,
        evidence_quality=_evidence_quality(sample_size),
        confidence=confidence,
        observed_distribution=distributions,
        evidence=evidence,
        missing_data=missing_data,
        limitation_note=limitation,
        disclaimer=DISCLAIMER,
    )


def _judge_names(session: Session, judge_ids: Sequence[str]) -> list[str]:
    if not judge_ids:
        return []
    rows = session.execute(
        select(Judge.id, Judge.full_name).where(Judge.id.in_(judge_ids))
    ).all()
    by_id = {row.id: row.full_name for row in rows}
    return [by_id[judge_id] for judge_id in judge_ids if judge_id in by_id]


def _observed_distributions(
    snapshots: Sequence[PredictiveOutcomeAggregateSnapshot],
) -> list[ObservedSignalDistribution]:
    distributions: list[ObservedSignalDistribution] = []
    for snapshot in snapshots:
        if snapshot.status != "supported":
            continue
        distributions.append(
            ObservedSignalDistribution(
                signal_type=snapshot.signal_type,
                label=_AGGREGATE_SIGNAL_LABELS.get(
                    snapshot.signal_type,
                    _format_signal_label(snapshot.signal_type),
                ),
                sample_size=snapshot.sample_size,
                positive_count=snapshot.positive_count,
                negative_count=snapshot.negative_count,
                neutral_count=snapshot.neutral_count,
                year_start=snapshot.year_start,
                year_end=snapshot.year_end,
            )
        )
    distributions.sort(key=lambda item: (-item.sample_size, item.signal_type))
    return distributions


def _bench_context_year_window(
    bench_documents: Sequence[_BenchDocument],
    snapshots: Sequence[PredictiveOutcomeAggregateSnapshot],
) -> tuple[int | None, int | None]:
    years: list[int] = []
    for item in bench_documents:
        if item.document.decision_date:
            years.append(item.document.decision_date.year)
    for snapshot in snapshots:
        if snapshot.year_start is not None:
            years.append(snapshot.year_start)
        if snapshot.year_end is not None:
            years.append(snapshot.year_end)
    if not years:
        return (None, None)
    return (min(years), max(years))


def _dedupe_evidence(evidence: Sequence[PredictiveEvidence]) -> list[PredictiveEvidence]:
    seen: set[tuple[str, str]] = set()
    out: list[PredictiveEvidence] = []
    for item in evidence:
        key = (item.source_type, item.source_id)
        if key in seen:
            continue
        seen.add(key)
        out.append(item)
        if len(out) >= MAX_EVIDENCE_PER_SIGNAL:
            break
    return out


def _strongest_signal_confidence(signals: Sequence[PredictiveSignal]) -> PredictionConfidence:
    ordered = {"high": 3, "medium": 2, "low": 1, "insufficient": 0}
    return max(
        (signal.confidence for signal in signals),
        key=lambda item: (ordered.get(item.label, 0), item.sample_size),
    )


def _format_signal_label(value: str) -> str:
    return " ".join(part.capitalize() for part in value.split("_") if part)


def _build_aggregate_signals(
    session: Session,
    *,
    matter: Matter,
    snapshots: Sequence[PredictiveOutcomeAggregateSnapshot],
) -> list[PredictiveSignal]:
    by_signal: dict[str, PredictiveOutcomeAggregateSnapshot] = {
        snapshot.signal_type: snapshot for snapshot in snapshots
    }

    signals: list[PredictiveSignal] = []
    for signal_type in _AGGREGATE_SIGNAL_ORDER:
        snapshot = by_signal.get(signal_type)
        if snapshot is None or snapshot.status != "supported":
            sample_size = snapshot.sample_size if snapshot is not None else 0
            signals.append(
                _insufficient_signal(
                    signal_type=signal_type,
                    label=_AGGREGATE_SIGNAL_LABELS[signal_type],
                    sample_size=sample_size,
                    missing_data=[
                        (
                            "Stored LI-S7B aggregate snapshots with at least "
                            "five source classifications for this independent signal."
                        ),
                        "Source judgment/order IDs for every aggregate evidence row.",
                    ],
                )
            )
            continue
        signals.append(_signal_from_aggregate_snapshot(session, matter, signal_type, snapshot))
    return signals


def _signal_from_aggregate_snapshot(
    session: Session,
    matter: Matter,
    signal_type: str,
    snapshot: PredictiveOutcomeAggregateSnapshot,
) -> PredictiveSignal:
    evidence = _evidence_from_aggregate_snapshot(session, matter, snapshot)
    if not evidence:
        return _insufficient_signal(
            signal_type=signal_type,
            label=_AGGREGATE_SIGNAL_LABELS[signal_type],
            sample_size=snapshot.sample_size,
            missing_data=[
                "Aggregate snapshot exists but has no resolvable source evidence IDs.",
                "Re-run LI-S7B backfill to rebuild source lineage.",
            ],
        )
    evidence_ids = [item.id for item in evidence]
    direction = _aggregate_direction(snapshot)
    features = [
        PredictionFeatureContribution(
            feature_key="classified_outcome_distribution",
            label="Classified outcome distribution",
            direction=direction,
            weight=round(snapshot.positive_count / snapshot.sample_size, 4)
            if snapshot.sample_size
            else 0.0,
            explanation=(
                f"Observed {snapshot.positive_count} positive, {snapshot.negative_count} "
                f"baseline/counter, and {snapshot.neutral_count} neutral classifications "
                f"across {snapshot.sample_size} indexed source record(s) in "
                f"{snapshot.scope_type} scope."
            ),
            evidence_ids=evidence_ids,
        )
    ]
    if signal_type == "disposal_delay_risk":
        delay_context = _matter_delay_history_feature(session, matter)
        if delay_context is not None:
            features.append(delay_context)
    return PredictiveSignal(
        signal_type=signal_type,
        label=_AGGREGATE_SIGNAL_LABELS[signal_type],
        status="supported",
        estimate_label=_aggregate_estimate_label(snapshot),
        sample_size=snapshot.sample_size,
        confidence=PredictionConfidence(
            label=snapshot.confidence_label,  # type: ignore[arg-type]
            sample_size=snapshot.sample_size,
            confidence_band_low=snapshot.confidence_band_low,
            confidence_band_high=snapshot.confidence_band_high,
            method="classified_source_outcome_frequency_wilson_95",
            limitations=[
                "Confidence bands describe historical indexed source classifications only.",
                "No LLM-only or intuition-only estimate is used.",
                "Source mix, forum assignment, pleadings, and law may differ in the live matter.",
            ],
        ),
        evidence=evidence,
        features=features,
        limitation_note=LIMITATION_NOTE,
        disclaimer=DISCLAIMER,
    )


def _matter_delay_history_feature(
    session: Session,
    matter: Matter,
) -> PredictionFeatureContribution | None:
    hearings = list(
        session.scalars(
            select(MatterHearing)
            .where(MatterHearing.matter_id == matter.id)
            .order_by(MatterHearing.hearing_on.asc())
            .limit(200)
        )
    )
    cause_entries = _load_cause_list_entries(session, matter.id)
    adjourned_hearings = [
        hearing
        for hearing in hearings
        if hearing.status == MatterHearingStatus.ADJOURNED
        or _contains_any(_normalise(hearing.outcome_note), _ADJOURNMENT_TOKENS)
    ]
    adjourned_listings = [
        entry
        for entry in cause_entries
        if _contains_any(_normalise(entry.stage, entry.notes), _ADJOURNMENT_TOKENS)
    ]
    total_adjournments = len(adjourned_hearings) + len(adjourned_listings)
    today = company_id_today(session, matter.company_id)
    earliest_date = None
    dates = [h.hearing_on for h in hearings] + [c.listing_date for c in cause_entries]
    if matter.created_at is not None:
        dates.append(matter.created_at.date())
    if dates:
        earliest_date = min(dates)
    pending_days = (today - earliest_date).days if earliest_date and today >= earliest_date else 0
    if total_adjournments == 0 and pending_days < 180:
        return None
    return PredictionFeatureContribution(
        feature_key="matter_proceeding_duration_and_adjournments",
        label="Live matter proceeding history",
        direction="weakens" if total_adjournments >= 2 or pending_days >= 365 else "neutral",
        weight=round(min(1.0, (total_adjournments * 0.2) + (pending_days / 730.0)), 4),
        explanation=(
            f"This matter records {total_adjournments} adjournment event(s) and "
            f"approximately {pending_days} day(s) of recorded pendency history."
        ),
        evidence_ids=[f"matter_cause_list_entry:{entry.id}" for entry in adjourned_listings[:5]],
    )


def _build_calibrated_signals(
    session: Session,
    *,
    matter: Matter,
    snapshots: Sequence[PredictiveOutcomeAggregateSnapshot],
) -> list[CalibratedPredictiveSignal]:
    by_signal: dict[str, PredictiveOutcomeAggregateSnapshot] = {
        snapshot.signal_type: snapshot for snapshot in snapshots
    }

    calibrated: list[CalibratedPredictiveSignal] = []
    for signal_type in _AGGREGATE_SIGNAL_ORDER:
        snapshot = by_signal.get(signal_type)
        if snapshot is None:
            calibrated.append(
                _insufficient_calibrated_signal(
                    signal_type=signal_type,
                    label=_AGGREGATE_SIGNAL_LABELS[signal_type],
                    sample_size=0,
                    scope=CalibratedSignalScope(
                        court_name=matter.court_name,
                        forum_level=matter.forum_level,
                        matter_type=matter.practice_area,
                    ),
                    missing_data=[
                        "Stored LI-S7B aggregate snapshot for this signal and matter scope.",
                        "Source judgment/order IDs for aggregate evidence.",
                    ],
                )
            )
            continue
        calibrated.append(
            _calibrated_signal_from_snapshot(
                session,
                matter=matter,
                signal_type=signal_type,
                snapshot=snapshot,
            )
        )
    return calibrated


def _calibrated_signal_from_snapshot(
    session: Session,
    *,
    matter: Matter,
    signal_type: str,
    snapshot: PredictiveOutcomeAggregateSnapshot,
) -> CalibratedPredictiveSignal:
    scope = _calibrated_scope(snapshot)
    evidence = _evidence_from_aggregate_snapshot(session, matter, snapshot)
    missing_data: list[str] = []
    if snapshot.sample_size < MIN_SAMPLE_SIZE:
        missing_data.append(
            f"At least {MIN_SAMPLE_SIZE} source classifications for calibrated output."
        )
    if not evidence:
        missing_data.append("Resolvable source evidence IDs for this aggregate snapshot.")
    if snapshot.status != "supported":
        missing_data.append("Supported aggregate snapshot status.")

    if snapshot.status == "supported" and snapshot.sample_size >= MIN_SAMPLE_SIZE and evidence:
        status_label = "supported"
        observed_rate = round(snapshot.positive_count / snapshot.sample_size, 4)
        confidence = PredictionConfidence(
            label=snapshot.confidence_label,  # type: ignore[arg-type]
            sample_size=snapshot.sample_size,
            confidence_band_low=snapshot.confidence_band_low,
            confidence_band_high=snapshot.confidence_band_high,
            method="calibrated_classified_source_frequency_wilson_95",
            limitations=[
                "Observed rates are historical indexed-source distributions only.",
                (
                    "No LLM-only estimate, uncited bench-profile claim, "
                    "or legal-advice conclusion is used."
                ),
                "Calibration depends on source coverage, matter type, forum, and year window.",
            ],
        )
        limitation = (
            "Calibrated signal is computed from stored LI-S7B outcome classifications "
            "and aggregate snapshot counts. It is an observed historical pattern for "
            "source-backed decision support, not legal advice."
        )
    elif evidence:
        status_label = "limited_context"
        observed_rate = None
        confidence = _insufficient_confidence(snapshot.sample_size)
        limitation = (
            "Calibrated context has source links but does not meet the supported "
            "sample or aggregate-status threshold."
        )
    else:
        status_label = "insufficient_evidence"
        observed_rate = None
        confidence = _insufficient_confidence(snapshot.sample_size)
        limitation = (
            "Calibrated signal cannot be shown until the aggregate snapshot has "
            "sufficient sample size and source evidence IDs."
        )

    return CalibratedPredictiveSignal(
        signal_type=signal_type,
        label=_AGGREGATE_SIGNAL_LABELS.get(signal_type, _format_signal_label(signal_type)),
        status=status_label,  # type: ignore[arg-type]
        scope=scope,
        sample_size=snapshot.sample_size,
        observed_rate=observed_rate,
        positive_count=snapshot.positive_count,
        negative_count=snapshot.negative_count,
        neutral_count=snapshot.neutral_count,
        confidence=confidence,
        calibration_level=confidence.label,
        evidence_quality=_evidence_quality(snapshot.sample_size),
        evidence=evidence,
        missing_data=missing_data,
        limitation_note=limitation,
        aggregate_snapshot_id=snapshot.id,
        generated_at=snapshot.refreshed_at,
        disclaimer=DISCLAIMER,
    )


def _calibrated_scope(snapshot: PredictiveOutcomeAggregateSnapshot) -> CalibratedSignalScope:
    return CalibratedSignalScope(
        scope_type=snapshot.scope_type,
        scope_key=snapshot.scope_key,
        court_name=snapshot.court_name,
        forum_level=snapshot.forum_level,
        judge_id=snapshot.judge_id,
        matter_type=snapshot.matter_type,
        party_side=snapshot.party_side,
        year_start=snapshot.year_start,
        year_end=snapshot.year_end,
    )


def _insufficient_calibrated_signal(
    *,
    signal_type: str,
    label: str,
    sample_size: int,
    scope: CalibratedSignalScope,
    missing_data: list[str],
) -> CalibratedPredictiveSignal:
    return CalibratedPredictiveSignal(
        signal_type=signal_type,
        label=label,
        status="insufficient_evidence",
        scope=scope,
        sample_size=sample_size,
        observed_rate=None,
        confidence=_insufficient_confidence(sample_size),
        calibration_level="insufficient",
        evidence_quality=_evidence_quality(sample_size),
        missing_data=missing_data,
        limitation_note=(
            "Calibrated signal requires stored source-backed aggregate snapshots "
            "with sample size, confidence band, and evidence IDs."
        ),
        disclaimer=DISCLAIMER,
    )


def _evidence_from_aggregate_snapshot(
    session: Session,
    matter: Matter,
    snapshot: PredictiveOutcomeAggregateSnapshot,
) -> list[PredictiveEvidence]:
    evidence_refs = _snapshot_evidence_refs(snapshot.evidence_source_ids_json)
    if not evidence_refs:
        return []
    classification_ids = [
        ref["classification_id"]
        for ref in evidence_refs
        if isinstance(ref.get("classification_id"), str)
    ]
    if not classification_ids:
        return []
    rows = list(
        session.scalars(
            select(PredictiveOutcomeClassification).where(
                PredictiveOutcomeClassification.id.in_(classification_ids)
            )
        )
    )
    by_id = {row.id: row for row in rows}
    evidence: list[PredictiveEvidence] = []
    for ref in evidence_refs:
        row = by_id.get(str(ref.get("classification_id")))
        if row is None:
            continue
        if row.source_type == "authority_document":
            doc = session.get(AuthorityDocument, row.source_id)
            if doc is None:
                continue
            evidence.append(
                PredictiveEvidence(
                    id=f"predictive_outcome_classification:{row.id}",
                    source_type="authority_document",
                    source_id=doc.id,
                    title=doc.title,
                    source_reference=(
                        doc.source_reference or doc.neutral_citation or doc.case_reference
                    ),
                    excerpt=row.rationale_snippet or _trim(doc.document_text),
                    source_date=doc.decision_date.isoformat() if doc.decision_date else None,
                    weight=1.0,
                )
            )
        elif row.source_type == "matter_court_order" and row.matter_id == matter.id:
            order = session.get(MatterCourtOrder, row.source_id)
            if order is None:
                continue
            evidence.append(
                PredictiveEvidence(
                    id=f"predictive_outcome_classification:{row.id}",
                    source_type="matter_court_order",
                    source_id=order.id,
                    title=order.title,
                    source_reference=order.source_reference,
                    excerpt=row.rationale_snippet or _trim(order.order_text),
                    source_date=order.order_date.isoformat(),
                    weight=1.0,
                )
            )
    return evidence


def _snapshot_evidence_refs(raw: str | None) -> list[dict[str, object]]:
    if not raw:
        return []
    try:
        parsed = json.loads(raw)
    except json.JSONDecodeError:
        return []
    if not isinstance(parsed, list):
        return []
    return [item for item in parsed if isinstance(item, dict)]


def _aggregate_direction(snapshot: PredictiveOutcomeAggregateSnapshot) -> str:
    if snapshot.positive_count > snapshot.negative_count:
        return "supports"
    if snapshot.negative_count > snapshot.positive_count:
        return "weakens"
    return "neutral"


def _aggregate_estimate_label(snapshot: PredictiveOutcomeAggregateSnapshot) -> str:
    if snapshot.positive_count > snapshot.negative_count:
        return "higher historical positive source-label band"
    if snapshot.negative_count > snapshot.positive_count:
        return "higher historical adverse source-label band"
    return "mixed historical source-label band"


def _build_bench_signals(
    *,
    matter_id: str,
    bench_documents: Sequence[_BenchDocument],
    court_orders: Sequence[MatterCourtOrder],
    cause_entries: Sequence[MatterCauseListEntry],
) -> list[PredictiveSignal]:
    outcome_stats = _outcome_stats(bench_documents)
    return [
        _build_outcome_signal(outcome_stats),
        _build_keyword_document_signal(
            signal_type="interim_relief_likelihood",
            label="Interim relief likelihood",
            docs=[item.document for item in bench_documents],
            tokens=_INTERIM_TOKENS,
            missing_data=[
                (
                    "At least five indexed bench decisions or matter orders "
                    "with interim-relief markers."
                ),
                "Outcome labels or order-kind metadata from official/licensed sources.",
            ],
        ),
        _build_keyword_document_signal(
            signal_type="notice_issuance_likelihood",
            label="Notice issuance likelihood",
            docs=[item.document for item in bench_documents],
            tokens=_NOTICE_TOKENS,
            missing_data=[
                "At least five indexed bench decisions or orders with notice-issuance markers.",
                "Source-linked cause-list/order data for the same forum context.",
            ],
        ),
        _build_adjournment_signal(cause_entries),
        _build_stay_interim_frequency_signal(court_orders),
        _build_disposal_delay_signal(cause_entries),
        _build_keyword_document_signal(
            signal_type="settlement_inclination_signal",
            label="Settlement inclination signal",
            docs=[item.document for item in bench_documents],
            tokens=_SETTLEMENT_TOKENS,
            missing_data=[
                (
                    "At least five source-linked matters or orders with "
                    "settlement, mediation, or consent markers."
                ),
                "Matter-type-normalized outcome labels from official/licensed sources.",
            ],
        ),
    ]


def _outcome_stats(bench_documents: Sequence[_BenchDocument]) -> _OutcomeStats:
    docs: list[AuthorityDocument] = []
    positive = 0
    adverse = 0
    neutral = 0
    for item in bench_documents:
        label = _normalise(item.document.outcome_label)
        if not label:
            continue
        docs.append(item.document)
        if _contains_any(label, _POSITIVE_OUTCOME_TOKENS):
            positive += 1
        elif _contains_any(label, _ADVERSE_OUTCOME_TOKENS):
            adverse += 1
        else:
            neutral += 1
    return _OutcomeStats(
        sample_size=len(docs),
        positive_count=positive,
        adverse_count=adverse,
        neutral_count=neutral,
        docs=tuple(docs),
    )


def _build_outcome_signal(stats: _OutcomeStats) -> PredictiveSignal:
    if stats.sample_size < MIN_SAMPLE_SIZE:
        return _insufficient_signal(
            signal_type="bench_outcome_tendency",
            label="Bench/forum outcome tendency",
            sample_size=stats.sample_size,
            missing_data=[
                "At least five indexed bench decisions with structured outcome labels.",
                "Source judgment/order IDs from official/licensed sources.",
            ],
        )

    successes = stats.positive_count
    low, high = _wilson_band(successes, stats.sample_size)
    evidence = _evidence_from_authority_docs(stats.docs[:MAX_EVIDENCE_PER_SIGNAL])
    evidence_ids = [item.id for item in evidence]
    if stats.positive_count > stats.adverse_count:
        estimate_label = "higher historical favorable-outcome label band"
        direction = "supports"
        explanation = (
            "Indexed bench decisions in this source sample contain more favorable "
            "than adverse structured outcome labels."
        )
    elif stats.adverse_count > stats.positive_count:
        estimate_label = "higher historical adverse-outcome label band"
        direction = "weakens"
        explanation = (
            "Indexed bench decisions in this source sample contain more adverse "
            "than favorable structured outcome labels."
        )
    else:
        estimate_label = "mixed historical outcome-label band"
        direction = "neutral"
        explanation = (
            "Indexed bench decisions in this source sample are mixed across "
            "favorable, adverse, and neutral structured outcome labels."
        )

    return PredictiveSignal(
        signal_type="bench_outcome_tendency",
        label="Bench/forum outcome tendency",
        status="supported",
        estimate_label=estimate_label,
        sample_size=stats.sample_size,
        confidence=_confidence(
            sample_size=stats.sample_size,
            low=low,
            high=high,
            limitations=[
                "Outcome labels are historical descriptors, not predictions of this matter.",
                "The band is calculated only from indexed, source-linked decisions.",
            ],
        ),
        evidence=evidence,
        features=[
            PredictionFeatureContribution(
                feature_key="structured_outcome_label_distribution",
                label="Structured outcome label distribution",
                direction=direction,
                weight=1.0,
                explanation=explanation,
                evidence_ids=evidence_ids,
            )
        ],
        limitation_note=LIMITATION_NOTE,
        disclaimer=DISCLAIMER,
    )


def _build_keyword_document_signal(
    *,
    signal_type: str,
    label: str,
    docs: Sequence[AuthorityDocument],
    tokens: Sequence[str],
    missing_data: list[str],
) -> PredictiveSignal:
    sample = [doc for doc in docs if _document_has_any(doc, tokens)]
    if len(sample) < MIN_SAMPLE_SIZE:
        return _insufficient_signal(
            signal_type=signal_type,
            label=label,
            sample_size=len(sample),
            missing_data=missing_data,
        )
    low, high = _wilson_band(len(sample), len(docs) or len(sample))
    evidence = _evidence_from_authority_docs(sample[:MAX_EVIDENCE_PER_SIGNAL])
    return PredictiveSignal(
        signal_type=signal_type,
        label=label,
        status="supported",
        estimate_label="historical source-marker frequency band",
        sample_size=len(sample),
        confidence=_confidence(
            sample_size=len(sample),
            low=low,
            high=high,
            limitations=[
                "Keyword markers are conservative deterministic evidence features.",
                "This LI-S7A slice does not classify full outcomes or infer unstated intent.",
            ],
        ),
        evidence=evidence,
        features=[
            PredictionFeatureContribution(
                feature_key="source_marker_frequency",
                label="Source marker frequency",
                direction="supports",
                weight=1.0,
                explanation=(
                    "The cited source sample contains repeated structured text markers "
                    f"for {label.lower()}."
                ),
                evidence_ids=[item.id for item in evidence],
            )
        ],
        limitation_note=LIMITATION_NOTE,
        disclaimer=DISCLAIMER,
    )


def _build_adjournment_signal(
    cause_entries: Sequence[MatterCauseListEntry],
) -> PredictiveSignal:
    sample = [
        entry
        for entry in cause_entries
        if _contains_any(_normalise(entry.stage, entry.notes), _ADJOURNMENT_TOKENS)
    ]
    if len(cause_entries) < MIN_SAMPLE_SIZE or len(sample) < MIN_SAMPLE_SIZE:
        return _insufficient_signal(
            signal_type="adjournment_likelihood",
            label="Adjournment likelihood",
            sample_size=len(sample),
            missing_data=[
                "At least five source-linked cause-list entries with adjournment markers.",
                "Listing stage/notes from official/licensed proceeding-sheet sources.",
            ],
        )
    low, high = _wilson_band(len(sample), len(cause_entries))
    evidence = _evidence_from_cause_entries(sample[:MAX_EVIDENCE_PER_SIGNAL])
    return PredictiveSignal(
        signal_type="adjournment_likelihood",
        label="Adjournment likelihood",
        status="supported",
        estimate_label="historical adjournment-marker frequency band",
        sample_size=len(sample),
        confidence=_confidence(sample_size=len(sample), low=low, high=high),
        evidence=evidence,
        features=[
            PredictionFeatureContribution(
                feature_key="cause_list_adjournment_markers",
                label="Cause-list adjournment markers",
                direction="supports",
                weight=1.0,
                explanation="Source-linked cause-list entries contain adjournment markers.",
                evidence_ids=[item.id for item in evidence],
            )
        ],
        limitation_note=LIMITATION_NOTE,
        disclaimer=DISCLAIMER,
    )


def _build_stay_interim_frequency_signal(
    court_orders: Sequence[MatterCourtOrder],
) -> PredictiveSignal:
    sample = [order for order in court_orders if _is_stay_or_interim_order(order)]
    if len(court_orders) < MIN_SAMPLE_SIZE or len(sample) < MIN_SAMPLE_SIZE:
        return _insufficient_signal(
            signal_type="stay_interim_order_frequency",
            label="Stay/interim order frequency",
            sample_size=len(sample),
            missing_data=[
                "At least five source-linked court orders with stay/interim markers.",
                "Order-kind and stay-status metadata from official/licensed sources.",
            ],
        )
    low, high = _wilson_band(len(sample), len(court_orders))
    evidence = _evidence_from_court_orders(sample[:MAX_EVIDENCE_PER_SIGNAL])
    return PredictiveSignal(
        signal_type="stay_interim_order_frequency",
        label="Stay/interim order frequency",
        status="supported",
        estimate_label="historical stay/interim order frequency band",
        sample_size=len(sample),
        confidence=_confidence(sample_size=len(sample), low=low, high=high),
        evidence=evidence,
        features=[
            PredictionFeatureContribution(
                feature_key="order_kind_and_stay_status",
                label="Order-kind and stay-status markers",
                direction="supports",
                weight=1.0,
                explanation="Cited court orders include interim-order or stay-status markers.",
                evidence_ids=[item.id for item in evidence],
            )
        ],
        limitation_note=LIMITATION_NOTE,
        disclaimer=DISCLAIMER,
    )


def _build_disposal_delay_signal(
    cause_entries: Sequence[MatterCauseListEntry],
) -> PredictiveSignal:
    delayed = [
        entry
        for entry in cause_entries
        if _contains_any(_normalise(entry.stage, entry.notes), _ADJOURNMENT_TOKENS)
    ]
    if len(cause_entries) < MIN_SAMPLE_SIZE or len(delayed) < MIN_SAMPLE_SIZE:
        return _insufficient_signal(
            signal_type="disposal_delay_risk",
            label="Disposal/delay risk",
            sample_size=len(delayed),
            missing_data=[
                "At least five proceeding-sheet entries with delay or adjournment markers.",
                "Forum/session-level listing history from official/licensed sources.",
            ],
        )
    low, high = _wilson_band(len(delayed), len(cause_entries))
    evidence = _evidence_from_cause_entries(delayed[:MAX_EVIDENCE_PER_SIGNAL])
    return PredictiveSignal(
        signal_type="disposal_delay_risk",
        label="Disposal/delay risk",
        status="supported",
        estimate_label="historical delay-marker frequency band",
        sample_size=len(delayed),
        confidence=_confidence(
            sample_size=len(delayed),
            low=low,
            high=high,
            limitations=[
                "Delay markers do not decide merits and may reflect routine listing constraints.",
            ],
        ),
        evidence=evidence,
        features=[
            PredictionFeatureContribution(
                feature_key="proceeding_sheet_delay_markers",
                label="Proceeding-sheet delay markers",
                direction="weakens",
                weight=1.0,
                explanation="Source-linked proceeding-sheet entries contain delay markers.",
                evidence_ids=[item.id for item in evidence],
            )
        ],
        limitation_note=LIMITATION_NOTE,
        disclaimer=DISCLAIMER,
    )


def _evaluate_matter_specific_risk_factors(
    session: Session,
    matter: Matter,
) -> tuple[list[PredictionFeatureContribution], list[PredictiveEvidence]]:
    """Independently inspect procedural, evidentiary, and factual matter records."""
    today = company_id_today(session, matter.company_id)
    features: list[PredictionFeatureContribution] = []
    evidence: list[PredictiveEvidence] = []

    # 1. Overdue / missed matter deadlines.
    overdue_deadlines = list(
        session.scalars(
            select(MatterDeadline)
            .where(
                MatterDeadline.matter_id == matter.id,
                MatterDeadline.company_id == matter.company_id,
                or_(
                    MatterDeadline.status == MatterDeadlineStatus.MISSED,
                    (
                        (MatterDeadline.status == MatterDeadlineStatus.OPEN)
                        & (MatterDeadline.due_on < today)
                    ),
                ),
            )
            .order_by(MatterDeadline.due_on.asc())
            .limit(20)
        )
    )
    if overdue_deadlines:
        dl_evidence = [
            PredictiveEvidence(
                id=f"matter_deadline:{dl.id}",
                source_type="matter_cause_list_entry",
                source_id=dl.id,
                title=dl.title,
                source_reference=f"matter_deadline:{dl.id}",
                excerpt=_trim(
                    dl.notes or f"Deadline due on {dl.due_on.isoformat()} ({dl.status})."
                ),
                source_date=dl.due_on.isoformat(),
                weight=1.0,
            )
            for dl in overdue_deadlines[:3]
        ]
        evidence.extend(dl_evidence)
        oldest = overdue_deadlines[0]
        features.append(
            PredictionFeatureContribution(
                feature_key="matter_risk_overdue_deadlines",
                label="Overdue or missed deadlines",
                direction="weakens",
                weight=round(min(1.0, len(overdue_deadlines) * 0.25), 4),
                explanation=(
                    f"{len(overdue_deadlines)} matter deadline(s) are overdue or missed "
                    f"(earliest: '{oldest.title}' due {oldest.due_on.isoformat()}). "
                    "Derived from matter deadline records; verify current court extensions."
                ),
                evidence_ids=[item.id for item in dl_evidence],
            )
        )

    # 2. Unresolved court compliance directions.
    unresolved_compliance = list(
        session.scalars(
            select(MatterComplianceItem)
            .where(
                MatterComplianceItem.matter_id == matter.id,
                MatterComplianceItem.company_id == matter.company_id,
                MatterComplianceItem.status.in_(
                    [MatterComplianceStatus.PENDING, MatterComplianceStatus.IN_PROGRESS]
                ),
                MatterComplianceItem.review_status != MatterComplianceReviewStatus.REJECTED,
            )
            .order_by(MatterComplianceItem.due_on.asc().nullslast())
            .limit(20)
        )
    )
    if unresolved_compliance:
        comp_evidence = [
            PredictiveEvidence(
                id=f"matter_compliance_item:{item.id}",
                source_type=(
                    "matter_court_order" if item.court_order_id else "matter_document"
                ),
                source_id=item.court_order_id or item.attachment_id or item.id,
                title=(
                    item.filing_requirement
                    or _trim(item.description, 120)
                    or "Compliance direction"
                ),
                source_reference=f"matter_compliance_item:{item.id}",
                excerpt=_trim(item.source_snippet or item.description),
                source_date=item.due_on.isoformat() if item.due_on else None,
                weight=1.0,
            )
            for item in unresolved_compliance[:3]
        ]
        evidence.extend(comp_evidence)
        overdue_comp = sum(
            1 for item in unresolved_compliance if item.due_on is not None and item.due_on < today
        )
        overdue_note = (
            f" ({overdue_comp} past recorded due date)" if overdue_comp else ""
        )
        features.append(
            PredictionFeatureContribution(
                feature_key="matter_risk_unresolved_compliance",
                label="Unresolved court compliance items",
                direction="weakens",
                weight=round(min(1.0, len(unresolved_compliance) * 0.2), 4),
                explanation=(
                    f"{len(unresolved_compliance)} compliance direction(s) remain pending or "
                    f"in progress{overdue_note}. Derived from extracted court compliance items."
                ),
                evidence_ids=[item.id for item in comp_evidence],
            )
        )

    # 3. Pending proceeding defects & action-required signals.
    pending_defects = list(
        session.scalars(
            select(MatterProceedingSignal)
            .where(
                MatterProceedingSignal.matter_id == matter.id,
                MatterProceedingSignal.company_id == matter.company_id,
                MatterProceedingSignal.signal_type.in_(
                    [
                        MatterProceedingSignalType.FILING_DEFECT,
                        MatterProceedingSignalType.ACTION_REQUIRED,
                        MatterProceedingSignalType.COMPLIANCE_DIRECTION,
                        MatterProceedingSignalType.REPLY_AFFIDAVIT_DEADLINE,
                    ]
                ),
                MatterProceedingSignal.review_status
                == MatterProceedingReviewStatus.REVIEW_REQUIRED,
            )
            .order_by(MatterProceedingSignal.created_at.desc())
            .limit(20)
        )
    )
    if pending_defects:
        defect_evidence = [
            PredictiveEvidence(
                id=f"matter_proceeding_signal:{sig.id}",
                source_type="matter_court_order",
                source_id=sig.court_order_id,
                title=sig.signal_type.replace("_", " ").title(),
                source_reference=f"matter_proceeding_signal:{sig.id}",
                excerpt=_trim(sig.source_snippet or sig.signal_text),
                source_date=sig.due_on.isoformat() if sig.due_on else None,
                weight=1.0,
            )
            for sig in pending_defects[:3]
        ]
        evidence.extend(defect_evidence)
        features.append(
            PredictionFeatureContribution(
                feature_key="matter_risk_pending_proceeding_defects",
                label="Pending proceeding defects and directions",
                direction="weakens",
                weight=round(min(1.0, len(pending_defects) * 0.2), 4),
                explanation=(
                    f"{len(pending_defects)} proceeding signal(s) (filing defects, compliance "
                    "directions, or reply deadlines) still require counsel review."
                ),
                evidence_ids=[item.id for item in defect_evidence],
            )
        )

    # 4. Stay / interim order posture from MatterCourtOrder.
    court_orders = _load_court_orders(session, matter.id)
    adverse_stay_orders = [
        order
        for order in court_orders
        if order.stay_status == MatterStayStatus.VACATED
        or (
            order.stay_status in {MatterStayStatus.GRANTED, MatterStayStatus.CONTINUED}
            and order.stay_effective_until is not None
            and order.stay_effective_until < today
        )
        or _contains_any(_normalise(order.title, order.order_text), _STAY_REFUSED_TOKENS)
    ]
    active_stay_orders = [
        order
        for order in court_orders
        if order.stay_status in {MatterStayStatus.GRANTED, MatterStayStatus.CONTINUED}
        and (order.stay_effective_until is None or order.stay_effective_until >= today)
    ]
    if adverse_stay_orders:
        stay_ev = _evidence_from_court_orders(adverse_stay_orders[:3])
        evidence.extend(stay_ev)
        latest = adverse_stay_orders[0]
        features.append(
            PredictionFeatureContribution(
                feature_key="matter_risk_stay_exposure",
                label="Stay vacated, refused, or expired",
                direction="weakens",
                weight=0.6,
                explanation=(
                    f"{len(adverse_stay_orders)} court order(s) reflect vacated, refused, "
                    f"or expired interim stay protection (latest: '{latest.title}' on "
                    f"{latest.order_date.isoformat()})."
                ),
                evidence_ids=[item.id for item in stay_ev],
            )
        )
    elif active_stay_orders:
        stay_ev = _evidence_from_court_orders(active_stay_orders[:3])
        evidence.extend(stay_ev)
        latest = active_stay_orders[0]
        until_text = (
            f" effective until {latest.stay_effective_until.isoformat()}"
            if latest.stay_effective_until
            else ""
        )
        features.append(
            PredictionFeatureContribution(
                feature_key="matter_risk_active_stay_protection",
                label="Active stay or interim protection",
                direction="supports",
                weight=0.5,
                explanation=(
                    f"Active stay status ({latest.stay_status}) recorded on '{latest.title}' "
                    f"dated {latest.order_date.isoformat()}{until_text}. Confirm continuation "
                    "at the next listing."
                ),
                evidence_ids=[item.id for item in stay_ev],
            )
        )

    # 5. Repeated hearing / cause-list adjournments.
    adjourned_hearings = list(
        session.scalars(
            select(MatterHearing)
            .where(
                MatterHearing.matter_id == matter.id,
                MatterHearing.status == MatterHearingStatus.ADJOURNED,
            )
            .order_by(MatterHearing.hearing_on.desc())
            .limit(20)
        )
    )
    cause_entries = _load_cause_list_entries(session, matter.id)
    adjourned_listings = [
        entry
        for entry in cause_entries
        if _contains_any(_normalise(entry.stage, entry.notes), _ADJOURNMENT_TOKENS)
    ]
    adjournment_total = len(adjourned_hearings) + len(adjourned_listings)
    if adjournment_total >= 2:
        adj_ev: list[PredictiveEvidence] = [
            PredictiveEvidence(
                id=f"matter_hearing:{hearing.id}",
                source_type="matter_cause_list_entry",
                source_id=hearing.id,
                title=hearing.purpose or f"Adjourned hearing ({hearing.forum_name})",
                source_reference=f"matter_hearing:{hearing.id}",
                excerpt=_trim(
                    hearing.outcome_note
                    or f"Hearing adjourned on {hearing.hearing_on.isoformat()}."
                ),
                source_date=hearing.hearing_on.isoformat(),
                weight=1.0,
            )
            for hearing in adjourned_hearings[:2]
        ]
        adj_ev.extend(_evidence_from_cause_entries(adjourned_listings[:2]))
        evidence.extend(adj_ev)
        features.append(
            PredictionFeatureContribution(
                feature_key="matter_risk_repeated_adjournments",
                label="Repeated hearing adjournments",
                direction="weakens",
                weight=round(min(1.0, adjournment_total * 0.2), 4),
                explanation=(
                    f"{adjournment_total} adjourned hearing/listing event(s) recorded on "
                    "this matter, indicating procedural delay exposure."
                ),
                evidence_ids=[item.id for item in adj_ev],
            )
        )

    # 6. Affidavit contradictions and evidence gaps.
    affidavit_issues = list(
        session.scalars(
            select(AffidavitStatement)
            .where(
                AffidavitStatement.matter_id == matter.id,
                AffidavitStatement.company_id == matter.company_id,
                AffidavitStatement.statement_type.in_(
                    [
                        AffidavitStatementType.CONTRADICTION,
                        AffidavitStatementType.EVIDENCE_GAP,
                    ]
                ),
            )
            .order_by(AffidavitStatement.created_at.desc())
            .limit(20)
        )
    )
    contradictions = [
        stmt
        for stmt in affidavit_issues
        if stmt.statement_type == AffidavitStatementType.CONTRADICTION
    ]
    evidence_gaps = [
        stmt
        for stmt in affidavit_issues
        if stmt.statement_type == AffidavitStatementType.EVIDENCE_GAP
    ]
    if contradictions:
        cont_ev = [
            PredictiveEvidence(
                id=f"affidavit_statement:{stmt.id}",
                source_type="matter_document",
                source_id=stmt.attachment_id,
                title="Affidavit statement contradiction",
                source_reference=f"affidavit_statement:{stmt.id}",
                excerpt=_trim(stmt.source_quote or stmt.statement_text),
                source_date=stmt.created_at.date().isoformat() if stmt.created_at else None,
                weight=1.0,
            )
            for stmt in contradictions[:3]
        ]
        evidence.extend(cont_ev)
        features.append(
            PredictionFeatureContribution(
                feature_key="matter_risk_affidavit_contradictions",
                label="Affidavit contradictions flagged",
                direction="weakens",
                weight=round(min(1.0, len(contradictions) * 0.3), 4),
                explanation=(
                    f"{len(contradictions)} affidavit contradiction(s) flagged against "
                    "the matter record. Review source statements before filing or "
                    "cross-examination."
                ),
                evidence_ids=[item.id for item in cont_ev],
            )
        )
    if evidence_gaps:
        gap_ev = [
            PredictiveEvidence(
                id=f"affidavit_statement:{stmt.id}",
                source_type="matter_document",
                source_id=stmt.attachment_id,
                title="Affidavit evidence gap",
                source_reference=f"affidavit_statement:{stmt.id}",
                excerpt=_trim(stmt.source_quote or stmt.statement_text),
                source_date=stmt.created_at.date().isoformat() if stmt.created_at else None,
                weight=1.0,
            )
            for stmt in evidence_gaps[:3]
        ]
        evidence.extend(gap_ev)
        features.append(
            PredictionFeatureContribution(
                feature_key="matter_risk_evidence_gaps",
                label="Missing supporting evidence in affidavits",
                direction="weakens",
                weight=round(min(1.0, len(evidence_gaps) * 0.25), 4),
                explanation=(
                    f"{len(evidence_gaps)} affidavit assertion(s) lack linked supporting "
                    "documentary exhibits. Source-verify and assemble annexures."
                ),
                evidence_ids=[item.id for item in gap_ev],
            )
        )

    return features, _dedupe_evidence(evidence)


def _build_matter_risk_summary(
    session: Session,
    matter: Matter,
    signals: Sequence[PredictiveSignal],
) -> MatterRiskSummary:
    matter_features, matter_evidence = _evaluate_matter_specific_risk_factors(session, matter)

    adverse_signal = next(
        (
            signal
            for signal in signals
            if signal.signal_type == "adverse_order_risk" and signal.status == "supported"
        ),
        None,
    )
    outcome_signal = next(
        (
            signal
            for signal in signals
            if signal.signal_type == "bench_outcome_tendency" and signal.status == "supported"
        ),
        None,
    )
    primary_bench_signal = adverse_signal or outcome_signal

    bench_signals: list[PredictiveSignal] = []
    bench_features: list[PredictionFeatureContribution] = []
    bench_evidence: list[PredictiveEvidence] = []
    missing_data: list[str] = []

    if primary_bench_signal is not None:
        bench_signals.append(primary_bench_signal)
        if outcome_signal is not None and outcome_signal is not primary_bench_signal:
            bench_signals.append(outcome_signal)
        for bench_signal in bench_signals:
            bench_evidence.extend(bench_signal.evidence)
            for feat in bench_signal.features:
                bench_features.append(
                    PredictionFeatureContribution(
                        feature_key=f"bench_pattern_{bench_signal.signal_type}",
                        label=f"Historical pattern: {bench_signal.label}",
                        direction=feat.direction,
                        weight=feat.weight,
                        explanation=feat.explanation,
                        evidence_ids=list(feat.evidence_ids),
                    )
                )
    else:
        missing_data.append(
            "Historical bench/forum outcome patterns are unavailable (insufficient_evidence; "
            f"requires at least {MIN_SAMPLE_SIZE} indexed source decisions)."
        )

    if not matter_features and primary_bench_signal is None:
        missing_data.append(
            "No overdue deadlines, unresolved compliance items, pending defects, stay exposure, "
            "repeated adjournments, or affidavit evidence issues are recorded on this matter."
        )
        return MatterRiskSummary(
            matter_id=matter.id,
            status="insufficient_evidence",
            risk_band=None,
            confidence=_insufficient_confidence(0),
            missing_data=missing_data,
            limitation_note=(
                "No independent matter-specific risk records or historical bench patterns "
                "are currently available. No overall risk score is fabricated."
            ),
            disclaimer=DISCLAIMER,
        )

    combined_features = [*matter_features, *bench_features]
    combined_evidence = _dedupe_evidence([*matter_evidence, *bench_evidence])

    if primary_bench_signal is not None:
        feature_direction = (
            primary_bench_signal.features[0].direction
            if primary_bench_signal.features
            else "neutral"
        )
        if primary_bench_signal.signal_type == "adverse_order_risk":
            if feature_direction == "supports":
                risk_band = "higher adverse-source-context band"
            elif feature_direction == "weakens":
                risk_band = "lower adverse-source-context band"
            else:
                risk_band = "mixed source-context band"
        else:
            if feature_direction == "weakens":
                risk_band = "higher adverse-source-context band"
            elif feature_direction == "supports":
                risk_band = "lower adverse-source-context band"
            else:
                risk_band = "mixed source-context band"
        confidence = primary_bench_signal.confidence
        limitation_note = (
            "Matter-specific procedural/evidentiary risks are evaluated independently from "
            "historical bench/forum patterns. Neither replaces lawyer judgment."
        )
    else:
        # Matter-specific risks exist while historical bench patterns are unavailable:
        # surface supported matter risks honestly without fabricating an overall score.
        risk_band = None
        confidence = PredictionConfidence(
            label="insufficient",
            sample_size=len(matter_evidence),
            confidence_band_low=None,
            confidence_band_high=None,
            method="independent_matter_record_audit",
            limitations=[
                "Matter-specific risk factors are audited directly from this matter's records.",
                (
                    "Historical bench/forum patterns are unavailable; no overall "
                    "risk band is computed."
                ),
            ],
        )
        limitation_note = (
            "Shown risk factors come solely from this matter's procedural, order, and "
            "affidavit records because historical bench/forum data is unavailable. "
            "No overall risk score is generated without validated historical evidence."
        )

    return MatterRiskSummary(
        matter_id=matter.id,
        status="supported",
        risk_band=risk_band,
        confidence=confidence,
        signals=bench_signals,
        features=combined_features,
        evidence=combined_evidence,
        missing_data=missing_data,
        limitation_note=limitation_note,
        disclaimer=DISCLAIMER,
    )


def _build_hearing_scorecard(
    matter_id: str,
    *,
    session: Session | None = None,
) -> HearingPrepScorecard:
    db = session or _ACTIVE_SESSION.get()
    prohibited_inferences = [
        "medical_or_mental_health_diagnosis",
        "personality_assessment",
        "biometric_or_voice_stress_inference",
    ]
    limitation_note = (
        "Hearing-prep scoring evaluates observable mock-hearing transcript consistency, "
        "source support, unsupported-new-fact rate, and session timing discipline only. "
        "It never diagnoses or infers mental health, emotion, personality, or biometric state."
    )

    rows: list[tuple[MockHearingResponse, MockHearingSession, MockHearingQuestion | None]] = []
    if db is not None:
        query_rows = db.execute(
            select(MockHearingResponse, MockHearingSession, MockHearingQuestion)
            .join(
                MockHearingSession,
                MockHearingSession.id == MockHearingResponse.session_id,
            )
            .outerjoin(
                MockHearingQuestion,
                MockHearingQuestion.id == MockHearingResponse.question_id,
            )
            .where(
                MockHearingResponse.matter_id == matter_id,
                MockHearingSession.status != MockHearingSessionStatus.CANCELLED,
            )
            .order_by(MockHearingResponse.created_at.desc())
            .limit(200)
        ).all()
        rows = [(row[0], row[1], row[2]) for row in query_rows]

    if not rows:
        metrics = [
            PredictionFeatureContribution(
                feature_key="response_consistency",
                label="Response consistency",
                direction="unknown",
                explanation=(
                    "No mock-hearing transcript turns recorded yet to compare answers "
                    "against affidavit sources."
                ),
            ),
            PredictionFeatureContribution(
                feature_key="source_support_rate",
                label="Source support rate",
                direction="unknown",
                explanation=(
                    "No mock-hearing transcript turns recorded yet with source or "
                    "document references."
                ),
            ),
            PredictionFeatureContribution(
                feature_key="unsupported_new_fact_rate",
                label="Unsupported new fact rate",
                direction="unknown",
                explanation=(
                    "No mock-hearing transcript turns recorded yet to check against "
                    "matter record facts."
                ),
            ),
            PredictionFeatureContribution(
                feature_key="response_timing_discipline",
                label="Response timing discipline",
                direction="unknown",
                explanation=(
                    "No mock-hearing timing metadata captured yet (observable elapsed "
                    "seconds only)."
                ),
            ),
        ]
        return HearingPrepScorecard(
            matter_id=matter_id,
            status="insufficient_evidence",
            overall_band=None,
            confidence=_insufficient_confidence(0),
            observable_metrics=metrics,
            missing_data=[
                (
                    "Complete at least one mock-hearing session in Hearings to populate "
                    "observable transcript metrics."
                ),
                (
                    f"At least {MIN_SAMPLE_SIZE} recorded mock-hearing turns are required "
                    "for a statistical confidence band."
                ),
            ],
            prohibited_inferences=prohibited_inferences,
            limitation_note=limitation_note,
            disclaimer=DISCLAIMER,
        )

    turn_count = len(rows)
    sessions_seen = {sess.id: sess for _, sess, _ in rows}
    session_count = len(sessions_seen)

    evidence: list[PredictiveEvidence] = []
    for idx, (resp, _sess, question) in enumerate(rows[:MAX_EVIDENCE_PER_SIGNAL]):
        turn_label = (
            f"Mock hearing turn {question.turn_index + 1}"
            if question is not None
            else f"Mock hearing turn {idx + 1}"
        )
        evidence.append(
            PredictiveEvidence(
                id=f"mock_hearing_response:{resp.id}",
                source_type="matter_document",
                source_id=(
                    question.source_attachment_id
                    if question is not None and question.source_attachment_id
                    else resp.id
                ),
                title=turn_label,
                source_reference=f"mock_hearing_response:{resp.id}",
                excerpt=_trim(resp.source_quote or resp.response_text),
                source_date=resp.created_at.date().isoformat() if resp.created_at else None,
                weight=1.0,
            )
        )
    evidence_ids = [item.id for item in evidence]

    consistent_turns = sum(
        1
        for resp, _, _ in rows
        if resp.consistency_with_affidavit and not resp.contradiction_with_source
    )
    consistency_rate = consistent_turns / turn_count
    consistency_direction = (
        "supports"
        if consistency_rate >= 0.75
        else ("weakens" if consistency_rate < 0.5 else "neutral")
    )

    supported_turns = sum(
        1
        for resp, _, _ in rows
        if (not resp.missing_document_reference)
        and (bool((resp.source_quote or "").strip()) or bool(resp.source_affidavit_question_id))
    )
    support_rate = supported_turns / turn_count
    support_direction = (
        "supports"
        if support_rate >= 0.75
        else ("weakens" if support_rate < 0.5 else "neutral")
    )

    unsupported_turns = sum(1 for resp, _, _ in rows if resp.unsupported_assertion_added)
    unsupported_rate = unsupported_turns / turn_count
    unsupported_direction = (
        "supports"
        if unsupported_rate == 0.0
        else ("weakens" if unsupported_rate >= 0.25 else "neutral")
    )

    timed_turn_values = [
        float(resp.elapsed_seconds)
        for resp, _, _ in rows
        if resp.elapsed_seconds is not None
    ]
    missing_data: list[str] = []
    if timed_turn_values:
        avg_seconds = round(sum(timed_turn_values) / len(timed_turn_values), 1)
        disciplined_count = sum(1 for sec in timed_turn_values if 5.0 <= sec <= 180.0)
        timing_rate = disciplined_count / len(timed_turn_values)
        timing_direction = (
            "supports"
            if avg_seconds <= 120.0 and timing_rate >= 0.7
            else ("weakens" if avg_seconds > 240.0 or timing_rate < 0.4 else "neutral")
        )
        timing_weight = round(timing_rate, 4)
        timing_explanation = (
            f"Average response duration was {avg_seconds}s across {len(timed_turn_values)} "
            f"timed turn(s) in {session_count} session(s) ({disciplined_count}/"
            f"{len(timed_turn_values)} within 5-180s observable range)."
        )
    else:
        session_avgs = [
            float(sess.average_response_seconds)
            for sess in sessions_seen.values()
            if sess.average_response_seconds is not None
        ]
        if session_avgs:
            avg_seconds = round(sum(session_avgs) / len(session_avgs), 1)
            timing_direction = (
                "supports"
                if avg_seconds <= 120.0
                else ("weakens" if avg_seconds > 240.0 else "neutral")
            )
            timing_weight = 1.0 if avg_seconds <= 120.0 else 0.5
            timing_explanation = (
                f"Session-level average response duration was {avg_seconds}s across "
                f"{len(session_avgs)} timed session(s) ({turn_count} total turn(s))."
            )
        else:
            timing_direction = "unknown"
            timing_weight = 0.0
            timing_explanation = (
                f"No timing captured across {turn_count} turn(s) in {session_count} "
                "session(s); elapsed response seconds were not recorded."
            )
            missing_data.append(
                "No timing captured (elapsed_seconds was not recorded on mock-hearing turns)."
            )

    metrics = [
        PredictionFeatureContribution(
            feature_key="response_consistency",
            label="Response consistency",
            direction=consistency_direction,  # type: ignore[arg-type]
            weight=round(consistency_rate, 4),
            explanation=(
                f"{round(consistency_rate * 100)}% ({consistent_turns} of {turn_count} turn(s) "
                f"across {session_count} session(s)) stayed consistent with affidavit sources "
                "without source contradiction."
            ),
            evidence_ids=evidence_ids,
        ),
        PredictionFeatureContribution(
            feature_key="source_support_rate",
            label="Source support rate",
            direction=support_direction,  # type: ignore[arg-type]
            weight=round(support_rate, 4),
            explanation=(
                f"{round(support_rate * 100)}% ({supported_turns} of {turn_count} turn(s) "
                f"across {session_count} session(s)) cited or aligned with valid source quotes "
                "and document references."
            ),
            evidence_ids=evidence_ids,
        ),
        PredictionFeatureContribution(
            feature_key="unsupported_new_fact_rate",
            label="Unsupported new fact rate",
            direction=unsupported_direction,  # type: ignore[arg-type]
            weight=round(unsupported_rate, 4),
            explanation=(
                f"{round(unsupported_rate * 100)}% ({unsupported_turns} of {turn_count} turn(s) "
                f"across {session_count} session(s)) introduced factual assertions not grounded "
                "in the matter record."
            ),
            evidence_ids=evidence_ids,
        ),
        PredictionFeatureContribution(
            feature_key="response_timing_discipline",
            label="Response timing discipline",
            direction=timing_direction,  # type: ignore[arg-type]
            weight=timing_weight,
            explanation=timing_explanation,
            evidence_ids=evidence_ids if timing_direction != "unknown" else [],
        ),
    ]

    if turn_count >= MIN_SAMPLE_SIZE:
        low, high = _wilson_band(consistent_turns, turn_count)
        confidence = _confidence(
            sample_size=turn_count,
            low=low,
            high=high,
            limitations=[
                "Metrics reflect observable mock-hearing transcript turns only.",
                "No biometric, voice-stress, personality, or psychological inference is used.",
            ],
        )
        if consistency_rate >= 0.8 and support_rate >= 0.75 and unsupported_rate <= 0.15:
            overall_band = "strong observable preparation band"
        elif consistency_rate >= 0.6 and unsupported_rate <= 0.35:
            overall_band = "moderate observable preparation band"
        else:
            overall_band = "needs preparation review band"
        status_label = "supported"
    else:
        confidence = _insufficient_confidence(turn_count)
        overall_band = None
        status_label = "insufficient_evidence"
        missing_data.append(
            f"Recorded {turn_count} mock-hearing turn(s) across {session_count} session(s); "
            f"at least {MIN_SAMPLE_SIZE} turns are required for a statistical confidence band."
        )

    return HearingPrepScorecard(
        matter_id=matter_id,
        status=status_label,  # type: ignore[arg-type]
        overall_band=overall_band,
        confidence=confidence,
        observable_metrics=metrics,
        evidence=evidence,
        missing_data=missing_data,
        prohibited_inferences=prohibited_inferences,
        limitation_note=limitation_note,
        disclaimer=DISCLAIMER,
    )


def _persist_run(
    session: Session,
    *,
    context: SessionContext,
    matter: Matter,
    evidence_quality: str,
    signals: Sequence[PredictiveSignal],
    matter_risk: MatterRiskSummary,
    hearing_scorecard: HearingPrepScorecard,
) -> PredictiveSignalRun:
    run = PredictiveSignalRun(
        company_id=context.company.id,
        matter_id=matter.id,
        actor_membership_id=context.membership.id,
        status="completed",
        mode="predictive",
        sample_size=max((signal.sample_size for signal in signals), default=0),
        evidence_quality=evidence_quality,
        disclaimer=DISCLAIMER,
        limitation_note=LIMITATION_NOTE,
    )
    session.add(run)
    session.flush()

    for signal in [*signals, *_signals_from_summaries(matter_risk, hearing_scorecard)]:
        item = PredictiveSignalItem(
            run_id=run.id,
            company_id=context.company.id,
            matter_id=matter.id,
            signal_type=signal.signal_type,
            status=signal.status,
            label=signal.label,
            estimate_label=signal.estimate_label,
            sample_size=signal.sample_size,
            confidence_label=signal.confidence.label,
            confidence_band_low=signal.confidence.confidence_band_low,
            confidence_band_high=signal.confidence.confidence_band_high,
            limitation_note=signal.limitation_note,
            features_json=json.dumps(
                [feature.model_dump(mode="json") for feature in signal.features],
                default=str,
            ),
            missing_data_json=json.dumps(signal.missing_data, default=str),
        )
        session.add(item)
        session.flush()
        for evidence in signal.evidence:
            session.add(
                PredictiveSignalEvidence(
                    run_id=run.id,
                    item_id=item.id,
                    company_id=context.company.id,
                    matter_id=matter.id,
                    source_type=evidence.source_type,
                    source_id=evidence.source_id,
                    title=evidence.title,
                    source_reference=evidence.source_reference,
                    excerpt=evidence.excerpt,
                    source_date=evidence.source_date,
                    weight=evidence.weight,
                )
            )
    session.flush()
    return run


def _signals_from_summaries(
    matter_risk: MatterRiskSummary,
    hearing_scorecard: HearingPrepScorecard,
) -> tuple[PredictiveSignal, ...]:
    risk_signal = PredictiveSignal(
        signal_type="matter_risk_score",
        label="Matter risk score",
        status=matter_risk.status,
        estimate_label=matter_risk.risk_band,
        sample_size=matter_risk.confidence.sample_size,
        confidence=matter_risk.confidence,
        evidence=matter_risk.evidence,
        features=matter_risk.features,
        missing_data=matter_risk.missing_data,
        limitation_note=matter_risk.limitation_note,
        disclaimer=matter_risk.disclaimer,
    )
    hearing_signal = PredictiveSignal(
        signal_type="mock_hearing_performance_scoring",
        label="Mock-hearing performance scoring",
        status=hearing_scorecard.status,
        estimate_label=hearing_scorecard.overall_band,
        sample_size=hearing_scorecard.confidence.sample_size,
        confidence=hearing_scorecard.confidence,
        evidence=hearing_scorecard.evidence,
        features=hearing_scorecard.observable_metrics,
        missing_data=hearing_scorecard.missing_data,
        limitation_note=hearing_scorecard.limitation_note,
        disclaimer=hearing_scorecard.disclaimer,
    )
    return (risk_signal, hearing_signal)


def _insufficient_signal(
    *,
    signal_type: str,
    label: str,
    sample_size: int,
    missing_data: list[str],
) -> PredictiveSignal:
    return PredictiveSignal(
        signal_type=signal_type,
        label=label,
        status="insufficient_evidence",
        sample_size=sample_size,
        confidence=_insufficient_confidence(sample_size),
        missing_data=missing_data,
        limitation_note=LIMITATION_NOTE,
        disclaimer=DISCLAIMER,
    )


def _confidence(
    *,
    sample_size: int,
    low: float,
    high: float,
    limitations: list[str] | None = None,
) -> PredictionConfidence:
    return PredictionConfidence(
        label=_confidence_label(sample_size),
        sample_size=sample_size,
        confidence_band_low=round(low, 4),
        confidence_band_high=round(high, 4),
        method="deterministic_source_frequency_wilson_95",
        limitations=limitations
        or [
            "Source-frequency confidence bands describe historical indexed samples only.",
            "No LLM-only or intuition-only estimate is used.",
        ],
    )


def _insufficient_confidence(sample_size: int) -> PredictionConfidence:
    return PredictionConfidence(
        label="insufficient",
        sample_size=sample_size,
        confidence_band_low=None,
        confidence_band_high=None,
        method="insufficient_source_sample",
        limitations=[
            f"Minimum sample size is {MIN_SAMPLE_SIZE}.",
            "Prediction surfaces degrade to insufficient_evidence below the threshold.",
        ],
    )


def _confidence_label(sample_size: int) -> str:
    if sample_size >= 20:
        return "high"
    if sample_size >= 10:
        return "medium"
    if sample_size >= MIN_SAMPLE_SIZE:
        return "low"
    return "insufficient"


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


def _evidence_quality(sample_size: int) -> str:
    if sample_size >= 20:
        return "strong"
    if sample_size >= 10:
        return "moderate"
    if sample_size >= MIN_SAMPLE_SIZE:
        return "thin"
    return "insufficient"


def _evidence_from_authority_docs(
    docs: Sequence[AuthorityDocument],
) -> list[PredictiveEvidence]:
    return [
        PredictiveEvidence(
            id=f"authority_document:{doc.id}",
            source_type="authority_document",
            source_id=doc.id,
            title=doc.title,
            source_reference=doc.source_reference or doc.neutral_citation or doc.case_reference,
            excerpt=_trim(doc.document_text),
            source_date=doc.decision_date.isoformat() if doc.decision_date else None,
            weight=1.0,
        )
        for doc in docs
    ]


def _evidence_from_court_orders(
    orders: Sequence[MatterCourtOrder],
) -> list[PredictiveEvidence]:
    return [
        PredictiveEvidence(
            id=f"matter_court_order:{order.id}",
            source_type="matter_court_order",
            source_id=order.id,
            title=order.title,
            source_reference=order.source_reference,
            excerpt=_trim(order.order_text),
            source_date=order.order_date.isoformat(),
            weight=1.0,
        )
        for order in orders
    ]


def _evidence_from_cause_entries(
    entries: Sequence[MatterCauseListEntry],
) -> list[PredictiveEvidence]:
    return [
        PredictiveEvidence(
            id=f"matter_cause_list_entry:{entry.id}",
            source_type="matter_cause_list_entry",
            source_id=entry.id,
            title=entry.stage or entry.bench_name or entry.forum_name,
            source_reference=entry.source_reference,
            excerpt=_trim(entry.notes),
            source_date=entry.listing_date.isoformat(),
            weight=1.0,
        )
        for entry in entries
    ]


def _document_has_any(doc: AuthorityDocument, tokens: Sequence[str]) -> bool:
    if not doc.document_text or len(doc.document_text.strip()) < 40:
        return False
    haystack = _normalise(
        doc.outcome_label,
        doc.title,
        doc.document_text[:4000] if doc.document_text else None,
    )
    return _contains_any(haystack, tokens)


def _is_stay_or_interim_order(order: MatterCourtOrder) -> bool:
    haystack = _normalise(
        order.order_kind,
        order.stay_status,
        order.title,
        order.order_text,
    )
    return bool(order.is_interim_order) or _contains_any(
        haystack,
        (*_STAY_TOKENS, *_INTERIM_TOKENS),
    )


def _normalise(*parts: str | None) -> str:
    return " ".join(part.strip().lower() for part in parts if part and part.strip())


def _contains_any(haystack: str, tokens: Iterable[str]) -> bool:
    return any(token in haystack for token in tokens)


def _trim(value: str | None, limit: int = 500) -> str | None:
    if not value:
        return None
    compact = " ".join(value.split())
    if len(compact) <= limit:
        return compact
    return compact[: limit - 1].rstrip() + "."


__all__ = ["build_predictive_intelligence"]
