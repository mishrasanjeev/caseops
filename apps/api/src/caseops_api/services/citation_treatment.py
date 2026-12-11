"""Citation treatment classifier — PG-006 Phase 1A + Shepard's Colour Coding Rules.

Given a passage of text from a citing case + the literal citation
substring inside it, this returns the *treatment* the citing case
gives the cited authority across the CaseOps Shepard's-style signal
categories:

- RED (Adverse): ``overruled``, ``reversed``, ``superseded``,
  ``revoked``, ``obsolete``, ``rescinded``
- ORANGE (Questioned): ``doubted``, ``questioned``
- YELLOW (Caution): ``distinguished``, ``limited``, ``criticised``,
  ``modified``, ``corrected``, ``dissented``
- GREEN (Positive): ``followed``, ``affirmed``, ``approved``
- BLUE-A (Analysis available): ``explained``, ``considered``
- BLUE-I (Cited – no treatment analysis): ``cited_only``, ``neutral``

The classifier is rule-based on cue verbs in the surrounding 200
characters. We use a tiered cue list — explicit overrules and
reversals win over softer cues like "considered" — and emit a
confidence in [0, 1] derived from how many cues fire. Zero LLM
spend; the LLM-assisted pass for uncertain rows is Phase 1C.
"""
from __future__ import annotations

import re
from dataclasses import dataclass

from caseops_api.db.models import AuthorityCitationTreatment

CONTEXT_WINDOW_CHARS = 200

# Shepard's-style signal colour mapping (CaseOps_Shepards_Citation_Rule_Implementation).
SIGNAL_COLOR_BY_TREATMENT: dict[str, str] = {
    # RED — Adverse treatment
    AuthorityCitationTreatment.OVERRULED.value: "red",
    AuthorityCitationTreatment.REVERSED.value: "red",
    AuthorityCitationTreatment.SUPERSEDED.value: "red",
    AuthorityCitationTreatment.REVOKED.value: "red",
    AuthorityCitationTreatment.OBSOLETE.value: "red",
    AuthorityCitationTreatment.RESCINDED.value: "red",
    "unconstitutional": "red",
    "invalid": "red",
    # ORANGE — Questioned
    AuthorityCitationTreatment.DOUBTED.value: "orange",
    AuthorityCitationTreatment.QUESTIONED.value: "orange",
    # YELLOW — Caution
    AuthorityCitationTreatment.DISTINGUISHED.value: "yellow",
    AuthorityCitationTreatment.LIMITED.value: "yellow",
    AuthorityCitationTreatment.CRITICISED.value: "yellow",
    AuthorityCitationTreatment.MODIFIED.value: "yellow",
    AuthorityCitationTreatment.CORRECTED.value: "yellow",
    AuthorityCitationTreatment.DISSENTED.value: "yellow",
    "read_down": "yellow",
    # GREEN — Positive treatment
    AuthorityCitationTreatment.FOLLOWED.value: "green",
    AuthorityCitationTreatment.AFFIRMED.value: "green",
    AuthorityCitationTreatment.APPROVED.value: "green",
    # BLUE-A — Analysis available
    AuthorityCitationTreatment.EXPLAINED.value: "blue_a",
    AuthorityCitationTreatment.CONSIDERED.value: "blue_a",
    "interpreted": "blue_a",
    "affected_by_amendment": "blue_a",
    # BLUE-I — Cited, no treatment analysis
    AuthorityCitationTreatment.CITED_ONLY.value: "blue_i",
    AuthorityCitationTreatment.NEUTRAL.value: "blue_i",
    # CaseOps information & phrase states
    "not_checked": "grey",
    "no_phrase": "light_blue",
    "mixed": "mixed",
}

