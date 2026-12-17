"""Slice S3 (MOD-TS-017) — tolerant section-string parser + resolver.

Used by:
- ``services/recommendations.py`` / drafting / hearing-pack flows that
  need to know "this matter cites Section 482 CrPC" with a structured
  FK, not a free-text ILIKE.
- The Cloud Run Job ``caseops-resolve-authority-statutes`` that walks
  every ``AuthorityDocument.sections_cited_json`` and writes
  ``authority_statute_references`` rows.

Format Layer-2 emits today (see services/corpus_structured.py): a JSON
list of strings like ``["BNSS Section 483", "CrPC §439", "Article 226"]``.

Parsing strategy:
1. Scan for an Act token. Longest-match wins (BNSS before BNS).
2. Find the section / article number — supports
   ``Section X``, ``Sec. X``, ``S. X``, ``§X``, ``Article X``, ``Art. X``,
   bare ``X`` (only if Act token is unambiguous).
3. Format the lookup key as it appears in the seed
   (``"Section 482"`` or ``"Article 226"``).
4. Return ``(statute_id, section_number_str)`` or ``None`` when we
   cannot reach the high-confidence floor.

Bench-aware drafting hard rules: this resolver's output is structured
evidence, not favorability — same provenance discipline as the
JudgeAlias resolver. Source attribution stays in the
``authority_statute_references.source`` column ('layer2_extract' or
'manual').
"""
from __future__ import annotations

import json
import logging
import re
from collections.abc import Iterable
from dataclasses import dataclass
from datetime import UTC, datetime

from sqlalchemy import select
from sqlalchemy.orm import Session

from caseops_api.db.models import (
    AuthorityDocument,
    AuthorityStatuteReference,
    Statute,
    StatuteSection,
)

logger = logging.getLogger(__name__)


