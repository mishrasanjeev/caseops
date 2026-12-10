"""Authority-treatment aggregation — PG-006 Phase 1B + Shepard's Colour Coding Rules.

Reads from `authority_citations.treatment` (and proposition/paragraph/statutory
columns) to produce per-authority summaries used by:

- `GET /api/authorities/{id}/treatments` (research surface & judgment viewer)
- `/api/authorities/search` & Research Answers (bulk Shepard's signal lookup)
- `check_adverse_treatment` validator wired into the drafting service

Rules enforced (CaseOps_Shepards_Citation_Rule_Implementation):
- One colour never cancels another (mixed positive + negative/caution -> ``mixed``).
- Treatment colour is kept separate from court hierarchy, jurisdiction, and bench strength.
- Adverse treatment stays scoped to its proposition/paragraph where recorded.
- Statutory outcomes stay scoped to the exact statutory section/sub-section.
- Zero incoming citations yields CaseOps ``grey`` ("Not checked"), never "good law".
"""
from __future__ import annotations

import json
from dataclasses import dataclass, field
from datetime import date

from sqlalchemy import bindparam, text
from sqlalchemy.orm import Session

from caseops_api.db.models import AuthorityCitationTreatment
from caseops_api.services.citation_treatment import (
    signal_color_for_treatment,
    summarize_signal_colors,
    treatment_label_for_code,
)

# Adverse treatments — RED + ORANGE ("strong warning" + "questioned").
ADVERSE_TREATMENTS: frozenset[str] = frozenset({
    AuthorityCitationTreatment.OVERRULED.value,
    AuthorityCitationTreatment.REVERSED.value,
    AuthorityCitationTreatment.SUPERSEDED.value,
    AuthorityCitationTreatment.REVOKED.value,
    AuthorityCitationTreatment.OBSOLETE.value,
    AuthorityCitationTreatment.RESCINDED.value,
    AuthorityCitationTreatment.DOUBTED.value,
    AuthorityCitationTreatment.QUESTIONED.value,
})

# Adverse-priority order: RED adverse outcomes before ORANGE questioned.
_ADVERSE_PRIORITY = [
    AuthorityCitationTreatment.OVERRULED.value,
    AuthorityCitationTreatment.REVERSED.value,
    AuthorityCitationTreatment.SUPERSEDED.value,
    AuthorityCitationTreatment.REVOKED.value,
    AuthorityCitationTreatment.OBSOLETE.value,
    AuthorityCitationTreatment.RESCINDED.value,
    AuthorityCitationTreatment.DOUBTED.value,
    AuthorityCitationTreatment.QUESTIONED.value,
]

_TREATMENT_SORT_ORDER: dict[str, int] = {
    AuthorityCitationTreatment.OVERRULED.value: 0,
    AuthorityCitationTreatment.REVERSED.value: 1,
    AuthorityCitationTreatment.SUPERSEDED.value: 2,
    AuthorityCitationTreatment.REVOKED.value: 3,
    AuthorityCitationTreatment.OBSOLETE.value: 4,
    AuthorityCitationTreatment.RESCINDED.value: 5,
    AuthorityCitationTreatment.DOUBTED.value: 6,
    AuthorityCitationTreatment.QUESTIONED.value: 7,
    AuthorityCitationTreatment.DISTINGUISHED.value: 8,
    AuthorityCitationTreatment.LIMITED.value: 9,
    AuthorityCitationTreatment.CRITICISED.value: 10,
    AuthorityCitationTreatment.MODIFIED.value: 11,
    AuthorityCitationTreatment.CORRECTED.value: 12,
    AuthorityCitationTreatment.DISSENTED.value: 13,
    AuthorityCitationTreatment.FOLLOWED.value: 14,
    AuthorityCitationTreatment.AFFIRMED.value: 15,
    AuthorityCitationTreatment.APPROVED.value: 16,
    AuthorityCitationTreatment.EXPLAINED.value: 17,
    AuthorityCitationTreatment.CONSIDERED.value: 18,
    AuthorityCitationTreatment.CITED_ONLY.value: 19,
    AuthorityCitationTreatment.NEUTRAL.value: 20,
}


