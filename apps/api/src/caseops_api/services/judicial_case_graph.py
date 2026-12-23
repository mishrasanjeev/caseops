"""Public judicial case graph, CNR/identifier normalization, lineage, RTBF, and flywheel.

Builds a tenant-independent cross-court graph over Indian judicial records:
- ``decode_cnr`` & ``normalize_identifier``: canonical O(1) identity resolution
  across Supreme Court, 25 High Courts, District Courts, and National Tribunals.
- ``classify_substantive_judgment``: gates routine 1-page adjournment/notice
  orders from burning Voyage embedding or Stage B LLM credits while retaining
  full text and docket metadata.
- ``classify_sensitivity_and_pii``: fail-closed DPDP Act 2023 / statutory
  suppression classifier (POCSO, s.376 IPC / s.64-70 BNS, Juvenile Justice,
  in-camera matrimonial, and unmasked Aadhaar/PAN/phone PII).
- ``extract_impugned_order_references`` & ``extract_fir_and_statutes``: builds
  cross-court appeal/SLP/writ/revision lineage and IPC<->BNS / CrPC<->BNSS /
  IEA<->BSA crosswalk metadata.
- ``upsert_public_case_docket``: idempotent upsert that preserves RTBF
  tombstones and auto-backlinks pending cross-court lineage edges when lower
  court dockets arrive later.
- ``execute_rtbf_takedown``: atomic SQL tombstone + pgvector chunk purge +
  GCS/local archive object purge.
- ``record_public_snapshot_from_case_tracking``: strictly public-only Tenant-to-
  Public Flywheel extracting zero tenant identifiers or private notes.
"""

from __future__ import annotations

import hashlib
import re
from dataclasses import dataclass, field
from datetime import UTC, date, datetime
from typing import Any

from sqlalchemy import delete, func, or_, select
from sqlalchemy.orm import Session

from caseops_api.core.automated_test_context import paid_providers_blocked_for_request
from caseops_api.core.settings import get_settings
from caseops_api.db.models import (
    AuthorityDocument,
    AuthorityDocumentChunk,
    Company,
    CourtRegistryCode,
    PublicCaseDocket,
    PublicCaseIdentifier,
    PublicCaseLineageEdge,
)
from caseops_api.services.corpus_archive import purge_archived_uri

# Official eCourts / ISO-IN two-letter state & court prefixes.
ECOURTS_STATE_CODES: dict[str, str] = {
    "AN": "Andaman and Nicobar Islands",
    "AP": "Andhra Pradesh",
    "AR": "Arunachal Pradesh",
    "AS": "Assam",
    "BR": "Bihar",
    "CG": "Chhattisgarh",
    "CH": "Chandigarh",
    "DD": "Dadra and Nagar Haveli and Daman and Diu",
    "DL": "Delhi",
    "DN": "Dadra and Nagar Haveli and Daman and Diu",
    "ES": "Supreme Court of India",
    "GA": "Goa",
    "GJ": "Gujarat",
    "HP": "Himachal Pradesh",
    "HR": "Haryana",
    "JH": "Jharkhand",
    "JK": "Jammu and Kashmir",
    "KA": "Karnataka",
    "KL": "Kerala",
    "LA": "Ladakh",
    "LD": "Lakshadweep",
    "MH": "Maharashtra",
    "ML": "Meghalaya",
    "MN": "Manipur",
    "MP": "Madhya Pradesh",
    "MZ": "Mizoram",
    "NL": "Nagaland",
    "OD": "Odisha",
    "OR": "Odisha",
    "PB": "Punjab",
    "PH": "Punjab and Haryana",
    "PY": "Puducherry",
    "RJ": "Rajasthan",
    "SC": "Supreme Court of India",
    "SK": "Sikkim",
    "TN": "Tamil Nadu",
    "TR": "Tripura",
    "TS": "Telangana",
    "UK": "Uttarakhand",
    "UP": "Uttar Pradesh",
    "WB": "West Bengal",
}

_CNR_FULL_RE = re.compile(r"^([A-Z]{2})([A-Z0-9]{2})([A-Z0-9]{2})(\d{6})((?:19|20)\d{2})$")
_CNR_SCAN_RE = re.compile(r"\b([A-Z]{2}[A-Z]{2}[A-Z0-9]{2}\d{6}(?:19|20)\d{2})\b")
_CASE_NO_TAIL_RE = re.compile(
    r"(?:^|[/ -])(?P<num>\d{1,7})(?: OF | ?[/-] ?)(?P<year>(?:19|20)\d{2})\b",
    re.IGNORECASE,
)

# High-value statutory crosswalk (IPC -> BNS, CrPC -> BNSS, IEA -> BSA).
_STATUTE_CROSSWALK: dict[tuple[str, str], str] = {
    ("IPC", "302"): "BNS 103",
    ("IPC", "304"): "BNS 105",
    ("IPC", "304B"): "BNS 80",
    ("IPC", "306"): "BNS 108",
    ("IPC", "307"): "BNS 109",
    ("IPC", "323"): "BNS 115",
    ("IPC", "354"): "BNS 74",
    ("IPC", "376"): "BNS 64",
    ("IPC", "406"): "BNS 316",
    ("IPC", "409"): "BNS 316(5)",
    ("IPC", "420"): "BNS 318",
    ("IPC", "467"): "BNS 338",
    ("IPC", "468"): "BNS 336(3)",
    ("IPC", "471"): "BNS 340",
    ("IPC", "498A"): "BNS 85",
    ("IPC", "506"): "BNS 351",
    ("IPC", "120B"): "BNS 61",
    ("IPC", "34"): "BNS 3(5)",
    ("CRPC", "125"): "BNSS 144",
    ("CRPC", "154"): "BNSS 173",
    ("CRPC", "156"): "BNSS 175",
    ("CRPC", "161"): "BNSS 180",
    ("CRPC", "164"): "BNSS 183",
    ("CRPC", "167"): "BNSS 187",
    ("CRPC", "173"): "BNSS 193",
    ("CRPC", "200"): "BNSS 223",
    ("CRPC", "227"): "BNSS 250",
    ("CRPC", "239"): "BNSS 262",
    ("CRPC", "313"): "BNSS 351",
    ("CRPC", "319"): "BNSS 358",
    ("CRPC", "378"): "BNSS 419",
    ("CRPC", "389"): "BNSS 430",
    ("CRPC", "397"): "BNSS 438",
    ("CRPC", "401"): "BNSS 442",
    ("CRPC", "437"): "BNSS 480",
    ("CRPC", "438"): "BNSS 482",
    ("CRPC", "439"): "BNSS 483",
    ("CRPC", "482"): "BNSS 528",
    ("IEA", "27"): "BSA 23",
    ("IEA", "32"): "BSA 26",
    ("IEA", "45"): "BSA 39",
    ("IEA", "65B"): "BSA 63",
    ("IEA", "106"): "BSA 109",
    ("IEA", "113B"): "BSA 118",
    ("IEA", "114"): "BSA 119",
}

