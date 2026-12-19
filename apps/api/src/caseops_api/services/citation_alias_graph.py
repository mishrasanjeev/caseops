"""Parallel Citation Crosswalk & Point-of-Law Engine (GAP-15, GAP-18).

Normalizes and links parallel Indian legal citations across:
- Supreme Court Neutral (`2020 INSC 210`) & High Court Neutral (`2024:DHC:1234`, `2024:BHC-OS:456`,
  `2024:MHC:789`, `2024:KHC:101`, etc.)
- Core Supreme Court reporters: `SCC`, `SCC OnLine`, `AIR`, `SCR`, `SCALE`
- High Court & specialist reporters: `DLT`, `BomCR`, `MLJ`, `CWN`, `ITR`, `CompCas`, `STC`,
  `ELT`, `NCLAT`, `IBC`
- Canonical docket tuples: `(court_code, normalized_case_number, decision_year)`

Enforces strict header-only self-citation extraction so precedents cited inside the
body of a judgment are never misassigned as an authority's own parallel alias.
"""

from __future__ import annotations

import re
from dataclasses import dataclass

from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from caseops_api.db.models import (
    AuthorityCitation,
    AuthorityCitationAlias,
    AuthorityDocument,
    StatuteSection,
)

HEADER_SCAN_MAX_CHARS = 1200

_COURT_NAME_TO_CODE: tuple[tuple[str, str], ...] = (
    ("supreme court", "INSC"),
    ("delhi high court", "DHC"),
    ("high court of delhi", "DHC"),
    ("bombay high court", "BHC"),
    ("high court of judicature at bombay", "BHC"),
    ("madras high court", "MHC"),
    ("high court of judicature at madras", "MHC"),
    ("karnataka high court", "KHC"),
    ("high court of karnataka", "KHC"),
    ("calcutta high court", "CHC"),
    ("high court at calcutta", "CHC"),
    ("allahabad high court", "AHC"),
    ("kerala high court", "KERHC"),
    ("gujarat high court", "GUJHC"),
    ("punjab and haryana", "PHHC"),
    ("rajasthan high court", "RJHC"),
    ("telangana high court", "TSHC"),
    ("andhra pradesh high court", "APHC"),
    ("madhya pradesh high court", "MPHC"),
    ("patna high court", "PAT"),
    ("orissa high court", "ORHC"),
    ("odisha high court", "ORHC"),
    ("gauhati high court", "GAUHC"),
    ("national company law appellate tribunal", "NCLAT"),
    ("nclat", "NCLAT"),
    ("national company law tribunal", "NCLT"),
    ("nclt", "NCLT"),
    ("income tax appellate tribunal", "ITAT"),
    ("itat", "ITAT"),
    ("securities appellate tribunal", "SAT"),
    ("appellate tribunal for electricity", "APTEL"),
    ("aptel", "APTEL"),
    ("customs, excise and service tax appellate tribunal", "CESTAT"),
    ("cestat", "CESTAT"),
    ("national green tribunal", "NGT"),
    ("ngt", "NGT"),
    ("central administrative tribunal", "CAT"),
    ("competition commission of india", "CCI"),
    ("national consumer disputes redressal commission", "NCDRC"),
    ("ncdrc", "NCDRC"),
)

_AIR_FORUM_MAP: dict[str, tuple[str, str]] = {
    "sc": ("SC", "INSC"),
    "del": ("Del", "DHC"),
    "delhi": ("Del", "DHC"),
    "bom": ("Bom", "BHC"),
    "bombay": ("Bom", "BHC"),
    "mad": ("Mad", "MHC"),
    "madras": ("Mad", "MHC"),
    "cal": ("Cal", "CHC"),
    "calcutta": ("Cal", "CHC"),
    "kar": ("Kar", "KHC"),
    "kant": ("Kar", "KHC"),
    "karnataka": ("Kar", "KHC"),
    "all": ("All", "AHC"),
    "allahabad": ("All", "AHC"),
    "ker": ("Ker", "KERHC"),
    "kerala": ("Ker", "KERHC"),
    "guj": ("Guj", "GUJHC"),
    "gujarat": ("Guj", "GUJHC"),
    "p&h": ("P&H", "PHHC"),
    "ph": ("P&H", "PHHC"),
    "raj": ("Raj", "RJHC"),
    "mp": ("MP", "MPHC"),
    "pat": ("Pat", "PAT"),
    "ori": ("Ori", "ORHC"),
    "gau": ("Gau", "GAUHC"),
    "ap": ("AP", "APHC"),
    "tel": ("Tel", "TSHC"),
    "ts": ("Tel", "TSHC"),
}

_SCC_ONLINE_FORUM_MAP: dict[str, tuple[str, str]] = {
    "sc": ("SC", "INSC"),
    "del": ("Del", "DHC"),
    "bom": ("Bom", "BHC"),
    "mad": ("Mad", "MHC"),
    "cal": ("Cal", "CHC"),
    "kar": ("Kar", "KHC"),
    "kant": ("Kar", "KHC"),
    "all": ("All", "AHC"),
    "ker": ("Ker", "KERHC"),
    "guj": ("Guj", "GUJHC"),
    "p&h": ("P&H", "PHHC"),
    "raj": ("Raj", "RJHC"),
    "tel": ("Tel", "TSHC"),
    "ap": ("AP", "APHC"),
    "nclat": ("NCLAT", "NCLAT"),
    "nclt": ("NCLT", "NCLT"),
    "itat": ("ITAT", "ITAT"),
    "sat": ("SAT", "SAT"),
    "aptel": ("APTEL", "APTEL"),
    "cestat": ("CESTAT", "CESTAT"),
    "ngt": ("NGT", "NGT"),
    "cat": ("CAT", "CAT"),
    "cci": ("CCI", "CCI"),
    "ncdrc": ("NCDRC", "NCDRC"),
}