# Map Act-text variants to our statute_id catalog. Order matters —
# longest needles first so 'BNSS' resolves before 'BNS' on
# 'BNSS Section 483'.
#
# 2026-04-27 expansion (BUG-031): added 15 commonly-cited acts so
# Layer-2 sections_cited_json output for these resolves to a known
# statute_id. Before this expansion, citations to NDPS / Companies /
# Income Tax / GST / Arbitration / Contract / etc. all returned
# statute_id=None and were dropped from authority_statute_references,
# starving L-C aggregates in the bench-strategy panel.
#
# 2026-12-15 expansion (BUG-09): recognise full Act names alongside
# abbreviations (e.g. Indian Penal Code / IPC, Code of Criminal Procedure /
# CrPC, Hindu Marriage Act / HMA, IBC, IP Acts, DV Act, SC/ST Act, POCSO,
# Information Technology Act) so Act/Section search parses Act-first and
# Section-first queries identically.
_ACT_PATTERNS: list[tuple[re.Pattern[str], str]] = [
    # Original criminal/evidence codes — full names + abbreviations (longest first).
    (
        re.compile(
            r"\b(?:Bharatiya\s+Nagarik\s+Suraksha\s+Sanhita(?:,?\s*2023)?|BNSS)\b",
            re.IGNORECASE,
        ),
        "bnss-2023",
    ),
    (
        re.compile(
            r"\b(?:Bharatiya\s+Sakshya\s+Adhiniyam(?:,?\s*2023)?|BSA)\b",
            re.IGNORECASE,
        ),
        "bsa-2023",
    ),
    (
        re.compile(
            r"\b(?:Bharatiya\s+Nyaya\s+Sanhita(?:,?\s*2023)?|BNS)\b",
            re.IGNORECASE,
        ),
        "bns-2023",
    ),
    (
        re.compile(
            r"\b(?:Code\s+of\s+Criminal\s+Procedure(?:,?\s*1973)?"
            r"|Criminal\s+Procedure\s+Code(?:,?\s*1973)?"
            r"|Cr\.?\s*P\.?\s*C\.?)\b",
            re.IGNORECASE,
        ),
        "crpc-1973",
    ),
    (
        re.compile(
            r"\b(?:Indian\s+Penal\s+Code(?:,?\s*1860)?|I\.?\s*P\.?\s*C\.?)\b",
            re.IGNORECASE,
        ),
        "ipc-1860",
    ),
    # NDPS — multiple variants (NDPS / N.D.P.S. / "Narcotic Drugs").
    (
        re.compile(
            r"\b(?:N\.?\s*D\.?\s*P\.?\s*S\.?(?:\s*Act)?"
            r"|Narcotic\s+Drugs(?:\s+and\s+Psychotropic\s+Substances)?(?:\s+Act)?(?:,?\s*1985)?)\b",
            re.IGNORECASE,
        ),
        "ndps-1985",
    ),
    # CGST / SGST / IGST — pick CGST as the canonical (sections align
    # across the 3 GST Acts; matter detail typically clarifies).
    (
        re.compile(
            r"\b(?:(?:Central\s+)?Goods\s+and\s+Services\s+Tax\s+Act(?:,?\s*2017)?"
            r"|[CSI]?GST(?:\s+Act)?)\b",
            re.IGNORECASE,
        ),
        "gst-cgst-2017",
    ),
    # Information Technology Act, 2000 (full name so bare "IT Act" continues
    # to obey the Income-tax Act 1961 vs 2025 disambiguation rule below).
    (
        re.compile(
            r"\bInformation\s+Technology\s+Act(?:,?\s*2000)?\b",
            re.IGNORECASE,
        ),
        "information-technology-2000",
    ),
    # Income Tax Act 1961 (IT Act / IT-1961 / Income-tax Act). The Income-tax
    # Act, 2025 is a different Act with its own numbering and is not
    # catalogued yet, so a 2025 reference resolves to nothing, never to 1961.
    (
        re.compile(
            r"\b(?:(?:Income[-\s]?tax\s+Act|I\.?T\.?\s*Act)(?!,?\s*(?:of\s+)?2025)"
            r"|IT(?:-|\s+)?1961)\b",
            re.IGNORECASE,
        ),
        "income-tax-1961",
    ),
    # Companies Act 2013 (Companies Act / Cos Act).
    (
        re.compile(r"\bCompanies\s+Act(?:,?\s*(?:2013|1956))?\b", re.IGNORECASE),
        "companies-2013",
    ),
    # Insolvency and Bankruptcy Code, 2016 (IBC).
    (
        re.compile(
            r"\b(?:Insolvency\s+and\s+Bankruptcy\s+Code(?:,?\s*2016)?|I\.?\s*B\.?\s*C\.?)\b",
            re.IGNORECASE,
        ),
        "ibc-2016",
    ),
    # Arbitration & Conciliation Act 1996.
    (
        re.compile(
            r"\bArbitration(?:\s+(?:and|&)\s+Conciliation)?(?:\s+Act)?(?:,?\s*1996)?\b",
            re.IGNORECASE,
        ),
        "arbitration-1996",
    ),
    # Indian Contract Act 1872.
    (
        re.compile(
            r"\b(?:Indian\s+)?Contract\s+Act(?:,?\s*1872)?\b",
            re.IGNORECASE,
        ),
        "contract-1872",
    ),
    # Specific Relief Act 1963.
    (
        re.compile(
            r"\b(?:Specific\s+Relief\s+Act(?:,?\s*1963)?|S\.?\s*R\.?\s*A\.?)\b",
            re.IGNORECASE,
        ),
        "specific-relief-1963",
    ),
    # Limitation Act 1963.
    (
        re.compile(r"\bLimitation\s+Act(?:,?\s*1963)?\b", re.IGNORECASE),
        "limitation-1963",
    ),
    # Code of Civil Procedure 1908 (CPC) — order before "CPC" alone is
    # less ambiguous than IPC because CPC is the established short form.
    (
        re.compile(
            r"\bC\.?\s*P\.?\s*C\.?\b"
            r"|\b(?:Code\s+of\s+Civil\s+Procedure|Civil\s+Procedure\s+Code)(?:,?\s*1908)?\b",
            re.IGNORECASE,
        ),
        "cpc-1908",
    ),
    # Transfer of Property Act 1882 (TPA).
    (
        re.compile(
            r"\bT\.?\s*P\.?\s*A\.?(?:\s+Act)?\b"
            r"|\bT\.?\s*P\.?\s*Act\b"
            r"|\bTransfer\s+of\s+Property\s+Act(?:,?\s*1882)?\b",
            re.IGNORECASE,
        ),
        "transfer-of-property-1882",
    ),
    # Hindu Marriage Act 1955 (HMA).
    (
        re.compile(
            r"\b(?:Hindu\s+Marriage\s+Act(?:,?\s*1955)?|H\.?\s*M\.?\s*A\.?)\b",
            re.IGNORECASE,
        ),
        "hindu-marriage-1955",
    ),
    # Consumer Protection Act 2019 / 1986.
    (
        re.compile(
            r"\b(?:Consumer\s+Protection\s+Act(?:,?\s*(?:2019|1986))?|COPRA)\b",
            re.IGNORECASE,
        ),
        "consumer-protection-2019",
    ),
    # RTI Act 2005.
    (
        re.compile(
            r"\bR\.?\s*T\.?\s*I\.?\s*Act\b|\bRight\s+to\s+Information\s+Act(?:,?\s*2005)?\b",
            re.IGNORECASE,
        ),
        "rti-2005",
    ),
    # Motor Vehicles Act 1988.
    (
        re.compile(
            r"\bM\.?\s*V\.?\s*Act\b|\bMotor\s+Vehicles\s+Act(?:,?\s*1988)?\b",
            re.IGNORECASE,
        ),
        "motor-vehicles-1988",
    ),
    # Prevention of Corruption Act 1988 (PC Act).
    (
        re.compile(
            r"\bP\.?\s*C\.?\s*Act\b|\bPrevention\s+of\s+Corruption\s+Act(?:,?\s*1988)?\b",
            re.IGNORECASE,
        ),
        "prevention-of-corruption-1988",
    ),
    # Industrial Disputes Act, 1947 (ID Act).
    (
        re.compile(
            r"\b(?:Industrial\s+Disputes\s+Act|I\.?\s*D\.?\s*Act)(?:,?\s*1947)?\b",
            re.IGNORECASE,
        ),
        "industrial-disputes-1947",
    ),
    # IP statutes — Trade Marks, Patents, Copyright.
    (
        re.compile(
            r"\b(?:Trade\s*Marks?\s+Act(?:,?\s*1999)?|T\.?\s*M\.?\s*Act)\b",
            re.IGNORECASE,
        ),
        "trademarks-1999",
    ),
    (
        re.compile(r"\b(?:Indian\s+)?Patents?\s+Act(?:,?\s*1970)?\b", re.IGNORECASE),
        "patents-1970",
    ),
    (
        re.compile(r"\b(?:Indian\s+)?Copyright\s+Act(?:,?\s*1957)?\b", re.IGNORECASE),
        "copyright-1957",
    ),
    # Protection of Women from Domestic Violence Act, 2005.
    (
        re.compile(
            r"\b(?:Protection\s+of\s+Women\s+from\s+Domestic\s+Violence\s+Act(?:,?\s*2005)?"
            r"|Domestic\s+Violence\s+Act(?:,?\s*2005)?"
            r"|P\.?\s*W\.?\s*D\.?\s*V\.?\s*A\.?"
            r"|D\.?\s*V\.?\s*Act)\b",
            re.IGNORECASE,
        ),
        "dv-act-2005",
    ),
    # SC/ST (Prevention of Atrocities) Act, 1989.
    (
        re.compile(
            r"\b(?:Scheduled\s+Castes\s+and\s+(?:the\s+)?Scheduled\s+Tribes"
            r"(?:\s*\(Prevention\s+of\s+Atrocities\))?\s+Act(?:,?\s*1989)?"
            r"|SC\s*/\s*ST(?:\s*\(PoA\))?\s+Act)\b",
            re.IGNORECASE,
        ),
        "sc-st-act-1989",
    ),
    # POCSO Act, 2012.
    (
        re.compile(
            r"\b(?:Protection\s+of\s+Children\s+from\s+Sexual\s+Offences\s+Act(?:,?\s*2012)?"
            r"|P\.?\s*O\.?\s*C\.?\s*S\.?\s*O\.?(?:\s+Act)?)\b",
            re.IGNORECASE,
        ),
        "pocso-2012",
    ),
    # NI Act + Constitution (kept at end — common but no priority over
    # the more specific patterns above).
    (
        re.compile(
            r"\b(?:N\.?\s*I\.?\s*Act|Negotiable\s+Instruments\s+Act(?:,?\s*1881)?)\b",
            re.IGNORECASE,
        ),
        "ni-act-1881",
    ),
    (
        re.compile(
            r"\b(?:Constitution(?:\s+of\s+India)?|Indian\s+Constitution)\b",
            re.IGNORECASE,
        ),
        "constitution-india",
    ),
    # IEA — short-form often confused with court abbreviations; keep
    # at the end after specific-act patterns.
    (
        re.compile(
            r"\b(?:I\.?\s*E\.?\s*A\.?|Indian\s+Evidence\s+Act(?:,?\s*1872)?|Evidence\s+Act)\b",
            re.IGNORECASE,
        ),
        "iea-1872",
    ),
]