_ROUTINE_PROCEDURAL_RE = re.compile(
    r"\b(?:list\s+(?:the\s+matter\s+)?on|re-?notify\s+on|adjourned\s+to|"
    r"put\s+up\s+on|issue\s+notice|matter\s+be\s+listed|time\s+is\s+sought|"
    r"pass(?:ed)?\s+over|none\s+appears\s+for|at\s+the\s+request\s+of\s+learned\s+counsel|"
    r"for\s+further\s+consideration\s+on|post\s+on)\b",
    re.IGNORECASE,
)
_SUBSTANTIVE_REASONING_RE = re.compile(
    r"\b(?:held\s+that|ratio\s+decidendi|order\s+is\s+set\s+aside|"
    r"judgment\s+is\s+set\s+aside|appeal\s+is\s+(?:allowed|dismissed|partly\s+allowed)|"
    r"petition\s+is\s+(?:allowed|dismissed|disposed)|bail\s+is\s+(?:granted|rejected|refused)|"
    r"in\s+view\s+of\s+the\s+aforesaid|we\s+are\s+of\s+the\s+(?:considered\s+)?(?:view|opinion)|"
    r"this\s+court\s+is\s+of\s+the\s+(?:view|opinion)|impugned\s+(?:order|judgment)|"
    r"article\s+\d+|section\s+\d+|prima\s+facie|\(\d{4}\)\s+\d+\s+scc|\bair\s+\d{4}\b|"
    r"\b\d{4}\s+insc\s+\d+)\b",
    re.IGNORECASE,
)

_POCSO_RE = re.compile(
    r"\b(?:pocso|protection\s+of\s+children\s+from\s+sexual\s+offences)\b",
    re.IGNORECASE,
)
_SEXUAL_OFFENCE_RE = re.compile(
    r"\b(?:section\s+376[a-z]?(?:\(\d+\))?\s*(?:of\s+(?:the\s+)?)?(?:ipc|indian\s+penal\s+code)|"
    r"376[a-z]?\s*ipc|section\s+228a\s*ipc|section\s+(?:64|65|66|67|68|69|70|72)\s*(?:of\s+(?:the\s+)?)?bns)\b",
    re.IGNORECASE,
)
_JUVENILE_RE = re.compile(
    r"\b(?:juvenile\s+justice\s*\(care\s+and\s+protection|child\s+in\s+conflict\s+with\s+law|"
    r"juvenile\s+justice\s+board)\b",
    re.IGNORECASE,
)
_IN_CAMERA_MATRIMONIAL_RE = re.compile(
    r"\b(?:in[\s-]+camera\s+(?:proceeding|hearing|trial)|section\s+22\s+of\s+the\s+hindu\s+marriage\s+act)\b",
    re.IGNORECASE,
)
_MASKING_MARKER_RE = re.compile(
    r"\b(?:prosecutrix|victim\s+['\"]?[a-z]{1,3}['\"]?|name\s+(?:withheld|masked|redacted)|"
    r"identity\s+(?:withheld|masked|concealed|not\s+disclosed)|pseudonym|"
    r"\b(?:abc|xyz|xxx)\s+v\.?\s+|\bx\s+v\.?\s+state)\b",
    re.IGNORECASE,
)
_UNMASKED_MINOR_OR_VICTIM_RE = re.compile(
    r"(?:\bminor\s+(?:victim|girl)\s+[A-Z][a-z]{2,}(?:\s+[A-Z][a-z]{2,})?|"
    r"\b(?:daughter|d/o|son|s/o)\s+of\s+[A-Z][a-z]{2,}[^.\n]{0,40}\baged\s+(?:[1-9]|1[0-7])\s+years?\b|"
    r"\baged\s+(?:[1-9]|1[0-7])\s+years?\s*,?\s*(?:r/o|resident\s+of)\b|"
    r"\bvictim\s+[A-Z][a-z]{2,}\s+[A-Z][a-z]{2,}\s*,?\s*(?:r/o|resident\s+of|aged\s+\d+))",
)
_AADHAAR_RE = re.compile(
    r"\b(?:aadhaar|aadhar|uid)\s*(?:no\.?|number)?\s*[:#-]?\s*(\d{4}\s?\d{4}\s?\d{4})\b",
    re.IGNORECASE,
)
_PAN_RE = re.compile(
    r"\b(?:pan\s*(?:no\.?|number|card)?\s*[:#-]?\s*)([A-Z]{5}\d{4}[A-Z])\b", re.IGNORECASE
)
_MOBILE_RE = re.compile(
    r"\b(?:mobile|phone|contact)\s*(?:no\.?|number)?\s*[:#-]?\s*(?:\+91[\s-]?)?([6-9]\d{9})\b",
    re.IGNORECASE,
)

_LINEAGE_PATTERNS: tuple[tuple[str, re.Pattern[str]], ...] = (
    (
        "arises_from",
        re.compile(
            r"(?:aris(?:es|ing)\s+out\s+of|impugned\s+(?:judgment|order)|"
            r"against\s+the\s+(?:judgment|order))"
            r"(?:[^.\n;]|\.(?!\s+[A-Z])){0,180}?\bin\s+"
            r"(?P<case_no>(?:(?:W\.?P\.?|C\.?W\.?P\.?|Crl\.?\s*(?:A\.?|Appeal|Misc\.?|Rev\.?|M\.?C\.?|O\.?P\.?)|"
            r"Civil\s+(?:Appeal|Misc\.?|Suit|Rev\.?)|S\.?L\.?P\.?|L\.?P\.?A\.?|R\.?S\.?A\.?|F\.?A\.?O\.?|"
            r"S\.?A\.?|O\.?S\.?|C\.?S\.?|Sessions\s+(?:Case|Trial)|S\.?T\.?|G\.?R\.?|Case\s+Crime|"
            r"Special\s+Leave\s+Petition|Writ\s+Petition|Criminal\s+Appeal|M\.?A\.?C\.?T\.?|O\.?A\.?|C\.?P\.?)"
            r"\s*(?:\([^)]{1,20}\))?\s*(?:No\.?\s*)?\d{1,7}\s*(?:of|/|-)\s*(?:19|20)\d{2}))",
            re.IGNORECASE,
        ),
    ),
    (
        "slp_from",
        re.compile(
            r"(?P<case_no>(?:S\.?L\.?P\.?|Special\s+Leave\s+Petition)\s*"
            r"(?:\([^)]{1,20}\))?\s*(?:No\.?\s*)?\d{1,7}\s*(?:of|/|-)\s*(?:19|20)\d{2})",
            re.IGNORECASE,
        ),
    ),
)
_COURT_MENTION_RE = re.compile(
    r"\b(?:High\s+Court\s+of\s+[A-Z][A-Za-z\s&]{2,40}|"
    r"[A-Z][A-Za-z\s&]{2,30}\s+High\s+Court|"
    r"District\s+(?:and\s+Sessions\s+)?Court[,\s]+[A-Z][A-Za-z\s]{2,30}|"
    r"Sessions\s+Judge[,\s]+[A-Z][A-Za-z\s]{2,30}|"
    r"NCLT[,\s]+[A-Z][A-Za-z\s]{2,25}|NCLAT|ITAT|NGT|CAT|NCDRC)\b"
)
_ORDER_DATE_RE = re.compile(
    r"\bdated\s+(\d{1,2})[./-](\d{1,2})[./-]((?:19|20)\d{2})\b",
    re.IGNORECASE,
)

_FIR_RE = re.compile(
    r"\b(?:F\.?I\.?R\.?|Crime|Case\s+Crime)\s*(?:No\.?\s*)?(\d{1,6})\s*(?:of|/|-)\s*((?:19|20)\d{2})\b",
    re.IGNORECASE,
)
_POLICE_STATION_RE = re.compile(
    r"\b(?:P\.?S\.?|Police\s+Station)\s*[:\-]?\s*([A-Za-z][A-Za-z\s.-]{1,40}?)"
    r"(?=[,\n;.]|\s+(?:District|Dist\.?|under|u/s|dated|for|in)\b|$)",
    re.IGNORECASE,
)
_SECTION_ACT_RE = re.compile(
    r"\b(?:Section|Sec\.?|S\.?|u/s)\s*(\d+[A-Za-z]?(?:\(\d+\))?)\s*(?:of\s+(?:the\s+)?)?"
    r"(IPC|I\.P\.C\.?|Indian\s+Penal\s+Code|BNS|Bharatiya\s+Nyaya\s+Sanhita|"
    r"Cr\.?P\.?C\.?|Code\s+of\s+Criminal\s+Procedure|BNSS|Bharatiya\s+Nagarik\s+Suraksha\s+Sanhita|"
    r"IEA|Indian\s+Evidence\s+Act|BSA|Bharatiya\s+Sakshya\s+Adhiniyam|"
    r"CPC|C\.P\.C\.?|NI\s+Act|Negotiable\s+Instruments\s+Act|IBC|POCSO|NDPS|Arbitration\s+and\s+Conciliation\s+Act)\b",
    re.IGNORECASE,
)