def _bench_strength(judges_json: str | None) -> int | None:
    if not judges_json:
        return None
    try:
        parsed = json.loads(judges_json)
    except (TypeError, ValueError):
        return None
    if isinstance(parsed, list):
        valid = [item for item in parsed if isinstance(item, str) and item.strip()]
        return len(valid) if valid else None
    return None


@dataclass(frozen=True)
class TreatmentSample:
    """One sample citing-case row for a treatment summary."""

    citing_authority_document_id: str
    citing_title: str | None
    citing_neutral_citation: str | None
    citation_text: str
    treatment: str
    confidence: float | None
    evidence_text: str | None
    signal_color: str = "blue_i"
    signal_label: str = "Cited only"
    citing_court_name: str | None = None
    citing_forum_level: str | None = None
    citing_bench_name: str | None = None
    citing_bench_strength: int | None = None
    citing_decision_date: date | None = None
    proposition_text: str | None = None
    paragraph_ref: str | None = None
    statute_section_id: str | None = None
    statutory_outcome: str | None = None


@dataclass(frozen=True)
class TreatmentBucket:
    """All citing cases that gave one authority a particular treatment."""

    treatment: str
    count: int
    samples: list[TreatmentSample] = field(default_factory=list)
    signal_color: str = "blue_i"
    signal_label: str = "Cited only"


@dataclass(frozen=True)
class PropositionTreatment:
    """Treatment signal scoped to a specific legal proposition or paragraph."""

    proposition_text: str | None
    paragraph_ref: str | None
    signal_color: str
    signal_label: str
    is_mixed: bool
    present_colors: list[str]
    treatments: list[str]
    citing_count: int
    sample_citing_authority_id: str | None = None
    sample_citing_title: str | None = None


@dataclass(frozen=True)
class StatutoryTreatment:
    """Judicial treatment scoped to a specific statutory section/sub-section."""

    statute_section_id: str | None
    statute_name: str | None
    section_number: str | None
    statutory_outcome: str
    signal_color: str
    signal_label: str
    citing_count: int
    sample_citing_authority_id: str | None = None
    sample_citing_title: str | None = None


@dataclass(frozen=True)
class AuthorityTreatmentSummary:
    """Per-authority good-law & Shepard's-style citation treatment summary."""

    authority_document_id: str
    total_incoming: int
    adverse_count: int
    has_adverse_treatment: bool
    worst_treatment: str | None
    buckets: list[TreatmentBucket]
    signal_color: str = "grey"
    signal_label: str = "Not checked"
    is_mixed: bool = False
    present_colors: list[str] = field(default_factory=list)
    counts_by_treatment: dict[str, int] = field(default_factory=dict)
    proposition_treatments: list[PropositionTreatment] = field(default_factory=list)
    statutory_treatments: list[StatutoryTreatment] = field(default_factory=list)


@dataclass(frozen=True)
class AuthorityTreatmentSignalSnapshot:
    """Lightweight per-authority treatment signal for search cards and answers."""

    authority_document_id: str
    total_incoming: int
    adverse_count: int
    worst_treatment: str | None
    strongest_treatment: str | None
    signal_color: str
    signal_label: str
    is_mixed: bool
    present_colors: list[str]
    counts_by_treatment: dict[str, int]