# Canonical search aliases per statute_id used by Act/Section retrieval so
# queries written with full names ("Indian Penal Code Section 302") or
# abbreviations ("IPC s. 302") find corpus rows stored under any alias.
STATUTE_SEARCH_ALIASES: dict[str, tuple[str, ...]] = {
    "bnss-2023": ("BNSS", "Bharatiya Nagarik Suraksha Sanhita"),
    "bsa-2023": ("BSA", "Bharatiya Sakshya Adhiniyam"),
    "bns-2023": ("BNS", "Bharatiya Nyaya Sanhita"),
    "crpc-1973": (
        "CrPC",
        "Cr.P.C.",
        "Cr. P.C.",
        "Code of Criminal Procedure",
        "Criminal Procedure Code",
    ),
    "ipc-1860": ("IPC", "I.P.C.", "Indian Penal Code"),
    "constitution-india": ("Constitution of India", "Constitution"),
    "hindu-marriage-1955": ("Hindu Marriage Act", "HMA", "H.M.A."),
    "ni-act-1881": ("Negotiable Instruments Act", "NI Act", "N.I. Act", "N.I.Act"),
    "cpc-1908": (
        "CPC",
        "C.P.C.",
        "Code of Civil Procedure",
        "Civil Procedure Code",
    ),
    "iea-1872": ("Indian Evidence Act", "Evidence Act", "IEA", "I.E.A."),
    "contract-1872": ("Indian Contract Act", "Contract Act"),
    "arbitration-1996": ("Arbitration and Conciliation Act", "Arbitration Act"),
    "consumer-protection-2019": ("Consumer Protection Act", "COPRA"),
    "ibc-2016": ("Insolvency and Bankruptcy Code", "IBC", "I.B.C."),
    "companies-2013": ("Companies Act",),
    "trademarks-1999": ("Trade Marks Act", "Trademark Act", "TM Act"),
    "patents-1970": ("Patents Act",),
    "copyright-1957": ("Copyright Act",),
    "motor-vehicles-1988": ("Motor Vehicles Act", "MV Act", "M.V. Act"),
    "limitation-1963": ("Limitation Act",),
    "specific-relief-1963": ("Specific Relief Act", "SRA"),
    "transfer-of-property-1882": ("Transfer of Property Act", "TP Act", "TPA"),
    "dv-act-2005": (
        "Protection of Women from Domestic Violence Act",
        "Domestic Violence Act",
        "DV Act",
        "PWDVA",
    ),
    "sc-st-act-1989": (
        "Scheduled Castes and Scheduled Tribes",
        "Prevention of Atrocities",
        "SC/ST Act",
    ),
    "ndps-1985": (
        "NDPS",
        "N.D.P.S.",
        "Narcotic Drugs and Psychotropic Substances",
    ),
    "pocso-2012": (
        "POCSO",
        "Protection of Children from Sexual Offences",
    ),
    "information-technology-2000": ("Information Technology Act",),
    "gst-cgst-2017": ("CGST", "GST Act", "Goods and Services Tax Act"),
    "income-tax-1961": ("Income-tax Act", "Income Tax Act", "IT Act"),
    "rti-2005": ("Right to Information Act", "RTI Act"),
    "prevention-of-corruption-1988": ("Prevention of Corruption Act", "PC Act"),
    "industrial-disputes-1947": ("Industrial Disputes Act", "ID Act"),
}