_MOCK_PROVIDERS = frozenset({"mock", "disabled", "offline", "test", "noop"})


@dataclass(frozen=True, slots=True)
class DecodedCnr:
    normalized_cnr: str
    cnr_prefix: str
    state_code: str
    state_name: str | None
    district_or_unit_code: str
    establishment_code: str
    serial_number: str
    year: int
    inferred_forum_level: str


@dataclass(frozen=True, slots=True)
class SensitivityAssessment:
    status: str  # "public" | "held_sensitive"
    categories: tuple[str, ...] = ()
    pii_signals: tuple[str, ...] = ()
    has_masking_markers: bool = False


@dataclass(frozen=True, slots=True)
class ExtractedLineageRef:
    relation_type: str
    target_identifier_kind: str
    target_identifier_raw: str
    target_identifier_norm: str
    target_court_name: str | None = None
    target_order_date: date | None = None
    confidence: int = 85
    excerpt: str | None = None


@dataclass(slots=True)
class PublicDocketUpsertInput:
    court_name: str
    forum_level: str
    source_key: str
    cnr_number: str | None = None
    case_number: str | None = None
    case_type: str | None = None
    case_year: int | None = None
    filing_number: str | None = None
    registration_number: str | None = None
    diary_number: str | None = None
    neutral_citation: str | None = None
    reported_citations: list[str] = field(default_factory=list)
    provider_case_id: str | None = None
    court_registry_code: str | None = None
    bench_name: str | None = None
    state_name: str | None = None
    district_name: str | None = None
    case_title: str | None = None
    current_status: str | None = None
    current_stage: str | None = None
    disposal_nature: str | None = None
    filing_date: date | None = None
    registration_date: date | None = None
    decision_date: date | None = None
    next_hearing_date: date | None = None
    parties: dict[str, Any] | list[Any] | None = None
    advocates: dict[str, Any] | list[Any] | None = None
    judges: list[str] | None = None
    acts_sections: list[dict[str, Any]] | list[str] | None = None
    fir_details: dict[str, Any] | None = None
    source_url: str | None = None
    content_hash: str | None = None
    sensitivity_status: str = "public"
    lineage_refs: list[ExtractedLineageRef] = field(default_factory=list)


@dataclass(frozen=True, slots=True)
class RtbfTakedownResult:
    dockets_removed: int
    documents_removed: int
    chunks_deleted: int
    archive_objects_purged: int
    affected_docket_ids: tuple[str, ...]
    affected_document_ids: tuple[str, ...]


def decode_cnr(cnr: str | None) -> DecodedCnr | None:
    """Validate and decode a 16-character Indian eCourts / SC CNR number."""
    if not cnr:
        return None
    cleaned = re.sub(r"[^A-Za-z0-9]", "", cnr).upper()
    match = _CNR_FULL_RE.fullmatch(cleaned)
    if not match:
        return None
    state_code, unit_code, est_code, serial, year_str = match.groups()
    if state_code not in ECOURTS_STATE_CODES:
        return None
    cnr_prefix = f"{state_code}{unit_code}{est_code}"
    if cnr_prefix.startswith(("ESCR", "SCIN")):
        forum_level = "supreme_court"
    elif unit_code == "HC":
        forum_level = "high_court"
    else:
        forum_level = "district_court"
    return DecodedCnr(
        normalized_cnr=cleaned,
        cnr_prefix=cnr_prefix,
        state_code=state_code,
        state_name=ECOURTS_STATE_CODES.get(state_code),
        district_or_unit_code=unit_code,
        establishment_code=est_code,
        serial_number=serial,
        year=int(year_str),
        inferred_forum_level=forum_level,
    )


def extract_cnr_candidates(text: str | None) -> list[str]:
    """Return unique valid 16-character CNRs found in text or filenames."""
    if not text:
        return []
    found: list[str] = []
    seen: set[str] = set()
    for match in _CNR_SCAN_RE.finditer(text.upper()):
        decoded = decode_cnr(match.group(1))
        if decoded and decoded.normalized_cnr not in seen:
            seen.add(decoded.normalized_cnr)
            found.append(decoded.normalized_cnr)
    return found


def normalize_identifier(kind: str, value: str | None) -> str:
    """Return canonical uppercase lookup key for a CNR, case number, or citation."""
    raw = (value or "").strip()
    if not raw:
        return ""
    k = (kind or "").strip().lower()
    if k == "cnr":
        return "".join(ch for ch in raw.upper() if ch.isalnum())
    if k == "neutral_citation":
        collapsed = " ".join(raw.upper().split())
        return ":".join(part.strip() for part in collapsed.split(":"))
    if k in {"case_number", "filing_number", "registration_number", "diary_number"}:
        cleaned = " ".join(raw.split())[:255]
        match = _CASE_NO_TAIL_RE.search(cleaned)
        if match:
            prefix_part = cleaned[: match.start()].strip(" /.-")
            upper_prefix = prefix_part.upper()
            for suffix in (" NOS.", " NOS", " NO.", " NO"):
                if upper_prefix.endswith(suffix):
                    prefix_part = prefix_part[: -len(suffix)].strip(" /.-")
                    break
            norm_prefix = "".join(ch for ch in prefix_part.upper() if ch.isalnum())
            num = str(int(match.group("num")))  # strip leading zeros
            year = match.group("year")
            if norm_prefix:
                return f"{norm_prefix}/{num}/{year}"
        return "".join(ch for ch in raw.upper() if ch.isalnum() or ch == "/")
    return " ".join(raw.upper().split())


def classify_substantive_judgment(
    text: str | None,
    *,
    disposal_nature: str | None = None,
    document_type: str = "judgment",
) -> tuple[bool, str]:
    """Return ``(is_substantive, reason)`` to gate routine adjournments from paid embedding."""
    if document_type not in {"judgment", "order"}:
        return True, "non_order_authority"
    stripped = (text or "").strip()
    if len(stripped) < 400:
        return False, "too_short"
    if len(stripped) < 1500:
        has_routine = bool(_ROUTINE_PROCEDURAL_RE.search(stripped))
        has_substantive = bool(_SUBSTANTIVE_REASONING_RE.search(stripped))
        disposal_lower = (disposal_nature or "").strip().lower()
        if (
            has_routine
            and not has_substantive
            and disposal_lower
            not in {
                "allowed",
                "dismissed",
                "partly allowed",
                "quashed",
                "convicted",
                "acquitted",
            }
        ):
            return False, "routine_procedural_order"
    return True, "substantive"