def summarize_treatments(
    session: Session,
    authority_document_id: str,
    *,
    samples_per_bucket: int = 3,
) -> AuthorityTreatmentSummary:
    """Aggregate incoming citations for one authority by treatment, proposition, and statute."""
    rows = session.execute(
        text(
            "SELECT ac.treatment, ac.citation_text, "
            "       ac.treatment_confidence, ac.treatment_evidence_text, "
            "       ad.id, ad.title, ad.neutral_citation, "
            "       ad.court_name, ad.forum_level, ad.bench_name, "
            "       ad.judges_json, ad.decision_date, "
            "       ac.proposition_text, ac.paragraph_ref, "
            "       ac.statute_section_id, ac.statutory_outcome, "
            "       ss.section_number, st.long_name "
            "FROM authority_citations ac "
            "LEFT JOIN authority_documents ad "
            "  ON ad.id = ac.source_authority_document_id "
            "LEFT JOIN statute_sections ss "
            "  ON ss.id = ac.statute_section_id "
            "LEFT JOIN statutes st "
            "  ON st.id = ss.statute_id "
            "WHERE ac.cited_authority_document_id = :id "
            "ORDER BY ac.treatment_confidence DESC NULLS LAST, ac.created_at ASC"
        ),
        {"id": authority_document_id},
    ).fetchall()

    # Sort deterministically by treatment severity order, then confidence DESC.
    sorted_rows = sorted(
        rows,
        key=lambda r: (
            _TREATMENT_SORT_ORDER.get(
                (r[0] or AuthorityCitationTreatment.NEUTRAL.value).lower(),
                99,
            ),
            -(float(r[2]) if r[2] is not None else -1.0),
        ),
    )

    buckets_by_treatment: dict[str, list[TreatmentSample]] = {}
    counts: dict[str, int] = {}
    prop_groups: dict[tuple[str | None, str | None], dict[str, object]] = {}
    stat_groups: dict[tuple[str | None, str], dict[str, object]] = {}

    for row in sorted_rows:
        treatment = (row[0] or AuthorityCitationTreatment.NEUTRAL.value).lower()
        counts[treatment] = counts.get(treatment, 0) + 1
        decision_val = row[11]
        if isinstance(decision_val, str):
            try:
                decision_val = date.fromisoformat(decision_val[:10])
            except ValueError:
                decision_val = None
        sample = TreatmentSample(
            citing_authority_document_id=row[4] or "",
            citing_title=row[5],
            citing_neutral_citation=row[6],
            citation_text=row[1] or "",
            treatment=treatment,
            confidence=float(row[2]) if row[2] is not None else None,
            evidence_text=row[3],
            signal_color=signal_color_for_treatment(treatment),
            signal_label=treatment_label_for_code(treatment),
            citing_court_name=row[7],
            citing_forum_level=row[8],
            citing_bench_name=row[9],
            citing_bench_strength=_bench_strength(row[10]),
            citing_decision_date=decision_val,
            proposition_text=row[12],
            paragraph_ref=row[13],
            statute_section_id=row[14],
            statutory_outcome=row[15],
        )
        bucket_samples = buckets_by_treatment.setdefault(treatment, [])
        if len(bucket_samples) < samples_per_bucket:
            bucket_samples.append(sample)

        prop_text = (row[12] or "").strip() or None
        para_ref = (row[13] or "").strip() or None
        if prop_text or para_ref:
            pkey = (para_ref, prop_text)
            entry = prop_groups.setdefault(
                pkey,
                {
                    "counts": {},
                    "citing_count": 0,
                    "sample_id": sample.citing_authority_document_id or None,
                    "sample_title": sample.citing_title,
                },
            )
            p_counts = entry["counts"]
            assert isinstance(p_counts, dict)
            p_counts[treatment] = p_counts.get(treatment, 0) + 1
            entry["citing_count"] = int(entry["citing_count"]) + 1  # type: ignore[arg-type]

        stat_sec_id = (row[14] or "").strip() or None
        stat_outcome = (row[15] or "").strip() or None
        if stat_sec_id or stat_outcome:
            outcome_key = stat_outcome or treatment
            skey = (stat_sec_id, outcome_key)
            sentry = stat_groups.setdefault(
                skey,
                {
                    "statute_name": row[17],
                    "section_number": row[16],
                    "citing_count": 0,
                    "sample_id": sample.citing_authority_document_id or None,
                    "sample_title": sample.citing_title,
                },
            )
            sentry["citing_count"] = int(sentry["citing_count"]) + 1  # type: ignore[arg-type]

    buckets = [
        TreatmentBucket(
            treatment=t,
            count=counts[t],
            samples=buckets_by_treatment.get(t, []),
            signal_color=signal_color_for_treatment(t),
            signal_label=treatment_label_for_code(t),
        )
        for t in counts
    ]

    adverse_count = sum(
        c for t, c in counts.items() if t in ADVERSE_TREATMENTS
    )
    worst: str | None = None
    for candidate in _ADVERSE_PRIORITY:
        if counts.get(candidate, 0) > 0:
            worst = candidate
            break

    signal_color, signal_label, is_mixed, present_colors, _ = summarize_signal_colors(counts)

    proposition_treatments: list[PropositionTreatment] = []
    for (para_ref, prop_text), entry in prop_groups.items():
        p_counts = entry["counts"]
        assert isinstance(p_counts, dict)
        p_color, p_label, p_mixed, p_colors, _ = summarize_signal_colors(p_counts)
        proposition_treatments.append(
            PropositionTreatment(
                proposition_text=prop_text,
                paragraph_ref=para_ref,
                signal_color=p_color,
                signal_label=p_label,
                is_mixed=p_mixed,
                present_colors=p_colors,
                treatments=list(p_counts.keys()),
                citing_count=int(entry["citing_count"]),  # type: ignore[arg-type]
                sample_citing_authority_id=entry["sample_id"],  # type: ignore[arg-type]
                sample_citing_title=entry["sample_title"],  # type: ignore[arg-type]
            )
        )

    statutory_treatments: list[StatutoryTreatment] = []
    for (stat_sec_id, outcome_key), sentry in stat_groups.items():
        s_color = signal_color_for_treatment(outcome_key)
        s_label = treatment_label_for_code(outcome_key)
        if s_label == "Not checked":
            s_label = outcome_key.replace("_", " ").strip().capitalize()
        statutory_treatments.append(
            StatutoryTreatment(
                statute_section_id=stat_sec_id,
                statute_name=sentry["statute_name"],  # type: ignore[arg-type]
                section_number=sentry["section_number"],  # type: ignore[arg-type]
                statutory_outcome=outcome_key,
                signal_color=s_color,
                signal_label=s_label,
                citing_count=int(sentry["citing_count"]),  # type: ignore[arg-type]
                sample_citing_authority_id=sentry["sample_id"],  # type: ignore[arg-type]
                sample_citing_title=sentry["sample_title"],  # type: ignore[arg-type]
            )
        )

    return AuthorityTreatmentSummary(
        authority_document_id=authority_document_id,
        total_incoming=sum(counts.values()),
        adverse_count=adverse_count,
        has_adverse_treatment=adverse_count > 0,
        worst_treatment=worst,
        buckets=buckets,
        signal_color=signal_color,
        signal_label=signal_label,
        is_mixed=is_mixed,
        present_colors=present_colors,
        counts_by_treatment=dict(counts),
        proposition_treatments=proposition_treatments,
        statutory_treatments=statutory_treatments,
    )