_ACT_PATTERNS_BY_STATUTE_ID: dict[str, tuple[re.Pattern[str], ...]] = {}
for _pat, _sid in _ACT_PATTERNS:
    _ACT_PATTERNS_BY_STATUTE_ID[_sid] = (
        *_ACT_PATTERNS_BY_STATUTE_ID.get(_sid, ()),
        _pat,
    )

# The marker must start a word: "Acts 1955" or "cases 12" is not "s 1955".
_SECTION_RE = re.compile(
    r"\b(?:Sections?|Secs?\.?|u/s\.?|Ss?\.?)\s*([0-9]+[A-Za-z]*(?:\([0-9a-z]+\))?)",
    re.IGNORECASE,
)
# An enactment year ("Hindu Marriage Act, 1955", "Act of 1955") is part of the
# Act's name and never a section number.
_ACT_YEAR_RE = re.compile(
    r"\b(Act|Code|Sanhita|Adhiniyam)\b(?:,\s*|\s+(?:,\s*)?)(?:of\s+)?(?:1[6-9][0-9]{2}|20[0-9]{2})\b",
    re.IGNORECASE,
)
_YEAR_LIKE_RE = re.compile(r"^(?:1[6-9][0-9]{2}|20[0-9]{2})$")
# Rupee amounts in Indian legal prose: "Rs 5 lakh", "Rs. 5,00,000", "INR 2 crore",
# "₹5 lakh". Removed before any section number is read.
_MONEY_RE = re.compile(
    r"(?:₹|\bRs\.?|\bINR)\s*[0-9][0-9,]*(?:\.[0-9]+)?(?:\s*/-)?"
    r"(?:\s*(?:lakhs?|lacs?|crores?|cr\.?|thousand)\b)?"
    # Amounts written without a currency marker: "a cheque of 5 lakh",
    # "2.5 crore", "50,000 rupees", "10,000/-".
    r"|\b[0-9][0-9,]*(?:\.[0-9]+)?\s*(?:lakhs?|lacs?|crores?)\b"
    r"|\b[0-9][0-9,]*(?:\.[0-9]+)?\s*(?:rupees|/-)",
    re.IGNORECASE,
)
_SECTION_SYMBOL_RE = re.compile(r"§\s*([0-9]+[A-Za-z]*(?:\([0-9a-z]+\))?)")
_ARTICLE_RE = re.compile(
    r"\b(?:Articles?|Arts?\.?)\s*([0-9]+[A-Za-z]*)", re.IGNORECASE,
)
_ORDER_RE = re.compile(r"\b(?:Order|O\.)\s*([0-9]+[A-Za-z]*|[IVXLCDM]+)\b", re.IGNORECASE)
_RULE_RE = re.compile(r"\b(?:Rule|R\.)\s*([0-9]+[A-Za-z]*)\b", re.IGNORECASE)
_BARE_NUMBER_RE = re.compile(r"\b([0-9]{1,4}[A-Za-z]?)\b")


@dataclass(frozen=True, slots=True)
class ParsedActSectionQuery:
    """Structured parse of an Act / Section search query (BUG-09)."""

    raw_query: str
    statute_id: str | None
    act_aliases: tuple[str, ...]
    provision_kind: str | None  # "section" | "article" | "order" | "rule" | None
    provision_number: str | None  # base number e.g. "302", "21", "138", "13B"
    canonical_provision: str | None  # e.g. "Section 302", "Article 21"
    dual_era_counterparts: tuple[tuple[str, str], ...] = ()


def act_matches_statute_id(text: str | None, statute_id: str) -> bool:
    """True when ``text`` explicitly names the Act identified by ``statute_id``."""
    if not text or not statute_id:
        return False
    patterns = _ACT_PATTERNS_BY_STATUTE_ID.get(statute_id, ())
    return any(pattern.search(text) is not None for pattern in patterns)