def classify_sensitivity_and_pii(
    text: str | None,
    *,
    title: str | None = None,
    forum_level: str | None = None,
    acts_sections: list[str] | None = None,
) -> SensitivityAssessment:
    """Fail-closed statutory suppression & PII detector (DPDP Act 2023 / s.228A IPC / POCSO)."""
    haystack = "\n".join(
        part for part in (title or "", " ".join(acts_sections or []), (text or "")[:40_000]) if part
    )
    if not haystack.strip():
        return SensitivityAssessment(status="public")

    categories: list[str] = []
    if _POCSO_RE.search(haystack):
        categories.append("pocso")
    if _SEXUAL_OFFENCE_RE.search(haystack):
        categories.append("sexual_offence_s376_bns64")
    if _JUVENILE_RE.search(haystack):
        categories.append("juvenile_justice")
    if _IN_CAMERA_MATRIMONIAL_RE.search(haystack):
        categories.append("in_camera_matrimonial")

    pii_signals: list[str] = []
    if _UNMASKED_MINOR_OR_VICTIM_RE.search(haystack):
        pii_signals.append("unmasked_minor_or_victim_identity")
    if _AADHAAR_RE.search(haystack):
        pii_signals.append("aadhaar_number")
    if _PAN_RE.search(haystack):
        pii_signals.append("pan_number")
    if _MOBILE_RE.search(haystack):
        pii_signals.append("phone_number")

    has_masking = bool(_MASKING_MARKER_RE.search(haystack))
    is_sc = (forum_level or "").strip().lower() == "supreme_court"

    hold = False
    if "unmasked_minor_or_victim_identity" in pii_signals and categories:
        hold = True
    elif (
        ("pocso" in categories or "juvenile_justice" in categories)
        and not is_sc
        and not has_masking
    ):
        hold = True
    elif ("sexual_offence_s376_bns64" in categories or "in_camera_matrimonial" in categories) and (
        "aadhaar_number" in pii_signals or "phone_number" in pii_signals
    ):
        hold = True

    return SensitivityAssessment(
        status="held_sensitive" if hold else "public",
        categories=tuple(categories),
        pii_signals=tuple(pii_signals),
        has_masking_markers=has_masking,
    )


def _parse_ddmmyyyy(day: str, month: str, year: str) -> date | None:
    try:
        return date(int(year), int(month), int(day))
    except ValueError:
        return None


def extract_impugned_order_references(
    text: str | None,
    *,
    own_cnr: str | None = None,
    own_case_number: str | None = None,
) -> list[ExtractedLineageRef]:
    """Extract cross-court appeal/SLP/writ/revision references from judgment prose."""
    if not text:
        return []
    sample = text[:25_000]
    own_cnr_norm = normalize_identifier("cnr", own_cnr)
    own_case_norm = normalize_identifier("case_number", own_case_number)
    refs: list[ExtractedLineageRef] = []
    seen: set[tuple[str, str]] = set()

    for rel_type, pattern in _LINEAGE_PATTERNS:
        for match in pattern.finditer(sample):
            raw_case = re.sub(r"\s+", " ", match.group("case_no")).strip()
            norm_case = normalize_identifier("case_number", raw_case)
            if not norm_case or norm_case == own_case_norm:
                continue
            key = (rel_type, norm_case)
            if key in seen:
                continue
            seen.add(key)
            window_start = max(0, match.start() - 120)
            window_end = min(len(sample), match.end() + 120)
            window = re.sub(r"\s+", " ", sample[window_start:window_end]).strip()
            court_match = _COURT_MENTION_RE.search(window)
            date_match = _ORDER_DATE_RE.search(window)
            order_date = _parse_ddmmyyyy(*date_match.groups()) if date_match is not None else None
            refs.append(
                ExtractedLineageRef(
                    relation_type=rel_type,
                    target_identifier_kind="case_number",
                    target_identifier_raw=raw_case[:255],
                    target_identifier_norm=norm_case[:255],
                    target_court_name=court_match.group(0).strip()[:255] if court_match else None,
                    target_order_date=order_date,
                    confidence=85,
                    excerpt=window[:480],
                )
            )

    for cnr in extract_cnr_candidates(sample):
        if cnr == own_cnr_norm:
            continue
        key = ("arises_from", cnr)
        if key in seen:
            continue
        seen.add(key)
        refs.append(
            ExtractedLineageRef(
                relation_type="arises_from",
                target_identifier_kind="cnr",
                target_identifier_raw=cnr,
                target_identifier_norm=cnr,
                confidence=95,
            )
        )
    return refs


def _canonical_act_code(raw_act: str) -> str:
    low = re.sub(r"[^a-z]", "", (raw_act or "").lower())
    if low in {"ipc", "indianpenalcode"}:
        return "IPC"
    if low in {"bns", "bharatiyanyayasanhita"}:
        return "BNS"
    if low in {"crpc", "codeofcriminalprocedure"}:
        return "CRPC"
    if low in {"bnss", "bharatiyanagariksurakshasanhita"}:
        return "BNSS"
    if low in {"iea", "indianevidenceact"}:
        return "IEA"
    if low in {"bsa", "bharatiyasakshyaadhiniyam"}:
        return "BSA"
    if low == "cpc":
        return "CPC"
    if low in {"niact", "negotiableinstrumentsact"}:
        return "NI_ACT"
    return raw_act.strip().upper()


def extract_fir_and_statutes(
    text: str | None,
) -> tuple[dict[str, Any] | None, list[dict[str, str]]]:
    """Extract FIR metadata and statute sections with IPC/CrPC/IEA -> BNS/BNSS/BSA crosswalks."""
    if not text:
        return None, []
    sample = text[:30_000]
    fir_info: dict[str, Any] | None = None
    fir_match = _FIR_RE.search(sample)
    if fir_match:
        fir_info = {
            "fir_number": fir_match.group(1),
            "fir_year": int(fir_match.group(2)),
        }
        ps_match = _POLICE_STATION_RE.search(sample)
        if ps_match:
            fir_info["police_station"] = ps_match.group(1).strip()

    statutes: list[dict[str, str]] = []
    seen_stat: set[tuple[str, str]] = set()
    for match in _SECTION_ACT_RE.finditer(sample):
        sec = match.group(1).upper()
        act = _canonical_act_code(match.group(2))
        key = (act, sec)
        if key in seen_stat:
            continue
        seen_stat.add(key)
        entry: dict[str, str] = {"act": act, "section": sec}
        crosswalk = _STATUTE_CROSSWALK.get((act, sec.split("(")[0]))
        if crosswalk:
            entry["new_code_equivalent"] = crosswalk
        statutes.append(entry)
        if len(statutes) >= 40:
            break
    return fir_info, statutes


def _canonical_docket_key(
    *,
    normalized_cnr: str | None,
    court_name: str,
    normalized_case_number: str | None,
    neutral_citation: str | None,
    diary_number: str | None,
) -> str:
    if normalized_cnr:
        return f"cnr:{normalized_cnr}"
    if neutral_citation:
        norm_nc = normalize_identifier("neutral_citation", neutral_citation)
        if norm_nc:
            digest = hashlib.sha256(f"nc|{norm_nc}".encode()).hexdigest()[:32]
            return f"nc:{digest}"
    basis = "|".join(
        [
            (court_name or "").strip().lower(),
            normalized_case_number or "",
            normalize_identifier("diary_number", diary_number) if diary_number else "",
        ]
    )
    digest = hashlib.sha256(basis.encode()).hexdigest()[:32]
    return f"court_case:{digest}"


def _resolve_court_registry(
    session: Session,
    *,
    cnr_prefix: str | None,
    court_registry_code: str | None,
    court_name: str,
) -> CourtRegistryCode | None:
    if cnr_prefix:
        row = session.scalar(
            select(CourtRegistryCode).where(
                CourtRegistryCode.code_system == "cnr_prefix",
                CourtRegistryCode.code_value == cnr_prefix,
            )
        )
        if row is not None:
            return row
    if court_registry_code:
        normalized_code = court_registry_code.strip().replace("~", "_")
        row = session.scalar(
            select(CourtRegistryCode).where(
                CourtRegistryCode.code_value == normalized_code,
            )
        )
        if row is not None:
            return row
    if court_name:
        row = session.scalar(
            select(CourtRegistryCode).where(
                func.lower(CourtRegistryCode.court_name) == court_name.strip().lower()
            )
        )
        if row is not None:
            return row
    return None