TREATMENT_LABELS: dict[str, str] = {
    AuthorityCitationTreatment.OVERRULED.value: "Overruled",
    AuthorityCitationTreatment.REVERSED.value: "Reversed",
    AuthorityCitationTreatment.SUPERSEDED.value: "Superseded",
    AuthorityCitationTreatment.REVOKED.value: "Revoked",
    AuthorityCitationTreatment.OBSOLETE.value: "Obsolete",
    AuthorityCitationTreatment.RESCINDED.value: "Rescinded",
    "unconstitutional": "Unconstitutional",
    "invalid": "Invalid",
    AuthorityCitationTreatment.DOUBTED.value: "Questioned",
    AuthorityCitationTreatment.QUESTIONED.value: "Questioned",
    AuthorityCitationTreatment.DISTINGUISHED.value: "Distinguished",
    AuthorityCitationTreatment.LIMITED.value: "Limited",
    AuthorityCitationTreatment.CRITICISED.value: "Criticised",
    AuthorityCitationTreatment.MODIFIED.value: "Modified",
    AuthorityCitationTreatment.CORRECTED.value: "Corrected",
    AuthorityCitationTreatment.DISSENTED.value: "Dissented",
    "read_down": "Read down",
    AuthorityCitationTreatment.FOLLOWED.value: "Followed",
    AuthorityCitationTreatment.AFFIRMED.value: "Affirmed",
    AuthorityCitationTreatment.APPROVED.value: "Approved",
    AuthorityCitationTreatment.EXPLAINED.value: "Explained",
    AuthorityCitationTreatment.CONSIDERED.value: "Explained",
    "interpreted": "Interpreted",
    "affected_by_amendment": "Affected by amendment",
    AuthorityCitationTreatment.CITED_ONLY.value: "Cited only",
    AuthorityCitationTreatment.NEUTRAL.value: "Cited only",
    "not_checked": "Not checked",
    "no_phrase": "No phrase exists",
    "mixed": "Mixed treatment",
}

SIGNAL_COLOR_PRIORITY: tuple[str, ...] = (
    "red",
    "orange",
    "yellow",
    "green",
    "blue_a",
    "blue_i",
)


def signal_color_for_treatment(treatment: str | None) -> str:
    """Return the Shepard's-style signal colour for a treatment code."""
    if not treatment:
        return "grey"
    return SIGNAL_COLOR_BY_TREATMENT.get(treatment.strip().lower(), "grey")


def treatment_label_for_code(treatment: str | None) -> str:
    """Return the CaseOps-owned human text label for a treatment code."""
    if not treatment:
        return "Not checked"
    return TREATMENT_LABELS.get(treatment.strip().lower(), "Not checked")


def summarize_signal_colors(
    counts_by_treatment: dict[str, int],
) -> tuple[str, str, bool, list[str], str | None]:
    """Compute overall signal colour, label, mixed flag, active colours, and strongest code.

    Rule compliance (CaseOps_Shepards_Citation_Rule_Implementation):
    - One colour NEVER cancels another: positive treatment on one point
      never masks adverse or cautionary treatment on another.
    - When substantive negative/caution (RED/ORANGE/YELLOW) coexists with
      positive (GREEN), or RED coexists with ORANGE/YELLOW, overall status
      is ``mixed`` ("Mixed treatment") while retaining every active colour.
    - When no incoming citations exist, returns ``("grey", "Not checked", False, [], None)``.
    """
    active_colors: set[str] = set()
    strongest_treatment: str | None = None
    strongest_rank = 999

    for treatment, count in counts_by_treatment.items():
        if not count or count <= 0:
            continue
        color = signal_color_for_treatment(treatment)
        if color in {"grey", "light_blue", "mixed"}:
            continue
        active_colors.add(color)
        rank = SIGNAL_COLOR_PRIORITY.index(color)
        if rank < strongest_rank:
            strongest_rank = rank
            strongest_treatment = treatment

    present_colors = [c for c in SIGNAL_COLOR_PRIORITY if c in active_colors]
    if not present_colors:
        return ("grey", "Not checked", False, [], None)

    has_negative_or_caution = bool(active_colors & {"red", "orange", "yellow"})
    has_positive = "green" in active_colors
    is_mixed = (has_negative_or_caution and has_positive) or (
        "red" in active_colors and bool(active_colors & {"orange", "yellow"})
    )
    if is_mixed:
        return ("mixed", "Mixed treatment", True, present_colors, strongest_treatment)

    overall_color = present_colors[0]
    overall_label = treatment_label_for_code(strongest_treatment)
    return (overall_color, overall_label, False, present_colors, strongest_treatment)