def parse_act_section_query(query: str) -> ParsedActSectionQuery:
    """Parse Act-first, Section-first, Act-only, or Section-only search inputs.

    Examples:
      - ``"Indian Penal Code Section 302"`` -> ``ipc-1860`` + ``Section 302``
      - ``"Constitution of India Article 21"`` -> ``constitution-india`` + ``Article 21``
      - ``"Hindu Marriage Act Section 13"`` -> ``hindu-marriage-1955`` + ``Section 13``
      - ``"Negotiable Instruments Act, 1881"`` -> ``ni-act-1881`` (no section)
      - ``"Section 138"`` -> no Act + ``Section 138``
    """
    raw = " ".join((query or "").split()).strip()
    if not raw:
        return ParsedActSectionQuery(
            raw_query="",
            statute_id=None,
            act_aliases=(),
            provision_kind=None,
            provision_number=None,
            canonical_provision=None,
        )

    cleaned = _MONEY_RE.sub(" ", raw).strip()
    statute_id = _detect_act(cleaned)
    without_year = _ACT_YEAR_RE.sub(r"\1", cleaned)

    provision_kind: str | None = None
    provision_number: str | None = None
    canonical_provision: str | None = None
    raw_section_token: str | None = None

    article_match = _ARTICLE_RE.search(without_year)
    if article_match and statute_id in (None, "constitution-india"):
        statute_id = "constitution-india"
        provision_kind = "article"
        provision_number = article_match.group(1).upper()
        canonical_provision = f"Article {provision_number}"
    else:
        for pattern in (_SECTION_RE, _SECTION_SYMBOL_RE):
            sec_match = pattern.search(without_year)
            if sec_match:
                raw_section_token = sec_match.group(1).strip()
                base_match = _BASE_SECTION_RE.match(raw_section_token)
                provision_kind = "section"
                provision_number = (
                    base_match.group(0).upper()
                    if base_match
                    else raw_section_token.upper()
                )
                canonical_provision = f"Section {provision_number}"
                break

        if provision_number is None:
            order_match = _ORDER_RE.search(without_year)
            if order_match:
                provision_kind = "order"
                provision_number = order_match.group(1).upper()
                canonical_provision = f"Order {provision_number}"
            else:
                rule_match = _RULE_RE.search(without_year)
                if rule_match:
                    provision_kind = "rule"
                    provision_number = rule_match.group(1).upper()
                    canonical_provision = f"Rule {provision_number}"

        if (
            provision_number is None
            and statute_id is not None
            and statute_id != "constitution-india"
        ):
            for bare_match in _BARE_NUMBER_RE.finditer(without_year):
                num = bare_match.group(1)
                if not _YEAR_LIKE_RE.match(num):
                    provision_kind = "section"
                    provision_number = num.upper()
                    raw_section_token = provision_number
                    canonical_provision = f"Section {provision_number}"
                    break

    aliases: list[str] = []
    if statute_id is not None:
        for alias in STATUTE_SEARCH_ALIASES.get(statute_id, ()):
            if alias not in aliases:
                aliases.append(alias)
        token = _act_token(cleaned)
        if token and token not in aliases:
            aliases.append(token)

    counterparts: tuple[tuple[str, str], ...] = ()
    if (
        statute_id is not None
        and provision_kind == "section"
        and (raw_section_token or provision_number)
    ):
        lookup_sec = raw_section_token or provision_number or ""
        expanded = expand_dual_era_statute_references(statute_id, lookup_sec)
        counterparts = tuple(
            pair for pair in expanded[1:] if pair[0] != statute_id
        )

    return ParsedActSectionQuery(
        raw_query=raw,
        statute_id=statute_id,
        act_aliases=tuple(aliases),
        provision_kind=provision_kind,
        provision_number=provision_number,
        canonical_provision=canonical_provision,
        dual_era_counterparts=counterparts,
    )


def _detect_act(text: str) -> str | None:
    """Return the statute_id the text references, or None when
    ambiguous / absent."""
    matches = []
    for pattern, statute_id in _ACT_PATTERNS:
        m = pattern.search(text)
        if m:
            matches.append((m.start(), m.end() - m.start(), statute_id))
    if not matches:
        return None
    # Prefer the longest matching token (BNSS over BNS); tie-break on
    # earliest occurrence.
    matches.sort(key=lambda t: (-t[1], t[0]))
    return matches[0][2]


def _act_token(text: str) -> str | None:
    """The literal Act wording ``_detect_act`` chose, for re-use in a fragment."""
    matches = []
    for pattern, _statute_id in _ACT_PATTERNS:
        m = pattern.search(text)
        if m:
            matches.append((m.start(), m.end() - m.start(), m.group(0)))
    if not matches:
        return None
    matches.sort(key=lambda t: (-t[1], t[0]))
    return matches[0][2]


def parse_section_string(text: str) -> tuple[str, str] | None:
    """Parse a free-text section reference into (statute_id, section_number).

    Returns ``None`` when the parser can't reach the confidence floor:
    - no Act detected, OR
    - no section/article number found, OR
    - bare number alone (no act context — too ambiguous to guess).
    """
    if not text or not isinstance(text, str):
        return None
    # A money amount is never a section number: "a cheque of Rs 5 lakh ...
    # Section 138 NI Act" was read as Section 5 (Nov 26 2026, BUG-002).
    cleaned = _MONEY_RE.sub(" ", text).strip()
    if not cleaned:
        return None

    statute_id = _detect_act(cleaned)

    # "Article X" is unambiguous in Indian legal practice — only the
    # Constitution uses Articles. Default to constitution-india when
    # the text contains an Article reference and no conflicting Act
    # token. This catches the common Layer-2 output "Article 226"
    # (no parent qualifier).
    article_match = _ARTICLE_RE.search(cleaned)
    if article_match and statute_id in (None, "constitution-india"):
        return "constitution-india", f"Article {article_match.group(1)}"

    if statute_id is None:
        return None

    # Constitution explicitly named but with a Section ref — caller's
    # input is malformed; bail rather than guess.
    if statute_id == "constitution-india":
        return None

    without_year = _ACT_YEAR_RE.sub(r"\1", cleaned)
    for pattern in (_SECTION_RE, _SECTION_SYMBOL_RE):
        m = pattern.search(without_year)
        if m:
            return statute_id, f"Section {m.group(1)}"

    # Last-ditch: a bare number when an Act is unambiguous (e.g.
    # "BNSS 483" with no Section/Sec/§ prefix). A year-like four-digit
    # number is an enactment year (the Act's own or a citation's), never a
    # section number.
    for m in _BARE_NUMBER_RE.finditer(without_year):
        if not _YEAR_LIKE_RE.match(m.group(1)):
            return statute_id, f"Section {m.group(1)}"
    return None


_SECTION_TAIL_MARKERS = (
    "sections",
    "section",
    "secs.",
    "secs",
    "sec.",
    "sec",
    "ss.",
    "s.",
)
_ARTICLE_TAIL_MARKERS = (
    "articles",
    "article",
    "arts.",
    "art.",
)
_PLURAL_MARKER_RE = re.compile(r"^(?:Sections|Ss\.|Articles)", re.IGNORECASE)
_BASE_SECTION_RE = re.compile(r"[0-9]+[A-Za-z]?")
# An Act this far after a section marker still names that section's Act
# ("Section 138 of the Negotiable Instruments Act, 1881").
_FOLLOWING_ACT_WINDOW = 80