# Linear-time bounded regex patterns (zero adjacent optional quantifiers, zero nested wildcards).
_INSC_RE = re.compile(r"\b((?:19|20)\d{2})\s{1,4}INSC\s{1,4}(\d{1,5})\b", re.IGNORECASE)
_HC_NEUTRAL_RE = re.compile(
    r"\b((?:19|20)\d{2}):([A-Z]{2,8}(?:-[A-Z]{1,6})?):(\d{1,6})\b",
    re.IGNORECASE,
)
_SCC_PAREN_RE = re.compile(
    r"\(((?:19|20)\d{2})\)\s{1,4}(\d{1,3})\s{1,4}S\.?C\.?C\.?\s{1,4}(\d{1,5})\b",
    re.IGNORECASE,
)
_SCC_YEAR_FIRST_RE = re.compile(
    r"\b((?:19|20)\d{2})\s{1,4}\((\d{1,3})\)\s{1,4}S\.?C\.?C\.?\s{1,4}(\d{1,5})\b",
    re.IGNORECASE,
)
_SCC_SUPP_RE = re.compile(
    r"\(((?:19|20)\d{2})\)\s{1,4}Supp\s{1,4}(?:\((\d{1,2})\)\s{1,4})?S\.?C\.?C\.?\s{1,4}(\d{1,5})\b",
    re.IGNORECASE,
)
_SCC_ONLINE_RE = re.compile(
    r"\b((?:19|20)\d{2})\s{1,4}SCC\s{1,4}OnLine\s{1,4}([A-Za-z&]{2,10})\s{1,4}(\d{1,6})\b",
    re.IGNORECASE,
)
_AIR_RE = re.compile(
    r"\bAIR\s{1,4}((?:19|20)\d{2})\s{1,4}([A-Za-z&]{2,10})\s{1,4}(\d{1,5})\b",
    re.IGNORECASE,
)
_SCR_RE = re.compile(
    r"[\(\[]((?:19|20)\d{2})[\)\]]\s{1,4}(\d{1,3})\s{1,4}S\.?C\.?R\.?\s{1,4}(\d{1,5})\b",
    re.IGNORECASE,
)
_SCALE_PAREN_VOL_RE = re.compile(
    r"\b((?:19|20)\d{2})\s{1,4}\((\d{1,3})\)\s{1,4}SCALE\s{1,4}(\d{1,5})\b",
    re.IGNORECASE,
)
_SCALE_PAREN_YEAR_RE = re.compile(
    r"\(((?:19|20)\d{2})\)\s{1,4}(\d{1,3})\s{1,4}SCALE\s{1,4}(\d{1,5})\b",
    re.IGNORECASE,
)
_DLT_VOL_FIRST_RE = re.compile(
    r"\b(\d{1,4})\s{1,4}\(((?:19|20)\d{2})\)\s{1,4}D\.?L\.?T\.?\s{1,4}(\d{1,5})\b",
    re.IGNORECASE,
)
_DLT_YEAR_PAREN_RE = re.compile(
    r"\(((?:19|20)\d{2})\)\s{1,4}(\d{1,4})\s{1,4}D\.?L\.?T\.?\s{1,4}(\d{1,5})\b",
    re.IGNORECASE,
)
_DLT_VOL_PAREN_RE = re.compile(
    r"\b((?:19|20)\d{2})\s{1,4}\((\d{1,4})\)\s{1,4}D\.?L\.?T\.?\s{1,4}(\d{1,5})\b",
    re.IGNORECASE,
)
_BOMCR_PAREN_YEAR_RE = re.compile(
    r"\(((?:19|20)\d{2})\)\s{1,4}(\d{1,3})\s{1,4}Bom\.?\s?C\.?R\.?\s{1,4}(\d{1,5})\b",
    re.IGNORECASE,
)
_BOMCR_PAREN_VOL_RE = re.compile(
    r"\b((?:19|20)\d{2})\s{1,4}\((\d{1,3})\)\s{1,4}Bom\.?\s?C\.?R\.?\s{1,4}(\d{1,5})\b",
    re.IGNORECASE,
)
_MLJ_PAREN_YEAR_RE = re.compile(
    r"\(((?:19|20)\d{2})\)\s{1,4}(\d{1,3})\s{1,4}M\.?L\.?J\.?\s{1,4}(\d{1,5})\b",
    re.IGNORECASE,
)
_MLJ_PAREN_VOL_RE = re.compile(
    r"\b((?:19|20)\d{2})\s{1,4}\((\d{1,3})\)\s{1,4}M\.?L\.?J\.?\s{1,4}(\d{1,5})\b",
    re.IGNORECASE,
)
_CWN_PAREN_YEAR_RE = re.compile(
    r"\(((?:19|20)\d{2})\)\s{1,4}(\d{1,4})\s{1,4}C\.?W\.?N\.?\s{1,4}(\d{1,5})\b",
    re.IGNORECASE,
)
_CWN_VOL_FIRST_RE = re.compile(
    r"\b(\d{1,4})\s{1,4}\(((?:19|20)\d{2})\)\s{1,4}C\.?W\.?N\.?\s{1,4}(\d{1,5})\b",
    re.IGNORECASE,
)
_ITR_RE = re.compile(
    r"[\(\[]((?:19|20)\d{2})[\)\]]\s{1,4}(\d{1,4})\s{1,4}I\.?T\.?R\.?\s{1,4}(\d{1,5})\b",
    re.IGNORECASE,
)
_COMPCAS_RE = re.compile(
    r"[\(\[]((?:19|20)\d{2})[\)\]]\s{1,4}(\d{1,4})\s{1,4}Comp\.?\s?Cas\.?\s{1,4}(\d{1,5})\b",
    re.IGNORECASE,
)
_STC_RE = re.compile(
    r"[\(\[]((?:19|20)\d{2})[\)\]]\s{1,4}(\d{1,4})\s{1,4}S\.?T\.?C\.?\s{1,4}(\d{1,5})\b",
    re.IGNORECASE,
)
_ELT_PAREN_VOL_RE = re.compile(
    r"\b((?:19|20)\d{2})\s{1,4}\((\d{1,4})\)\s{1,4}E\.?L\.?T\.?\s{1,4}(\d{1,5})\b",
    re.IGNORECASE,
)
_ELT_PAREN_YEAR_RE = re.compile(
    r"\(((?:19|20)\d{2})\)\s{1,4}(\d{1,4})\s{1,4}E\.?L\.?T\.?\s{1,4}(\d{1,5})\b",
    re.IGNORECASE,
)
_IBCLAW_RE = re.compile(
    r"\(((?:19|20)\d{2})\)\s{1,4}ibclaw\.in\s{1,4}(\d{1,5})\s{1,4}([A-Za-z]{2,10})\b",
    re.IGNORECASE,
)
_IBC_VOL_RE = re.compile(
    r"[\(\[]((?:19|20)\d{2})[\)\]]\s{1,4}(\d{1,4})\s{1,4}IBC\s{1,4}(\d{1,5})\b",
    re.IGNORECASE,
)
_NCLAT_NEUTRAL_RE = re.compile(
    r"\b((?:19|20)\d{2})\s{1,4}NCLAT\s{1,4}(\d{1,5})\b",
    re.IGNORECASE,
)

