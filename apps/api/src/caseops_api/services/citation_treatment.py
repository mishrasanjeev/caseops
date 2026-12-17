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
    paragraph_ref: str | None = None
    proposition_text: str | None = None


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
    r"not\s+applicable\s+to\s+the\s+facts|not\s+applicable\b|of\s+no\s+assistance|"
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
    r"rel(?:y|ied|ies|ying)\s+(?:up)?on|reaffirm(?:ed|s|ing)?|in\s+line\s+with|"
    r"(?:we\s+)?(?:respectfully\s+)?agree(?:\s+with)?|"
    r"appl(?:y|ied|ies|ying)|"
    r"as\s+(?:rightly\s+)?held\s+in|"
    r"ratio\s+(?:laid\s+down\s+|enunciated\s+)?(?:in|of)\b|"
    r"principles?\s+laid\s+down\s+in|"
    r"law\s+(?:laid\s+down|settled|declared)\s+in|"
    r"squarely\s+covered\s+by|"
    r"in\s+view\s+of\s+(?!the\s+(?:facts|circumstances|record|amendment|statute|"
    r"submissions?|arguments?|contentions?|pleadings?|evidence)\b)|"
    r"in\s+(?:the\s+)?light\s+of\s+(?!the\s+(?:facts|circumstances|record|amendment|"
    r"statute|submissions?|arguments?|contentions?|pleadings?|evidence)\b))",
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

_TIERS: tuple[tuple[AuthorityCitationTreatment, re.Pattern[str]], ...] = (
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
)

_ADVERSE_OR_CAUTION_TREATMENTS: frozenset[AuthorityCitationTreatment] = frozenset({
    AuthorityCitationTreatment.OVERRULED,
    AuthorityCitationTreatment.REVERSED,
    AuthorityCitationTreatment.SUPERSEDED,
    AuthorityCitationTreatment.REVOKED,
    AuthorityCitationTreatment.OBSOLETE,
    AuthorityCitationTreatment.RESCINDED,
    AuthorityCitationTreatment.DOUBTED,
    AuthorityCitationTreatment.QUESTIONED,
    AuthorityCitationTreatment.DISTINGUISHED,
    AuthorityCitationTreatment.LIMITED,
    AuthorityCitationTreatment.CRITICISED,
    AuthorityCitationTreatment.MODIFIED,
    AuthorityCitationTreatment.CORRECTED,
    AuthorityCitationTreatment.DISSENTED,
})

_LEGAL_ABBREV_RE = re.compile(
    r"\b(?:v|vs|no|nos|s|ss|sec|art|cl|para|paras|p|pp|vol|supp|ors|anr|"
    r"ltd|pvt|co|corp|inc|dr|mr|mrs|ms|shri|smt|hon|j|jj|cj|cji|"
    r"scc|scr|air|crlj|dlt|mlj|klt|itr|cr|cas|bom|del|mad|cal|kar|ker|all)\.$",
    re.IGNORECASE,
)

_POSITIVE_RELIANCE_PREFIX_RE = re.compile(
    r"\b(?:follow(?:ed|s|ing)|rel(?:y|ied|ies|ying)\s+(?:up)?on|"
    r"in\s+view\s+of|in\s+(?:the\s+)?light\s+of|"
    r"ratio\s+(?:laid\s+down\s+|enunciated\s+)?(?:in|of)|"
    r"as\s+(?:rightly\s+)?held\s+in|"
    r"appl(?:y|ied|ies|ying)|"
    r"principles?\s+laid\s+down\s+in|"
    r"law\s+(?:laid\s+down|settled|declared)\s+in|"
    r"in\s+line\s+with|in\s+terms\s+of|squarely\s+covered\s+by|"
    r"governed\s+by|fortified\s+by)\b",
    re.IGNORECASE,
)