def _is_word_char(ch: str) -> bool:
    return ch.isalnum() or ch == "_"


def _match_list_tail(
    text: str, position: int, prefix: str
) -> tuple[str, str, int] | None:
    """Linear-time O(N) tail matcher for 'Sections 138 and 141' / 'Articles 14, 19 and 21'."""
    n = len(text)
    idx = position
    while idx < n and text[idx].isspace():
        idx += 1
    if idx >= n:
        return None

    connector = ""
    if text[idx] in ",&/":
        connector = text[idx]
        idx += 1
    elif (
        text[idx : idx + 3].lower() == "and"
        and (idx == 0 or not _is_word_char(text[idx - 1]))
        and (idx + 3 == n or not _is_word_char(text[idx + 3]))
    ):
        connector = text[idx : idx + 3]
        idx += 3
    elif (
        text[idx : idx + 2].lower() == "or"
        and (idx == 0 or not _is_word_char(text[idx - 1]))
        and (idx + 2 == n or not _is_word_char(text[idx + 2]))
    ):
        connector = text[idx : idx + 2]
        idx += 2
    else:
        return None

    while idx < n and text[idx].isspace():
        idx += 1
    if idx >= n:
        return None

    markers = _ARTICLE_TAIL_MARKERS if prefix == "Article" else _SECTION_TAIL_MARKERS
    for marker in markers:
        m_len = len(marker)
        if text[idx : idx + m_len].lower() == marker:
            after_m = idx + m_len
            while after_m < n and text[after_m].isspace():
                after_m += 1
            if after_m < n and text[after_m].isascii() and text[after_m].isdigit():
                idx = after_m
                break

    if idx >= n or not (text[idx].isascii() and text[idx].isdigit()):
        return None

    num_start = idx
    while idx < n and text[idx].isascii() and text[idx].isdigit():
        idx += 1
    while idx < n and text[idx].isascii() and text[idx].isalpha():
        idx += 1

    if prefix == "Article":
        if idx < n and _is_word_char(text[idx]):
            return None
        return connector, text[num_start:idx], idx

    while idx < n and text[idx] == "(":
        p_idx = idx + 1
        while p_idx < n and text[p_idx].isascii() and text[p_idx].isalnum():
            p_idx += 1
        if p_idx > idx + 1 and p_idx < n and text[p_idx] == ")":
            idx = p_idx + 1
        else:
            break

    return connector, text[num_start:idx], idx


def base_section(number: str) -> str:
    """'Section 138(1)(b)' -> 'Section 138'; 'Section 498a' -> 'Section 498A'.

    Statute catalogues and judgment metadata key provisions by the base
    section, so a question about a sub-section must match its section.
    """
    raw = number.removeprefix("Section ").strip()
    match = _BASE_SECTION_RE.match(raw)
    return f"Section {match.group(0).upper()}" if match else number


def _act_spans(text: str) -> list[tuple[int, int, str]]:
    """Every Act mention as (start, end, statute_id), the longest token winning an overlap."""
    spans: list[tuple[int, int, str]] = []
    for pattern, statute_id in _ACT_PATTERNS:
        spans.extend((m.start(), m.end(), statute_id) for m in pattern.finditer(text))
    spans.sort(key=lambda span: (span[0], -(span[1] - span[0])))
    kept: list[tuple[int, int, str]] = []
    for span in spans:
        if kept and span[0] < kept[-1][1]:
            continue
        kept.append(span)
    return kept


def _list_numbers(text: str, match: re.Match[str], prefix: str) -> tuple[list[str], int]:
    """The marker's number plus a listed tail, and where the list ends.

    A comma or slash continues a list only after a plural marker ("Sections
    9, 34 and 37"); after a singular one it is ordinary punctuation ("Under
    Section 138, 15 days after the notice ...").
    """
    plural = bool(_PLURAL_MARKER_RE.match(match.group(0)))
    tails: list[tuple[str, str, int]] = []
    position = match.end()
    while (tail := _match_list_tail(text, position, prefix)) is not None:
        tails.append(tail)
        position = tail[2]
    closes_with_and = any(tail[0] not in {",", "/"} for tail in tails)
    if not plural and not closes_with_and:
        # "Article 14, 19 and 21" is a list; "Section 138, 15 days ..." is not.
        # A slash always is: "u/s 406/420 IPC", "Section 302/34 IPC".
        kept: list[tuple[str, str, int]] = []
        for tail in tails:
            if tail[0] == ",":
                break
            kept.append(tail)
        tails = kept
    numbers = [f"{prefix} {match.group(1)}"] + [f"{prefix} {tail[1]}" for tail in tails]
    position = tails[-1][2] if tails else match.end()
    if prefix == "Section":
        numbers = [base_section(number) for number in numbers]
    return numbers, position