# Docket number patterns for (court_code, normalized_case_number, decision_year)
_DOCKET_PATTERNS: tuple[tuple[str, re.Pattern[str]], ...] = (
    (
        "CA",
        re.compile(
            r"\bCivil\s{1,3}Appeal\s{1,3}No\.?\s{1,3}(\d{1,6})\s{1,3}(?:of|/)\s{0,2}((?:19|20)\d{2})\b",
            re.IGNORECASE,
        ),
    ),
    (
        "CRLA",
        re.compile(
            r"\bCriminal\s{1,3}Appeal\s{1,3}No\.?\s{1,3}(\d{1,6})\s{1,3}(?:of|/)\s{0,2}((?:19|20)\d{2})\b",
            re.IGNORECASE,
        ),
    ),
    (
        "SLP-C",
        re.compile(
            r"\bSLP\s{0,2}\(C\)\s{1,3}No\.?\s{1,3}(\d{1,6})\s{1,3}(?:of|/)\s{0,2}((?:19|20)\d{2})\b",
            re.IGNORECASE,
        ),
    ),
    (
        "WP-C",
        re.compile(
            r"\bW\.?P\.?\s{0,2}\(C\)\s{1,3}(?:No\.?\s{1,3})?(\d{1,6})\s{0,2}(?:of|/)\s{0,2}((?:19|20)\d{2})\b",
            re.IGNORECASE,
        ),
    ),
    (
        "CP-IB",
        re.compile(
            r"\bC\.?P\.?\s{0,2}\(IB\)\s{1,3}(?:No\.?\s{1,3})?(\d{1,6})(?:/[A-Za-z]{2,8})?/(?:((?:19|20)\d{2}))\b",
            re.IGNORECASE,
        ),
    ),
    (
        "COMP-APP-AT-INS",
        re.compile(
            r"\bCompany\s{1,3}Appeal\s{1,3}\(AT\)\s{1,3}\(Ins(?:olvency)?\)\s{1,3}No\.?\s{1,3}(\d{1,6})\s{1,3}(?:of|/)\s{0,2}((?:19|20)\d{2})\b",
            re.IGNORECASE,
        ),
    ),
    (
        "ITA",
        re.compile(
            r"\bI\.?T\.?A\.?\s{1,3}No\.?\s{1,3}(\d{1,6})(?:/[A-Za-z]{2,8})?/(?:((?:19|20)\d{2}))\b",
            re.IGNORECASE,
        ),
    ),
    (
        "OMP-I-COMM",
        re.compile(
            r"\bO\.?M\.?P\.?\s{0,2}\(I\)\s{0,2}\(COMM\.?\)\s{1,3}(?:No\.?\s{1,3})?(\d{1,6})\s{0,2}(?:of|/)\s{0,2}((?:19|20)\d{2})\b",
            re.IGNORECASE,
        ),
    ),
)

_BODY_BOUNDARY_HEADINGS: frozenset[str] = frozenset(
    {
        "JUDGMENT",
        "J U D G M E N T",
        "JUDGEMENT",
        "ORDER",
        "O R D E R",
        "ORAL JUDGMENT",
        "ORAL ORDER",
        "COMMON JUDGMENT",
        "COMMON ORDER",
        "CAV JUDGMENT",
        "FINAL ORDER",
    }
)

_NUMBERED_PARA_LINE_RE = re.compile(
    r"^(?:\[(\d{1,4})\]|(\d{1,4})\.|Para(?:graph)?\s{1,3}(\d{1,4})\b|\((\d{1,4})\))\s{1,4}\S",
    re.IGNORECASE,
)
_SECTION_MENTION_RE = re.compile(
    r"\b(Section\s{1,3}\d{1,4}[A-Z]?|Article\s{1,3}\d{1,4}[A-Z]?)\b",
    re.IGNORECASE,
)


@dataclass(frozen=True)
class ParsedCitationAlias:
    alias_kind: str
    reporter_code: str
    citation_display: str
    normalized_alias: str
    court_code: str | None
    decision_year: int | None
    is_primary: bool = False
    confidence: int = 100
    source: str = "header_extractor"


@dataclass(frozen=True)
class CitationResolutionResult:
    query: str
    normalized_query: str | None
    matched_via: str
    authority_document_id: str
    title: str
    court_name: str
    neutral_citation: str | None
    case_reference: str | None
    decision_year: int | None
    aliases: list[ParsedCitationAlias]