@dataclass(frozen=True)
class TreatmentResult:
    treatment: AuthorityCitationTreatment
    confidence: float
    evidence_text: str | None


# Cue patterns — ordered by treatment priority. The first matching tier
# wins so explicit overrules don't get masked by an earlier "considered"
# in the same window.
#
# Patterns intentionally tolerate Indian English variants and the
# common "we [verb]" / "is hereby [verb]" / "we are inclined to
# [verb]" framings seen in real judgments.

# --- RED (Adverse treatment) ---
_OVERRULED_CUES = re.compile(
    r"\b(over[-\s]?rul(?:e|ed|es|ing)|stands?\s+overruled|"
    r"is\s+(?:hereby\s+)?overruled|no\s+longer\s+good\s+law|"
    r"per\s+incuriam)\b",
    re.IGNORECASE,
)
_REVERSED_CUES = re.compile(
    r"\b(revers(?:e|ed|es|ing)|set\s+aside|set\s+at\s+naught|"
    r"is\s+(?:hereby\s+)?reversed)\b",
    re.IGNORECASE,
)
_SUPERSEDED_CUES = re.compile(
    r"\b(supersed(?:e|ed|es|ing)|stands?\s+superseded|"
    r"abrogat(?:e|ed|es|ing)|replaced\s+by\s+(?:statute|amendment|legislation))\b",
    re.IGNORECASE,
)
_REVOKED_CUES = re.compile(
    r"\b(revok(?:e|ed|es|ing)|stands?\s+revoked)\b",
    re.IGNORECASE,
)
_OBSOLETE_CUES = re.compile(
    r"\b(obsolete|ceased\s+to\s+be\s+good\s+law|rendered\s+obsolete)\b",
    re.IGNORECASE,
)
_RESCINDED_CUES = re.compile(
    r"\b(rescind(?:ed|s|ing)?|stands?\s+rescinded)\b",
    re.IGNORECASE,
)

# --- ORANGE (Questioned) ---
_DOUBTED_CUES = re.compile(
    r"\b(doubt(?:ed|s|ing)?|cast(?:s|ing)?\s+doubt|"
    r"with\s+respect[,]?\s+we\s+doubt)\b",
    re.IGNORECASE,
)
_QUESTIONED_CUES = re.compile(
    r"\b(question(?:ed|s|ing)?\s+(?:the\s+)?(?:correctness|validity|precedential|continuing|ratio|view|authority)|"
    r"validity\s+(?:is|was|stands)\s+questioned|"
    r"requires?\s+reconsideration|needs?\s+reconsideration|"
    r"referred\s+to\s+a\s+larger\s+bench)\b",
    re.IGNORECASE,
)