def _resolve_references(text: str) -> tuple[list[tuple[str, str]], list[str]]:
    """(bound references, base section numbers left without an Act), in question order.

    Each section binds to the Act named right after it ("Section 138 of the NI
    Act"). Failing that, it binds to an Act named before it only when the
    question names that one Act and no earlier section has already claimed it
    ("Under the NI Act, what does Section 138 require?"). In "Can Section 482
    CrPC quash a Section 138 complaint?" CrPC belongs to 482, so 138 stays
    unbound for the caller to
    place, instead of becoming CrPC Section 138.
    """
    cleaned = _ACT_YEAR_RE.sub(r"\1", _MONEY_RE.sub(" ", text))
    acts = _act_spans(cleaned)
    markers = sorted(
        [m for pattern in (_SECTION_RE, _SECTION_SYMBOL_RE) for m in pattern.finditer(cleaned)],
        key=lambda m: m.start(),
    )
    claimed: set[int] = set()
    positioned: list[tuple[int, tuple[str, str]]] = []
    unbound: list[tuple[int, str]] = []
    consumed_to = -1
    for index, match in enumerate(markers):
        if match.start() < consumed_to:
            continue  # already read as part of the previous marker's list
        numbers, tail_end = _list_numbers(cleaned, match, "Section")
        consumed_to = tail_end
        next_marker = next(
            (m.start() for m in markers[index + 1:] if m.start() >= tail_end), len(cleaned)
        )
        following = [
            position
            for position, span in enumerate(acts)
            if tail_end <= span[0] < min(next_marker, tail_end + _FOLLOWING_ACT_WINDOW)
        ]
        preceding = [
            position
            for position, span in enumerate(acts)
            if span[1] <= match.start() and position not in claimed
        ]
        if following:
            chosen = following[0]
        elif preceding and len({span[2] for span in acts}) == 1:
            # Backward only when the question names a single Act at all: "In a
            # Section 138 NI Act case, how does the Evidence Act burden work with
            # the presumption in Section 139?" must not become Evidence Act s.139.
            chosen = preceding[-1]
        else:
            unbound.extend((match.start(), number) for number in numbers)
            continue
        claimed.add(chosen)
        statute_id = acts[chosen][2]
        if statute_id == "constitution-india":
            continue
        positioned.extend((match.start(), (statute_id, number)) for number in numbers)
    for match in _ARTICLE_RE.finditer(cleaned):
        stop = min(
            [m.start() for m in markers if m.start() >= match.end()] + [match.end() + 40]
        )
        nearby = [span for span in acts if match.end() <= span[0] < stop]
        if not nearby or nearby[0][2] == "constitution-india":
            articles, _end = _list_numbers(cleaned, match, "Article")
            positioned.extend((match.start(), ("constitution-india", item)) for item in articles)
    found: list[tuple[str, str]] = []
    for _position, ref in sorted(positioned, key=lambda item: item[0]):
        if ref not in found:
            found.append(ref)
    left: list[str] = []
    for _position, number in sorted(unbound):
        if number not in left:
            left.append(number)
    if not found and not markers:
        # "BNSS 483": an unambiguous Act with a bare number and no marker.
        parsed = parse_section_string(text)
        if parsed is not None:
            found.append((parsed[0], base_section(parsed[1])))
    return found, left


def bare_section_numbers(text: str) -> list[str]:
    """Base section numbers the text names without an Act that can be theirs.

    "explain the section 138?" names none; in "Can Section 482 CrPC quash a
    Section 138 complaint?" CrPC is Section 482's, so 138 is returned here.
    """
    if not text or not isinstance(text, str):
        return []
    return _resolve_references(text)[1]


def expand_dual_era_statute_references(
    statute_id: str,
    section_number: str,
) -> list[tuple[str, str]]:
    """Expand a criminal-code ``(statute_id, section_number)`` across IPC/BNS, CrPC/BNSS, IEA/BSA.

    Returns a deduplicated list beginning with the canonical input reference
    ``(statute_id, 'Section <num>')`` (or ``'Article <num>'`` for Constitution),
    followed by any counterpart old/new criminal-code pairs. Non-criminal Acts
    return a single-element list containing only the input reference so exact
    section-boundary filters for unrelated statutes remain untouched.
    """
    from caseops_api.services.statute_crosswalk import (
        format_canonical_section,
        get_counterpart_pairs,
        normalize_crosswalk_section_key,
    )

    cleaned_sid = (statute_id or "").strip()
    cleaned_sec = " ".join((section_number or "").split()).strip()
    if not cleaned_sid or not cleaned_sec:
        return []

    if cleaned_sid == "constitution-india" or cleaned_sec.lower().startswith("article "):
        art_num = re.sub(
            r"^(?:Articles?|Arts?\.?)\s*", "", cleaned_sec, flags=re.IGNORECASE
        ).strip()
        canonical_self = f"Article {art_num.upper()}" if art_num else cleaned_sec
        return [(cleaned_sid, canonical_self)]

    norm_key = normalize_crosswalk_section_key(cleaned_sec)
    if not norm_key:
        return []
    canonical_self = format_canonical_section(norm_key)
    out: list[tuple[str, str]] = [(cleaned_sid, canonical_self)]
    for counterpart in get_counterpart_pairs(cleaned_sid, norm_key, include_base_fallback=True):
        if counterpart not in out:
            out.append(counterpart)
    return out


def parse_section_references(
    text: str,
    *,
    include_dual_era: bool = False,
) -> list[tuple[str, str]]:
    """Every (statute_id, base section) a free-text question names with its Act, in order.

    The longest-token rule ``parse_section_string`` uses for a single citation
    string would read "Section 138 of the NI Act ... under the Evidence Act" as
    Evidence Act s.138. Lists keep every number ("Sections 138 and 141"),
    sub-sections reduce to their section, rupee amounts are never sections,
    and a section with no Act of its own is left to ``bare_section_numbers``.

    When ``include_dual_era=True``, IPC/BNS, CrPC/BNSS, and IEA/BSA references
    are expanded with their counterpart old/new provisions while preserving
    exact section boundaries.
    """
    if not text or not isinstance(text, str):
        return []
    refs = _resolve_references(text)[0]
    if not include_dual_era or not refs:
        return refs
    expanded: list[tuple[str, str]] = []
    for sid, sec in refs:
        for pair in expand_dual_era_statute_references(sid, sec):
            if pair not in expanded:
                expanded.append(pair)
    return expanded