def upsert_public_case_docket(
    session: Session,
    payload: PublicDocketUpsertInput,
    *,
    link_authority_document: AuthorityDocument | None = None,
) -> PublicCaseDocket:
    """Idempotently upsert a public docket, all identifiers, and cross-court lineage edges.

    If a docket already exists with ``takedown_status='removed'``, its RTBF
    tombstone is strictly preserved and no redacted PII fields are repopulated.
    """
    now = datetime.now(UTC)
    decoded_cnr = decode_cnr(payload.cnr_number)
    norm_cnr = (
        decoded_cnr.normalized_cnr
        if decoded_cnr
        else (normalize_identifier("cnr", payload.cnr_number) if payload.cnr_number else None)
    )
    if norm_cnr and len(norm_cnr) > 32:
        norm_cnr = norm_cnr[:32]
    norm_case = normalize_identifier("case_number", payload.case_number) or None
    norm_nc = normalize_identifier("neutral_citation", payload.neutral_citation) or None

    registry = _resolve_court_registry(
        session,
        cnr_prefix=decoded_cnr.cnr_prefix if decoded_cnr else None,
        court_registry_code=payload.court_registry_code,
        court_name=payload.court_name,
    )

    resolved_court_name = (
        payload.court_name.strip()
        if payload.court_name and payload.court_name.strip()
        else (registry.court_name if registry else "Unknown Court")
    )[:255]
    resolved_forum_level = (
        payload.forum_level.strip()
        if payload.forum_level and payload.forum_level.strip()
        else (
            registry.forum_level
            if registry
            else (decoded_cnr.inferred_forum_level if decoded_cnr else "high_court")
        )
    )[:40]
    resolved_state = (
        payload.state_name
        or (registry.state_name if registry else None)
        or (decoded_cnr.state_name if decoded_cnr else None)
    )
    canonical_key = _canonical_docket_key(
        normalized_cnr=norm_cnr,
        court_name=resolved_court_name,
        normalized_case_number=norm_case,
        neutral_citation=norm_nc,
        diary_number=payload.diary_number,
    )

    docket: PublicCaseDocket | None = None
    if norm_cnr:
        docket = session.scalar(
            select(PublicCaseDocket).where(PublicCaseDocket.normalized_cnr == norm_cnr)
        )
    if docket is None:
        docket = session.scalar(
            select(PublicCaseDocket).where(PublicCaseDocket.canonical_docket_key == canonical_key)
        )
    if docket is None and norm_nc:
        ident = session.scalar(
            select(PublicCaseIdentifier).where(
                PublicCaseIdentifier.identifier_kind == "neutral_citation",
                PublicCaseIdentifier.normalized_value == norm_nc,
            )
        )
        if ident is not None:
            docket = session.get(PublicCaseDocket, ident.docket_id)
    if docket is None and norm_case:
        court_scope = resolved_court_name.lower()[:120]
        ident = session.scalar(
            select(PublicCaseIdentifier).where(
                PublicCaseIdentifier.identifier_kind == "case_number",
                PublicCaseIdentifier.normalized_value == norm_case,
                PublicCaseIdentifier.court_scope == court_scope,
            )
        )
        if ident is not None:
            docket = session.get(PublicCaseDocket, ident.docket_id)

    case_year = payload.case_year or (decoded_cnr.year if decoded_cnr else None)
    if case_year is None and norm_case and "/" in norm_case:
        tail = norm_case.rsplit("/", 1)[-1]
        if tail.isdigit() and 1900 <= int(tail) <= 2100:
            case_year = int(tail)

    if docket is None:
        docket = PublicCaseDocket(
            canonical_docket_key=canonical_key,
            cnr_number=norm_cnr,
            normalized_cnr=norm_cnr,
            case_number=payload.case_number[:255] if payload.case_number else None,
            normalized_case_number=norm_case[:255] if norm_case else None,
            case_type=payload.case_type[:80] if payload.case_type else None,
            case_year=case_year,
            filing_number=payload.filing_number[:120] if payload.filing_number else None,
            registration_number=(
                payload.registration_number[:120] if payload.registration_number else None
            ),
            diary_number=payload.diary_number[:120] if payload.diary_number else None,
            neutral_citation=payload.neutral_citation[:255] if payload.neutral_citation else None,
            court_id=registry.court_id if registry else None,
            bench_id=registry.bench_id if registry else None,
            forum_catalog_entry_id=registry.forum_catalog_entry_id if registry else None,
            court_registry_code=(
                (payload.court_registry_code or (registry.code_value if registry else None))
                or (decoded_cnr.cnr_prefix if decoded_cnr else None)
            ),
            court_name=resolved_court_name,
            bench_name=(payload.bench_name or (registry.bench_name if registry else None)),
            forum_level=resolved_forum_level,
            state_name=resolved_state[:120] if resolved_state else None,
            district_name=payload.district_name[:120] if payload.district_name else None,
            case_title=payload.case_title[:500] if payload.case_title else None,
            current_status=payload.current_status[:80] if payload.current_status else None,
            current_stage=payload.current_stage[:160] if payload.current_stage else None,
            disposal_nature=payload.disposal_nature[:160] if payload.disposal_nature else None,
            filing_date=payload.filing_date,
            registration_date=payload.registration_date,
            decision_date=payload.decision_date,
            next_hearing_date=payload.next_hearing_date,
            parties_json=payload.parties,
            advocates_json=payload.advocates,
            judges_json=payload.judges,
            acts_sections_json=payload.acts_sections,
            fir_details_json=payload.fir_details,
            source_key=payload.source_key[:120],
            source_url=payload.source_url[:512] if payload.source_url else None,
            content_hash=payload.content_hash[:64] if payload.content_hash else None,
            sensitivity_status=(
                payload.sensitivity_status
                if payload.sensitivity_status in {"public", "held_sensitive", "redacted"}
                else "public"
            ),
            takedown_status="active",
            last_seen_at=now,
        )
        session.add(docket)
        session.flush()
    else:
        # Strictly preserve RTBF takedown tombstone: never overwrite scrubbed PII.
        docket.last_seen_at = now
        if docket.takedown_status != "removed":
            if norm_cnr and not docket.normalized_cnr:
                conflict = session.scalar(
                    select(PublicCaseDocket.id).where(
                        PublicCaseDocket.normalized_cnr == norm_cnr,
                        PublicCaseDocket.id != docket.id,
                    )
                )
                if conflict is None:
                    docket.cnr_number = norm_cnr
                    docket.normalized_cnr = norm_cnr
            if payload.case_number and not docket.case_number:
                docket.case_number = payload.case_number[:255]
                docket.normalized_case_number = norm_case[:255] if norm_case else None
            if payload.case_type and not docket.case_type:
                docket.case_type = payload.case_type[:80]
            if case_year and not docket.case_year:
                docket.case_year = case_year
            if payload.filing_number and not docket.filing_number:
                docket.filing_number = payload.filing_number[:120]
            if payload.registration_number and not docket.registration_number:
                docket.registration_number = payload.registration_number[:120]
            if payload.diary_number and not docket.diary_number:
                docket.diary_number = payload.diary_number[:120]
            if payload.neutral_citation and not docket.neutral_citation:
                docket.neutral_citation = payload.neutral_citation[:255]
            if registry:
                if not docket.court_id and registry.court_id:
                    docket.court_id = registry.court_id
                if not docket.bench_id and registry.bench_id:
                    docket.bench_id = registry.bench_id
                if not docket.forum_catalog_entry_id and registry.forum_catalog_entry_id:
                    docket.forum_catalog_entry_id = registry.forum_catalog_entry_id
            if payload.bench_name and not docket.bench_name:
                docket.bench_name = payload.bench_name[:255]
            if resolved_state and not docket.state_name:
                docket.state_name = resolved_state[:120]
            if payload.district_name and not docket.district_name:
                docket.district_name = payload.district_name[:120]
            if payload.case_title and not docket.case_title:
                docket.case_title = payload.case_title[:500]
            if payload.current_status:
                docket.current_status = payload.current_status[:80]
            if payload.current_stage:
                docket.current_stage = payload.current_stage[:160]
            if payload.disposal_nature:
                docket.disposal_nature = payload.disposal_nature[:160]
            if payload.filing_date and not docket.filing_date:
                docket.filing_date = payload.filing_date
            if payload.registration_date and not docket.registration_date:
                docket.registration_date = payload.registration_date
            if payload.decision_date and not docket.decision_date:
                docket.decision_date = payload.decision_date
            if payload.next_hearing_date:
                docket.next_hearing_date = payload.next_hearing_date
            if payload.parties and not docket.parties_json:
                docket.parties_json = payload.parties
            if payload.advocates and not docket.advocates_json:
                docket.advocates_json = payload.advocates
            if payload.judges and not docket.judges_json:
                docket.judges_json = payload.judges
            if payload.acts_sections and not docket.acts_sections_json:
                docket.acts_sections_json = payload.acts_sections
            if payload.fir_details and not docket.fir_details_json:
                docket.fir_details_json = payload.fir_details
            if payload.source_url and not docket.source_url:
                docket.source_url = payload.source_url[:512]
            if payload.content_hash:
                docket.content_hash = payload.content_hash[:64]
            if payload.sensitivity_status == "held_sensitive":
                docket.sensitivity_status = "held_sensitive"
        session.add(docket)
        session.flush()

    # Register normalized O(1) identifiers for this docket.
    court_scope = resolved_court_name.lower()[:120]
    ident_candidates: list[tuple[str, str, str | None, bool]] = []
    if norm_cnr:
        ident_candidates.append(("cnr", norm_cnr, "global", True))
    if payload.case_number:
        ident_candidates.append(("case_number", payload.case_number, court_scope, True))
    if payload.filing_number:
        ident_candidates.append(("filing_number", payload.filing_number, court_scope, False))
    if payload.registration_number:
        ident_candidates.append(
            ("registration_number", payload.registration_number, court_scope, False)
        )
    if payload.diary_number:
        ident_candidates.append(("diary_number", payload.diary_number, court_scope, False))
    if payload.neutral_citation:
        ident_candidates.append(("neutral_citation", payload.neutral_citation, "global", True))
    if payload.provider_case_id:
        ident_candidates.append(("provider_case_id", payload.provider_case_id, court_scope, False))
    for rep in payload.reported_citations:
        if rep and rep.strip():
            ident_candidates.append(("reported_citation", rep.strip(), "global", False))

    registered_norms: set[str] = set()
    for kind, raw_val, scope_val, is_primary in ident_candidates:
        norm_val = normalize_identifier(kind, raw_val)
        if not norm_val:
            continue
        norm_val = norm_val[:255]
        registered_norms.add(norm_val)
        existing_ident = session.scalar(
            select(PublicCaseIdentifier).where(
                PublicCaseIdentifier.docket_id == docket.id,
                PublicCaseIdentifier.identifier_kind == kind,
                PublicCaseIdentifier.normalized_value == norm_val,
            )
        )
        if existing_ident is None:
            session.add(
                PublicCaseIdentifier(
                    docket_id=docket.id,
                    identifier_kind=kind,
                    raw_value=raw_val[:255],
                    normalized_value=norm_val,
                    court_scope=scope_val,
                    source_key=payload.source_key[:120],
                    is_primary=is_primary,
                )
            )
    session.flush()

    # Auto-backlink any previously unresolved incoming lineage edges pointing to this docket!
    if registered_norms:
        pending_edges = list(
            session.scalars(
                select(PublicCaseLineageEdge).where(
                    PublicCaseLineageEdge.target_docket_id.is_(None),
                    PublicCaseLineageEdge.target_identifier_norm.in_(sorted(registered_norms)),
                    PublicCaseLineageEdge.source_docket_id != docket.id,
                )
            )
        )
        for edge in pending_edges:
            edge.target_docket_id = docket.id
            session.add(edge)

    # Upsert outgoing cross-court lineage edges (e.g. SC -> HC or HC -> District Court).
    for ref in payload.lineage_refs:
        if not ref.target_identifier_norm:
            continue
        target_docket_id: str | None = None
        matched_ident = session.scalar(
            select(PublicCaseIdentifier).where(
                PublicCaseIdentifier.normalized_value == ref.target_identifier_norm,
                PublicCaseIdentifier.docket_id != docket.id,
            )
        )
        if matched_ident is not None:
            target_docket_id = matched_ident.docket_id
        existing_edge = session.scalar(
            select(PublicCaseLineageEdge).where(
                PublicCaseLineageEdge.source_docket_id == docket.id,
                PublicCaseLineageEdge.relation_type == ref.relation_type,
                PublicCaseLineageEdge.target_identifier_norm == ref.target_identifier_norm,
            )
        )
        if existing_edge is None:
            session.add(
                PublicCaseLineageEdge(
                    source_docket_id=docket.id,
                    target_docket_id=target_docket_id,
                    relation_type=ref.relation_type[:48],
                    target_identifier_kind=ref.target_identifier_kind[:40],
                    target_identifier_raw=ref.target_identifier_raw[:255],
                    target_identifier_norm=ref.target_identifier_norm[:255],
                    target_court_name=(
                        ref.target_court_name[:255] if ref.target_court_name else None
                    ),
                    target_order_date=ref.target_order_date,
                    confidence=ref.confidence,
                    evidence_authority_id=(
                        link_authority_document.id if link_authority_document is not None else None
                    ),
                    evidence_excerpt=ref.excerpt[:500] if ref.excerpt else None,
                    source_key=payload.source_key[:120],
                )
            )
        elif existing_edge.target_docket_id is None and target_docket_id is not None:
            existing_edge.target_docket_id = target_docket_id
            session.add(existing_edge)

    if link_authority_document is not None:
        link_authority_document.docket_id = docket.id
        if norm_cnr and not link_authority_document.cnr_number:
            link_authority_document.cnr_number = norm_cnr
        if docket.takedown_status == "removed":
            link_authority_document.takedown_status = "removed"
            link_authority_document.source_access_state = "withheld"
        elif docket.sensitivity_status == "held_sensitive":
            link_authority_document.sensitivity_status = "held_sensitive"
        session.add(link_authority_document)

    session.flush()
    return docket