_APPEAL_DISPOSITION_SUBJECT_RE = re.compile(
    r"\bimpugned\b|"
    r"\b(?:order|judgment|judgement|decree|award|decision|conviction|sentence)\s+"
    r"(?:under\s+(?:appeal|challenge|revision)|appealed\s+against|assailed|dated)\b|"
    r"\b(?:appeal|appeals|writ\s+petition|petition|revision|application|suit)s?\s+"
    r"(?:is|are|stands?)\s+allowed\b|"
    r",\s*(?:and\s+|consequently[,]?\s+|accordingly[,]?\s+|therefore[,]?\s+|"
    r"hence[,]?\s+|resultantly[,]?\s+|whereby\s+)*(?:the\s+)?(?:impugned\s+)?"
    r"(?:order|judgment|judgement|decree|award|conviction|sentence|proceedings?|"
    r"fir|charge[-\s]?sheet|assessment|demand|penalty|direction|notice|notification)\b|"
    r",\s*(?:and\s+)?we\s+(?:therefore\s+|accordingly\s+|hereby\s+)?"
    r"(?:allow|set\s+aside|reverse|quash)\b",
    re.IGNORECASE,
)

_ANAPHORIC_PRECEDENT_SUBJECT_RE = re.compile(
    r"^\s*(?:however[,]?\s+|subsequently[,]?\s+|later[,]?\s+)?"
    r"(?:(?:that|the\s+said|this|such)\s+"
    r"(?:decision|judgment|judgement|ruling|view|order|holding|ratio|authority)\b|"
    r"it\s+(?:was|is|stands?|stood|has\s+been|had\s+been)\b)",
    re.IGNORECASE,
)

_PASSIVE_APPEAL_TARGET_BEFORE_CUE_RE = re.compile(
    r"\b(?:impugned\s+(?:order|judgment|judgement|decree|award|decision|conviction|sentence)|"
    r"(?:order|judgment|judgement|decree|award)\s+"
    r"(?:under\s+(?:appeal|challenge|revision)|of\s+the\s+"
    r"(?:high\s+court|trial\s+court|tribunal|learned\s+single\s+judge|"
    r"single\s+judge|division\s+bench|appellate\s+court|magistrate|sessions?\s+judge))|"
    r"(?:appeal|writ\s+petition|petition|revision)\s+(?:is|are|stands?)\s+allowed)"
    r"[^.;]{0,80}\b(?:is|are|was|were|stands?|be)\s+(?:hereby\s+)?$",
    re.IGNORECASE,
)

_COUNSEL_SUBMISSION_RE = re.compile(
    r"\b(?:learned\s+)?(?:senior\s+)?(?:counsel|advocate|asg|"
    r"additional\s+solicitor\s+general|solicitor\s+general|attorney\s+general|"
    r"amicus(?:\s+curiae)?|public\s+prosecutor|standing\s+counsel)\b"
    r"[^.;]{0,140}?\b(?:submitted|submits|argued|argues|contended|contends|"
    r"urged|urges|canvassed|pleaded|asserted|sought\s+to\s+distinguish|"
    r"attempted\s+to\s+distinguish|would\s+(?:submit|contend|argue|urge))\b|"
    r"\b(?:submitted|submits|argued|argues|contended|contends|urged|urges|"
    r"canvassed|pleaded)\s+(?:by|on\s+behalf\s+of)\s+(?:the\s+)?(?:learned\s+)?"
    r"(?:senior\s+)?(?:counsel|advocate|appellant|petitioner|respondent|"
    r"defendant|plaintiff|applicant|accused)s?\b|"
    r"\b(?:the\s+)?(?:appellant|petitioner|respondent|defendant|plaintiff|applicant)s?'?\s+"
    r"(?:learned\s+)?(?:counsel\s+)?(?:submitted|argued|contended|urged|"
    r"contention|submission|argument)\b|"
    r"\bon\s+behalf\s+of\s+the\s+(?:appellant|petitioner|respondent|defendant|"
    r"plaintiff|applicant)s?[^.;]{0,90}?\bit\s+(?:was|is)\s+"
    r"(?:vehemently\s+|strenuously\s+|further\s+)?(?:submitted|argued|contended|urged)\b|"
    r"\bit\s+(?:was|is)\s+(?:vehemently\s+|strenuously\s+|further\s+)?"
    r"(?:submitted|argued|contended|urged)\s+(?:by\s+[^.;]{1,70}?\s+)?that\b",
    re.IGNORECASE,
)