def infer_court_code(court_name: str | None) -> str | None:
    if not court_name:
        return None
    lowered = court_name.strip().lower()
    for needle, code in _COURT_NAME_TO_CODE:
        if needle in lowered:
            return code
    return None


def _extract_caption_header_only(document_text: str | None) -> str:
    """Return strictly the judgment header slice before body paragraphs or JUDGMENT/ORDER."""
    if not document_text:
        return ""
    window = document_text[:HEADER_SCAN_MAX_CHARS]
    kept_lines: list[str] = []
    saw_caption_content = False
    for idx, raw_line in enumerate(window.splitlines()):
        stripped = raw_line.strip()
        upper_clean = " ".join(stripped.upper().rstrip(":.-").split())
        if upper_clean in _BODY_BOUNDARY_HEADINGS:
            break
        if any(
            upper_clean.startswith(prefix)
            for prefix in ("JUDGMENT ", "ORDER :", "JUDGMENT:", "ORAL ORDER ", "ORAL JUDGMENT ")
        ):
            break
        # Once past initial lines, stop at numbered paragraph 1 / [1]
        if saw_caption_content and idx >= 1:
            para_match = _NUMBERED_PARA_LINE_RE.match(stripped)
            if para_match:
                num_str = next((g for g in para_match.groups() if g is not None), None)
                if num_str == "1":
                    break
        if stripped:
            saw_caption_content = True
        kept_lines.append(raw_line)
    return "\n".join(kept_lines)