def compute_search_result_treatments(
    session: Session,
    authority_document_ids: list[str],
) -> dict[str, tuple[str | None, int]]:
    """Bulk lookup for adverse-only treatment counts (legacy callers).

    Returns ``{authority_id: (worst_treatment_or_None, adverse_count)}``
    for every authority in the page that has at least one adverse citation.
    """
    if not authority_document_ids:
        return {}
    stmt = text(
        "SELECT cited_authority_document_id, treatment, COUNT(*) "
        "FROM authority_citations "
        "WHERE cited_authority_document_id IN :ids "
        "  AND treatment IN :adverse "
        "GROUP BY cited_authority_document_id, treatment"
    ).bindparams(
        bindparam("ids", expanding=True),
        bindparam("adverse", expanding=True),
    )
    rows = session.execute(
        stmt,
        {"ids": authority_document_ids, "adverse": sorted(ADVERSE_TREATMENTS)},
    ).fetchall()

    counts_by_id: dict[str, dict[str, int]] = {}
    for row in rows:
        aid = row[0]
        treat = row[1]
        cnt = int(row[2])
        counts_by_id.setdefault(aid, {})[treat] = cnt

    out: dict[str, tuple[str | None, int]] = {}
    for aid, counts in counts_by_id.items():
        adverse_count = sum(counts.values())
        worst: str | None = None
        for cand in _ADVERSE_PRIORITY:
            if counts.get(cand, 0) > 0:
                worst = cand
                break
        out[aid] = (worst, adverse_count)
    return out