_JUDICIAL_PIVOT_RE = re.compile(
    r"\b(?:however[,]?\s+(?:we|this\s+court|the\s+court)|"
    r"but\s+(?:we|this\s+court|in\s+our)|"
    r"in\s+our\s+(?:considered\s+)?(?:view|opinion|judgment)|"
    r"we\s+(?:find|hold|observe|are\s+of\s+the\s+(?:considered\s+)?view|"
    r"are\s+unable\s+to\s+accept)|"
    r"this\s+court\s+(?:finds|holds|is\s+of\s+the\s+view))\b",
    re.IGNORECASE,
)

_JUDICIAL_ENDORSEMENT_RE = re.compile(
    r"\b(?:we\s+(?:respectfully\s+|fully\s+|entirely\s+)?agree\b|"
    r"(?:rightly|correctly|justly)\s+(?:submitted|argued|contended|urged|pointed\s+out)\b|"
    r"(?:submission|contention|argument|plea)\s+(?:of\s+[^.;]{1,50}\s+)?"
    r"(?:has\s+(?:force|merit|substance)|is\s+(?:well[-\s]?founded|meritorious)|"
    r"merits?\s+acceptance|deserves?\s+(?:to\s+be\s+accepted|acceptance)|must\s+prevail)\b|"
    r"we\s+find\s+(?:force|merit|substance)\s+in\s+(?:the|this)\s+"
    r"(?:submission|contention|argument)\b|"
    r"we\s+accept\s+(?:the|this)\s+(?:submission|contention|argument)\b)",
    re.IGNORECASE,
)

_PARAGRAPH_MARKER_RE = re.compile(
    r"(?:^|\n)\s*\[(\d{1,3})\]\s*(?=\S)|"
    r"(?:^|\n)\s*(\d{1,3}(?:\.\d{1,2})?)\.\s+(?=[A-Z\"'(\[])|"
    r"(?<!\bat\s)(?<!\bin\s)(?<!\bof\s)(?<!\bvide\s)(?<!\bsee\s)(?<!\bon\s)"
    r"\bPara(?:graph)?\.?\s*(?:No\.?\s*)?(\d{1,4}[A-Za-z]?)\b(?:\s*[:.\-])?",
    re.IGNORECASE,
)


def _is_sentence_period(text: str, dot_idx: int) -> bool:
    """Return True when ``text[dot_idx]`` is a real sentence boundary, not an abbreviation."""
    ch = text[dot_idx]
    if ch in "!?":
        return True
    if ch != ".":
        return False
    # Decimal / date / section digits like 12.10.2023 or 14.1
    if (
        dot_idx > 0
        and dot_idx + 1 < len(text)
        and text[dot_idx - 1].isdigit()
        and text[dot_idx + 1].isdigit()
    ):
        return False
    # Dotted initials like S.C.C. or A.K. Sikri
    if dot_idx >= 1 and text[dot_idx - 1].isalpha():
        prev_start = dot_idx - 1
        while prev_start > 0 and text[prev_start - 1].isalpha():
            prev_start -= 1
        word_with_dot = text[prev_start : dot_idx + 1]
        if len(word_with_dot) == 2 and word_with_dot[0].isupper():
            return False
        if _LEGAL_ABBREV_RE.search(text[max(0, dot_idx - 12) : dot_idx + 1]):
            return False
    # Standalone paragraph number at start of line like "14. Following..."
    line_start = text.rfind("\n", 0, dot_idx) + 1
    prefix_on_line = text[line_start:dot_idx].strip()
    if prefix_on_line.isdigit() and len(prefix_on_line) <= 3:
        return False
    next_idx = dot_idx + 1
    if next_idx >= len(text):
        return True
    return text[next_idx].isspace()


def _has_sentence_break(span: str) -> bool:
    if "\n\n" in span or ";" in span:
        return True
    for i, ch in enumerate(span):
        if ch in ".!?" and _is_sentence_period(span, i):
            return True
    return False