def _scan_reporter_aliases(
    segment: str,
    *,
    source: str,
    default_court_code: str | None = None,
) -> list[ParsedCitationAlias]:
    if not segment or not segment.strip():
        return []
    found: list[ParsedCitationAlias] = []
    seen: set[str] = set()

    def _add(item: ParsedCitationAlias) -> None:
        if item.normalized_alias not in seen:
            seen.add(item.normalized_alias)
            found.append(item)

    for m in _INSC_RE.finditer(segment):
        yr, num = int(m.group(1)), int(m.group(2))
        _add(
            ParsedCitationAlias(
                alias_kind="neutral_citation",
                reporter_code="INSC",
                citation_display=f"{yr} INSC {num}",
                normalized_alias=f"insc:{yr}:{num}",
                court_code="INSC",
                decision_year=yr,
                is_primary=True,
                source=source,
            )
        )

    for m in _HC_NEUTRAL_RE.finditer(segment):
        yr, hc_code, num = int(m.group(1)), m.group(2).upper(), int(m.group(3))
        _add(
            ParsedCitationAlias(
                alias_kind="neutral_citation",
                reporter_code="HC_NEUTRAL",
                citation_display=f"{yr}:{hc_code}:{num}",
                normalized_alias=f"hc_neutral:{yr}:{hc_code.lower()}:{num}",
                court_code=hc_code,
                decision_year=yr,
                is_primary=True,
                source=source,
            )
        )

    for pat in (_SCC_PAREN_RE, _SCC_YEAR_FIRST_RE):
        for m in pat.finditer(segment):
            yr, vol, page = int(m.group(1)), int(m.group(2)), int(m.group(3))
            _add(
                ParsedCitationAlias(
                    alias_kind="reporter_citation",
                    reporter_code="SCC",
                    citation_display=f"({yr}) {vol} SCC {page}",
                    normalized_alias=f"scc:{yr}:{vol}:{page}",
                    court_code="INSC",
                    decision_year=yr,
                    source=source,
                )
            )

    for m in _SCC_SUPP_RE.finditer(segment):
        yr = int(m.group(1))
        supp_vol = int(m.group(2)) if m.group(2) else 1
        page = int(m.group(3))
        _add(
            ParsedCitationAlias(
                alias_kind="reporter_citation",
                reporter_code="SCC",
                citation_display=f"({yr}) Supp ({supp_vol}) SCC {page}",
                normalized_alias=f"scc:{yr}:supp-{supp_vol}:{page}",
                court_code="INSC",
                decision_year=yr,
                source=source,
            )
        )

    for m in _SCC_ONLINE_RE.finditer(segment):
        yr = int(m.group(1))
        raw_forum = m.group(2).lower()
        mapped = _SCC_ONLINE_FORUM_MAP.get(raw_forum)
        if not mapped:
            continue
        forum_disp, court_code = mapped
        num = int(m.group(3))
        _add(
            ParsedCitationAlias(
                alias_kind="reporter_citation",
                reporter_code="SCC_ONLINE",
                citation_display=f"{yr} SCC OnLine {forum_disp} {num}",
                normalized_alias=f"scc_online:{yr}:{forum_disp.lower()}:{num}",
                court_code=court_code,
                decision_year=yr,
                source=source,
            )
        )

    for m in _AIR_RE.finditer(segment):
        yr = int(m.group(1))
        raw_forum = m.group(2).lower()
        mapped = _AIR_FORUM_MAP.get(raw_forum)
        if not mapped:
            continue
        forum_disp, court_code = mapped
        page = int(m.group(3))
        _add(
            ParsedCitationAlias(
                alias_kind="reporter_citation",
                reporter_code="AIR",
                citation_display=f"AIR {yr} {forum_disp} {page}",
                normalized_alias=f"air:{yr}:{forum_disp.lower()}:{page}",
                court_code=court_code,
                decision_year=yr,
                source=source,
            )
        )

    for m in _SCR_RE.finditer(segment):
        yr, vol, page = int(m.group(1)), int(m.group(2)), int(m.group(3))
        _add(
            ParsedCitationAlias(
                alias_kind="reporter_citation",
                reporter_code="SCR",
                citation_display=f"({yr}) {vol} SCR {page}",
                normalized_alias=f"scr:{yr}:{vol}:{page}",
                court_code="INSC",
                decision_year=yr,
                source=source,
            )
        )

    for pat in (_SCALE_PAREN_VOL_RE, _SCALE_PAREN_YEAR_RE):
        for m in pat.finditer(segment):
            yr, vol, page = int(m.group(1)), int(m.group(2)), int(m.group(3))
            _add(
                ParsedCitationAlias(
                    alias_kind="reporter_citation",
                    reporter_code="SCALE",
                    citation_display=f"{yr} ({vol}) SCALE {page}",
                    normalized_alias=f"scale:{yr}:{vol}:{page}",
                    court_code="INSC",
                    decision_year=yr,
                    source=source,
                )
            )

    for m in _DLT_VOL_FIRST_RE.finditer(segment):
        vol, yr, page = int(m.group(1)), int(m.group(2)), int(m.group(3))
        _add(
            ParsedCitationAlias(
                alias_kind="reporter_citation",
                reporter_code="DLT",
                citation_display=f"({yr}) {vol} DLT {page}",
                normalized_alias=f"dlt:{yr}:{vol}:{page}",
                court_code="DHC",
                decision_year=yr,
                source=source,
            )
        )

    for pat in (_DLT_YEAR_PAREN_RE, _DLT_VOL_PAREN_RE):
        for m in pat.finditer(segment):
            yr, vol, page = int(m.group(1)), int(m.group(2)), int(m.group(3))
            _add(
                ParsedCitationAlias(
                    alias_kind="reporter_citation",
                    reporter_code="DLT",
                    citation_display=f"({yr}) {vol} DLT {page}",
                    normalized_alias=f"dlt:{yr}:{vol}:{page}",
                    court_code="DHC",
                    decision_year=yr,
                    source=source,
                )
            )

    for pat in (_BOMCR_PAREN_YEAR_RE, _BOMCR_PAREN_VOL_RE):
        for m in pat.finditer(segment):
            yr, vol, page = int(m.group(1)), int(m.group(2)), int(m.group(3))
            _add(
                ParsedCitationAlias(
                    alias_kind="reporter_citation",
                    reporter_code="BOMCR",
                    citation_display=f"({yr}) {vol} Bom CR {page}",
                    normalized_alias=f"bomcr:{yr}:{vol}:{page}",
                    court_code="BHC",
                    decision_year=yr,
                    source=source,
                )
            )

    for pat in (_MLJ_PAREN_YEAR_RE, _MLJ_PAREN_VOL_RE):
        for m in pat.finditer(segment):
            yr, vol, page = int(m.group(1)), int(m.group(2)), int(m.group(3))
            _add(
                ParsedCitationAlias(
                    alias_kind="reporter_citation",
                    reporter_code="MLJ",
                    citation_display=f"({yr}) {vol} MLJ {page}",
                    normalized_alias=f"mlj:{yr}:{vol}:{page}",
                    court_code="MHC",
                    decision_year=yr,
                    source=source,
                )
            )

    for m in _CWN_PAREN_YEAR_RE.finditer(segment):
        yr, vol, page = int(m.group(1)), int(m.group(2)), int(m.group(3))
        _add(
            ParsedCitationAlias(
                alias_kind="reporter_citation",
                reporter_code="CWN",
                citation_display=f"({yr}) {vol} CWN {page}",
                normalized_alias=f"cwn:{yr}:{vol}:{page}",
                court_code="CHC",
                decision_year=yr,
                source=source,
            )
        )

    for m in _CWN_VOL_FIRST_RE.finditer(segment):
        vol, yr, page = int(m.group(1)), int(m.group(2)), int(m.group(3))
        _add(
            ParsedCitationAlias(
                alias_kind="reporter_citation",
                reporter_code="CWN",
                citation_display=f"({yr}) {vol} CWN {page}",
                normalized_alias=f"cwn:{yr}:{vol}:{page}",
                court_code="CHC",
                decision_year=yr,
                source=source,
            )
        )

    for m in _ITR_RE.finditer(segment):
        yr, vol, page = int(m.group(1)), int(m.group(2)), int(m.group(3))
        _add(
            ParsedCitationAlias(
                alias_kind="reporter_citation",
                reporter_code="ITR",
                citation_display=f"[{yr}] {vol} ITR {page}",
                normalized_alias=f"itr:{yr}:{vol}:{page}",
                court_code=default_court_code,
                decision_year=yr,
                source=source,
            )
        )

    for m in _COMPCAS_RE.finditer(segment):
        yr, vol, page = int(m.group(1)), int(m.group(2)), int(m.group(3))
        _add(
            ParsedCitationAlias(
                alias_kind="reporter_citation",
                reporter_code="COMPCAS",
                citation_display=f"[{yr}] {vol} Comp Cas {page}",
                normalized_alias=f"compcas:{yr}:{vol}:{page}",
                court_code=default_court_code,
                decision_year=yr,
                source=source,
            )
        )

    for m in _STC_RE.finditer(segment):
        yr, vol, page = int(m.group(1)), int(m.group(2)), int(m.group(3))
        _add(
            ParsedCitationAlias(
                alias_kind="reporter_citation",
                reporter_code="STC",
                citation_display=f"[{yr}] {vol} STC {page}",
                normalized_alias=f"stc:{yr}:{vol}:{page}",
                court_code=default_court_code,
                decision_year=yr,
                source=source,
            )
        )

    for pat in (_ELT_PAREN_VOL_RE, _ELT_PAREN_YEAR_RE):
        for m in pat.finditer(segment):
            yr, vol, page = int(m.group(1)), int(m.group(2)), int(m.group(3))
            _add(
                ParsedCitationAlias(
                    alias_kind="reporter_citation",
                    reporter_code="ELT",
                    citation_display=f"{yr} ({vol}) ELT {page}",
                    normalized_alias=f"elt:{yr}:{vol}:{page}",
                    court_code=default_court_code or "CESTAT",
                    decision_year=yr,
                    source=source,
                )
            )

    for m in _IBCLAW_RE.finditer(segment):
        yr, num, forum = int(m.group(1)), int(m.group(2)), m.group(3).upper()
        _add(
            ParsedCitationAlias(
                alias_kind="reporter_citation",
                reporter_code="IBC",
                citation_display=f"({yr}) ibclaw.in {num} {forum}",
                normalized_alias=f"ibc:{yr}:{forum.lower()}:{num}",
                court_code="INSC" if forum == "SC" else forum,
                decision_year=yr,
                source=source,
            )
        )

    for m in _IBC_VOL_RE.finditer(segment):
        yr, vol, page = int(m.group(1)), int(m.group(2)), int(m.group(3))
        _add(
            ParsedCitationAlias(
                alias_kind="reporter_citation",
                reporter_code="IBC",
                citation_display=f"[{yr}] {vol} IBC {page}",
                normalized_alias=f"ibc:{yr}:{vol}:{page}",
                court_code=default_court_code or "NCLAT",
                decision_year=yr,
                source=source,
            )
        )

    for m in _NCLAT_NEUTRAL_RE.finditer(segment):
        yr, num = int(m.group(1)), int(m.group(2))
        _add(
            ParsedCitationAlias(
                alias_kind="neutral_citation",
                reporter_code="NCLAT",
                citation_display=f"{yr} NCLAT {num}",
                normalized_alias=f"nclat:{yr}:{num}",
                court_code="NCLAT",
                decision_year=yr,
                source=source,
            )
        )

    court_code_for_docket = default_court_code or "INDIA"
    for docket_prefix, pat in _DOCKET_PATTERNS:
        for m in pat.finditer(segment):
            num, yr = int(m.group(1)), int(m.group(2))
            norm_case = f"{docket_prefix.lower()}-{num}-{yr}"
            if docket_prefix == "CP-IB":
                effective_court = default_court_code or "NCLT"
            elif docket_prefix == "COMP-APP-AT-INS":
                effective_court = default_court_code or "NCLAT"
            elif docket_prefix == "ITA":
                effective_court = default_court_code or "ITAT"
            else:
                effective_court = court_code_for_docket
            _add(
                ParsedCitationAlias(
                    alias_kind="docket_tuple",
                    reporter_code="DOCKET",
                    citation_display=f"{effective_court} {docket_prefix} {num}/{yr}",
                    normalized_alias=f"docket:{effective_court.lower()}:{norm_case}:{yr}",
                    court_code=effective_court,
                    decision_year=yr,
                    confidence=95,
                    source=source,
                )
            )

    return found


