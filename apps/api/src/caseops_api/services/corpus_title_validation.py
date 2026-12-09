"""Case-name predicate for Layer-2-extracted titles.

Shared by the HNSW probe (`scripts.eval_hnsw_recall`) and the
placeholder-title re-extract pipeline (`services.corpus_title_reextract`).
See `.codex/skills/corpus-ingest/SKILL.md` and
`memory/feedback_title_validation_legal_corpus.md` for the principle —
"field non-empty is never enough: the predicate stage N+1 actually
needs must be enforced at the write, or reasserted at the read".

The predicate returns ``(is_valid, reason)`` so callers can either
reject or tally a reason tag for telemetry.
"""
from __future__ import annotations

import re

__all__ = [
    "title_is_case_name",
    "contains_non_latin_script",
    "BENCH_HEADER_TOKENS",
    "NON_LATIN_CHARACTER_CLASS",
    "NON_LATIN_SCRIPT_RANGES",
]


# Known bench / court-header tokens that PDF page-header extraction
# leaks into the `title` slot. A title composed only of these is never
# a case name.
BENCH_HEADER_TOKENS = frozenset({
    "DHARWAD", "AURANGABAD", "JODHPUR", "KOZHIKODE", "NAGPUR",
    "MADURAI", "LUCKNOW", "INDORE", "GWALIOR", "RANCHI",
    "JABALPUR", "GUWAHATI", "SHILLONG", "IMPHAL", "AIZAWL",
    "KOHIMA", "GANGTOK", "ITANAGAR", "PORT BLAIR", "KOLKATA",
    "BENCH", "AT", "CIRCUIT", "HIGH", "SUPREME", "COURT", "OF",
    "INDIA", "STATE", "UNION", "THE", "HON", "HONBLE",
})

# Party-role labels. Presence of one is a strong positive signal.
_PARTY_ROLE_RE = re.compile(
    r"\b(petitioner|respondent|appellant|applicant|accused|"
    r"complainant|plaintiff|defendant)s?\b",
    re.IGNORECASE,
)
# Party separator with alphabetic chars on each side.
_PARTY_SEPARATOR_RE = re.compile(
    r"\b[A-Za-z]{3,}[\w\s]*\s+(?:v\.?|vs\.?|versus|and)\s+[A-Za-z]{3,}",
    re.IGNORECASE,
)
# Neutral citation / case reference patterns common in Indian law.
_CITATION_RE = re.compile(
    r"\[\d{4}\]|\b(?:SCC|AIR|INSC|DHC|SCR|BOM|MAD|CAL|KHC|MHC|KER)\b|"
    r"\d{4}[:_-][A-Z]{2,6}[:_-]?\d+",
    re.IGNORECASE,
)
# PDF OCR placeholder glyphs seen in the corpus.
_CID_MARKER_RE = re.compile(r"\(cid:\d+\)")
# The one definition of "this text is not written in Latin letters" for
# the judgment collection: (first code point, last code point, script).
# The Supreme Court publishes translated copies in these scripts and the
# collection holds them (5,480 Bengali and 1,612 Gujarati copies were
# counted on 2026-12-07 while Bengali, Gujarati and Urdu were missing
# here). Urdu text reaches us both as Arabic letters and, from PDF
# extraction, as Arabic presentation forms. U+FEFF, the byte-order mark,
# sits at the end of the last block and is left out on purpose.
#
# Every reader of this decision builds on this tuple; the agreement test
# is ``tests/test_corpus_non_latin_detector_20261209.py``.
NON_LATIN_SCRIPT_RANGES: tuple[tuple[int, int, str], ...] = (
    (0x0600, 0x06FF, "Arabic (Urdu)"),
    (0x0750, 0x077F, "Arabic Supplement"),
    (0x0870, 0x08FF, "Arabic Extended-B and Extended-A"),
    (0x0900, 0x097F, "Devanagari"),
    (0x0980, 0x09FF, "Bengali and Assamese"),
    (0x0A00, 0x0A7F, "Gurmukhi"),
    (0x0A80, 0x0AFF, "Gujarati"),
    (0x0B00, 0x0B7F, "Oriya"),
    (0x0B80, 0x0BFF, "Tamil"),
    (0x0C00, 0x0C7F, "Telugu"),
    (0x0C80, 0x0CFF, "Kannada"),
    (0x0D00, 0x0D7F, "Malayalam"),
    (0xFB50, 0xFDFF, "Arabic Presentation Forms-A"),
    (0xFE70, 0xFEFC, "Arabic Presentation Forms-B"),
)
# One bracket expression, written with ``\uXXXX`` escapes that Python's
# ``re`` and PostgreSQL's regular expressions both read the same way, so
# the Python predicate and the SQL detector cannot drift apart.
NON_LATIN_CHARACTER_CLASS = (
    "["
    + "".join(f"\\u{first:04X}-\\u{last:04X}" for first, last, _ in NON_LATIN_SCRIPT_RANGES)
    + "]"
)
_NON_LATIN_RE = re.compile(NON_LATIN_CHARACTER_CLASS)


def contains_non_latin_script(text: str | None) -> bool:
    """True when ``text`` holds a character from :data:`NON_LATIN_SCRIPT_RANGES`."""
    return bool(text) and _NON_LATIN_RE.search(text) is not None


def title_is_case_name(title: str | None) -> tuple[bool, str]:
    """Return ``(is_valid, reason)`` for a Layer-2 ``title`` string.

    Valid iff at least one of:

    - party-separator form (``X v. Y`` / ``X and Y``)
    - contains a neutral citation / case-reference token
    - contains a party-role label (Petitioner / Respondent / …)
    - has ≥ 3 distinctive proper-noun tokens NOT in
      :data:`BENCH_HEADER_TOKENS`

    Otherwise it's probably a PDF page header like ``"DHARWAD BENCH"``,
    an OCR placeholder, or a non-Latin translation cover. Reason tags
    are stable strings for telemetry; do not treat them as user-facing.
    """
    if not title or not title.strip():
        return False, "empty"
    s = title.strip()
    if len(s) < 12:
        return False, "too_short"
    if _CID_MARKER_RE.search(s):
        return False, "cid_marker"
    if _NON_LATIN_RE.search(s):
        return False, "non_latin"
    if _PARTY_SEPARATOR_RE.search(s):
        return True, "party_separator"
    if _CITATION_RE.search(s):
        return True, "citation"
    if _PARTY_ROLE_RE.search(s):
        return True, "party_role"
    proper = [
        t for t in re.findall(r"[A-Za-z]{3,}", s)
        if t[0].isupper() and t.upper() not in BENCH_HEADER_TOKENS
    ]
    if len({t.lower() for t in proper}) >= 3:
        return True, "proper_nouns"
    return False, "bench_header_or_thin"