def _sentence_bounds(text: str, start_pos: int, end_pos: int) -> tuple[int, int]:
    """Find clean sentence bounds around ``[start_pos, end_pos]``."""
    s_start = 0
    i = start_pos - 1
    while i >= 0:
        if text[i] == "\n" and i > 0 and text[i - 1] == "\n":
            s_start = i + 1
            break
        if text[i] in ".!?" and _is_sentence_period(text, i):
            s_start = i + 1
            break
        i -= 1

    s_end = len(text)
    j = end_pos
    while j < len(text):
        if text[j] == "\n" and j + 1 < len(text) and text[j + 1] == "\n":
            s_end = j
            break
        if text[j] in ".!?" and _is_sentence_period(text, j):
            s_end = j + 1
            break
        j += 1

    return s_start, s_end


def _find_citation_occurrences(
    document_text: str, citation_text: str,
) -> list[tuple[int, int]]:
    """Return all ``(start, end)`` character spans of ``citation_text`` in ``document_text``."""
    doc_lower = document_text.lower()
    needle_lower = citation_text.lower().strip()
    if not needle_lower:
        return []

    spans: list[tuple[int, int]] = []
    pos = 0
    step = max(1, len(needle_lower))
    while True:
        idx = doc_lower.find(needle_lower, pos)
        if idx == -1:
            break
        spans.append((idx, idx + len(needle_lower)))
        pos = idx + step

    if spans:
        return spans

    # Whitespace-flexible fallback for line-wrapped citations in PDF text.
    tokens = citation_text.split()
    if len(tokens) >= 2:
        flex_re = re.compile(r"\s+".join(re.escape(t) for t in tokens), re.IGNORECASE)
        for m in flex_re.finditer(document_text):
            spans.append((m.start(), m.end()))
    return spans


def _has_local_positive_reliance(window: str, cit_start: int) -> bool:
    """True when the clause leading into the citation introduces it via positive reliance."""
    lookback = window[max(0, cit_start - 130) : cit_start]
    # Trim after last sentence boundary in lookback.
    last_break = 0
    for i, ch in enumerate(lookback):
        if ch == ";" or (ch in ".!?" and _is_sentence_period(lookback, i)):
            last_break = i + 1
    clause_prefix = lookback[last_break:]
    m = None
    for candidate in _POSITIVE_RELIANCE_PREFIX_RE.finditer(clause_prefix):
        m = candidate
    if m is None:
        return False
    tail_to_cite = clause_prefix[m.end() :]
    # Ensure no adverse/negating verb intervenes before the citation.
    if re.search(
        r"\b(?:not|erroneously|wrongly|misplaced|overruled|reversed|distinguished)\b",
        tail_to_cite,
        re.IGNORECASE,
    ):
        return False
    return True


def _cue_targets_citation(
    treatment: AuthorityCitationTreatment,
    window: str,
    cit_start: int,
    cit_end: int,
    cue_match: re.Match[str],
) -> bool:
    """Verify that a reversal/modification cue actually targets the cited precedent,
    preventing GAP-16 polarity inversion when the court sets aside an impugned order
    while following a cited precedent."""
    m_start, m_end = cue_match.start(), cue_match.end()
    local_positive = _has_local_positive_reliance(window, cit_start)

    if treatment in (
        AuthorityCitationTreatment.MODIFIED,
        AuthorityCitationTreatment.CORRECTED,
    ):
        if local_positive and m_start >= cit_end:
            between = window[cit_end:m_start]
            if _APPEAL_DISPOSITION_SUBJECT_RE.search(between):
                return False
        return True

    if treatment != AuthorityCitationTreatment.REVERSED:
        return True

    if local_positive:
        return False

    if m_start >= cit_end:
        between = window[cit_end:m_start]
        if _has_sentence_break(between):
            # Different sentence: only valid if the sentence starts with an explicit
            # anaphoric reference to the cited precedent ("That decision was reversed...").
            sent_s, _ = _sentence_bounds(window, m_start, m_end)
            sent_prefix = window[sent_s:m_start]
            if not _ANAPHORIC_PRECEDENT_SUBJECT_RE.search(sent_prefix):
                return False
            if _APPEAL_DISPOSITION_SUBJECT_RE.search(sent_prefix):
                return False
            return True
        if _APPEAL_DISPOSITION_SUBJECT_RE.search(between):
            return False
        return True

    if m_end <= cit_start:
        between = window[m_end:cit_start]
        if _has_sentence_break(between):
            return False
        if _POSITIVE_RELIANCE_PREFIX_RE.search(between) or re.search(
            r"\b(?:vide|see|per)\b", between, re.IGNORECASE,
        ):
            return False
        sent_s, _ = _sentence_bounds(window, m_start, m_end)
        pre_cue = window[sent_s:m_start]
        if _PASSIVE_APPEAL_TARGET_BEFORE_CUE_RE.search(pre_cue):
            return False
        return True

    return True