def parse_section_strings(items: Iterable[str]) -> list[tuple[str, str]]:
    """Vectorised parse_section_string. Drops None and dedupes
    (statute_id, section_number) pairs while preserving first-seen
    order."""
    seen: set[tuple[str, str]] = set()
    out: list[tuple[str, str]] = []
    for raw in items:
        result = parse_section_string(raw)
        if result is None or result in seen:
            continue
        seen.add(result)
        out.append(result)
    return out


def resolve_authority_sections(
    session: Session, *, authority_id: str,
) -> dict[str, int]:
    """Walk one AuthorityDocument's ``sections_cited_json``, parse each
    string, look up the matching StatuteSection row, and insert /
    update ``authority_statute_references`` rows.

    Returns ``{"matched": int, "unmatched": int, "skipped_existing": int}``.
    Idempotent — re-running against the same authority increments
    occurrence_count rather than appending duplicates.
    """
    doc = session.scalar(
        select(AuthorityDocument).where(AuthorityDocument.id == authority_id)
    )
    if doc is None or not doc.sections_cited_json:
        return {"matched": 0, "unmatched": 0, "skipped_existing": 0}

    try:
        raw = json.loads(doc.sections_cited_json)
    except (ValueError, TypeError):
        return {"matched": 0, "unmatched": 0, "skipped_existing": 0}
    if not isinstance(raw, list):
        return {"matched": 0, "unmatched": 0, "skipped_existing": 0}
    items: list[str] = [s for s in raw if isinstance(s, str) and s.strip()]
    if not items:
        return {"matched": 0, "unmatched": 0, "skipped_existing": 0}

    parsed = parse_section_strings(items)
    unmatched = max(0, len(items) - len(parsed))

    if not parsed:
        return {"matched": 0, "unmatched": unmatched, "skipped_existing": 0}

    # One DB lookup per (statute_id, section_number) — small N, no
    # need to bulk-fetch.
    now = datetime.now(UTC)
    matched = 0
    skipped = 0
    for statute_id, section_number in parsed:
        section = session.scalar(
            select(StatuteSection).where(
                StatuteSection.statute_id == statute_id,
                StatuteSection.section_number == section_number,
                StatuteSection.is_active.is_(True),
            )
        )
        if section is None:
            # Parsed correctly but section isn't in our v1 catalog
            # (e.g. CrPC s.299 not in the seed). Count as unmatched
            # so the dashboard can flag the gap.
            unmatched += 1
            continue
        existing = session.scalar(
            select(AuthorityStatuteReference).where(
                AuthorityStatuteReference.authority_id == doc.id,
                AuthorityStatuteReference.section_id == section.id,
            )
        )
        if existing is not None:
            existing.occurrence_count = (existing.occurrence_count or 1) + 1
            existing.updated_at = now
            skipped += 1
            continue
        session.add(
            AuthorityStatuteReference(
                authority_id=doc.id,
                section_id=section.id,
                occurrence_count=1,
                source="layer2_extract",
                created_at=now,
                updated_at=now,
            ),
        )
        matched += 1
    session.commit()
    return {
        "matched": matched,
        "unmatched": unmatched,
        "skipped_existing": skipped,
    }


def resolve_all_unprocessed_authorities(
    session: Session, *, batch_size: int = 200,
) -> dict[str, int]:
    """Backfill helper — walk every authority that has
    ``sections_cited_json`` but no ``authority_statute_references``
    rows yet. Commits per-authority so partial failure doesn't lose
    all progress. Returns aggregate counters for the ops log."""
    started = datetime.now(UTC)
    summary = {
        "authorities_seen": 0,
        "matched": 0,
        "unmatched": 0,
        "skipped_existing": 0,
        "errors": 0,
        "elapsed_seconds": 0,
    }

    # Pull authority IDs that have sections_cited_json AND no
    # corresponding refs yet. Subquery keeps the candidate set small.
    candidate_ids = list(
        session.scalars(
            select(AuthorityDocument.id)
            .where(AuthorityDocument.sections_cited_json.is_not(None))
            .where(
                ~select(AuthorityStatuteReference.id)
                .where(AuthorityStatuteReference.authority_id == AuthorityDocument.id)
                .exists()
            )
            .limit(batch_size)
        ).all()
    )
    summary["authorities_seen"] = len(candidate_ids)

    for aid in candidate_ids:
        try:
            stats = resolve_authority_sections(session, authority_id=aid)
        except Exception as exc:  # noqa: BLE001 — broad catch is intentional
            logger.exception(
                "statute resolver failed on authority_id=%s: %s", aid, exc,
            )
            summary["errors"] += 1
            continue
        summary["matched"] += stats["matched"]
        summary["unmatched"] += stats["unmatched"]
        summary["skipped_existing"] += stats["skipped_existing"]

    summary["elapsed_seconds"] = int(
        (datetime.now(UTC) - started).total_seconds()
    )
    logger.info("resolve_all_unprocessed_authorities: %s", summary)
    return summary


def _ensure_loaded() -> None:
    """No-op import-side-effect guard. Used by tests to assert the
    module is importable without raising on missing deps."""
    _ = Statute, StatuteSection, AuthorityStatuteReference, AuthorityDocument