# --- YELLOW (Caution) ---
_DISTINGUISHED_CUES = re.compile(
    r"\b(distinguish(?:ed|es|ing)?|distinguishable|"
    r"facts\s+(?:are|of\s+the\s+present\s+case)\s+(?:are\s+)?different|"
    r"not\s+applicable\s+to\s+the\s+facts|of\s+no\s+assistance|"
    r"has\s+no\s+application)\b",
    re.IGNORECASE,
)
_LIMITED_CUES = re.compile(
    r"\b(limit(?:ed|s|ing)?\s+(?:to\s+(?:its|the)\s+(?:own\s+)?facts|in\s+application|the\s+(?:scope|ratio))|"
    r"confined\s+to\s+(?:its|the)\s+(?:own\s+)?facts|"
    r"restricted\s+to\s+(?:its|the)\s+(?:own\s+)?facts)\b",
    re.IGNORECASE,
)
_CRITICISED_CUES = re.compile(
    r"\b(criticis(?:e|ed|es|ing)|criticiz(?:e|ed|es|ing)|"
    r"disapprov(?:e|ed|es|ing)|unable\s+to\s+subscribe\s+to)\b",
    re.IGNORECASE,
)
_MODIFIED_CUES = re.compile(
    r"\b(modif(?:y|ied|ies|ying)\s+(?:the\s+)?(?:judgment|order|direction|ratio|view|principle|decision)|"
    r"stands?\s+modified)\b",
    re.IGNORECASE,
)
_CORRECTED_CUES = re.compile(
    r"\b(correct(?:ed|ing)\s+(?:the\s+)?(?:judgment|order|view|error|ratio|position)|"
    r"stands?\s+corrected)\b",
    re.IGNORECASE,
)
_DISSENTED_CUES = re.compile(
    r"\b(dissent(?:ed|ing)?\s+(?:opinion|view|judgment)|"
    r"per\s+(?:the\s+)?dissent(?:ing)?|in\s+(?:his|her|the)\s+dissent)\b",
    re.IGNORECASE,
)

# --- GREEN (Positive treatment) ---
_FOLLOWED_CUES = re.compile(
    r"\b(follow(?:ed|s|ing)?|"
    r"relied\s+(?:up)?on|reaffirm(?:ed|s|ing)?|in\s+line\s+with|"
    r"(?:we\s+)?(?:respectfully\s+)?agree(?:\s+with)?|"
    r"appl(?:y|ied|ies|ying))\b",
    re.IGNORECASE,
)
_AFFIRMED_CUES = re.compile(
    r"\b(affirm(?:ed|s|ing)?|upheld|uphold(?:s|ing)?)\b",
    re.IGNORECASE,
)
_APPROVED_CUES = re.compile(
    r"\b(approv(?:e|ed|es|ing))\b",
    re.IGNORECASE,
)

# --- BLUE-A (Analysis available) ---
_EXPLAINED_CUES = re.compile(
    r"\b(explain(?:ed|s|ing)?|clarif(?:y|ied|ies|ying)|"
    r"elucidat(?:e|ed|es|ing)|expound(?:ed|s|ing)?|"
    r"analys(?:e|ed|es|ing)|analyz(?:e|ed|es|ing))\b",
    re.IGNORECASE,
)
_CONSIDERED_CUES = re.compile(
    r"\b(considered|noticed|adverted\s+to|referred\s+to|"
    r"(?:had|has)\s+occasion\s+to\s+observe)\b",
    re.IGNORECASE,
)

# --- BLUE-I (Cited – no treatment analysis) ---
_CITED_ONLY_CUES = re.compile(
    r"\b(cited\s+(?:only|in\s+passing|without\s+discussion)|"
    r"merely\s+(?:cited|mentioned|referred))\b",
    re.IGNORECASE,
)


def _confidence(num_cues: int) -> float:
    """Map cue-count to a confidence in [0.5, 0.95].

    A single cue is enough to fire the treatment but not enough to
    block a later LLM-assisted re-classification. Two-plus cues in the
    same window read as strong (0.85-0.95) — at that point the citing
    judge has spelled out their treatment.
    """
    if num_cues <= 0:
        return 0.0
    if num_cues == 1:
        return 0.6
    if num_cues == 2:
        return 0.85
    return 0.95