def _is_unendorsed_counsel_submission(
    document_text: str,
    occ_start: int,
    occ_end: int,
    cue_abs_start: int,
    cue_abs_end: int,
) -> bool:
    """True when a cue sits inside an unendorsed party/counsel argument sentence."""
    sent_s, sent_e = _sentence_bounds(
        document_text,
        min(occ_start, cue_abs_start),
        max(occ_end, cue_abs_end),
    )
    sentence = document_text[sent_s:sent_e]
    sub_match = _COUNSEL_SUBMISSION_RE.search(sentence)
    if sub_match is None:
        return False

    cue_rel_start = cue_abs_start - sent_s
    # If counsel submission precedes the cue, check whether the court pivoted
    # into its own voice ("however, we find...") before the cue verb.
    if sub_match.end() <= cue_rel_start:
        intervening = sentence[sub_match.end() : cue_rel_start]
        if _JUDICIAL_PIVOT_RE.search(intervening):
            return False

    endorsement_window = document_text[
        sent_s : min(len(document_text), sent_e + 180)
    ]
    if _JUDICIAL_ENDORSEMENT_RE.search(endorsement_window):
        return False
    return True


def extract_citation_context_metadata(
    document_text: str,
    citation_text: str,
    *,
    occurrence_start: int | None = None,
) -> tuple[str | None, str | None]:
    """Return ``(paragraph_ref, proposition_text)`` for ``citation_text`` in ``document_text``.

    - ``paragraph_ref``: nearest preceding paragraph marker (e.g. ``14.``, ``[14]``,
      ``Para 14``) within 1,500 chars before the citation occurrence, normalized
      as ``"Para <N>"``.
    - ``proposition_text``: clean bounded sentence (``<= 400`` chars) containing
      the citation occurrence.
    """
    if not document_text or not citation_text:
        return (None, None)

    if occurrence_start is not None and 0 <= occurrence_start < len(document_text):
        occ_start = occurrence_start
        occ_end = min(len(document_text), occ_start + len(citation_text))
    else:
        spans = _find_citation_occurrences(document_text, citation_text)
        if not spans:
            return (None, None)
        occ_start, occ_end = spans[0]

    lookback_start = max(0, occ_start - 1500)
    prefix = document_text[lookback_start:occ_start]
    para_num: str | None = None
    for m in _PARAGRAPH_MARKER_RE.finditer(prefix):
        candidate = m.group(1) or m.group(2) or m.group(3)
        if not candidate:
            continue
        # Reject 4-digit reporter years like [2020] unless explicitly "Para 2020".
        if m.group(1) and candidate.isdigit() and 1860 <= int(candidate) <= 2035:
            continue
        para_num = candidate.strip()
    paragraph_ref = f"Para {para_num}" if para_num else None

    sent_s, sent_e = _sentence_bounds(document_text, occ_start, occ_end)
    raw_sentence = document_text[sent_s:sent_e].strip()
    clean_sentence = " ".join(raw_sentence.split())
    if not clean_sentence:
        return (paragraph_ref, None)

    if len(clean_sentence) <= 400:
        return (paragraph_ref, clean_sentence)

    # Bound to <= 400 chars centered around the citation within the cleaned sentence.
    cit_idx = clean_sentence.lower().find(citation_text.lower().strip())
    if cit_idx == -1:
        bounded = clean_sentence[:397].rstrip() + "..."
        return (paragraph_ref, bounded[:400])

    half = max(40, (394 - len(citation_text)) // 2)
    win_s = max(0, cit_idx - half)
    win_e = min(len(clean_sentence), win_s + 394)
    if win_e == len(clean_sentence):
        win_s = max(0, win_e - 394)
    if win_s > 0:
        space_after = clean_sentence.find(" ", win_s)
        if 0 < space_after < cit_idx:
            win_s = space_after + 1
    if win_e < len(clean_sentence):
        space_before = clean_sentence.rfind(" ", cit_idx + len(citation_text), win_e)
        if space_before != -1:
            win_e = space_before
    snippet = clean_sentence[win_s:win_e].strip()
    if win_s > 0:
        snippet = "..." + snippet
    if win_e < len(clean_sentence):
        snippet = snippet + "..."
    return (paragraph_ref, snippet[:400])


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
    """Classify judicial treatment across all occurrences of ``citation_text``.

    Scans every case-insensitive occurrence of ``citation_text`` in
    ``document_text``, applies target-scoping (eliminating GAP-16 polarity
    inversion when an impugned order is reversed while following a precedent)
    and counsel-submission filtering, and returns the strongest target-scoped
    judicial holding treatment along with ``(paragraph_ref, proposition_text)``.

    Returns ``TreatmentResult(NEUTRAL, 0.0, None, ...)`` when no judicial cue fires.
    """
    if not document_text or not citation_text:
        return TreatmentResult(
            AuthorityCitationTreatment.NEUTRAL, 0.0, None,
        )

    occurrences = _find_citation_occurrences(document_text, citation_text)
    if not occurrences:
        return TreatmentResult(
            AuthorityCitationTreatment.NEUTRAL, 0.0, None,
        )

    best_key: tuple[int, int, int, int] | None = None
    best_result: TreatmentResult | None = None

    for occ_idx, (occ_start, occ_end) in enumerate(occurrences):
        start = max(0, occ_start - window_chars)
        end = min(len(document_text), occ_end + window_chars)
        window = document_text[start:end]
        cit_rel_start = occ_start - start
        cit_rel_end = occ_end - start

        chosen: AuthorityCitationTreatment | None = None
        chosen_rank = 999
        evidence_match: re.Match[str] | None = None
        total_cue_hits = 0

        for tier_rank, (treatment, pattern) in enumerate(_TIERS):
            for m in pattern.finditer(window):
                if not _cue_targets_citation(
                    treatment, window, cit_rel_start, cit_rel_end, m,
                ):
                    continue
                if (
                    treatment in _ADVERSE_OR_CAUTION_TREATMENTS
                    and _is_unendorsed_counsel_submission(
                        document_text,
                        occ_start,
                        occ_end,
                        start + m.start(),
                        start + m.end(),
                    )
                ):
                    continue
                total_cue_hits += 1
                if chosen is None:
                    chosen = treatment
                    chosen_rank = tier_rank
                    evidence_match = m

        para_ref, prop_text = extract_citation_context_metadata(
            document_text,
            citation_text,
            occurrence_start=occ_start,
        )

        if chosen is None or evidence_match is None:
            candidate = TreatmentResult(
                treatment=AuthorityCitationTreatment.NEUTRAL,
                confidence=0.0,
                evidence_text=None,
                paragraph_ref=para_ref,
                proposition_text=prop_text,
            )
            rank_key = (999, 0, 0 if para_ref else 1, occ_idx)
        else:
            cue_start = evidence_match.start()
            cue_end = evidence_match.end()
            snippet_start = max(0, cue_start - 40)
            snippet_end = min(len(window), cue_end + 60)
            evidence = window[snippet_start:snippet_end].strip()
            candidate = TreatmentResult(
                treatment=chosen,
                confidence=_confidence(total_cue_hits),
                evidence_text=evidence[:500] or None,
                paragraph_ref=para_ref,
                proposition_text=prop_text,
            )
            rank_key = (chosen_rank, -total_cue_hits, 0 if para_ref else 1, occ_idx)

        if best_key is None or rank_key < best_key:
            best_key = rank_key
            best_result = candidate

    assert best_result is not None
    return best_result


__all__ = [
    "CONTEXT_WINDOW_CHARS",
    "SIGNAL_COLOR_BY_TREATMENT",
    "SIGNAL_COLOR_PRIORITY",
    "TREATMENT_LABELS",
    "TreatmentResult",
    "classify_citation_treatment",
    "extract_citation_context_metadata",
    "signal_color_for_treatment",
    "summarize_signal_colors",
    "treatment_label_for_code",
]