def normalize_citation_alias_key(
    citation_text: str,
    *,
    default_court_code: str | None = None,
) -> str | None:
    """Return canonical ``normalized_alias`` for a single citation string if parseable."""
    parsed = _scan_reporter_aliases(
        citation_text,
        source="query",
        default_court_code=default_court_code,
    )
    if parsed:
        return parsed[0].normalized_alias
    cleaned = " ".join(citation_text.strip().lower().split())
    return cleaned or None


def extract_header_parallel_aliases(doc: AuthorityDocument) -> list[ParsedCitationAlias]:
    """Extract a judgment's OWN parallel citations strictly from metadata + header caption.

    Scans ONLY:
    - ``doc.neutral_citation``
    - ``doc.case_reference``
    - ``doc.case_number``
    - First ~1,200 chars of ``doc.document_text`` truncated strictly BEFORE ``JUDGMENT`` /
      ``ORDER`` / numbered body paragraph 1, so cited precedents in the judgment body are
      never misassigned as the judgment's own alias.
    """
    court_code = infer_court_code(doc.court_name)
    decision_year = doc.decision_date.year if doc.decision_date is not None else None

    by_norm: dict[str, ParsedCitationAlias] = {}

    for field_val, source_tag, mark_primary in (
        (doc.neutral_citation, "metadata_neutral_citation", True),
        (doc.case_reference, "metadata_case_reference", False),
        (doc.case_number, "metadata_case_number", False),
    ):
        if not field_val:
            continue
        items = _scan_reporter_aliases(
            field_val,
            source=source_tag,
            default_court_code=court_code,
        )
        for item in items:
            effective = (
                ParsedCitationAlias(
                    alias_kind=item.alias_kind,
                    reporter_code=item.reporter_code,
                    citation_display=item.citation_display,
                    normalized_alias=item.normalized_alias,
                    court_code=item.court_code or court_code,
                    decision_year=item.decision_year or decision_year,
                    is_primary=mark_primary or item.is_primary,
                    confidence=100,
                    source=source_tag,
                )
                if (mark_primary or item.decision_year is None or item.court_code is None)
                else item
            )
            by_norm.setdefault(effective.normalized_alias, effective)

    # Fallback docket tuple when doc.case_number is present in non-standard format
    if doc.case_number and court_code and decision_year:
        alnum_tokens = re.findall(r"[a-z0-9]+", doc.case_number.lower())
        if alnum_tokens:
            slug = "-".join(alnum_tokens)[:80]
            norm_docket = f"docket:{court_code.lower()}:{slug}:{decision_year}"
            if not any(a.alias_kind == "docket_tuple" for a in by_norm.values()):
                by_norm[norm_docket] = ParsedCitationAlias(
                    alias_kind="docket_tuple",
                    reporter_code="DOCKET",
                    citation_display=f"{court_code} {doc.case_number.strip()}",
                    normalized_alias=norm_docket,
                    court_code=court_code,
                    decision_year=decision_year,
                    is_primary=False,
                    confidence=90,
                    source="metadata_case_number",
                )

    header_slice = _extract_caption_header_only(doc.document_text)
    for item in _scan_reporter_aliases(
        header_slice,
        source="header_extractor",
        default_court_code=court_code,
    ):
        enriched = ParsedCitationAlias(
            alias_kind=item.alias_kind,
            reporter_code=item.reporter_code,
            citation_display=item.citation_display,
            normalized_alias=item.normalized_alias,
            court_code=item.court_code or court_code,
            decision_year=item.decision_year or decision_year,
            is_primary=item.is_primary and not any(v.is_primary for v in by_norm.values()),
            confidence=item.confidence,
            source="header_extractor",
        )
        by_norm.setdefault(enriched.normalized_alias, enriched)

    aliases = list(by_norm.values())
    if aliases and not any(a.is_primary for a in aliases):
        first = aliases[0]
        aliases[0] = ParsedCitationAlias(
            alias_kind=first.alias_kind,
            reporter_code=first.reporter_code,
            citation_display=first.citation_display,
            normalized_alias=first.normalized_alias,
            court_code=first.court_code,
            decision_year=first.decision_year,
            is_primary=True,
            confidence=first.confidence,
            source=first.source,
        )
    return aliases


