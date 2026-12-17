"""10 Indian Tribunals & Regulatory Fora Registry + Editorial Judgment Parser (GAP-11, GAP-13,
GAP-14).

Provides:
1. Complete registry and deterministic order/judgment parser for India's 10 premier
   specialized tribunals and regulatory adjudicatory fora:
   NCLT, NCLAT, ITAT, SAT, APTEL, CESTAT, NGT, CAT, CCI, and NCDRC.
2. Deterministic editorial metadata extraction and persistence into
   ``AuthorityEditorialMetadata``:
   - Coram size & bench type (`single_bench`, `division_bench`, `full_bench`,
     `constitution_bench`, `tribunal_bench`)
   - Authoring judge, concurring judges, and dissenting judges
   - Disposition code, prevailing party side, motion/procedural vehicle code,
     filing date & disposal days
   - Structured point-of-law editorial headnotes with verified verbatim ratio quotes
   - Entity-classified counsel appearances (Senior Advocates, Advocates, Law Firms)
   - Lexis Context-style verbatim doctrinal test quotes
   - `[Para N, Page M]` pinpoint locator page map
"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass
from datetime import date
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from caseops_api.core.errors import NotFoundError
from caseops_api.db.models import AuthorityDocument, AuthorityEditorialMetadata

CHARS_PER_ESTIMATED_PAGE = 2200


@dataclass(frozen=True)
class TribunalForumSpec:
    code: str
    full_name: str
    short_label: str
    parent_statute: str
    appellate_forum: str
    member_composition: str
    principal_seat: str
    benches: tuple[str, ...]
    docket_prefixes: tuple[str, ...]
    practice_domain: str


TRIBUNAL_REGISTRY: tuple[TribunalForumSpec, ...] = (
    TribunalForumSpec(
        code="NCLT",
        full_name="National Company Law Tribunal",
        short_label="NCLT",
        parent_statute="Companies Act, 2013 (Section 408) & Insolvency and Bankruptcy Code, 2016",
        appellate_forum="National Company Law Appellate Tribunal (NCLAT)",
        member_composition="Judicial Member + Technical Member",
        principal_seat="New Delhi",
        benches=(
            "Principal Bench, New Delhi",
            "Mumbai Bench",
            "Chennai Bench",
            "Kolkata Bench",
            "Hyderabad Bench",
            "Bengaluru Bench",
            "Ahmedabad Bench",
            "Allahabad Bench",
            "Chandigarh Bench",
            "Kochi Bench",
            "Indore Bench",
            "Jaipur Bench",
            "Cuttack Bench",
            "Amaravati Bench",
            "Guwahati Bench",
        ),
        docket_prefixes=("C.P. (IB)", "CP (IB)", "CP (CAA)", "CA (CAA)", "I.A. No.", "C.P. No."),
        practice_domain=(
            "Corporate Insolvency (CIRP/Liquidation), Mergers & "
            "Oppression/Mismanagement"
        ),
    ),
    TribunalForumSpec(
        code="NCLAT",
        full_name="National Company Law Appellate Tribunal",
        short_label="NCLAT",
        parent_statute=(
            "Companies Act, 2013 (Section 410), IBC 2016 (Section 61) & "
            "Competition Act, 2002"
        ),
        appellate_forum="Supreme Court of India (Section 62 IBC / Section 423 Companies Act)",
        member_composition="Chairperson (Judge) + Judicial Members + Technical Members",
        principal_seat="New Delhi",
        benches=("Principal Bench, New Delhi", "Chennai Bench"),
        docket_prefixes=(
            "Company Appeal (AT) (Insolvency)",
            "Company Appeal (AT)",
            "Competition Appeal (AT)",
            "TA (AT)",
        ),
        practice_domain="Appellate Insolvency, Company Law & Competition Appeals",
    ),
    TribunalForumSpec(
        code="ITAT",
        full_name="Income Tax Appellate Tribunal",
        short_label="ITAT",
        parent_statute="Income-tax Act, 1961 (Section 252)",
        appellate_forum="Jurisdictional High Court (Section 260A Substantial Question of Law)",
        member_composition="Judicial Member + Accountant Member",
        principal_seat="Mumbai",
        benches=(
            "Mumbai Bench",
            "Delhi Bench",
            "Bengaluru Bench",
            "Chennai Bench",
            "Kolkata Bench",
            "Pune Bench",
            "Ahmedabad Bench",
            "Hyderabad Bench",
            "Chandigarh Bench",
        ),
        docket_prefixes=("ITA No.", "I.T.A. No.", "SA No.", "CO No.", "IT(TP)A No."),
        practice_domain="Direct Taxation, International Tax & Transfer Pricing",
    ),
    TribunalForumSpec(
        code="SAT",
        full_name="Securities Appellate Tribunal",
        short_label="SAT",
        parent_statute=(
            "SEBI Act, 1992 (Section 15K), SCRA 1956, "
            "Depositories Act 1996 & Insurance Act"
        ),
        appellate_forum="Supreme Court of India (Section 15Z SEBI Act)",
        member_composition="Presiding Officer (Judge) + Judicial Member + Technical Member",
        principal_seat="Mumbai",
        benches=("Mumbai Bench",),
        docket_prefixes=("Appeal No.", "Misc. Application No."),
        practice_domain="Capital Markets, Insider Trading, Takeover Code, IRDAI & PFRDA Appeals",
    ),
    TribunalForumSpec(
        code="APTEL",
        full_name="Appellate Tribunal for Electricity",
        short_label="APTEL",
        parent_statute="Electricity Act, 2003 (Section 110) & PNGRB Act, 2006",
        appellate_forum="Supreme Court of India (Section 125 Electricity Act)",
        member_composition=(
            "Chairperson (Judge) + Judicial Member + "
            "Technical Member (Electricity/Petroleum)"
        ),
        principal_seat="New Delhi",
        benches=("New Delhi Bench", "Circuit Bench Chennai", "Circuit Bench Mumbai"),
        docket_prefixes=("Appeal No.", "DFR No.", "IA No.", "Execution Petition No."),
        practice_domain="Power Tariff, PPA Disputes, CERC/SERC Orders & Petroleum/Gas Regulation",
    ),
    TribunalForumSpec(
        code="CESTAT",
        full_name="Customs, Excise and Service Tax Appellate Tribunal",
        short_label="CESTAT",
        parent_statute=(
            "Customs Act, 1962 (Section 129), Central Excise Act, 1944 & "
            "Finance Act, 1994"
        ),
        appellate_forum="High Court / Supreme Court of India (Valuation & Classification)",
        member_composition="President / Judicial Member + Technical Member",
        principal_seat="New Delhi",
        benches=(
            "Principal Bench, New Delhi",
            "West Zonal Bench, Mumbai",
            "South Zonal Bench, Chennai",
            "East Zonal Bench, Kolkata",
            "South Zonal Bench, Bengaluru",
            "West Zonal Bench, Ahmedabad",
            "Regional Bench, Chandigarh",
            "Regional Bench, Prayagraj",
            "Regional Bench, Hyderabad",
        ),
        docket_prefixes=(
            "Customs Appeal No.",
            "Excise Appeal No.",
            "Service Tax Appeal No.",
            "Anti-Dumping Appeal No.",
        ),
        practice_domain=(
            "Customs Valuation, Classification, Central Excise, "
            "Service Tax & Anti-Dumping"
        ),
    ),
    TribunalForumSpec(
        code="NGT",
        full_name="National Green Tribunal",
        short_label="NGT",
        parent_statute="National Green Tribunal Act, 2010 (Section 3)",
        appellate_forum="Supreme Court of India (Section 22 NGT Act)",
        member_composition="Chairperson / Judicial Member + Expert Member",
        principal_seat="New Delhi",
        benches=(
            "Principal Bench, New Delhi",
            "Western Zone Bench, Pune",
            "Southern Zone Bench, Chennai",
            "Central Zone Bench, Bhopal",
            "Eastern Zone Bench, Kolkata",
        ),
        docket_prefixes=(
            "Original Application No.",
            "O.A. No.",
            "Appeal No.",
            "Execution Application No.",
        ),
        practice_domain=(
            "Environmental Clearances, Pollution Control, "
            "Forest & Coastal Zone Regulation"
        ),
    ),
    TribunalForumSpec(
        code="CAT",
        full_name="Central Administrative Tribunal",
        short_label="CAT",
        parent_statute="Administrative Tribunals Act, 1985 (Article 323A of the Constitution)",
        appellate_forum=(
            "Division Bench of Jurisdictional High Court "
            "(Article 226 per L. Chandra Kumar)"
        ),
        member_composition="Chairman / Judicial Member + Administrative Member",
        principal_seat="New Delhi",
        benches=(
            "Principal Bench, New Delhi",
            "Mumbai Bench",
            "Chennai Bench",
            "Kolkata Bench",
            "Bengaluru Bench",
            "Hyderabad Bench",
            "Allahabad Bench",
            "Chandigarh Bench",
            "Ernakulam Bench",
        ),
        docket_prefixes=("O.A. No.", "Original Application No.", "T.A. No.", "C.P. No."),
        practice_domain=(
            "All-India & Central Civil Services Recruitment, "
            "Disciplinary & Pension Disputes"
        ),
    ),
    TribunalForumSpec(
        code="CCI",
        full_name="Competition Commission of India",
        short_label="CCI",
        parent_statute="Competition Act, 2002 (Section 7)",
        appellate_forum="National Company Law Appellate Tribunal (Section 53B Competition Act)",
        member_composition="Chairperson + Members (Antitrust & Merger Control Quorum)",
        principal_seat="New Delhi",
        benches=("New Delhi Commission Headquarters",),
        docket_prefixes=(
            "Case No.",
            "Suo Motu Case No.",
            "Ref. Case No.",
            "Combination Registration No.",
        ),
        practice_domain=(
            "Cartels (s.3), Abuse of Dominance (s.4) & "
            "Merger Control Combinations (s.5-6)"
        ),
    ),
    TribunalForumSpec(
        code="NCDRC",
        full_name="National Consumer Disputes Redressal Commission",
        short_label="NCDRC",
        parent_statute="Consumer Protection Act, 2019 (Section 53) / Consumer Protection Act, 1986",
        appellate_forum="Supreme Court of India (Section 67 Consumer Protection Act, 2019)",
        member_composition="President (Judge) + Judicial / Technical Members",
        principal_seat="New Delhi",
        benches=("New Delhi Principal Seat",),
        docket_prefixes=(
            "Consumer Case No.",
            "C.C. No.",
            "First Appeal No.",
            "F.A. No.",
            "Revision Petition No.",
            "R.P. No.",
        ),
        practice_domain=(
            "High-Value Consumer Deficiency, Medical Negligence, "
            "Insurance & Real Estate"
        ),
    ),
)

_TRIBUNAL_BY_CODE: dict[str, TribunalForumSpec] = {spec.code: spec for spec in TRIBUNAL_REGISTRY}

_TRIBUNAL_DETECT_RULES: tuple[tuple[str, tuple[str, ...]], ...] = (
    (
        "NCLAT",
        (
            "national company law appellate tribunal",
            "nclat",
            "company appeal (at)",
            "competition appeal (at)",
        ),
    ),
    (
        "NCLT",
        (
            "national company law tribunal",
            "nclt",
            "c.p. (ib)",
            "cp (ib)",
            "cp(ib)",
            "cp (caa)",
        ),
    ),
    (
        "ITAT",
        (
            "income tax appellate tribunal",
            "itat",
            "i.t.a. no",
            "ita no.",
            "it(tp)a",
            "accountant member",
        ),
    ),
    (
        "SAT",
        (
            "securities appellate tribunal",
            "sebi (pfutp)",
            "sebi (lodr)",
            "sebi act",
        ),
    ),
    (
        "APTEL",
        (
            "appellate tribunal for electricity",
            "aptel",
            "electricity act, 2003",
            "technical member (electricity)",
        ),
    ),
    (
        "CESTAT",
        (
            "customs, excise and service tax appellate tribunal",
            "cestat",
            "customs appeal no",
            "excise appeal no",
            "service tax appeal no",
        ),
    ),
    (
        "NGT",
        (
            "national green tribunal",
            "ngt",
            "expert member",
            "western zone bench, pune",
            "environmental compensation",
        ),
    ),
    (
        "CAT",
        (
            "central administrative tribunal",
            "administrative member",
            "member (a)",
            "administrative tribunals act",
        ),
    ),
    (
        "CCI",
        (
            "competition commission of india",
            "combination registration no",
            "suo motu case no",
            "director general (dg)",
            "section 26(1) of the competition act",
        ),
    ),
    (
        "NCDRC",
        (
            "national consumer disputes redressal commission",
            "ncdrc",
            "consumer case no",
            "consumer protection act",
        ),
    ),
)

_BENCH_CITIES: tuple[str, ...] = (
    "Principal Bench, New Delhi",
    "Western Zone Bench, Pune",
    "Southern Zone Bench, Chennai",
    "Central Zone Bench, Bhopal",
    "Eastern Zone Bench, Kolkata",
    "New Delhi",
    "Delhi",
    "Mumbai",
    "Chennai",
    "Kolkata",
    "Hyderabad",
    "Bengaluru",
    "Bangalore",
    "Ahmedabad",
    "Allahabad",
    "Prayagraj",
    "Chandigarh",
    "Kochi",
    "Ernakulam",
    "Pune",
    "Bhopal",
    "Indore",
    "Jaipur",
    "Cuttack",
    "Amaravati",
    "Guwahati",
)

# Linear-time bounded docket patterns (zero nested wildcards, zero leading whitespace)
_TRIBUNAL_DOCKET_PATTERNS: tuple[re.Pattern[str], ...] = (
    re.compile(
        r"\bC\.?P\.?\s{0,2}\(IB\)\s{0,2}(?:No\.?\s{0,2})?[0-9]{1,6}(?:/[A-Za-z0-9()-]{1,12}){1,3}\b",
        re.IGNORECASE,
    ),
    re.compile(
        r"\bC\.?P\.?\s{0,2}\(CAA\)\s{0,2}(?:No\.?\s{0,2})?[0-9]{1,6}(?:/[A-Za-z0-9()-]{1,12}){1,3}\b",
        re.IGNORECASE,
    ),
    re.compile(
        r"\bCompany\s{1,3}Appeal\s{1,3}\(AT\)(?:\s{1,3}\(Insolvency\))?\s{1,3}No\.?\s{1,3}[0-9]{1,6}\s{1,3}of\s{1,3}(?:19|20)[0-9]{2}\b",
        re.IGNORECASE,
    ),
    re.compile(
        r"\bCompetition\s{1,3}Appeal\s{1,3}\(AT\)\s{1,3}No\.?\s{1,3}[0-9]{1,6}\s{1,3}of\s{1,3}(?:19|20)[0-9]{2}\b",
        re.IGNORECASE,
    ),
    re.compile(
        r"\bI\.?T\.?A\.?\s{1,3}No\.?\s{1,3}[0-9]{1,6}/[A-Za-z]{2,10}/(?:19|20)[0-9]{2}\b",
        re.IGNORECASE,
    ),
    re.compile(
        r"\b(?:Customs|Excise|Service\s{1,2}Tax)\s{1,3}Appeal\s{1,3}No\.?\s{1,3}[0-9]{1,7}\s{1,3}of\s{1,3}(?:19|20)[0-9]{2}\b",
        re.IGNORECASE,
    ),
    re.compile(
        r"\bOriginal\s{1,3}Application\s{1,3}No\.?\s{1,3}[0-9]{1,6}(?:/(?:19|20)[0-9]{2}|\s{1,3}of\s{1,3}(?:19|20)[0-9]{2})(?:\s{1,2}\([A-Z]{2,4}\))?",
        re.IGNORECASE,
    ),
    re.compile(
        r"\bO\.?A\.?\s{1,3}No\.?\s{1,3}[0-9]{1,6}(?:/[0-9]{1,6})?/(?:19|20)[0-9]{2}\b",
        re.IGNORECASE,
    ),
    re.compile(
        r"\bCombination\s{1,3}Registration\s{1,3}No\.?\s{1,3}C-(?:19|20)[0-9]{2}/[0-9]{2}/[0-9]{1,5}\b",
        re.IGNORECASE,
    ),
    re.compile(
        r"\b(?:Consumer\s{1,2}Case|First\s{1,2}Appeal|Revision\s{1,2}Petition|Appeal)"
        r"\s{1,3}No\.?\s{1,3}[0-9]{1,6}\s{1,3}of\s{1,3}(?:19|20)[0-9]{2}\b",
        re.IGNORECASE,
    ),
    re.compile(
        r"\b(?:Suo\s{1,2}Motu\s{1,2})?Case\s{1,3}No\.?\s{1,3}[0-9]{1,5}"
        r"\s{1,3}of\s{1,3}(?:19|20)[0-9]{2}\b",
        re.IGNORECASE,
    ),
)

_STATUTORY_PROVISION_RE = re.compile(
    r"\b(?:Section|Regulation|Rule|Article|Order)\s{1,3}[0-9]{1,4}[A-Z]?(?:\([0-9a-zA-Z]{1,4}\))?"
    r"(?:\s{1,3}Rule\s{1,3}[0-9]{1,3})?"
    r"(?:\s{1,3}of\s{1,3}(?:the\s{1,3})?[A-Z][A-Za-z,\s()&-]{3,55}?(?:Act|Code|Regulations|Rules|Constitution)(?:,\s{0,2}(?:19|20)[0-9]{2})?)?",
)

_PAGE_MARKER_RE = re.compile(
    r"\[(?:Page|p\.)\s{1,3}([0-9]{1,4})\]|\*([0-9]{1,4})\b",
    re.IGNORECASE,
)
_NUMBERED_PARA_RE = re.compile(
    r"^(?:\[([0-9]{1,4})\]|([0-9]{1,4})\.|Para(?:graph)?\s{1,3}([0-9]{1,4})\b)\s{1,4}\S",
    re.IGNORECASE,
)
_AUTHOR_PER_RE = re.compile(
    r"\bPer\s{1,3}(?:Hon'ble\s{1,3})?(?:Mr\.?\s{1,2}|Ms\.?\s{1,2}|Dr\.?\s{1,2})?(?:Justice\s{1,3})?([A-Z][A-Za-z.\s]{2,45}?),\s{0,2}(?:C\.?J\.?I?\.?|J\.)",
)
_AUTHOR_BY_RE = re.compile(
    r"\b(?:Judgment|Order|Opinion)\s{1,3}(?:authored|delivered)\s{1,3}by\s{1,3}(?:Hon'ble\s{1,3})?(?:Justice\s{1,3})?([A-Z][A-Za-z.\s]{2,45})",
    re.IGNORECASE,
)
_DISSENT_HEADER_RE = re.compile(
    r"\b(?:Per\s{1,3})?(?:Justice\s{1,3})?([A-Z][A-Za-z.\s]{2,45}?),\s{0,2}(?:C\.?J\.?I?\.?|J\.)\s{0,2}\((?:dissenting|Dissenting)\)",
)
_CONCUR_HEADER_RE = re.compile(
    r"\b(?:Per\s{1,3})?(?:Justice\s{1,3})?([A-Z][A-Za-z.\s]{2,45}?),\s{0,2}(?:C\.?J\.?I?\.?|J\.)\s{0,2}\((?:concurring|Concurring)\)",
)
_FILING_DATE_DMY_RE = re.compile(
    r"\b(?:Filed\s{1,2}on|Date\s{1,2}of\s{1,2}(?:Filing|Institution)|Instituted\s{1,2}on)\s{0,2}:\s{0,2}([0-3][0-9])[./-]([0-1][0-9])[./-]((?:19|20)[0-9]{2})\b",
    re.IGNORECASE,
)
_FILING_DATE_ISO_RE = re.compile(
    r"\b(?:Filed\s{1,2}on|Date\s{1,2}of\s{1,2}(?:Filing|Institution)|Instituted\s{1,2}on)\s{0,2}:\s{0,2}((?:19|20)[0-9]{2})-([0-1][0-9])-([0-3][0-9])\b",
    re.IGNORECASE,
)

_RATIO_INDICATORS: tuple[str, ...] = (
    "we hold that",
    "it is settled law that",
    "we are of the considered view that",
    "in our considered opinion",
    "the ratio decidendi",
    "we therefore conclude that",
    "it must be held that",
    "the legal position is clear that",
    "accordingly, we hold",
)

_DOCTRINE_TAGS: tuple[tuple[str, tuple[str, ...]], ...] = (
    ("commercial_wisdom_of_coc", ("commercial wisdom", "committee of creditors")),
    (
        "patent_illegality_s34",
        ("patent illegality", "public policy of india", "fundamental policy"),
    ),
    (
        "triple_test_interim_injunction",
        ("prima facie case", "balance of convenience", "irreparable injury"),
    ),
    ("rejection_of_plaint_o7_r11", ("clever drafting", "cause of action", "barred by law")),
    (
        "quashing_inherent_powers",
        ("abuse of process of court", "rarest of rare", "no prima facie offence"),
    ),
    (
        "manifest_arbitrariness_proportionality",
        ("manifest arbitrariness", "doctrine of proportionality"),
    ),
    ("principles_of_natural_justice", ("audi alteram partem", "natural justice", "speaking order")),
    ("existence_of_dispute_ibc_s9", ("pre-existing dispute", "plausible contention", "mobilox")),
)


@dataclass(frozen=True)
class ParsedTribunalOrder:
    tribunal_code: str
    tribunal_name: str
    bench_location: str | None
    docket_number: str | None
    coram_judicial_members: list[str]
    coram_technical_members: list[str]
    statutory_provisions: list[str]
    disposition_code: str
    operative_summary: str


def list_tribunal_registry() -> list[TribunalForumSpec]:
    """Return the complete 10-tribunal & regulatory fora registry."""
    return list(TRIBUNAL_REGISTRY)


def detect_tribunal_code(text: str, *, hint: str | None = None) -> str | None:
    if hint:
        upper_hint = hint.strip().upper()
        if upper_hint in _TRIBUNAL_BY_CODE:
            return upper_hint
    lowered = (text or "").lower()
    for code, keywords in _TRIBUNAL_DETECT_RULES:
        if any(kw in lowered for kw in keywords):
            return code
    return None


def _extract_tribunal_members(lines: list[str]) -> tuple[list[str], list[str]]:
    judicial: list[str] = []
    technical: list[str] = []
    seen_j: set[str] = set()
    seen_t: set[str] = set()

    tech_markers = (
        "member (technical)",
        "technical member",
        "accountant member",
        "member (accountant)",
        "expert member",
        "member (expert)",
        "administrative member",
        "member (administrative)",
        "member (a)",
        "member (t)",
    )
    jud_markers = (
        "member (judicial)",
        "judicial member",
        "member (j)",
        "chairperson",
        "chairman",
        "president",
        "presiding officer",
        "justice ",
    )

    for raw_line in lines[:45]:
        line = " ".join(raw_line.strip().split())
        if not line or len(line) > 160:
            continue
        low = line.lower()
        if any(marker in low for marker in tech_markers):
            clean = line.lstrip(":- ").strip()
            if clean.lower() not in seen_t:
                seen_t.add(clean.lower())
                technical.append(clean)
        elif any(marker in low for marker in jud_markers):
            # Exclude caption lines that are merely tribunal names
            if any(
                skip in low
                for skip in ("before the", "in the ", "versus", "appellant", "respondent")
            ):
                continue
            clean = line.lstrip(":- ").strip()
            if clean.lower() not in seen_j:
                seen_j.add(clean.lower())
                judicial.append(clean)
    return judicial, technical


def _classify_disposition(
    text: str,
    *,
    outcome_label: str | None = None,
) -> tuple[str, str]:
    """Return ``(disposition_code, prevailing_party_side)``."""
    combined_tail = f"{outcome_label or ''}\n{(text or '')[-1600:]}".lower()

    if any(p in combined_tail for p in ("partly allowed", "allowed in part", "partially allowed")):
        return "partly_allowed", "mixed"
    if any(
        p in combined_tail
        for p in (
            "petition is admitted",
            "application under section 7 is admitted",
            "application under section 9 is admitted",
            "cirp is initiated",
            "admitted into cirp",
            "hereby admitted",
        )
    ):
        return "admitted", "petitioner"
    if any(
        p in combined_tail
        for p in ("quashed and set aside", "fir is quashed", "proceedings are quashed")
    ):
        return "quashed", "petitioner"
    if any(p in combined_tail for p in ("remanded back", "matter is remitted", "remanded to")):
        return "remanded", "mixed"
    if any(p in combined_tail for p in ("penalty of rs", "penalty is imposed", "cease and desist")):
        return "penalty_imposed", "petitioner"
    if any(
        p in combined_tail
        for p in (
            "appeal is allowed",
            "petition is allowed",
            "application is allowed",
            "award is set aside",
            "injunction is granted",
            "interim relief is granted",
            "arbitrator is appointed",
            "plaint is rejected",
        )
    ):
        return "allowed", "petitioner"
    if any(
        p in combined_tail
        for p in (
            "dismissed",
            "rejected",
            "no merit",
            "bereft of merit",
            "stands closed",
        )
    ):
        return "dismissed", "respondent"
    return "disposed", "neutral"


def parse_tribunal_order(
    order_text: str,
    *,
    tribunal_hint: str | None = None,
) -> ParsedTribunalOrder:
    """Deterministically parse an order/judgment from any of the 10 Indian tribunals."""
    clean_text = order_text or ""
    code = detect_tribunal_code(clean_text, hint=tribunal_hint) or "NCLT"
    spec = _TRIBUNAL_BY_CODE[code]

    header_window = clean_text[:1800]
    bench_location: str | None = None
    for city in _BENCH_CITIES:
        if city.lower() in header_window.lower():
            bench_location = city if "Bench" in city else f"{city} Bench"
            break
    if bench_location is None:
        bench_location = f"{spec.principal_seat} Bench"

    docket_number: str | None = None
    for pat in _TRIBUNAL_DOCKET_PATTERNS:
        m = pat.search(header_window)
        if m:
            docket_number = " ".join(m.group(0).split())
            break

    lines = clean_text.splitlines()
    jud_members, tech_members = _extract_tribunal_members(lines)

    provisions: list[str] = []
    seen_prov: set[str] = set()
    for m in _STATUTORY_PROVISION_RE.finditer(clean_text):
        prov = " ".join(m.group(0).strip(" ,.;:").split())
        if prov.lower() not in seen_prov:
            seen_prov.add(prov.lower())
            provisions.append(prov)
        if len(provisions) >= 12:
            break

    disp_code, _ = _classify_disposition(clean_text)
    non_empty_lines = [" ".join(ln.strip().split()) for ln in lines if ln.strip()]
    operative_summary = " ".join(non_empty_lines[-2:])[:360] if non_empty_lines else "Order parsed."

    return ParsedTribunalOrder(
        tribunal_code=spec.code,
        tribunal_name=spec.full_name,
        bench_location=bench_location,
        docket_number=docket_number,
        coram_judicial_members=jud_members,
        coram_technical_members=tech_members,
        statutory_provisions=provisions,
        disposition_code=disp_code,
        operative_summary=operative_summary,
    )


def _classify_motion_vehicle(text: str, title: str | None, case_number: str | None) -> str | None:
    hay = f"{title or ''}\n{case_number or ''}\n{(text or '')[:4000]}".lower()
    if any(
        k in hay
        for k in (
            "order vii rule 11",
            "order 7 rule 11",
            "o. 7 r. 11",
            "o.7 r.11",
            "rejection of plaint",
        )
    ):
        return "cpc_o7_r11"
    if any(
        k in hay
        for k in (
            "order xxxix rule",
            "order 39 rule",
            "o. 39 r. 1",
            "o.39 r.1",
            "temporary injunction",
        )
    ):
        return "cpc_o39_r1_2"
    if "arbitration" in hay or "o.m.p." in hay or "omp" in hay or "arb. p" in hay:
        if any(
            k in hay for k in ("section 34", "s. 34", "s.34", "setting aside the arbitral award")
        ):
            return "arb_s34"
        if any(k in hay for k in ("section 11", "s. 11", "s.11", "appointment of arbitrator")):
            return "arb_s11"
        if any(k in hay for k in ("section 9", "s. 9", "s.9", "omp (i)")):
            return "arb_s9"
    if "insolvency and bankruptcy" in hay or "cp (ib)" in hay or "c.p. (ib)" in hay or "ibc" in hay:
        if any(k in hay for k in ("section 9", "operational creditor", "operational debt")):
            return "ibc_s9"
        if any(k in hay for k in ("section 7", "financial creditor", "financial debt")):
            return "ibc_s7"
    if any(k in hay for k in ("section 528", "s. 528", "bharatiya nagarik suraksha")):
        if "528" in hay:
            return "bnss_s528"
    if any(k in hay for k in ("section 482", "s. 482", "inherent power", "crl.m.c")):
        return "bnss_s482"
    if any(k in hay for k in ("article 226", "w.p.(c)", "writ petition")):
        return "art_226_writ"
    if any(k in hay for k in ("article 136", "slp (c)", "special leave petition")):
        return "art_136_slp"
    return None


def _clean_judge_name(raw_name: str) -> str:
    cleaned = raw_name.strip(" ,.:;-()[]")
    for prefix in ("Hon'ble ", "Mr. ", "Ms. ", "Mrs. ", "Dr. ", "Justice ", "Shri ", "Smt. "):
        if cleaned.lower().startswith(prefix.lower()):
            cleaned = cleaned[len(prefix) :].strip()
    for suffix in (", J.", " J.", ", CJI", " CJI", ", CJ"):
        if cleaned.endswith(suffix):
            cleaned = cleaned[: -len(suffix)].strip()
    return " ".join(cleaned.split())


def _parse_json_string_list(raw: str | None) -> list[str]:
    if not raw:
        return []
    try:
        loaded = json.loads(raw)
    except (TypeError, ValueError):
        return []
    if isinstance(loaded, list):
        return [str(x).strip() for x in loaded if isinstance(x, str) and x.strip()]
    return []


def _extract_coram_and_opinions(
    doc: AuthorityDocument,
    full_text: str,
) -> tuple[int, str, str | None, list[str], list[str]]:
    """Return ``(coram_size, bench_type, author_judge, concurring_judges, dissenting_judges)``."""
    raw_judges = _parse_json_string_list(doc.judges_json)
    if not raw_judges and doc.bench_name:
        # Parse comma / 'and' separated judge names from bench_name if not a generic label
        if not any(
            generic in doc.bench_name.lower()
            for generic in (
                "division bench",
                "single bench",
                "full bench",
                "constitution bench",
                "bench",
            )
        ):
            parts = re.split(r",|\band\b", doc.bench_name)
            raw_judges = [_clean_judge_name(p) for p in parts if _clean_judge_name(p)]

    coram_judges = [_clean_judge_name(j) for j in raw_judges if _clean_judge_name(j)]

    dissenting: list[str] = []
    for m in _DISSENT_HEADER_RE.finditer(full_text):
        dname = _clean_judge_name(m.group(1))
        if dname and dname not in dissenting:
            dissenting.append(dname)
            if dname not in coram_judges:
                coram_judges.append(dname)

    explicit_concurring: list[str] = []
    for m in _CONCUR_HEADER_RE.finditer(full_text):
        cname = _clean_judge_name(m.group(1))
        if cname and cname not in explicit_concurring and cname not in dissenting:
            explicit_concurring.append(cname)
            if cname not in coram_judges:
                coram_judges.append(cname)

    author_judge: str | None = None
    for m in _AUTHOR_PER_RE.finditer(full_text):
        # Skip if that exact match line is tagged (dissenting)
        line_tail = full_text[m.end() : m.end() + 24].lower()
        if "dissenting" in line_tail:
            continue
        cand = _clean_judge_name(m.group(1))
        if cand:
            author_judge = cand
            if cand not in coram_judges:
                coram_judges.insert(0, cand)
            break

    if author_judge is None:
        m_by = _AUTHOR_BY_RE.search(full_text)
        if m_by:
            cand = _clean_judge_name(m_by.group(1))
            if cand:
                author_judge = cand
                if cand not in coram_judges:
                    coram_judges.insert(0, cand)

    is_tribunal = (doc.forum_level or "").lower() == "tribunal" or detect_tribunal_code(
        f"{doc.court_name}\n{full_text[:600]}"
    ) is not None
    if is_tribunal and not coram_judges:
        jud_m, tech_m = _extract_tribunal_members(full_text.splitlines())
        coram_judges = jud_m + tech_m

    if author_judge is None and coram_judges:
        non_dissent = [j for j in coram_judges if j not in dissenting]
        author_judge = non_dissent[0] if non_dissent else coram_judges[0]

    concurring = list(explicit_concurring)
    for j in coram_judges:
        if j != author_judge and j not in dissenting and j not in concurring:
            concurring.append(j)

    coram_size = max(len(coram_judges), 1)
    lower_header = f"{doc.bench_name or ''}\n{full_text[:1000]}".lower()
    if is_tribunal:
        bench_type = "tribunal_bench"
    elif coram_size >= 5 or "constitution bench" in lower_header:
        bench_type = "constitution_bench"
        coram_size = max(coram_size, 5)
    elif coram_size >= 3 or "full bench" in lower_header:
        bench_type = "full_bench"
        coram_size = max(coram_size, 3)
    elif coram_size == 2 or "division bench" in lower_header:
        bench_type = "division_bench"
        coram_size = max(coram_size, 2)
    else:
        bench_type = "single_bench"

    return coram_size, bench_type, author_judge, concurring, dissenting


def _build_pinpoint_page_map(
    full_text: str,
) -> tuple[dict[str, Any], list[tuple[int, int, str]]]:
    """Build `[Para N, Page M]` pinpoint locator map and return `(map_dict, paragraphs)`.

    Each item in ``paragraphs`` is ``(para_num, page_num, para_text)``.
    """
    if not full_text:
        empty_map = {
            "total_paragraphs": 0,
            "total_pages": 1,
            "has_explicit_page_markers": False,
            "para_to_page": {},
            "locators": [],
        }
        return empty_map, []

    has_explicit_pages = bool(_PAGE_MARKER_RE.search(full_text))
    current_page = 1
    max_page = 1
    char_cursor = 0

    paragraphs: list[tuple[int, int, str, int]] = []
    active_para_num: int | None = None
    active_para_page = 1
    active_para_offset = 0
    active_lines: list[str] = []

    for raw_line in full_text.splitlines(keepends=True):
        stripped = raw_line.strip()
        for pm in _PAGE_MARKER_RE.finditer(stripped):
            p_str = pm.group(1) or pm.group(2)
            if p_str:
                p_val = int(p_str)
                if 1 <= p_val <= 9999:
                    current_page = p_val
                    max_page = max(max_page, current_page)

        if not stripped:
            if active_para_num is not None and active_lines:
                paragraphs.append(
                    (
                        active_para_num,
                        active_para_page,
                        " ".join(active_lines),
                        active_para_offset,
                    )
                )
                active_para_num = None
                active_lines = []
            char_cursor += len(raw_line)
            continue

        m_para = _NUMBERED_PARA_RE.match(stripped)
        if m_para:
            if active_para_num is not None and active_lines:
                paragraphs.append(
                    (
                        active_para_num,
                        active_para_page,
                        " ".join(active_lines),
                        active_para_offset,
                    )
                )
                active_lines = []
            num_str = next((g for g in m_para.groups() if g is not None), "1")
            active_para_num = int(num_str)
            active_para_page = (
                current_page
                if has_explicit_pages
                else (char_cursor // CHARS_PER_ESTIMATED_PAGE) + 1
            )
            max_page = max(max_page, active_para_page)
            active_para_offset = char_cursor
            # Strip `[Page M]` markers out of active line only if keeping verbatim?
            # Keep exact line text so verbatim slices verify against document_text!
            active_lines.append(stripped)
        elif active_para_num is not None:
            active_lines.append(stripped)

        char_cursor += len(raw_line)

    if active_para_num is not None and active_lines:
        paragraphs.append(
            (
                active_para_num,
                active_para_page,
                " ".join(active_lines),
                active_para_offset,
            )
        )

    if not paragraphs and full_text.strip():
        est_page = current_page if has_explicit_pages else 1
        paragraphs.append((1, est_page, " ".join(full_text.strip().split()), 0))

    para_to_page: dict[str, int] = {}
    locators: list[dict[str, Any]] = []
    simple_paragraphs: list[tuple[int, int, str]] = []
    for p_num, p_page, p_text, p_off in paragraphs:
        para_to_page[str(p_num)] = p_page
        locators.append(
            {
                "paragraph_num": p_num,
                "page_num": p_page,
                "pinpoint_label": f"[Para {p_num}, Page {p_page}]",
                "char_offset": p_off,
            }
        )
        simple_paragraphs.append((p_num, p_page, p_text))

    if not has_explicit_pages:
        max_page = max(max_page, (len(full_text) // CHARS_PER_ESTIMATED_PAGE) + 1)

    return (
        {
            "total_paragraphs": len(locators),
            "total_pages": max_page,
            "has_explicit_page_markers": has_explicit_pages,
            "para_to_page": para_to_page,
            "locators": locators,
        },
        simple_paragraphs,
    )


def _find_verbatim_quote(full_text: str, candidate_para: str) -> str:
    """Guarantee a 100% verbatim substring from ``full_text``."""
    # Try sentences from candidate_para that appear verbatim in full_text
    for raw_line in full_text.splitlines():
        trimmed = raw_line.strip()
        if len(trimmed) >= 35 and trimmed in candidate_para:
            return trimmed[:360]
    cleaned_full = full_text.strip()
    return cleaned_full[: min(240, len(cleaned_full))]


def _extract_headnotes(
    full_text: str,
    paragraphs: list[tuple[int, int, str]],
) -> list[dict[str, Any]]:
    headnotes: list[dict[str, Any]] = []
    for p_num, p_page, p_text in paragraphs:
        low = p_text.lower()
        if not any(ind in low for ind in _RATIO_INDICATORS) and len(paragraphs) > 2:
            continue
        statutes = [" ".join(m.group(0).split()) for m in _STATUTORY_PROVISION_RE.finditer(p_text)][
            :5
        ]
        issue = (
            f"Interpretation and application of {', '.join(statutes[:2])}"
            if statutes
            else f"Point of law determined at Paragraph {p_num}"
        )
        verbatim = _find_verbatim_quote(full_text, p_text)
        headnotes.append(
            {
                "headnote_index": len(headnotes) + 1,
                "legal_issue": issue,
                "holding_proposition": p_text[:320],
                "verbatim_ratio_quote": verbatim,
                "verified_verbatim": verbatim in full_text,
                "paragraph_ref": f"Para {p_num}",
                "page_ref": f"Page {p_page}",
                "pinpoint_citation": f"[Para {p_num}, Page {p_page}]",
                "statutes_cited": statutes,
            }
        )
        if len(headnotes) >= 6:
            break

    if not headnotes and paragraphs:
        p_num, p_page, p_text = paragraphs[-1]
        statutes = [
            " ".join(m.group(0).split()) for m in _STATUTORY_PROVISION_RE.finditer(full_text)
        ][:4]
        verbatim = _find_verbatim_quote(full_text, p_text)
        headnotes.append(
            {
                "headnote_index": 1,
                "legal_issue": (
                    f"Determination under {statutes[0]}"
                    if statutes
                    else "Core holding of the Court"
                ),
                "holding_proposition": p_text[:320],
                "verbatim_ratio_quote": verbatim,
                "verified_verbatim": verbatim in full_text,
                "paragraph_ref": f"Para {p_num}",
                "page_ref": f"Page {p_page}",
                "pinpoint_citation": f"[Para {p_num}, Page {p_page}]",
                "statutes_cited": statutes,
            }
        )
    return headnotes


def _extract_doctrinal_quotes(
    full_text: str,
    paragraphs: list[tuple[int, int, str]],
    author_judge: str | None,
) -> list[dict[str, Any]]:
    quotes: list[dict[str, Any]] = []
    for p_num, p_page, p_text in paragraphs:
        low = p_text.lower()
        matched_tag: str | None = None
        for tag, triggers in _DOCTRINE_TAGS:
            if any(tr in low for tr in triggers):
                matched_tag = tag
                break
        if matched_tag is None and any(
            w in low for w in ("doctrine of", "test of", "settled principle", "ratio decidendi")
        ):
            matched_tag = "judicial_test_and_standard"
        if matched_tag is None:
            continue
        verbatim = _find_verbatim_quote(full_text, p_text)
        quotes.append(
            {
                "doctrine_tag": matched_tag,
                "quote_text": verbatim,
                "verified_verbatim": verbatim in full_text,
                "paragraph_ref": f"Para {p_num}",
                "page_ref": f"Page {p_page}",
                "pinpoint_label": f"[Para {p_num}, Page {p_page}]",
                "author_judge_name": author_judge,
            }
        )
        if len(quotes) >= 6:
            break
    return quotes


def _classify_counsel_entry(raw_entry: str, default_side: str) -> dict[str, Any] | None:
    cleaned = " ".join(raw_entry.strip(" ,.;:-").split())
    if len(cleaned) < 3:
        return None
    low = cleaned.lower()
    firm_markers = (
        "llp",
        "& co",
        "and co",
        "partners",
        "associates",
        "law chambers",
        "solicitors",
        "amarchand",
        "khaitan",
        "azb",
        "trilegal",
        "jsa",
        "luthra",
    )
    sr_markers = (
        "sr. adv",
        "senior advocate",
        "solicitor general",
        "attorney general",
        "asg",
        "addl. solicitor general",
    )
    if any(m in low for m in firm_markers):
        designation = "law_firm"
    elif any(m in low for m in sr_markers):
        designation = "senior_advocate"
    else:
        designation = "advocate"

    # Strip trailing role suffix for canonical entity key
    entity_name = re.sub(
        r",?\s{0,2}(?:Sr\.?\s{0,2}Adv(?:ocate)?\.?|Senior\s{1,2}Advocate|Advocate|AOR)\b.*$",
        "",
        cleaned,
        flags=re.IGNORECASE,
    ).strip(" ,.")
    if not entity_name:
        entity_name = cleaned
    for hon in ("Mr. ", "Ms. ", "Mrs. ", "Dr. ", "Shri ", "Smt. "):
        if entity_name.startswith(hon):
            entity_name = entity_name[len(hon) :].strip()

    norm_key = "-".join(re.findall(r"[a-z0-9]+", entity_name.lower()))
    if not norm_key:
        return None
    return {
        "name": entity_name,
        "raw_appearance": cleaned,
        "designation": designation,
        "party_side": default_side,
        "normalized_entity": norm_key,
    }


def _extract_counsel_appearances(doc: AuthorityDocument, full_text: str) -> list[dict[str, Any]]:
    appearances: list[dict[str, Any]] = []
    seen: set[tuple[str, str]] = set()

    def _push(entry: dict[str, Any] | None) -> None:
        if entry is None:
            return
        key = (entry["normalized_entity"], entry["party_side"])
        if key not in seen:
            seen.add(key)
            appearances.append(entry)

    for line in full_text[:2800].splitlines():
        stripped = line.strip()
        low = stripped.lower()
        side: str | None = None
        payload = ""
        for prefix, mapped_side in (
            ("for the petitioner", "petitioner"),
            ("for petitioner", "petitioner"),
            ("for the appellant", "petitioner"),
            ("for appellant", "petitioner"),
            ("for the applicant", "petitioner"),
            ("for the respondent", "respondent"),
            ("for respondent", "respondent"),
            ("for the defendant", "respondent"),
        ):
            if low.startswith(prefix):
                side = mapped_side
                colon_idx = stripped.find(":")
                payload = stripped[colon_idx + 1 :] if colon_idx >= 0 else stripped[len(prefix) :]
                break
        if side and payload:
            # Split by semicolon or 'with' / 'instructed by'
            chunks = re.split(r";|\bwith\b|\binstructed by\b", payload, flags=re.IGNORECASE)
            for chunk in chunks:
                _push(_classify_counsel_entry(chunk, side))

    for idx, adv in enumerate(_parse_json_string_list(doc.advocates_json)):
        inferred_side = "petitioner" if idx % 2 == 0 else "respondent"
        _push(_classify_counsel_entry(adv, inferred_side))

    return appearances


def _extract_filing_date(full_text: str) -> date | None:
    header = full_text[:2400]
    m_dmy = _FILING_DATE_DMY_RE.search(header)
    if m_dmy:
        day_i, mon_i, yr_i = int(m_dmy.group(1)), int(m_dmy.group(2)), int(m_dmy.group(3))
        try:
            return date(yr_i, mon_i, day_i)
        except ValueError:
            return None
    m_iso = _FILING_DATE_ISO_RE.search(header)
    if m_iso:
        yr_i, mon_i, day_i = int(m_iso.group(1)), int(m_iso.group(2)), int(m_iso.group(3))
        try:
            return date(yr_i, mon_i, day_i)
        except ValueError:
            return None
    return None


def extract_and_persist_editorial_metadata(
    session: Session,
    authority_document_id: str,
) -> AuthorityEditorialMetadata:
    """Deterministically extract and upsert ``AuthorityEditorialMetadata`` for an authority."""
    doc = session.get(AuthorityDocument, authority_document_id)
    if doc is None:
        raise NotFoundError(f"Authority document '{authority_document_id}' not found.")

    full_text = doc.document_text or doc.summary or ""
    coram_size, bench_type, author_judge, concurring, dissenting = _extract_coram_and_opinions(
        doc,
        full_text,
    )
    disposition_code, prevailing_side = _classify_disposition(
        full_text,
        outcome_label=doc.outcome_label,
    )
    motion_code = _classify_motion_vehicle(full_text, doc.title, doc.case_number)
    filing_dt = _extract_filing_date(full_text)
    disposal_days: int | None = None
    if filing_dt is not None and doc.decision_date is not None and doc.decision_date >= filing_dt:
        disposal_days = (doc.decision_date - filing_dt).days

    pinpoint_map, paragraphs = _build_pinpoint_page_map(full_text)
    headnotes = _extract_headnotes(full_text, paragraphs)
    counsel = _extract_counsel_appearances(doc, full_text)
    doctrinal_quotes = _extract_doctrinal_quotes(full_text, paragraphs, author_judge)

    meta = session.scalar(
        select(AuthorityEditorialMetadata).where(
            AuthorityEditorialMetadata.authority_document_id == doc.id
        )
    )
    if meta is None:
        meta = AuthorityEditorialMetadata(
            authority_document_id=doc.id,
            extraction_method="deterministic_layer2_v2",
        )
        session.add(meta)

    meta.coram_size = coram_size
    meta.bench_type = bench_type
    meta.author_judge_name = author_judge
    meta.concurring_judges_json = concurring
    meta.dissenting_judges_json = dissenting
    meta.disposition_code = disposition_code
    meta.prevailing_party_side = prevailing_side
    meta.motion_vehicle_code = motion_code
    meta.filing_date = filing_dt
    meta.disposal_days = disposal_days
    meta.headnotes_json = headnotes
    meta.counsel_appearances_json = counsel
    meta.doctrinal_quotes_json = doctrinal_quotes
    meta.pinpoint_page_map_json = pinpoint_map
    meta.extraction_method = "deterministic_layer2_v2"

    session.flush()
    return meta


def get_or_extract_editorial_metadata(
    session: Session,
    authority_document_id: str,
) -> AuthorityEditorialMetadata:
    """Fetch existing ``AuthorityEditorialMetadata`` or extract on demand if absent."""
    existing = session.scalar(
        select(AuthorityEditorialMetadata).where(
            AuthorityEditorialMetadata.authority_document_id == authority_document_id
        )
    )
    if existing is not None:
        return existing
    return extract_and_persist_editorial_metadata(session, authority_document_id)


__all__ = [
    "CHARS_PER_ESTIMATED_PAGE",
    "ParsedTribunalOrder",
    "TRIBUNAL_REGISTRY",
    "TribunalForumSpec",
    "detect_tribunal_code",
    "extract_and_persist_editorial_metadata",
    "get_or_extract_editorial_metadata",
    "list_tribunal_registry",
    "parse_tribunal_order",
]