def lookup_case_graph_by_identifier(
    session: Session,
    *,
    query: str,
    identifier_kind: str | None = None,
) -> dict[str, Any] | None:
    """O(1) read-only public docket graph lookup by CNR, Case ID, Diary No, or Neutral Citation."""
    cleaned = (query or "").strip()
    if not cleaned:
        return None

    candidate_norms: set[str] = set()
    if identifier_kind:
        norm = normalize_identifier(identifier_kind, cleaned)
        if norm:
            candidate_norms.add(norm)
    else:
        for k in ("cnr", "case_number", "neutral_citation", "diary_number", "provider_case_id"):
            norm = normalize_identifier(k, cleaned)
            if norm:
                candidate_norms.add(norm)
    if not candidate_norms:
        return None

    stmt = select(PublicCaseIdentifier).where(
        PublicCaseIdentifier.normalized_value.in_(sorted(candidate_norms))
    )
    if identifier_kind:
        stmt = stmt.where(PublicCaseIdentifier.identifier_kind == identifier_kind.strip().lower())
    ident = session.scalar(stmt.order_by(PublicCaseIdentifier.is_primary.desc()).limit(1))
    docket: PublicCaseDocket | None = None
    if ident is not None:
        docket = session.get(PublicCaseDocket, ident.docket_id)
    if docket is None:
        docket = session.scalar(
            select(PublicCaseDocket).where(
                or_(
                    PublicCaseDocket.normalized_cnr.in_(sorted(candidate_norms)),
                    PublicCaseDocket.normalized_case_number.in_(sorted(candidate_norms)),
                )
            )
        )
    if docket is None:
        return None
    if docket.takedown_status != "active" or docket.sensitivity_status != "public":
        return None

    identifiers = list(
        session.scalars(
            select(PublicCaseIdentifier)
            .where(PublicCaseIdentifier.docket_id == docket.id)
            .order_by(
                PublicCaseIdentifier.is_primary.desc(), PublicCaseIdentifier.identifier_kind.asc()
            )
        )
    )
    authorities = list(
        session.scalars(
            select(AuthorityDocument)
            .where(
                AuthorityDocument.docket_id == docket.id,
                AuthorityDocument.takedown_status == "active",
                AuthorityDocument.sensitivity_status == "public",
            )
            .order_by(AuthorityDocument.decision_date.desc(), AuthorityDocument.created_at.desc())
            .limit(25)
        )
    )
    outgoing_edges = list(
        session.scalars(
            select(PublicCaseLineageEdge)
            .where(PublicCaseLineageEdge.source_docket_id == docket.id)
            .order_by(
                PublicCaseLineageEdge.confidence.desc(), PublicCaseLineageEdge.created_at.asc()
            )
            .limit(25)
        )
    )
    incoming_edges = list(
        session.scalars(
            select(PublicCaseLineageEdge)
            .where(PublicCaseLineageEdge.target_docket_id == docket.id)
            .order_by(
                PublicCaseLineageEdge.confidence.desc(), PublicCaseLineageEdge.created_at.asc()
            )
            .limit(25)
        )
    )

    related_ids = {
        *(e.target_docket_id for e in outgoing_edges if e.target_docket_id),
        *(e.source_docket_id for e in incoming_edges if e.source_docket_id),
    }
    related_by_id: dict[str, PublicCaseDocket] = {}
    if related_ids:
        for row in session.scalars(
            select(PublicCaseDocket).where(
                PublicCaseDocket.id.in_(sorted(related_ids)),
                PublicCaseDocket.takedown_status == "active",
                PublicCaseDocket.sensitivity_status == "public",
            )
        ):
            related_by_id[row.id] = row

    def _edge_dict(edge: PublicCaseLineageEdge, *, direction: str) -> dict[str, Any]:
        peer_id = edge.target_docket_id if direction == "outgoing" else edge.source_docket_id
        peer = related_by_id.get(peer_id) if peer_id else None
        return {
            "id": edge.id,
            "direction": direction,
            "relation_type": edge.relation_type,
            "target_identifier_kind": edge.target_identifier_kind,
            "target_identifier_raw": edge.target_identifier_raw,
            "target_court_name": edge.target_court_name or (peer.court_name if peer else None),
            "target_order_date": (
                edge.target_order_date.isoformat() if edge.target_order_date else None
            ),
            "confidence": edge.confidence,
            "resolved_docket_id": peer.id if peer else None,
            "resolved_cnr_number": peer.cnr_number if peer else None,
            "resolved_case_number": peer.case_number if peer else None,
            "resolved_case_title": peer.case_title if peer else None,
        }

    return {
        "docket": {
            "id": docket.id,
            "canonical_docket_key": docket.canonical_docket_key,
            "cnr_number": docket.cnr_number,
            "case_number": docket.case_number,
            "case_type": docket.case_type,
            "case_year": docket.case_year,
            "filing_number": docket.filing_number,
            "registration_number": docket.registration_number,
            "diary_number": docket.diary_number,
            "neutral_citation": docket.neutral_citation,
            "court_name": docket.court_name,
            "bench_name": docket.bench_name,
            "forum_level": docket.forum_level,
            "state_name": docket.state_name,
            "district_name": docket.district_name,
            "case_title": docket.case_title,
            "current_status": docket.current_status,
            "current_stage": docket.current_stage,
            "disposal_nature": docket.disposal_nature,
            "filing_date": docket.filing_date.isoformat() if docket.filing_date else None,
            "registration_date": (
                docket.registration_date.isoformat() if docket.registration_date else None
            ),
            "decision_date": docket.decision_date.isoformat() if docket.decision_date else None,
            "next_hearing_date": (
                docket.next_hearing_date.isoformat() if docket.next_hearing_date else None
            ),
            "parties": docket.parties_json,
            "advocates": docket.advocates_json,
            "judges": docket.judges_json,
            "acts_sections": docket.acts_sections_json,
            "fir_details": docket.fir_details_json,
            "source_key": docket.source_key,
            "source_url": docket.source_url,
        },
        "identifiers": [
            {
                "identifier_kind": row.identifier_kind,
                "raw_value": row.raw_value,
                "normalized_value": row.normalized_value,
                "is_primary": row.is_primary,
                "source_key": row.source_key,
            }
            for row in identifiers
        ],
        "authorities": [
            {
                "id": doc.id,
                "title": doc.title,
                "court_name": doc.court_name,
                "forum_level": doc.forum_level,
                "document_type": str(getattr(doc.document_type, "value", doc.document_type)),
                "decision_date": doc.decision_date.isoformat() if doc.decision_date else None,
                "neutral_citation": doc.neutral_citation,
                "case_reference": doc.case_reference,
                "cnr_number": doc.cnr_number,
                "is_substantive_judgment": doc.is_substantive_judgment,
                "ocr_provider": doc.ocr_provider,
                "source": doc.source,
            }
            for doc in authorities
        ],
        "lineage": [
            *(_edge_dict(edge, direction="outgoing") for edge in outgoing_edges),
            *(_edge_dict(edge, direction="incoming") for edge in incoming_edges),
        ],
    }