def compute_search_result_treatment_signals(
    session: Session,
    authority_document_ids: list[str],
) -> dict[str, AuthorityTreatmentSignalSnapshot]:
    """Bulk Shepard's-style signal lookup for every authority in a result set.

    One DB roundtrip regardless of page size. Authorities with no incoming
    citations receive CaseOps ``grey`` ("Not checked").
    """
    if not authority_document_ids:
        return {}
    unique_ids = list(dict.fromkeys(authority_document_ids))
    stmt = text(
        "SELECT cited_authority_document_id, treatment, COUNT(*) "
        "FROM authority_citations "
        "WHERE cited_authority_document_id IN :ids "
        "GROUP BY cited_authority_document_id, treatment"
    ).bindparams(bindparam("ids", expanding=True))
    rows = session.execute(stmt, {"ids": unique_ids}).fetchall()

    counts_by_id: dict[str, dict[str, int]] = {}
    for row in rows:
        aid = str(row[0])
        treat = (row[1] or AuthorityCitationTreatment.NEUTRAL.value).lower()
        cnt = int(row[2])
        counts_by_id.setdefault(aid, {})[treat] = cnt

    out: dict[str, AuthorityTreatmentSignalSnapshot] = {}
    for aid in unique_ids:
        counts = counts_by_id.get(aid, {})
        total_incoming = sum(counts.values())
        adverse_count = sum(c for t, c in counts.items() if t in ADVERSE_TREATMENTS)
        worst: str | None = None
        for cand in _ADVERSE_PRIORITY:
            if counts.get(cand, 0) > 0:
                worst = cand
                break
        signal_color, signal_label, is_mixed, present_colors, strongest = (
            summarize_signal_colors(counts)
        )
        out[aid] = AuthorityTreatmentSignalSnapshot(
            authority_document_id=aid,
            total_incoming=total_incoming,
            adverse_count=adverse_count,
            worst_treatment=worst,
            strongest_treatment=strongest,
            signal_color=signal_color,
            signal_label=signal_label,
            is_mixed=is_mixed,
            present_colors=present_colors,
            counts_by_treatment=counts,
        )
    return out


def find_authorities_with_adverse_treatment(
    session: Session,
    citation_strings: list[str],
) -> dict[str, AuthorityTreatmentSummary]:
    """Resolve each citation string to an authority and return a
    summary for the authorities with adverse incoming treatments.

    Citation strings are matched against ``authority_documents.neutral_citation``
    and ``authority_documents.case_reference`` (case-insensitive,
    whitespace-tolerant). Authorities not present in the corpus are
    silently skipped — they cannot have a treatment record.
    """
    if not citation_strings:
        return {}
    normalised = [s.strip() for s in citation_strings if s and s.strip()]
    if not normalised:
        return {}

    rows = session.execute(
        text(
            "SELECT id, neutral_citation, case_reference "
            "FROM authority_documents "
            "WHERE neutral_citation IS NOT NULL "
            "   OR case_reference IS NOT NULL"
        ),
    ).fetchall()
    # Build a (lowercased citation -> authority_id) map and resolve.
    by_text: dict[str, str] = {}
    for row in rows:
        for col in (row[1], row[2]):
            if col:
                by_text[col.strip().lower()] = row[0]

    results: dict[str, AuthorityTreatmentSummary] = {}
    seen: set[str] = set()
    for cit in normalised:
        match = by_text.get(cit.lower())
        if not match or match in seen:
            continue
        seen.add(match)
        summary = summarize_treatments(session, match)
        if summary.has_adverse_treatment:
            results[match] = summary
    return results


__all__ = [
    "ADVERSE_TREATMENTS",
    "AuthorityTreatmentSignalSnapshot",
    "AuthorityTreatmentSummary",
    "PropositionTreatment",
    "StatutoryTreatment",
    "TreatmentBucket",
    "TreatmentSample",
    "compute_search_result_treatment_signals",
    "compute_search_result_treatments",
    "find_authorities_with_adverse_treatment",
    "summarize_treatments",
]
