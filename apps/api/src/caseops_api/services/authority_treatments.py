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
import re
from dataclasses import dataclass, field
from datetime import date

from sqlalchemy import bindparam, func, or_, select, text
from sqlalchemy.orm import Session

from caseops_api.db.models import AuthorityCitationAlias, AuthorityCitationTreatment
from caseops_api.services.citation_alias_graph import normalize_citation_alias_key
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
    "unconstitutional",
    "invalid",
    AuthorityCitationTreatment.DOUBTED.value,
    AuthorityCitationTreatment.QUESTIONED.value,
]

_EXTENDED_ADVERSE_TREATMENTS: frozenset[str] = ADVERSE_TREATMENTS | frozenset({
    "unconstitutional",
    "invalid",
})

_HIERARCHY_GATED_ADVERSE: frozenset[str] = frozenset({
    AuthorityCitationTreatment.OVERRULED.value,
    AuthorityCitationTreatment.REVERSED.value,
    AuthorityCitationTreatment.SUPERSEDED.value,
    "unconstitutional",
    "invalid",
})

_TREATMENT_SORT_ORDER: dict[str, int] = {
    AuthorityCitationTreatment.OVERRULED.value: 0,
    AuthorityCitationTreatment.REVERSED.value: 1,
    AuthorityCitationTreatment.SUPERSEDED.value: 2,
    AuthorityCitationTreatment.REVOKED.value: 3,
    AuthorityCitationTreatment.OBSOLETE.value: 4,
    AuthorityCitationTreatment.RESCINDED.value: 5,
    "unconstitutional": 5,
    "invalid": 5,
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

_HC_IDENTITY_PATTERNS: tuple[tuple[str, re.Pattern[str]], ...] = (
    ("andhra_pradesh", re.compile(r"\b(?:andhra|amaravati)\b", re.IGNORECASE)),
    ("telangana", re.compile(r"\b(?:telangana|hyderabad)\b", re.IGNORECASE)),
    ("bombay", re.compile(r"\b(?:bombay|mumbai|aurangabad|nagpur|panaji|goa)\b", re.IGNORECASE)),
    ("delhi", re.compile(r"\bdelhi\b", re.IGNORECASE)),
    ("madras", re.compile(r"\b(?:madras|chennai|madurai)\b", re.IGNORECASE)),
    ("calcutta", re.compile(r"\b(?:calcutta|kolkata|jalpaiguri)\b", re.IGNORECASE)),
    (
        "karnataka",
        re.compile(
            r"\b(?:karnataka|bangalore|bengaluru|dharwad|kalaburagi|gulbarga)\b",
            re.IGNORECASE,
        ),
    ),
    ("allahabad", re.compile(r"\b(?:allahabad|prayagraj|lucknow)\b", re.IGNORECASE)),
    (
        "madhya_pradesh",
        re.compile(r"\b(?:madhya\s+pradesh|jabalpur|indore|gwalior)\b", re.IGNORECASE),
    ),
    ("rajasthan", re.compile(r"\b(?:rajasthan|jodhpur|jaipur)\b", re.IGNORECASE)),
    ("punjab_haryana", re.compile(r"\b(?:punjab|haryana|chandigarh)\b", re.IGNORECASE)),
    ("gujarat", re.compile(r"\b(?:gujarat|ahmedabad)\b", re.IGNORECASE)),
    ("kerala", re.compile(r"\b(?:kerala|ernakulam|kochi)\b", re.IGNORECASE)),
    ("patna", re.compile(r"\bpatna\b", re.IGNORECASE)),
    ("orissa", re.compile(r"\b(?:orissa|odisha|cuttack)\b", re.IGNORECASE)),
    (
        "gauhati",
        re.compile(r"\b(?:gauhati|guwahati|assam|kohima|aizawl|itanagar)\b", re.IGNORECASE),
    ),
    ("jharkhand", re.compile(r"\b(?:jharkhand|ranchi)\b", re.IGNORECASE)),
    ("chhattisgarh", re.compile(r"\b(?:chhattisgarh|bilaspur)\b", re.IGNORECASE)),
    ("uttarakhand", re.compile(r"\b(?:uttarakhand|nainital)\b", re.IGNORECASE)),
    ("himachal_pradesh", re.compile(r"\b(?:himachal|shimla)\b", re.IGNORECASE)),
    ("jammu_kashmir", re.compile(r"\b(?:jammu|kashmir|srinagar)\b", re.IGNORECASE)),
    ("sikkim", re.compile(r"\b(?:sikkim|gangtok)\b", re.IGNORECASE)),
    ("tripura", re.compile(r"\b(?:tripura|agartala)\b", re.IGNORECASE)),
    ("manipur", re.compile(r"\b(?:manipur|imphal)\b", re.IGNORECASE)),
    ("meghalaya", re.compile(r"\b(?:meghalaya|shillong)\b", re.IGNORECASE)),
)

_COURT_STOP_WORDS: frozenset[str] = frozenset({
    "high",
    "court",
    "hc",
    "of",
    "judicature",
    "at",
    "for",
    "the",
    "state",
    "india",
    "bench",
    "and",
})


def _bench_strength(judges_json: str | list[str] | None) -> int | None:
    if not judges_json:
        return None
    if isinstance(judges_json, list):
        parsed = judges_json
    else:
        try:
            parsed = json.loads(judges_json)
        except (TypeError, ValueError):
            return None
    if isinstance(parsed, list):
        valid = [item for item in parsed if isinstance(item, str) and item.strip()]
        return len(valid) if valid else None
    return None


def _normalise_forum_level(
    forum_level: str | None,
    court_name: str | None,
) -> str | None:
    raw = str(getattr(forum_level, "value", forum_level) or "").strip().lower()
    if raw in {
        "district_court",
        "session_court",
        "sessions_court",
        "trial_court",
        "subordinate_court",
    }:
        return "lower_court"
    if raw:
        return raw
    cname = (court_name or "").strip().lower()
    if not cname:
        return None
    if "supreme court" in cname:
        return "supreme_court"
    if "high court" in cname or re.search(r"\bhc\b", cname):
        return "high_court"
    if any(
        tok in cname
        for tok in (
            "tribunal",
            "nclat",
            "nclt",
            "itat",
            "ngt",
            "cestat",
            "cat",
            "aptel",
            "ncdrc",
            "drat",
            "drt",
        )
    ):
        return "tribunal"
    if any(tok in cname for tok in ("district", "session", "magistrate", "civil judge")):
        return "lower_court"
    return None


def _normalise_hc_identity(court_name: str | None) -> str | None:
    if not court_name:
        return None
    for canonical, pattern in _HC_IDENTITY_PATTERNS:
        if pattern.search(court_name):
            return canonical
    tokens = [
        tok
        for tok in re.findall(r"[a-z0-9]+", court_name.lower())
        if tok not in _COURT_STOP_WORDS
    ]
    return "_".join(tokens) if tokens else None


def effective_hierarchical_treatment(
    raw_treatment: str,
    *,
    citing_forum_level: str | None,
    citing_court_name: str | None,
    citing_coram: int | None,
    target_forum_level: str | None,
    target_court_name: str | None,
    target_coram: int | None,
) -> str:
    """Enforce Article 141 court-hierarchy and coram-strength stare decisis rules.

    - A subordinate court/tribunal/HC cannot overrule or reverse a Supreme Court judgment
      -> downgraded to ``"distinguished"`` (YELLOW).
    - A tribunal or lower court cannot overrule or reverse a High Court judgment
      -> downgraded to ``"distinguished"`` (YELLOW).
    - One High Court cannot overrule or reverse a *different* High Court
      -> downgraded to ``"dissented"`` (YELLOW persuasive disagreement).
    - On the same court, a smaller-coram bench cannot overrule a larger-coram bench
      -> downgraded to ``"questioned"`` (ORANGE).
    """
    treatment = (raw_treatment or AuthorityCitationTreatment.NEUTRAL.value).strip().lower()
    if treatment not in _HIERARCHY_GATED_ADVERSE:
        return treatment

    citing_forum = _normalise_forum_level(citing_forum_level, citing_court_name)
    target_forum = _normalise_forum_level(target_forum_level, target_court_name)

    if (
        target_forum == "supreme_court"
        and citing_forum is not None
        and citing_forum != "supreme_court"
    ):
        return AuthorityCitationTreatment.DISTINGUISHED.value

    if (
        target_forum == "high_court"
        and citing_forum is not None
        and citing_forum not in {"supreme_court", "high_court"}
    ):
        return AuthorityCitationTreatment.DISTINGUISHED.value

    citing_hc = _normalise_hc_identity(citing_court_name) if citing_forum == "high_court" else None
    target_hc = _normalise_hc_identity(target_court_name) if target_forum == "high_court" else None

    if (
        citing_forum == "high_court"
        and target_forum == "high_court"
        and citing_hc is not None
        and target_hc is not None
        and citing_hc != target_hc
    ):
        return AuthorityCitationTreatment.DISSENTED.value

    same_court = False
    if citing_forum == "supreme_court" and target_forum == "supreme_court":
        same_court = True
    elif citing_forum == "high_court" and target_forum == "high_court":
        same_court = citing_hc == target_hc or citing_hc is None or target_hc is None
    elif citing_forum is not None and citing_forum == target_forum:
        c_norm = (citing_court_name or "").strip().lower()
        t_norm = (target_court_name or "").strip().lower()
        same_court = not c_norm or not t_norm or c_norm == t_norm

    if (
        same_court
        and isinstance(citing_coram, int)
        and not isinstance(citing_coram, bool)
        and isinstance(target_coram, int)
        and not isinstance(target_coram, bool)
        and citing_coram >= 1
        and target_coram >= 1
        and citing_coram < target_coram
    ):
        return AuthorityCitationTreatment.QUESTIONED.value

    return treatment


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
            "       ss.section_number, st.long_name, "
            "       tgt.court_name, tgt.forum_level, tgt.judges_json "
            "FROM authority_citations ac "
            "LEFT JOIN authority_documents ad "
            "  ON ad.id = ac.source_authority_document_id "
            "LEFT JOIN authority_documents tgt "
            "  ON tgt.id = ac.cited_authority_document_id "
            "LEFT JOIN statute_sections ss "
            "  ON ss.id = ac.statute_section_id "
            "LEFT JOIN statutes st "
            "  ON st.id = ss.statute_id "
            "WHERE ac.cited_authority_document_id = :id "
            "ORDER BY ac.treatment_confidence DESC NULLS LAST, ac.created_at ASC"
        ),
        {"id": authority_document_id},
    ).fetchall()

    enriched_rows: list[tuple[str, int | None, object]] = []
    for row in rows:
        raw_treatment = (row[0] or AuthorityCitationTreatment.NEUTRAL.value).lower()
        citing_coram = _bench_strength(row[10])
        target_coram = _bench_strength(row[20])
        eff_treatment = effective_hierarchical_treatment(
            raw_treatment,
            citing_forum_level=row[8],
            citing_court_name=row[7],
            citing_coram=citing_coram,
            target_forum_level=row[19],
            target_court_name=row[18],
            target_coram=target_coram,
        )
        enriched_rows.append((eff_treatment, citing_coram, row))

    # Sort deterministically by effective treatment severity order, then confidence DESC.
    sorted_rows = sorted(
        enriched_rows,
        key=lambda item: (
            _TREATMENT_SORT_ORDER.get(item[0], 99),
            -(float(item[2][2]) if item[2][2] is not None else -1.0),  # type: ignore[index]
        ),
    )

    buckets_by_treatment: dict[str, list[TreatmentSample]] = {}
    counts: dict[str, int] = {}
    prop_groups: dict[tuple[str | None, str | None], dict[str, object]] = {}
    stat_groups: dict[tuple[str | None, str], dict[str, object]] = {}

    for treatment, citing_coram, row in sorted_rows:  # type: ignore[assignment]
        counts[treatment] = counts.get(treatment, 0) + 1
        decision_val = row[11]  # type: ignore[index]
        if isinstance(decision_val, str):
            try:
                decision_val = date.fromisoformat(decision_val[:10])
            except ValueError:
                decision_val = None
        sample = TreatmentSample(
            citing_authority_document_id=row[4] or "",  # type: ignore[index]
            citing_title=row[5],  # type: ignore[index]
            citing_neutral_citation=row[6],  # type: ignore[index]
            citation_text=row[1] or "",  # type: ignore[index]
            treatment=treatment,
            confidence=float(row[2]) if row[2] is not None else None,  # type: ignore[index]
            evidence_text=row[3],  # type: ignore[index]
            signal_color=signal_color_for_treatment(treatment),
            signal_label=treatment_label_for_code(treatment),
            citing_court_name=row[7],  # type: ignore[index]
            citing_forum_level=row[8],  # type: ignore[index]
            citing_bench_name=row[9],  # type: ignore[index]
            citing_bench_strength=citing_coram,
            citing_decision_date=decision_val,
            proposition_text=row[12],  # type: ignore[index]
            paragraph_ref=row[13],  # type: ignore[index]
            statute_section_id=row[14],  # type: ignore[index]
            statutory_outcome=row[15],  # type: ignore[index]
        )
        bucket_samples = buckets_by_treatment.setdefault(treatment, [])
        if len(bucket_samples) < samples_per_bucket:
            bucket_samples.append(sample)

        prop_text = (row[12] or "").strip() or None  # type: ignore[index]
        para_ref = (row[13] or "").strip() or None  # type: ignore[index]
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

        stat_sec_id = (row[14] or "").strip() or None  # type: ignore[index]
        stat_outcome = (row[15] or "").strip() or None  # type: ignore[index]
        if stat_sec_id or stat_outcome:
            outcome_key = stat_outcome or treatment
            skey = (stat_sec_id, outcome_key)
            sentry = stat_groups.setdefault(
                skey,
                {
                    "statute_name": row[17],  # type: ignore[index]
                    "section_number": row[16],  # type: ignore[index]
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
        c for t, c in counts.items() if t in _EXTENDED_ADVERSE_TREATMENTS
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
    for every authority in the page that has at least one effective adverse citation.
    """
    if not authority_document_ids:
        return {}
    stmt = text(
        "SELECT ac.cited_authority_document_id, ac.treatment, "
        "       src.forum_level, src.court_name, src.judges_json, "
        "       tgt.forum_level, tgt.court_name, tgt.judges_json "
        "FROM authority_citations ac "
        "LEFT JOIN authority_documents src "
        "  ON src.id = ac.source_authority_document_id "
        "LEFT JOIN authority_documents tgt "
        "  ON tgt.id = ac.cited_authority_document_id "
        "WHERE ac.cited_authority_document_id IN :ids "
        "  AND LOWER(ac.treatment) IN :adverse"
    ).bindparams(
        bindparam("ids", expanding=True),
        bindparam("adverse", expanding=True),
    )
    rows = session.execute(
        stmt,
        {
            "ids": authority_document_ids,
            "adverse": sorted(_EXTENDED_ADVERSE_TREATMENTS),
        },
    ).fetchall()

    counts_by_id: dict[str, dict[str, int]] = {}
    for row in rows:
        aid = str(row[0])
        raw_treat = (row[1] or AuthorityCitationTreatment.NEUTRAL.value).lower()
        eff_treat = effective_hierarchical_treatment(
            raw_treat,
            citing_forum_level=row[2],
            citing_court_name=row[3],
            citing_coram=_bench_strength(row[4]),
            target_forum_level=row[5],
            target_court_name=row[6],
            target_coram=_bench_strength(row[7]),
        )
        if eff_treat not in _EXTENDED_ADVERSE_TREATMENTS:
            continue
        aid_counts = counts_by_id.setdefault(aid, {})
        aid_counts[eff_treat] = aid_counts.get(eff_treat, 0) + 1

    out: dict[str, tuple[str | None, int]] = {}
    for aid, counts in counts_by_id.items():
        adverse_count = sum(counts.values())
        if adverse_count <= 0:
            continue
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
        "SELECT ac.cited_authority_document_id, ac.treatment, "
        "       src.forum_level, src.court_name, src.judges_json, "
        "       tgt.forum_level, tgt.court_name, tgt.judges_json "
        "FROM authority_citations ac "
        "LEFT JOIN authority_documents src "
        "  ON src.id = ac.source_authority_document_id "
        "LEFT JOIN authority_documents tgt "
        "  ON tgt.id = ac.cited_authority_document_id "
        "WHERE ac.cited_authority_document_id IN :ids"
    ).bindparams(bindparam("ids", expanding=True))
    rows = session.execute(stmt, {"ids": unique_ids}).fetchall()

    counts_by_id: dict[str, dict[str, int]] = {}
    for row in rows:
        aid = str(row[0])
        raw_treat = (row[1] or AuthorityCitationTreatment.NEUTRAL.value).lower()
        eff_treat = effective_hierarchical_treatment(
            raw_treat,
            citing_forum_level=row[2],
            citing_court_name=row[3],
            citing_coram=_bench_strength(row[4]),
            target_forum_level=row[5],
            target_court_name=row[6],
            target_coram=_bench_strength(row[7]),
        )
        aid_counts = counts_by_id.setdefault(aid, {})
        aid_counts[eff_treat] = aid_counts.get(eff_treat, 0) + 1

    out: dict[str, AuthorityTreatmentSignalSnapshot] = {}
    for aid in unique_ids:
        counts = counts_by_id.get(aid, {})
        total_incoming = sum(counts.values())
        adverse_count = sum(
            c for t, c in counts.items() if t in _EXTENDED_ADVERSE_TREATMENTS
        )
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
    whitespace-tolerant) via a bounded parameterized SQL ``IN`` lookup
    rather than scanning the table. Authorities not present in the corpus are
    silently skipped — they cannot have a treatment record.
    """
    if not citation_strings:
        return {}
    normalised = [s.strip() for s in citation_strings if s and s.strip()]
    if not normalised:
        return {}

    unique_needles = list(dict.fromkeys(s.lower() for s in normalised))
    by_text: dict[str, str] = {}
    chunk_size = 200
    stmt = text(
        "SELECT id, neutral_citation, case_reference, title "
        "FROM authority_documents "
        "WHERE LOWER(TRIM(neutral_citation)) IN :cites "
        "   OR LOWER(TRIM(case_reference)) IN :cites "
        "   OR LOWER(TRIM(title)) IN :cites"
    ).bindparams(bindparam("cites", expanding=True))

    for start in range(0, len(unique_needles), chunk_size):
        chunk = unique_needles[start : start + chunk_size]
        chunk_set = set(chunk)
        rows = session.execute(stmt, {"cites": chunk}).fetchall()
        for row in rows:
            for col in (row[1], row[2], row[3]):
                if col:
                    key = col.strip().lower()
                    if key in chunk_set:
                        by_text.setdefault(key, row[0])

    # Crosswalk lookup via authority_citation_aliases so parallel reporters
    # (e.g. AIR 2020 SC 450 or 2020 INSC 210 for (2020) 5 SCC 100) resolve seamlessly.
    unresolved_needles = [n for n in unique_needles if n not in by_text]
    if unresolved_needles:
        needle_to_norm: dict[str, str] = {}
        for needle in unresolved_needles:
            norm_key = normalize_citation_alias_key(needle)
            if norm_key:
                needle_to_norm[needle] = norm_key
        unique_norms = list(dict.fromkeys(needle_to_norm.values()))
        norm_to_doc_id: dict[str, str] = {}
        display_to_doc_id: dict[str, str] = {}
        for start in range(0, max(len(unique_norms), len(unresolved_needles)), chunk_size):
            norm_chunk = unique_norms[start : start + chunk_size]
            raw_chunk = unresolved_needles[start : start + chunk_size]
            predicates = []
            if norm_chunk:
                predicates.append(AuthorityCitationAlias.normalized_alias.in_(norm_chunk))
            if raw_chunk:
                predicates.append(
                    func.lower(func.trim(AuthorityCitationAlias.citation_display)).in_(raw_chunk)
                )
            if not predicates:
                continue
            alias_rows = session.execute(
                select(
                    AuthorityCitationAlias.authority_document_id,
                    AuthorityCitationAlias.normalized_alias,
                    AuthorityCitationAlias.citation_display,
                ).where(or_(*predicates))
            ).fetchall()
            for doc_id, norm_alias, disp in alias_rows:
                if norm_alias:
                    norm_to_doc_id.setdefault(str(norm_alias), str(doc_id))
                if disp:
                    display_to_doc_id.setdefault(str(disp).strip().lower(), str(doc_id))
        for needle in unresolved_needles:
            matched_id = display_to_doc_id.get(needle)
            if matched_id is None:
                norm_key = needle_to_norm.get(needle)
                if norm_key:
                    matched_id = norm_to_doc_id.get(norm_key)
            if matched_id is not None:
                by_text.setdefault(needle, matched_id)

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
    "effective_hierarchical_treatment",
    "find_authorities_with_adverse_treatment",
    "summarize_treatments",
]