def sync_authority_citation_aliases(
    session: Session,
    doc: AuthorityDocument,
) -> list[AuthorityCitationAlias]:
    """Idempotently upsert ``AuthorityCitationAlias`` rows for ``doc``."""
    parsed_aliases = extract_header_parallel_aliases(doc)
    existing_rows = list(
        session.scalars(
            select(AuthorityCitationAlias).where(
                AuthorityCitationAlias.authority_document_id == doc.id
            )
        )
    )
    by_norm = {row.normalized_alias: row for row in existing_rows}
    persisted: list[AuthorityCitationAlias] = []

    for parsed in parsed_aliases:
        row = by_norm.get(parsed.normalized_alias)
        if row is None:
            row = AuthorityCitationAlias(
                authority_document_id=doc.id,
                alias_kind=parsed.alias_kind,
                reporter_code=parsed.reporter_code,
                citation_display=parsed.citation_display,
                normalized_alias=parsed.normalized_alias,
                court_code=parsed.court_code,
                decision_year=parsed.decision_year,
                is_primary=parsed.is_primary,
                confidence=parsed.confidence,
                source=parsed.source,
            )
            session.add(row)
            by_norm[parsed.normalized_alias] = row
        else:
            row.alias_kind = parsed.alias_kind
            row.reporter_code = parsed.reporter_code
            row.citation_display = parsed.citation_display
            row.court_code = parsed.court_code or row.court_code
            row.decision_year = parsed.decision_year or row.decision_year
            row.is_primary = bool(parsed.is_primary or row.is_primary)
            row.confidence = max(int(row.confidence or 0), parsed.confidence)
        persisted.append(row)

    session.flush()
    return persisted


def resolve_citation_across_aliases(
    session: Session,
    citation_query: str,
) -> CitationResolutionResult | None:
    """Resolve any parallel reporter, neutral citation, or docket variant to canonical doc."""
    raw = (citation_query or "").strip()
    if not raw:
        return None

    parsed_candidates = _scan_reporter_aliases(raw, source="query")
    norm_candidates: list[str] = [c.normalized_alias for c in parsed_candidates]
    compact_lower = " ".join(raw.lower().split())
    if compact_lower not in norm_candidates:
        norm_candidates.append(compact_lower)

    matched_doc: AuthorityDocument | None = None
    matched_via = "alias_index"

    alias_row = session.scalar(
        select(AuthorityCitationAlias)
        .where(
            or_(
                AuthorityCitationAlias.normalized_alias.in_(norm_candidates),
                func.lower(AuthorityCitationAlias.citation_display) == raw.lower(),
            )
        )
        .order_by(
            AuthorityCitationAlias.is_primary.desc(),
            AuthorityCitationAlias.confidence.desc(),
        )
        .limit(1)
    )
    if alias_row is not None:
        matched_doc = session.get(AuthorityDocument, alias_row.authority_document_id)

    if matched_doc is None:
        display_variants = {raw.lower()}
        for cand in parsed_candidates:
            display_variants.add(cand.citation_display.lower())
        matched_doc = session.scalar(
            select(AuthorityDocument)
            .where(
                or_(
                    func.lower(AuthorityDocument.neutral_citation).in_(display_variants),
                    func.lower(AuthorityDocument.case_reference).in_(display_variants),
                    func.lower(AuthorityDocument.case_number).in_(display_variants),
                )
            )
            .limit(1)
        )
        if matched_doc is not None:
            matched_via = "authority_document_direct"

    if matched_doc is None:
        return None

    db_aliases = list(
        session.scalars(
            select(AuthorityCitationAlias)
            .where(AuthorityCitationAlias.authority_document_id == matched_doc.id)
            .order_by(
                AuthorityCitationAlias.is_primary.desc(),
                AuthorityCitationAlias.reporter_code.asc(),
            )
        )
    )
    merged: dict[str, ParsedCitationAlias] = {
        row.normalized_alias: ParsedCitationAlias(
            alias_kind=row.alias_kind,
            reporter_code=row.reporter_code or "OTHER",
            citation_display=row.citation_display,
            normalized_alias=row.normalized_alias,
            court_code=row.court_code,
            decision_year=row.decision_year,
            is_primary=row.is_primary,
            confidence=row.confidence,
            source=row.source,
        )
        for row in db_aliases
    }
    for live_alias in extract_header_parallel_aliases(matched_doc):
        merged.setdefault(live_alias.normalized_alias, live_alias)

    return CitationResolutionResult(
        query=raw,
        normalized_query=norm_candidates[0] if norm_candidates else None,
        matched_via=matched_via,
        authority_document_id=matched_doc.id,
        title=matched_doc.title,
        court_name=matched_doc.court_name,
        neutral_citation=matched_doc.neutral_citation,
        case_reference=matched_doc.case_reference,
        decision_year=(
            matched_doc.decision_date.year if matched_doc.decision_date is not None else None
        ),
        aliases=list(merged.values()),
    )