def execute_rtbf_takedown(
    session: Session,
    *,
    docket_id: str | None = None,
    authority_document_id: str | None = None,
    cnr_number: str | None = None,
    reason: str,
) -> RtbfTakedownResult:
    """Atomically execute a DPDP / RTBF tombstone across SQL, pgvector chunks, and archive."""
    cleaned_reason = (reason or "").strip()
    if not cleaned_reason:
        raise ValueError("RTBF takedown requires an explicit reason.")
    if not any((docket_id, authority_document_id, cnr_number)):
        raise ValueError(
            "RTBF takedown requires at least one of docket_id, "
            "authority_document_id, or cnr_number."
        )

    now = datetime.now(UTC)
    target_dockets: dict[str, PublicCaseDocket] = {}
    target_docs: dict[str, AuthorityDocument] = {}

    if docket_id:
        row = session.get(PublicCaseDocket, docket_id)
        if row is not None:
            target_dockets[row.id] = row
    if cnr_number:
        norm_cnr = normalize_identifier("cnr", cnr_number)
        if norm_cnr:
            row = session.scalar(
                select(PublicCaseDocket).where(PublicCaseDocket.normalized_cnr == norm_cnr)
            )
            if row is not None:
                target_dockets[row.id] = row
            for doc in session.scalars(
                select(AuthorityDocument).where(AuthorityDocument.cnr_number == norm_cnr)
            ):
                target_docs[doc.id] = doc
    if authority_document_id:
        doc = session.get(AuthorityDocument, authority_document_id)
        if doc is not None:
            target_docs[doc.id] = doc
            if doc.docket_id and doc.docket_id not in target_dockets:
                d = session.get(PublicCaseDocket, doc.docket_id)
                if d is not None:
                    target_dockets[d.id] = d

    # Include every AuthorityDocument linked to any targeted docket.
    if target_dockets:
        for doc in session.scalars(
            select(AuthorityDocument).where(
                AuthorityDocument.docket_id.in_(sorted(target_dockets.keys()))
            )
        ):
            target_docs[doc.id] = doc

    tombstone_label = "[Removed per RTBF / court suppression order]"
    for d in target_dockets.values():
        d.takedown_status = "removed"
        d.takedown_reason = cleaned_reason
        d.takedown_at = now
        d.case_title = tombstone_label
        d.parties_json = None
        d.advocates_json = None
        d.fir_details_json = None
        session.add(d)

    chunks_deleted = 0
    archive_purged = 0
    for doc in target_docs.values():
        doc.takedown_status = "removed"
        doc.takedown_reason = cleaned_reason
        doc.takedown_at = now
        doc.source_access_state = "withheld"
        doc.title = tombstone_label
        doc.summary = tombstone_label
        doc.document_text = None
        doc.parties_json = None
        doc.advocates_json = None
        doc.extracted_char_count = 0

        if doc.raw_pdf_gcs_uri:
            if purge_archived_uri(doc.raw_pdf_gcs_uri):
                archive_purged += 1
            doc.raw_pdf_gcs_uri = None
        if doc.full_text_gcs_uri:
            if purge_archived_uri(doc.full_text_gcs_uri):
                archive_purged += 1
            doc.full_text_gcs_uri = None

        res = session.execute(
            delete(AuthorityDocumentChunk).where(
                AuthorityDocumentChunk.authority_document_id == doc.id
            )
        )
        chunks_deleted += int(res.rowcount or 0)
        session.add(doc)

    session.flush()
    return RtbfTakedownResult(
        dockets_removed=len(target_dockets),
        documents_removed=len(target_docs),
        chunks_deleted=chunks_deleted,
        archive_objects_purged=archive_purged,
        affected_docket_ids=tuple(sorted(target_dockets.keys())),
        affected_document_ids=tuple(sorted(target_docs.keys())),
    )