def classify_citation_treatment(
    document_text: str,
    citation_text: str,
    *,
    window_chars: int = CONTEXT_WINDOW_CHARS,
) -> TreatmentResult:
    """Classify treatment of one citation occurrence.

    `document_text` is the full citing-case text; `citation_text` is
    the literal citation substring that was extracted (e.g. ``(2020) 7
    SCC 1``). We look at a window of ``window_chars`` BEFORE and AFTER
    the citation occurrence — most cue verbs ("followed", "overruled
    in") sit before the citation in Indian judgments, but distinguishing
    language often follows.

    Returns ``TreatmentResult(NEUTRAL, 0.0, None)`` when no cue fires.
    """
    if not document_text or not citation_text:
        return TreatmentResult(
            AuthorityCitationTreatment.NEUTRAL, 0.0, None,
        )

    idx = document_text.lower().find(citation_text.lower())
    if idx == -1:
        return TreatmentResult(
            AuthorityCitationTreatment.NEUTRAL, 0.0, None,
        )

    start = max(0, idx - window_chars)
    end = min(len(document_text), idx + len(citation_text) + window_chars)
    window = document_text[start:end]

    # Tier ordering: explicit bad-law (RED) wins, then questioned (ORANGE),
    # then caution (YELLOW), then positive (GREEN), then analysis (BLUE-A),
    # then cited-only (BLUE-I). A window can fire multiple tiers — we
    # keep the first hit for `treatment` but accumulate cues across
    # tiers for the confidence score.
    tiers: list[tuple[AuthorityCitationTreatment, re.Pattern[str]]] = [
        (AuthorityCitationTreatment.OVERRULED, _OVERRULED_CUES),
        (AuthorityCitationTreatment.REVERSED, _REVERSED_CUES),
        (AuthorityCitationTreatment.SUPERSEDED, _SUPERSEDED_CUES),
        (AuthorityCitationTreatment.REVOKED, _REVOKED_CUES),
        (AuthorityCitationTreatment.OBSOLETE, _OBSOLETE_CUES),
        (AuthorityCitationTreatment.RESCINDED, _RESCINDED_CUES),
        (AuthorityCitationTreatment.DOUBTED, _DOUBTED_CUES),
        (AuthorityCitationTreatment.QUESTIONED, _QUESTIONED_CUES),
        (AuthorityCitationTreatment.DISTINGUISHED, _DISTINGUISHED_CUES),
        (AuthorityCitationTreatment.LIMITED, _LIMITED_CUES),
        (AuthorityCitationTreatment.CRITICISED, _CRITICISED_CUES),
        (AuthorityCitationTreatment.MODIFIED, _MODIFIED_CUES),
        (AuthorityCitationTreatment.CORRECTED, _CORRECTED_CUES),
        (AuthorityCitationTreatment.DISSENTED, _DISSENTED_CUES),
        (AuthorityCitationTreatment.FOLLOWED, _FOLLOWED_CUES),
        (AuthorityCitationTreatment.AFFIRMED, _AFFIRMED_CUES),
        (AuthorityCitationTreatment.APPROVED, _APPROVED_CUES),
        (AuthorityCitationTreatment.EXPLAINED, _EXPLAINED_CUES),
        (AuthorityCitationTreatment.CONSIDERED, _CONSIDERED_CUES),
        (AuthorityCitationTreatment.CITED_ONLY, _CITED_ONLY_CUES),
    ]

    chosen: AuthorityCitationTreatment | None = None
    evidence_match: re.Match[str] | None = None
    total_cue_hits = 0
    for treatment, pattern in tiers:
        for m in pattern.finditer(window):
            total_cue_hits += 1
            if chosen is None:
                chosen = treatment
                evidence_match = m

    if chosen is None or evidence_match is None:
        return TreatmentResult(
            AuthorityCitationTreatment.NEUTRAL, 0.0, None,
        )

    # Trim evidence to a 120-char snippet around the cue verb.
    cue_start = evidence_match.start()
    cue_end = evidence_match.end()
    snippet_start = max(0, cue_start - 40)
    snippet_end = min(len(window), cue_end + 60)
    evidence = window[snippet_start:snippet_end].strip()

    return TreatmentResult(
        treatment=chosen,
        confidence=_confidence(total_cue_hits),
        evidence_text=evidence[:500] or None,
    )


__all__ = [
    "CONTEXT_WINDOW_CHARS",
    "SIGNAL_COLOR_BY_TREATMENT",
    "SIGNAL_COLOR_PRIORITY",
    "TREATMENT_LABELS",
    "TreatmentResult",
    "classify_citation_treatment",
    "signal_color_for_treatment",
    "summarize_signal_colors",
    "treatment_label_for_code",
]