def _split_numbered_paragraphs(document_text: str) -> list[tuple[str | None, str]]:
    """Split judgment text into ``(paragraph_ref, paragraph_body)`` blocks."""
    if not document_text:
        return []
    blocks: list[tuple[str | None, str]] = []
    current_ref: str | None = None
    current_lines: list[str] = []

    for raw_line in document_text.splitlines():
        stripped = raw_line.strip()
        if not stripped:
            if current_lines:
                blocks.append((current_ref, " ".join(current_lines)))
                current_lines = []
            continue
        m = _NUMBERED_PARA_LINE_RE.match(stripped)
        if m:
            if current_lines:
                blocks.append((current_ref, " ".join(current_lines)))
                current_lines = []
            num_str = next((g for g in m.groups() if g is not None), None)
            current_ref = f"Para {num_str}" if num_str else None
        current_lines.append(stripped)

    if current_lines:
        blocks.append((current_ref, " ".join(current_lines)))
    return blocks


def _classify_statutory_outcome(paragraph_text: str) -> str | None:
    """Classify statutory validity/interpretation outcome in a paragraph."""
    lower = paragraph_text.lower()
    has_statute_mention = bool(_SECTION_MENTION_RE.search(paragraph_text)) or any(
        kw in lower for kw in ("act,", "act ", "provision", "statute", "impugned section", "rule ")
    )
    if not has_statute_mention:
        return None
    if any(
        phrase in lower
        for phrase in (
            "struck down",
            "strike down",
            "declared unconstitutional",
            "held unconstitutional",
            "ultra vires",
            "void and unconstitutional",
        )
    ):
        return "struck_down"
    if any(
        phrase in lower
        for phrase in (
            "read down",
            "reading down",
            "construed narrowly to save",
            "harmoniously read down",
        )
    ):
        return "read_down"
    if any(
        phrase in lower
        for phrase in (
            "constitutionally valid",
            "constitutional validity is upheld",
            "validity is upheld",
            "is upheld",
            "are upheld",
            "intra vires",
            "upheld the validity",
        )
    ):
        return "upheld"
    if any(
        phrase in lower
        for phrase in (
            "interpreted",
            "interpreting",
            "construed",
            "true import of",
            "scope and ambit of",
            "plain reading of",
            "under section",
            "under article",
        )
    ):
        return "interpreted"
    return None


def _distill_proposition_sentence(paragraph_text: str, needle: str) -> str:
    """Extract clean proposition text around a cited precedent within a paragraph."""
    cleaned = " ".join(paragraph_text.split())
    if len(cleaned) <= 420:
        return cleaned
    pos = cleaned.lower().find(needle.lower())
    if pos < 0:
        return cleaned[:417].rstrip() + "..."
    start = max(0, pos - 180)
    end = min(len(cleaned), pos + len(needle) + 220)
    excerpt = cleaned[start:end].strip()
    if start > 0:
        excerpt = "..." + excerpt
    if end < len(cleaned):
        excerpt = excerpt + "..."
    return excerpt


def populate_citation_point_of_law(
    session: Session,
    source_doc: AuthorityDocument,
) -> list[AuthorityCitation]:
    """Populate ``paragraph_ref``, ``proposition_text``, and ``statutory_outcome`` on outgoing
    citations.

    Also cross-links ``cited_authority_document_id`` via ``AuthorityCitationAlias`` when a
    cited parallel reporter was previously unresolved.
    """
    outgoing = list(
        session.scalars(
            select(AuthorityCitation).where(
                AuthorityCitation.source_authority_document_id == source_doc.id
            )
        )
    )
    if not outgoing:
        return []

    paragraphs = _split_numbered_paragraphs(source_doc.document_text or "")

    for idx, cit in enumerate(outgoing, start=1):
        if cit.cited_authority_document_id is None:
            resolved = resolve_citation_across_aliases(session, cit.citation_text)
            if resolved is not None and resolved.authority_document_id != source_doc.id:
                cit.cited_authority_document_id = resolved.authority_document_id

        cit_norm = normalize_citation_alias_key(cit.citation_text)
        matched_para_ref: str | None = None
        matched_para_body: str | None = None

        for para_ref, para_body in paragraphs:
            if cit.citation_text.lower() in para_body.lower():
                matched_para_ref = para_ref
                matched_para_body = para_body
                break
            if cit_norm:
                para_aliases = {
                    item.normalized_alias
                    for item in _scan_reporter_aliases(para_body, source="body_scan")
                }
                if cit_norm in para_aliases:
                    matched_para_ref = para_ref
                    matched_para_body = para_body
                    break

        if matched_para_body is not None:
            cit.paragraph_ref = matched_para_ref or cit.paragraph_ref or f"Para {idx}"
            cit.proposition_text = _distill_proposition_sentence(
                matched_para_body,
                cit.citation_text,
            )
            outcome = _classify_statutory_outcome(matched_para_body)
            if outcome is not None:
                cit.statutory_outcome = outcome
            if cit.statute_section_id is None:
                sec_match = _SECTION_MENTION_RE.search(matched_para_body)
                if sec_match:
                    sec_label = " ".join(sec_match.group(1).split())
                    sec_row = session.scalar(
                        select(StatuteSection)
                        .where(func.lower(StatuteSection.section_number) == sec_label.lower())
                        .limit(1)
                    )
                    if sec_row is not None:
                        cit.statute_section_id = sec_row.id

    session.flush()
    return outgoing


__all__ = [
    "CitationResolutionResult",
    "HEADER_SCAN_MAX_CHARS",
    "ParsedCitationAlias",
    "extract_header_parallel_aliases",
    "infer_court_code",
    "normalize_citation_alias_key",
    "populate_citation_point_of_law",
    "resolve_citation_across_aliases",
    "sync_authority_citation_aliases",
]