def _is_blocked_qa_company(session: Session, company_id: str | None) -> bool:
    if not company_id:
        return False
    settings = get_settings()
    blocked_slugs = {
        slug.strip().lower()
        for slug in (settings.paid_provider_blocked_company_slugs or "").split(",")
        if slug.strip()
    }
    if not blocked_slugs:
        return False
    slug = session.scalar(select(Company.slug).where(Company.id == company_id))
    return bool(slug and slug.strip().lower() in blocked_slugs)


def record_public_snapshot_from_case_tracking(
    session: Session,
    *,
    tracked_case: Any,
    snapshot: Any,
    provider_name: str | None = None,
) -> PublicCaseDocket | None:
    """Tenant-to-Public Flywheel: extract ONLY public court facts into ``public_case_dockets``.

    Strictly excludes:
    - mock/disabled/offline/test providers and ``mock://`` source URLs,
    - automated-verification requests (``paid_providers_blocked_for_request()``),
    - QA / synthetic companies listed in ``paid_provider_blocked_company_slugs``,
    - every tenant identifier (``company_id``, ``matter_id``, ``tracked_case.id``)
      and all private workspace notes.
    """
    if paid_providers_blocked_for_request():
        return None
    resolved_provider = (
        (provider_name or getattr(tracked_case, "provider", None) or "").strip().lower()
    )
    if not resolved_provider or resolved_provider in _MOCK_PROVIDERS:
        return None
    source_url = str(getattr(snapshot, "source_url", None) or "").strip()
    if source_url.lower().startswith("mock://"):
        return None
    if _is_blocked_qa_company(session, getattr(tracked_case, "company_id", None)):
        return None

    cnr_raw = getattr(snapshot, "cnr_number", None) or getattr(tracked_case, "cnr_number", None)
    case_no = getattr(snapshot, "case_number", None) or getattr(tracked_case, "case_number", None)
    court_name = (
        getattr(snapshot, "court_name", None) or getattr(tracked_case, "court_name", None) or ""
    ).strip()
    if not (cnr_raw or (case_no and court_name)):
        return None

    decoded = decode_cnr(cnr_raw)
    meta = getattr(snapshot, "metadata", None)
    meta_dict = meta if isinstance(meta, dict) else {}

    forum_level = "district_court"
    if decoded is not None:
        forum_level = decoded.inferred_forum_level
    elif "supreme court" in court_name.lower():
        forum_level = "supreme_court"
    elif "high court" in court_name.lower():
        forum_level = "high_court"
    elif any(
        tok in court_name.lower()
        for tok in ("tribunal", "nclt", "nclat", "itat", "ngt", "cat", "ncdrc", "drt")
    ):
        forum_level = "tribunal"

    case_title = getattr(snapshot, "case_title", None) or None
    party_names = getattr(snapshot, "party_names", None)
    sensitivity = classify_sensitivity_and_pii(
        " ".join(
            str(x)
            for x in (
                case_title or "",
                " ".join(party_names) if isinstance(party_names, list) else "",
                str(meta_dict.get("acts") or ""),
            )
            if x
        ),
        title=case_title,
        forum_level=forum_level,
    )

    payload = PublicDocketUpsertInput(
        court_name=court_name
        or (decoded.state_name or "Indian Court" if decoded else "Indian Court"),
        forum_level=forum_level,
        source_key=f"flywheel:{resolved_provider}",
        cnr_number=cnr_raw,
        case_number=case_no,
        case_type=str(meta_dict.get("case_type") or "").strip()[:80] or None,
        filing_number=str(meta_dict.get("filing_number") or "").strip()[:120] or None,
        registration_number=str(meta_dict.get("registration_number") or "").strip()[:120] or None,
        court_registry_code=getattr(snapshot, "court_code", None)
        or getattr(tracked_case, "court_code", None),
        state_name=str(meta_dict.get("state_name") or "").strip()[:120] or None,
        district_name=str(meta_dict.get("district_name") or "").strip()[:120] or None,
        case_title=case_title,
        current_status=getattr(snapshot, "current_status", None),
        current_stage=getattr(snapshot, "current_stage", None),
        next_hearing_date=getattr(snapshot, "next_hearing_on", None),
        parties=party_names if isinstance(party_names, (list, dict)) else None,
        source_url=source_url or None,
        sensitivity_status=sensitivity.status,
    )
    return upsert_public_case_docket(session, payload)


__all__ = [
    "ECOURTS_STATE_CODES",
    "DecodedCnr",
    "ExtractedLineageRef",
    "PublicDocketUpsertInput",
    "RtbfTakedownResult",
    "SensitivityAssessment",
    "classify_sensitivity_and_pii",
    "classify_substantive_judgment",
    "decode_cnr",
    "execute_rtbf_takedown",
    "extract_cnr_candidates",
    "extract_fir_and_statutes",
    "extract_impugned_order_references",
    "lookup_case_graph_by_identifier",
    "normalize_identifier",
    "record_public_snapshot_from_case_tracking",
    "upsert_public_case_docket",
]
