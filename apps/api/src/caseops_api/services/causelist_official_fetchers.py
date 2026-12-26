"""Polite, zero-CAPTCHA public cause-list fetchers for Indian Courts & Tribunals.

Security & legal-access guarantees (mirroring ``ip_india_journal_source.py``):
- Strict HTTPS origin allowlist covering 12 official unauthenticated Indian
  court and tribunal cause-list portals: Supreme Court of India, Delhi HC,
  Bombay HC, Telangana HC, Karnataka HC, Orissa HC, Allahabad HC, NCLT,
  NCLAT, NGT, TDSAT, and CESTAT.
- Checks ``robots.txt`` before the first fetch per origin.
- Immediately fails closed with :class:`CauseListSourceRefused` on any CAPTCHA,
  bot challenge, WAF refusal, HTTP 401/403/407/451, or ``robots.txt`` disallow.
  Never solves, retries, or works around a CAPTCHA.
- Bounded response sizes (5 MiB listing HTML, 25 MiB PDF, max 4 PDFs/portal),
  polite ``User-Agent``, and shared ``ExternalProviderCache`` caching
  (ETag/Last-Modified + SHA-256) so unchanged cause-list PDFs are never re-parsed.
- Strictly O(N) linear parsing on single-space-normalized bounded lines (no
  backtracking regexes) for CodeQL safety.
"""

from __future__ import annotations

import hashlib
import re
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from dataclasses import dataclass, field
from datetime import UTC, date, datetime, timedelta, timezone
from html.parser import HTMLParser
from urllib.parse import unquote, urljoin, urlparse
from urllib.robotparser import RobotFileParser

import httpx
from sqlalchemy.orm import Session

from caseops_api.core.settings import get_settings
from caseops_api.schemas.cause_lists import OfficialCauseListIngestEntryInput
from caseops_api.services.causelist_providers import CauseListProviderReadiness
from caseops_api.services.external_provider_cache import (
    get_cached_json,
    make_cache_key,
    upsert_cached_json,
)
from caseops_api.services.pdf_extraction import extract_pdf_text

PROVIDER_KEY = "official-causelist"
RESOURCE_PUBLIC_FEED = "public_feed"
RESOURCE_PDF_PARSED = "public_pdf_parsed"
USER_AGENT = "CaseOps-OfficialCauseListSync/1.0"
REQUEST_TIMEOUT = httpx.Timeout(20.0, connect=8.0, read=12.0)
PORTAL_WALL_BUDGET_SECONDS = 22.0
BATCH_PORTAL_WALL_BUDGET_SECONDS = 45.0
PDF_PARSE_CACHE_TTL_SECONDS = 86400
MAX_ROBOTS_BYTES = 512 * 1024
MAX_LISTING_BYTES = 5 * 1024 * 1024
MAX_PDF_BYTES = 25 * 1024 * 1024
MAX_PDFS_PER_PORTAL = 25
MAX_PARSED_ENTRIES = 5000
MAX_CONCURRENT_PORTALS = 6
REFUSED_STATUS = frozenset({401, 403, 407, 451})

CHALLENGE_MARKERS: tuple[str, ...] = (
    "captcha",
    "g-recaptcha",
    "hcaptcha",
    "turnstile",
    "are you a robot",
    "verify you are human",
    "request rejected",
    "access denied",
    "bot detection",
    "enable javascript and cookies",
)

# Strictly linear-time bounded patterns evaluated ONLY on single-space-collapsed
# bounded lines (<= 360 chars) so backtracking cannot occur.
_CASE_TOKEN_RE = re.compile(
    r"\b(?P<ctype>(?:"
    r"W\.?P\.?|S\.?L\.?P\.?|C\.?A\.?|Crl\.?A\.?|Crl\.?M\.?C\.?|Crl\.?Rev\.?P\.?|"
    r"BAIL APPLN\.?|C\.?P\.?|I\.?A\.?|CM APPL\.?|C\.?M\.?|C\.?S\.?|R\.?F\.?A\.?|"
    r"F\.?A\.?O\.?|L\.?P\.?A\.?|R\.?S\.?A\.?|MAC\.?APP\.?|MAT\.?APP\.?|ARB\.?P\.?|"
    r"ARB\.?A\.?|O\.?M\.?P\.?|CONT\.?CAS|Cont\.?Pet\.?|Transfer Petition|T\.?P\.?|"
    r"Tr\.?P\.?|Review Petition|R\.?P\.?|Curative Petition|Diary No\.?|M\.?A\.?|"
    r"O\.?A\.?|E\.?A\.?|EX\.?P\.?|CO\.?PET\.?|C\.?O\.?|RC\.?REV\.?|W\.?A\.?|T\.?A\.?|"
    r"Comp\.? ?App\.?|Company Appeal|Original Application|Execution Application|"
    r"Misc\.? Application|Review Application|R\.?A\.?|AA|BP|DN|CRA|CRR|MCRC|ITA|PIL"
    r")"
    r"(?: ?\([A-Za-z0-9./ -]{1,22}\)){0,2})"
    r"(?: ?- ?| |/)(?:No\.? )?(?P<num>\d{1,7})"
    r"(?:/\d{1,3}(?:-\d{1,3})?)?"
    r"(?:/(?P<bench>[A-Z]{2,5}))?"
    r"(?: ?(?:/|-|of) ?| )(?P<year>(?:19|20)\d{2})\b",
    re.IGNORECASE,
)
_CNR_RE = re.compile(r"\b([A-Z]{2}[A-Z]{2}[A-Z0-9]{2}\d{6}(?:19|20)\d{2})\b")
_COURT_NO_NORM_RE = re.compile(
    r"\bCOURT (?:NO\.? |HALL (?:NO\.? )?)?([0-9]{1,3}|[IVXL]{1,5})\b",
    re.IGNORECASE,
)
_ROMAN_COURTS: frozenset[str] = frozenset(
    {
        "I",
        "II",
        "III",
        "IV",
        "V",
        "VI",
        "VII",
        "VIII",
        "IX",
        "X",
        "XI",
        "XII",
        "XIII",
        "XIV",
        "XV",
        "XVI",
        "XVII",
        "XVIII",
        "XIX",
        "XX",
        "XXI",
        "XXII",
        "XXIII",
        "XXIV",
        "XXV",
        "XXVI",
        "XXVII",
        "XXVIII",
        "XXIX",
        "XXX",
    }
)
_ITEM_PREFIX_RE = re.compile(r"^(?P<item>[PS]?\d{1,4}(?:\.\d{1,2})?)(?:[.)\-:])? ")
_STANDALONE_ITEM_RE = re.compile(r"^(?P<item>[PS]?\d{1,4}(?:\.\d{1,2})?)\.?$")
_VS_LINE_RE = re.compile(r"(?:^| )(?:v\.?s?\.?|v/s|versus)(?: |$)", re.IGNORECASE)


@dataclass(frozen=True, slots=True)
class PublicCauseListPortal:
    portal_key: str
    court_name: str
    display_name: str
    origin: str
    listing_url: str
    allowed_hosts: tuple[str, ...]
    match_needles: tuple[str, ...]
    forum_scope: str
    extra_listing_urls: tuple[str, ...] = ()
    form_post_url: str | None = None
    form_post_mode: str | None = None


PUBLIC_CAUSELIST_PORTALS: tuple[PublicCauseListPortal, ...] = (
    PublicCauseListPortal(
        portal_key="sci_public_pdf",
        court_name="Supreme Court of India",
        display_name="Supreme Court of India — Public Cause Lists (sci.gov.in)",
        origin="https://www.sci.gov.in",
        listing_url="https://www.sci.gov.in/cause-list/",
        allowed_hosts=("www.sci.gov.in", "sci.gov.in", "main.sci.gov.in", "api.sci.gov.in"),
        match_needles=("supreme court", "sci"),
        forum_scope="Supreme Court of India (Daily, Supplementary, Advance, Weekly)",
    ),
    PublicCauseListPortal(
        portal_key="delhi_hc_public_pdf",
        court_name="High Court of Delhi",
        display_name="High Court of Delhi — Public Cause Lists (delhihighcourt.nic.in)",
        origin="https://delhihighcourt.nic.in",
        listing_url="https://delhihighcourt.nic.in/web/cause-lists/cause-list",
        allowed_hosts=("delhihighcourt.nic.in", "www.delhihighcourt.nic.in"),
        match_needles=("delhi high court", "high court of delhi", "dhc"),
        forum_scope="High Court of Delhi (Daily, Supplementary & Advance PDF cause lists)",
    ),
    PublicCauseListPortal(
        portal_key="bombay_hc_public_pdf",
        court_name="High Court of Bombay",
        display_name="High Court of Bombay — Public Cause Lists (bombayhighcourt.nic.in)",
        origin="https://www.bombayhighcourt.nic.in",
        listing_url="https://www.bombayhighcourt.nic.in/causelist.php",
        allowed_hosts=("www.bombayhighcourt.nic.in", "bombayhighcourt.nic.in"),
        match_needles=("bombay high court", "high court of bombay", "mumbai high court"),
        forum_scope="Bombay High Court (Mumbai, Nagpur, Aurangabad & Goa benches)",
    ),
    PublicCauseListPortal(
        portal_key="telangana_hc_public_pdf",
        court_name="High Court for the State of Telangana",
        display_name="Telangana High Court — Public Cause Lists (causelist.tshc.gov.in)",
        origin="https://causelist.tshc.gov.in",
        listing_url="https://causelist.tshc.gov.in/live-status",
        allowed_hosts=("causelist.tshc.gov.in", "tshc.gov.in", "www.tshc.gov.in"),
        match_needles=(
            "telangana high court",
            "high court for the state of telangana",
            "hyderabad high court",
        ),
        forum_scope="High Court for the State of Telangana (Live court-hall daily PDFs)",
    ),
    PublicCauseListPortal(
        portal_key="karnataka_hc_public_pdf",
        court_name="High Court of Karnataka",
        display_name="Karnataka High Court — Public Cause Lists (judiciary.karnataka.gov.in)",
        origin="https://judiciary.karnataka.gov.in",
        listing_url="https://judiciary.karnataka.gov.in/entire_causelist.php",
        allowed_hosts=("judiciary.karnataka.gov.in", "karnatakajudiciary.kar.nic.in"),
        match_needles=("karnataka high court", "high court of karnataka", "bengaluru high court"),
        forum_scope="High Court of Karnataka (Bengaluru, Dharwad & Kalaburagi PDFs)",
    ),
    PublicCauseListPortal(
        portal_key="orissa_hc_public_pdf",
        court_name="High Court of Orissa",
        display_name="Orissa High Court — Public Cause Lists (orissahighcourt.nic.in)",
        origin="https://www.orissahighcourt.nic.in",
        listing_url="https://www.orissahighcourt.nic.in/cause-list/",
        allowed_hosts=("www.orissahighcourt.nic.in", "orissahighcourt.nic.in"),
        match_needles=("orissa high court", "odisha high court", "high court of orissa"),
        forum_scope="High Court of Orissa (Cuttack public PDF cause lists)",
    ),
    PublicCauseListPortal(
        portal_key="allahabad_hc_public_pdf",
        court_name="High Court of Judicature at Allahabad",
        display_name="Allahabad High Court — Public Cause Lists (allahabadhighcourt.in)",
        origin="https://www.allahabadhighcourt.in",
        listing_url="https://www.allahabadhighcourt.in/causelist/indexA.html",
        allowed_hosts=("www.allahabadhighcourt.in", "allahabadhighcourt.in"),
        match_needles=("allahabad high court", "high court of judicature at allahabad"),
        forum_scope="Allahabad High Court (Principal Seat public cause-list PDFs)",
    ),
    PublicCauseListPortal(
        portal_key="nclt_public_pdf",
        court_name="National Company Law Tribunal (NCLT)",
        display_name="NCLT — Public Bench Cause Lists (nclt.gov.in)",
        origin="https://nclt.gov.in",
        listing_url="https://nclt.gov.in/all-cause-list",
        allowed_hosts=("nclt.gov.in", "www.nclt.gov.in"),
        match_needles=("nclt", "national company law tribunal"),
        forum_scope="All NCLT Benches (IBC / Companies Act daily & supplementary lists)",
    ),
    PublicCauseListPortal(
        portal_key="nclat_public_pdf",
        court_name="National Company Law Appellate Tribunal (NCLAT)",
        display_name="NCLAT — Public Daily Cause Lists (nclat.nic.in)",
        origin="https://nclat.nic.in",
        listing_url="https://nclat.nic.in/daily-cause-list",
        allowed_hosts=("nclat.nic.in", "www.nclat.nic.in"),
        match_needles=("nclat", "national company law appellate tribunal"),
        forum_scope="NCLAT Principal & Chennai Benches (Daily & supplementary lists)",
    ),
    PublicCauseListPortal(
        portal_key="ngt_public_pdf",
        court_name="National Green Tribunal (NGT)",
        display_name="NGT — Public Bench Cause Lists (greentribunal.gov.in)",
        origin="https://www.greentribunal.gov.in",
        listing_url="https://www.greentribunal.gov.in/principal-court-II-cause-list",
        extra_listing_urls=(
            "https://www.greentribunal.gov.in/principal-court-III-cause-list",
            "https://www.greentribunal.gov.in/eastern-zone-cause-list",
            "https://www.greentribunal.gov.in/western-zone-cause-list",
            "https://www.greentribunal.gov.in/central-zone-cause-list",
            "https://www.greentribunal.gov.in/southern-zone-cause-list",
        ),
        allowed_hosts=("www.greentribunal.gov.in", "greentribunal.gov.in"),
        match_needles=("national green tribunal", "ngt"),
        forum_scope="NGT Principal & Zonal Benches (Daily & advance cause-list PDFs)",
    ),
    PublicCauseListPortal(
        portal_key="tdsat_public_pdf",
        court_name="Telecom Disputes Settlement and Appellate Tribunal (TDSAT)",
        display_name="TDSAT — Public Daily Cause Lists (tdsat.gov.in)",
        origin="https://tdsat.gov.in",
        listing_url="https://tdsat.gov.in/Delhi/services/causelistent.php?chek=1234",
        form_post_url="https://tdsat.gov.in/Delhi/services/causelistent.php",
        form_post_mode="tdsat_date_post",
        allowed_hosts=("tdsat.gov.in", "www.tdsat.gov.in"),
        match_needles=("tdsat", "telecom disputes settlement"),
        forum_scope="TDSAT Principal Bench (Daily cause-list PDFs)",
    ),
    PublicCauseListPortal(
        portal_key="cestat_public_pdf",
        court_name="Customs, Excise and Service Tax Appellate Tribunal (CESTAT)",
        display_name="CESTAT — Public Bench Cause Lists (cestat.gov.in)",
        origin="https://cestat.gov.in",
        listing_url="https://cestat.gov.in/viewcauselist",
        allowed_hosts=("cestat.gov.in", "www.cestat.gov.in"),
        match_needles=("cestat", "customs, excise and service tax appellate tribunal"),
        forum_scope="CESTAT Benches (Delhi, Mumbai, Chennai, Kolkata, Bengaluru, etc.)",
    ),
)


class CauseListSourceRefused(RuntimeError):
    """Portal returned CAPTCHA, bot challenge, refusal, or robots.txt disallow."""

    def __init__(self, reason_code: str, http_status: int | None = None) -> None:
        super().__init__(reason_code)
        self.reason_code = reason_code
        self.http_status = http_status


class CauseListSourceError(RuntimeError):
    """Transient transport or parse error on a public cause-list portal."""

    def __init__(self, reason_code: str, http_status: int | None = None) -> None:
        super().__init__(reason_code)
        self.reason_code = reason_code
        self.http_status = http_status


@dataclass(slots=True)
class PublicCauseListFetchResult:
    portal_key: str
    court_name: str
    listing_date: date
    list_type: str
    source_name: str
    source_url: str
    entries: list[OfficialCauseListIngestEntryInput] = field(default_factory=list)
    from_cache: bool = False
    content_sha256: str | None = None
    status: str = "fetched"
    detail: str | None = None


def resolve_public_portal(court_name: str) -> PublicCauseListPortal | None:
    folded = " ".join((court_name or "").strip().lower().split())
    if not folded:
        return None
    # Check NCLAT before NCLT because "national company law appellate tribunal" contains "nclat".
    for portal in sorted(
        PUBLIC_CAUSELIST_PORTALS, key=lambda p: -max(len(n) for n in p.match_needles)
    ):
        if any(needle in folded for needle in portal.match_needles):
            return portal
    return None


def public_causelist_provider_readiness() -> list[CauseListProviderReadiness]:
    settings = get_settings()
    enabled = bool(
        settings.cause_list_live_sync_enabled and settings.cause_list_public_feed_enabled
    )
    reason = (
        None
        if enabled
        else (
            "Live cause-list sync is off (CASEOPS_CAUSE_LIST_LIVE_SYNC_ENABLED=false)."
            if not settings.cause_list_live_sync_enabled
            else "Public cause-list feed fetcher is disabled."
        )
    )
    readiness: list[CauseListProviderReadiness] = [
        CauseListProviderReadiness(
            provider_key=portal.portal_key,
            display_name=portal.display_name,
            forum_scope=portal.forum_scope,
            automation_mode="public_pdf_feed",
            requires_captcha=False,
            configured=True,
            enabled=enabled,
            cost_note="Free official public feed (INR 0, robots.txt & fail-closed CAPTCHA check).",
            reason=reason,
        )
        for portal in PUBLIC_CAUSELIST_PORTALS
    ]
    readiness.append(
        CauseListProviderReadiness(
            provider_key="high_courts_captcha_manual",
            display_name="Remaining High Courts (CAPTCHA-gated HC Services / State Portals)",
            forum_scope=(
                "CAPTCHA-gated State High Courts (e.g. Gujarat, Patna, Madras, Lucknow Bench)"
            ),
            automation_mode="manual_or_tracked_case_refresh",
            requires_captcha=True,
            configured=True,
            enabled=False,
            cost_note=(
                "CAPTCHA-gated portals are never bypassed; use Official Cause List Ingest "
                "or eCourtsIndia Case Tracking refresh."
            ),
            reason="Portal requires interactive CAPTCHA verification.",
        )
    )
    readiness.append(
        CauseListProviderReadiness(
            provider_key="district_courts_captcha_manual",
            display_name="District & Taluka Courts (eCourts Services CAPTCHA Portal)",
            forum_scope="All Indian District & Taluka Courts (services.ecourts.gov.in)",
            automation_mode="manual_or_tracked_case_refresh",
            requires_captcha=True,
            configured=True,
            enabled=False,
            cost_note=(
                "District court web portal is CAPTCHA-gated and never bypassed; use "
                "Official Cause List Ingest or licensed eCourtsIndia batch sync."
            ),
            reason="Portal requires interactive CAPTCHA verification.",
        )
    )
    return readiness


def _detect_challenge(content_type: str, head: bytes) -> str | None:
    if "html" not in content_type.lower() and not head.lstrip().startswith(b"<"):
        return None
    lowered = head[:8192].decode("utf-8", errors="ignore").lower()
    if any(marker in lowered for marker in CHALLENGE_MARKERS):
        return "challenge_detected"
    return None


def _host_allowed(url: str, allowed_hosts: tuple[str, ...]) -> bool:
    parsed = urlparse(url)
    if parsed.scheme.lower() != "https" or not parsed.hostname:
        return False
    return parsed.hostname.lower() in allowed_hosts


def _normalize_line(raw: str) -> str:
    cleaned = (
        (raw or "")
        .replace("\u2018", "'")
        .replace("\u2019", "'")
        .replace("`", "'")
        .replace("\u00a0", " ")
    )
    return " ".join(cleaned.split())[:360]


def _extract_court_number(line: str) -> str | None:
    normalized = " ".join(
        line.replace(".", ". ").replace(":", " ").replace("-", " ").split()
    )[:240]
    match = _COURT_NO_NORM_RE.search(normalized)
    if not match:
        return None
    token = match.group(1).strip().upper()
    if token.isdigit() or token in _ROMAN_COURTS:
        return token
    return None


def _is_probable_year_item(item_token: str) -> bool:
    head = item_token.split(".", 1)[0]
    if head.isdigit() and len(head) == 4:
        val = int(head)
        return 1900 <= val <= 2100
    return False


def _ordinal_day(day: int) -> str:
    if 11 <= (day % 100) <= 13:
        suffix = "th"
    else:
        suffix = {1: "st", 2: "nd", 3: "rd"}.get(day % 10, "th")
    return f"{day}{suffix}"


def _date_tokens(target: date) -> tuple[str, ...]:
    ord_day = _ordinal_day(target.day)
    day_unpadded = str(target.day)
    month_full = target.strftime("%B").lower()
    month_short = target.strftime("%b").lower()
    year = target.strftime("%Y")
    return (
        target.strftime("%d-%m-%Y"),
        target.strftime("%d.%m.%Y"),
        target.strftime("%Y.%m.%d"),
        target.strftime("%d/%m/%Y"),
        target.strftime("%Y-%m-%d"),
        target.strftime("%d_%m_%Y"),
        target.strftime("%d%m%Y"),
        target.strftime("%Y%m%d"),
        f"{ord_day} {month_full} {year}",
        f"{ord_day} {month_full}, {year}",
        f"{ord_day} {month_short} {year}",
        f"{ord_day} {month_short}. {year}",
        f"{day_unpadded} {month_full} {year}",
        f"{day_unpadded} {month_full}, {year}",
        f"{day_unpadded} {month_short} {year}",
        f"{day_unpadded} {month_short}. {year}",
        f"{day_unpadded}-{month_short}-{year}",
        target.strftime("%d-%b-%Y").lower(),
    )


def _format_case_number(
    case_type: str | None,
    case_num: str | None,
    bench_code: str | None,
    case_year: int | None,
) -> str | None:
    if not (case_type and case_num and case_year):
        return None
    if bench_code:
        return f"{case_type} {case_num}/{bench_code.upper()}/{case_year}"
    return f"{case_type} {case_num}/{case_year}"


def _extract_title_from_lookahead(lookahead: list[str]) -> str:
    for pos, text in enumerate(lookahead):
        vs_match = _VS_LINE_RE.search(text)
        if not vs_match:
            continue
        parts: list[str] = []
        if vs_match.start() <= 1 and pos > 0:
            parts.extend(lookahead[max(0, pos - 6) : pos])
        parts.append(text)
        if vs_match.end() >= len(text) - 1 and pos + 1 < len(lookahead):
            parts.extend(lookahead[pos + 1 : min(len(lookahead), pos + 3)])
        return " ".join(parts).strip(" -:|,")
    return ""


class _AnchorAndTableParser(HTMLParser):
    """Extract PDF/cause-list links (with enclosing table-row context) in O(N) time."""

    def __init__(self, base_url: str) -> None:
        super().__init__(convert_charrefs=True)
        self.base_url = base_url
        self.links: list[tuple[str, str]] = []
        self.table_rows: list[list[str]] = []
        self._current_href: str | None = None
        self._link_text: list[str] = []
        self._in_tr = False
        self._in_cell = False
        self._cell_buf: list[str] = []
        self._row_cells: list[str] = []
        self._row_links: list[tuple[str, str]] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        attr_map = dict(attrs)
        if tag == "a":
            href = (attr_map.get("href") or "").strip()
            if href:
                self._current_href = urljoin(self.base_url, href).replace(" ", "%20")
                self._link_text = []
        elif tag == "tr":
            self._in_tr = True
            self._row_cells = []
            self._row_links = []
        elif tag in {"td", "th"} and self._in_tr:
            self._in_cell = True
            self._cell_buf = []

    def handle_endtag(self, tag: str) -> None:
        if tag == "a" and self._current_href is not None:
            label = " ".join("".join(self._link_text).split())
            if self._in_tr:
                self._row_links.append((self._current_href, label))
            else:
                self.links.append((self._current_href, label))
            self._current_href = None
            self._link_text = []
        elif tag in {"td", "th"} and self._in_cell:
            self._row_cells.append(" ".join("".join(self._cell_buf).split()))
            self._in_cell = False
            self._cell_buf = []
        elif tag == "tr" and self._in_tr:
            if any(self._row_cells):
                self.table_rows.append(self._row_cells)
            row_context = " ".join(c for c in self._row_cells if c)[:300]
            for href, label in self._row_links:
                combined = f"{label} | {row_context}".strip(" |") if row_context else label
                self.links.append((href, combined))
            self._in_tr = False
            self._row_cells = []
            self._row_links = []

    def handle_data(self, data: str) -> None:
        if self._current_href is not None:
            self._link_text.append(data)
        if self._in_cell:
            self._cell_buf.append(data)


def parse_official_causelist_text(
    text: str,
    *,
    default_court_number: str | None = None,
    default_judge_name: str | None = None,
) -> list[OfficialCauseListIngestEntryInput]:
    """Deterministically parse official cause-list text (PDF or plain) into entries."""
    entries: list[OfficialCauseListIngestEntryInput] = []
    seen_keys: set[tuple[str | None, str | None, str | None]] = set()
    active_court_no = default_court_number
    active_judge = default_judge_name
    active_item_no: str | None = None

    lines = [
        norm for raw in (text or "").splitlines() if (norm := _normalize_line(raw))
    ]
    idx = 0
    total_lines = len(lines)
    while idx < total_lines:
        if len(entries) >= MAX_PARSED_ENTRIES:
            break
        bounded = lines[idx]
        court_no = _extract_court_number(bounded)
        if court_no:
            active_court_no = court_no
        upper_line = bounded.upper()
        if ("HON'BLE" in upper_line or "CORAM" in upper_line) and len(bounded) <= 240:
            active_judge = bounded[:255]

        standalone = _STANDALONE_ITEM_RE.match(bounded)
        if standalone and not _is_probable_year_item(standalone.group("item")):
            active_item_no = standalone.group("item")
            idx += 1
            continue

        item_match = _ITEM_PREFIX_RE.match(bounded)
        if item_match and not _is_probable_year_item(item_match.group("item")):
            active_item_no = item_match.group("item")

        matched_text = bounded
        consumed_end_idx = idx
        case_match = _CASE_TOKEN_RE.search(bounded)
        cnr_match = _CNR_RE.search(upper_line)

        # Support real 2-line (NGT/NCLT) and 3-line (NCLAT) wrapped case tokens in PDF columns.
        if not case_match and not cnr_match and idx + 1 < total_lines:
            next1 = lines[idx + 1]
            if not _STANDALONE_ITEM_RE.match(next1):
                sep1 = "" if bounded.endswith(("-", "/")) else " "
                joined2 = f"{bounded}{sep1}{next1}"[:360]
                m2 = _CASE_TOKEN_RE.search(joined2)
                if m2 and m2.start() < len(bounded) and m2.end() > len(bounded):
                    case_match = m2
                    matched_text = joined2
                    consumed_end_idx = idx + 1
                elif idx + 2 < total_lines:
                    next2 = lines[idx + 2]
                    if not _STANDALONE_ITEM_RE.match(next2):
                        sep2 = "" if next1.endswith(("-", "/")) else " "
                        joined3 = f"{joined2}{sep2}{next2}"[:360]
                        m3 = _CASE_TOKEN_RE.search(joined3)
                        second_boundary = len(bounded) + len(sep1) + len(next1)
                        if m3 and m3.start() < len(bounded) and m3.end() > second_boundary:
                            case_match = m3
                            matched_text = joined3
                            consumed_end_idx = idx + 2

        if not case_match and not cnr_match:
            idx += 1
            continue

        case_type = (
            " ".join(case_match.group("ctype").split())[:80] if case_match else None
        )
        case_num_only = case_match.group("num") if case_match else None
        bench_code = case_match.group("bench") if case_match else None
        case_year = int(case_match.group("year")) if case_match else None
        full_case_no = _format_case_number(case_type, case_num_only, bench_code, case_year)
        cnr = cnr_match.group(1) if cnr_match else None

        # Extract probable cause title from remainder of matched line or up to 5 lookahead lines.
        title_candidate = ""
        if case_match:
            remainder = matched_text[case_match.end() :].strip(" -:|,")
            if remainder and _VS_LINE_RE.search(remainder):
                title_candidate = remainder
        if not title_candidate:
            lookahead: list[str] = []
            for probe in range(consumed_end_idx + 1, min(total_lines, consumed_end_idx + 13)):
                cand = lines[probe]
                cand_upper = cand.upper()
                cand_standalone = _STANDALONE_ITEM_RE.match(cand)
                if cand_standalone and not _is_probable_year_item(
                    cand_standalone.group("item")
                ):
                    break
                if (
                    _ITEM_PREFIX_RE.match(cand)
                    or _CASE_TOKEN_RE.search(cand)
                    or _CNR_RE.search(cand_upper)
                    or _extract_court_number(cand)
                    or "HON'BLE" in cand_upper
                    or "CORAM" in cand_upper
                ):
                    break
                lookahead.append(cand)
                if len(lookahead) >= 10:
                    break
            title_candidate = _extract_title_from_lookahead(lookahead)

        dedup_key = (cnr, full_case_no, active_item_no)
        if dedup_key not in seen_keys:
            seen_keys.add(dedup_key)
            entries.append(
                OfficialCauseListIngestEntryInput(
                    cnr_number=cnr,
                    case_type=case_type,
                    case_number=full_case_no,
                    case_year=case_year,
                    case_title=title_candidate[:360] if title_candidate else None,
                    item_number=active_item_no,
                    court_number=active_court_no,
                    judge_name=active_judge,
                )
            )
        idx = consumed_end_idx + 1
    return entries


def parse_official_causelist_html(html_text: str, *, base_url: str) -> tuple[
    list[OfficialCauseListIngestEntryInput],
    list[tuple[str, str]],
]:
    """Parse HTML table rows for inline cause-list entries and discover PDF links."""
    parser = _AnchorAndTableParser(base_url)
    parser.feed(html_text)

    entries: list[OfficialCauseListIngestEntryInput] = []
    seen_keys: set[tuple[str | None, str | None, str | None]] = set()
    for raw_cells in parser.table_rows:
        if len(entries) >= MAX_PARSED_ENTRIES:
            break
        cells = [_normalize_line(cell) for cell in raw_cells]
        joined = " | ".join(cells)[:360]
        case_match = _CASE_TOKEN_RE.search(joined)
        cnr_match = _CNR_RE.search(joined.upper())
        if not case_match and not cnr_match:
            continue
        item_no = (
            cells[0][:80]
            if cells
            and cells[0].replace(".", "").isdigit()
            and not _is_probable_year_item(cells[0])
            else None
        )
        case_type = (
            " ".join(case_match.group("ctype").split())[:80] if case_match else None
        )
        case_num = case_match.group("num") if case_match else None
        bench_code = case_match.group("bench") if case_match else None
        case_year = int(case_match.group("year")) if case_match else None
        full_case_no = _format_case_number(case_type, case_num, bench_code, case_year)
        cnr = cnr_match.group(1) if cnr_match else None
        title = next(
            (cell[:360] for cell in cells if _VS_LINE_RE.search(cell)),
            None,
        )
        court_no = None
        judge_name = None
        for cell in cells:
            if not court_no:
                court_no = _extract_court_number(cell)
            if ("hon'ble" in cell.lower() or "justice" in cell.lower()) and not judge_name:
                judge_name = cell[:255]

        dedup_key = (cnr, full_case_no, item_no)
        if dedup_key in seen_keys:
            continue
        seen_keys.add(dedup_key)
        entries.append(
            OfficialCauseListIngestEntryInput(
                cnr_number=cnr,
                case_type=case_type,
                case_number=full_case_no,
                case_year=case_year,
                case_title=title,
                item_number=item_no,
                court_number=court_no,
                judge_name=judge_name,
            )
        )

    pdf_links = [
        (href, label)
        for href, label in parser.links
        if (
            ".pdf" in href.lower()
            or "causelist" in href.lower()
            or "cause-list" in href.lower()
            or "suppl" in href.lower()
            or "sup_" in href.lower()
        )
    ]
    return entries, pdf_links


def _extract_pdf_text_bytes(pdf_bytes: bytes) -> str:
    """Extract readable text from an official cause-list PDF without 500ing on legacy fonts."""
    try:
        text = extract_pdf_text(pdf_bytes)
        if text and text.strip():
            return text
    except Exception:  # noqa: BLE001 - fallback to sanitized pypdfium2 on legacy-font/control PDFs
        pass

    try:
        import pypdfium2

        doc = pypdfium2.PdfDocument(pdf_bytes)
        try:
            pages: list[str] = []
            max_pages = min(len(doc), 160)
            for idx in range(max_pages):
                tp = doc[idx].get_textpage()
                try:
                    raw = tp.get_text_range() or ""
                finally:
                    tp.close()
                cleaned = "".join(
                    ch if (ch in "\n\r\t" or (ord(ch) >= 32 and ch != "\ufffd")) else " "
                    for ch in raw
                )
                if cleaned.strip():
                    pages.append(cleaned)
            return "\n".join(pages)
        finally:
            doc.close()
    except Exception:  # noqa: BLE001 - unreadable/image-only PDF yields empty entries safely
        return ""


def target_ist_listing_dates(now: datetime | None = None) -> list[date]:
    """Return [today_ist, next_working_day_ist] (skipping Sunday for Mon-Sat boards)."""
    ist = timezone(timedelta(hours=5, minutes=30))
    today_ist = (now or datetime.now(UTC)).astimezone(ist).date()
    next_day = today_ist + timedelta(days=1)
    if next_day.weekday() == 6:  # Sunday -> Monday
        next_day = next_day + timedelta(days=1)
    if next_day == today_ist:
        return [today_ist]
    return [today_ist, next_day]


def _stream_bounded_request(
    client: httpx.Client,
    method: str,
    url: str,
    *,
    max_bytes: int,
    etag: str | None = None,
    last_modified: str | None = None,
    data: dict[str, str] | None = None,
    deadline: float | None = None,
) -> tuple[int, str, bytes, str | None, str | None]:
    headers = {"User-Agent": USER_AGENT, "Accept": "text/html,application/pdf,*/*;q=0.8"}
    if etag and method == "GET":
        headers["If-None-Match"] = etag
    if last_modified and method == "GET":
        headers["If-Modified-Since"] = last_modified
    if deadline is not None and time.monotonic() >= deadline:
        raise CauseListSourceError("wall_budget_exceeded")
    try:
        with client.stream(method, url, headers=headers, data=data) as response:
            status_code = response.status_code
            content_type = response.headers.get("content-type", "")
            resp_etag = response.headers.get("etag")
            resp_last_mod = response.headers.get("last-modified")
            if status_code == 304:
                return 304, content_type, b"", resp_etag, resp_last_mod
            if status_code in REFUSED_STATUS:
                raise CauseListSourceRefused("http_refused", http_status=status_code)
            if status_code >= 400:
                raise CauseListSourceError("http_error", http_status=status_code)
            raw_cl = response.headers.get("content-length")
            if raw_cl and raw_cl.strip().isdigit() and int(raw_cl.strip()) > max_bytes:
                raise CauseListSourceError("response_too_large")
            buf = bytearray()
            for chunk in response.iter_bytes():
                if deadline is not None and time.monotonic() >= deadline:
                    raise CauseListSourceError("wall_budget_exceeded")
                if len(buf) + len(chunk) > max_bytes:
                    raise CauseListSourceError("response_too_large")
                buf.extend(chunk)
            body = bytes(buf)
    except (CauseListSourceRefused, CauseListSourceError):
        raise
    except httpx.TimeoutException as exc:
        raise CauseListSourceError("transport_timeout") from exc
    except httpx.HTTPError as exc:
        raise CauseListSourceError("transport_error") from exc

    challenge = _detect_challenge(content_type, body)
    if challenge:
        raise CauseListSourceRefused(challenge, http_status=status_code)
    return status_code, content_type, body, resp_etag, resp_last_mod


def _stream_bounded_get(
    client: httpx.Client,
    url: str,
    *,
    max_bytes: int,
    etag: str | None = None,
    last_modified: str | None = None,
    deadline: float | None = None,
) -> tuple[int, str, bytes, str | None, str | None]:
    return _stream_bounded_request(
        client,
        "GET",
        url,
        max_bytes=max_bytes,
        etag=etag,
        last_modified=last_modified,
        deadline=deadline,
    )


def _load_robots_for_origin(
    client: httpx.Client,
    origin: str,
    cache: dict[str, RobotFileParser | None],
    *,
    deadline: float | None = None,
) -> RobotFileParser | None:
    if origin in cache:
        return cache[origin]
    robots_url = f"{origin}/robots.txt"
    try:
        status_code, _ct, body, _etag, _lm = _stream_bounded_get(
            client, robots_url, max_bytes=MAX_ROBOTS_BYTES, deadline=deadline
        )
    except CauseListSourceRefused as exc:
        # RFC 9309 §2.3.1.3: HTTP 403 on /robots.txt alone (e.g. nclt.gov.in) treats
        # robots rules as unavailable while CAPTCHA/WAF challenges still fail closed.
        if exc.reason_code == "http_refused" and exc.http_status == 403:
            cache[origin] = None
            return None
        raise
    except CauseListSourceError:
        cache[origin] = None
        return None
    if status_code == 200:
        rp = RobotFileParser()
        rp.parse(body.decode("utf-8", errors="ignore").splitlines())
        cache[origin] = rp
        return rp
    cache[origin] = None
    return None


def _check_robots(
    client: httpx.Client,
    portal: PublicCauseListPortal,
    *,
    target_url: str | None = None,
    cache: dict[str, RobotFileParser | None] | None = None,
    deadline: float | None = None,
) -> None:
    url = target_url or portal.listing_url
    parsed = urlparse(url)
    origin = (
        f"{parsed.scheme}://{parsed.netloc}"
        if parsed.scheme and parsed.netloc
        else portal.origin
    )
    robots_cache = cache if cache is not None else {}
    rp = _load_robots_for_origin(client, origin, robots_cache, deadline=deadline)
    if rp is not None and not rp.can_fetch(USER_AGENT, url):
        raise CauseListSourceRefused("robots_disallowed")


def _matches_list_type(haystack: str, list_type: str) -> bool:
    lt = (list_type or "daily").strip().lower()
    if lt == "daily":
        return True
    if lt == "supplementary":
        return "supplementary" in haystack or "suppl" in haystack or "sup_" in haystack
    if lt == "revised":
        return "revised" in haystack or "rev_" in haystack or "corrigend" in haystack
    if lt == "urgent":
        return "urgent" in haystack or "mentioning" in haystack
    return lt in haystack


def _is_supplementary_hint(haystack: str) -> bool:
    return "supplementary" in haystack or "suppl" in haystack or "sup_" in haystack


def _form_post_payload(
    portal: PublicCauseListPortal, listing_date: date
) -> tuple[str, dict[str, str]] | None:
    if portal.form_post_mode == "tdsat_date_post" and portal.form_post_url:
        return (
            portal.form_post_url,
            {
                "from_date1": listing_date.strftime("%d/%m/%Y"),
                "frm3": "",
                "chek": "1234",
                "submit11": "Go",
            },
        )
    return None


@dataclass(slots=True)
class _UncachedPortalOutcome:
    result: PublicCauseListFetchResult
    cache_payload: dict[str, object] | None
    etag: str | None
    last_modified: str | None
    not_modified: bool = False
    parsed_pdfs: list[tuple[str, str, list[dict[str, object]]]] = field(default_factory=list)


def _fetch_portal_over_network(
    *,
    portal: PublicCauseListPortal,
    listing_date: date,
    list_type: str,
    stale_payload: dict[str, object] | None,
    stale_etag: str | None,
    stale_last_modified: str | None,
    stale_sha256: str | None,
    pdf_parse_cache: dict[str, list[dict[str, object]]],
    transport: httpx.BaseTransport | None = None,
    wall_budget_seconds: float = PORTAL_WALL_BUDGET_SECONDS,
) -> _UncachedPortalOutcome:
    """Pure network/parse worker (thread-safe; never touches SQLAlchemy Session)."""
    deadline = time.monotonic() + max(5.0, wall_budget_seconds)
    robots_cache: dict[str, RobotFileParser | None] = {}
    parsed_pdfs_out: list[tuple[str, str, list[dict[str, object]]]] = []

    with httpx.Client(
        timeout=REQUEST_TIMEOUT,
        follow_redirects=False,
        transport=transport,
    ) as client:
        post_spec = _form_post_payload(portal, listing_date)
        if post_spec is not None:
            post_url, post_data = post_spec
            _check_robots(
                client, portal, target_url=post_url, cache=robots_cache, deadline=deadline
            )
            status_code, content_type, body, resp_etag, resp_lm = _stream_bounded_request(
                client,
                "POST",
                post_url,
                max_bytes=MAX_LISTING_BYTES,
                data=post_data,
                deadline=deadline,
            )
            base_page_url = post_url
        else:
            _check_robots(
                client, portal, target_url=portal.listing_url, cache=robots_cache, deadline=deadline
            )
            status_code, content_type, body, resp_etag, resp_lm = _stream_bounded_get(
                client,
                portal.listing_url,
                max_bytes=MAX_LISTING_BYTES,
                etag=stale_etag,
                last_modified=stale_last_modified,
                deadline=deadline,
            )
            base_page_url = portal.listing_url

        if status_code == 304 and stale_payload is not None:
            return _UncachedPortalOutcome(
                result=PublicCauseListFetchResult(
                    portal_key=portal.portal_key,
                    court_name=portal.court_name,
                    listing_date=listing_date,
                    list_type=list_type,
                    source_name=portal.display_name,
                    source_url=str(stale_payload.get("source_url") or portal.listing_url),
                    entries=[
                        OfficialCauseListIngestEntryInput.model_validate(item)
                        for item in (stale_payload.get("entries") or [])
                        if isinstance(item, dict)
                    ],
                    from_cache=True,
                    content_sha256=stale_sha256,
                    status="not_modified",
                    detail="Upstream cause list returned HTTP 304 Not Modified.",
                ),
                cache_payload=stale_payload,
                etag=resp_etag or stale_etag,
                last_modified=resp_lm or stale_last_modified,
                not_modified=True,
            )

        resolved_source_url = base_page_url
        entries: list[OfficialCauseListIngestEntryInput] = []
        seen_entry_keys: set[tuple[str | None, str | None, str | None]] = set()
        raw_digest = hashlib.sha256(body).hexdigest()

        def _append_unique(new_entries: list[OfficialCauseListIngestEntryInput]) -> None:
            for item in new_entries:
                if len(entries) >= MAX_PARSED_ENTRIES:
                    break
                key = (item.cnr_number, item.case_number, item.item_number)
                if key in seen_entry_keys:
                    continue
                seen_entry_keys.add(key)
                entries.append(item)

        def _parse_pdf_with_sha_cache(
            pdf_url: str, pdf_bytes: bytes
        ) -> tuple[str, list[OfficialCauseListIngestEntryInput]]:
            pdf_sha = hashlib.sha256(pdf_bytes).hexdigest()
            cached_rows = pdf_parse_cache.get(pdf_sha)
            if cached_rows is not None:
                return pdf_sha, [
                    OfficialCauseListIngestEntryInput.model_validate(row)
                    for row in cached_rows
                    if isinstance(row, dict)
                ]
            parsed = parse_official_causelist_text(_extract_pdf_text_bytes(pdf_bytes))
            serialized = [e.model_dump(mode="json") for e in parsed]
            pdf_parse_cache[pdf_sha] = serialized
            parsed_pdfs_out.append((pdf_url, pdf_sha, serialized))
            return pdf_sha, parsed

        if "pdf" in content_type.lower() or body.startswith(b"%PDF"):
            raw_digest, parsed_pdf_entries = _parse_pdf_with_sha_cache(base_page_url, body)
            _append_unique(parsed_pdf_entries)
        else:
            date_needles = _date_tokens(listing_date)
            candidate_pdfs: list[tuple[int, str]] = []
            seen_pdf_urls: set[str] = set()

            def _collect_from_html(
                page_url: str, page_bytes: bytes, *, trusted_date_page: bool = False
            ) -> None:
                html_text = page_bytes.decode("utf-8", errors="ignore")
                html_entries, pdf_links = parse_official_causelist_html(
                    html_text, base_url=page_url
                )
                _append_unique(html_entries)
                for href, label in pdf_links:
                    if href in seen_pdf_urls or not _host_allowed(href, portal.allowed_hosts):
                        continue
                    haystack = f"{unquote(href)} {label}".lower()
                    date_hit = any(tok in haystack for tok in date_needles) or (
                        trusted_date_page and ".pdf" in href.lower()
                    )
                    if date_hit and _matches_list_type(haystack, list_type):
                        seen_pdf_urls.add(href)
                        priority = (
                            1
                            if list_type.lower() == "daily" and _is_supplementary_hint(haystack)
                            else 0
                        )
                        candidate_pdfs.append((priority, href))

            _collect_from_html(base_page_url, body, trusted_date_page=(post_spec is not None))

            for extra_url in portal.extra_listing_urls:
                if (
                    len(candidate_pdfs) >= MAX_PDFS_PER_PORTAL
                    or len(entries) >= MAX_PARSED_ENTRIES
                    or time.monotonic() >= deadline
                ):
                    break
                if not _host_allowed(extra_url, portal.allowed_hosts):
                    continue
                _check_robots(
                    client, portal, target_url=extra_url, cache=robots_cache, deadline=deadline
                )
                try:
                    _es, ect, ebody, _ee, _elm = _stream_bounded_get(
                        client, extra_url, max_bytes=MAX_LISTING_BYTES, deadline=deadline
                    )
                except CauseListSourceError:
                    continue
                if "pdf" in ect.lower() or ebody.startswith(b"%PDF"):
                    _sha, parsed_extra = _parse_pdf_with_sha_cache(extra_url, ebody)
                    _append_unique(parsed_extra)
                else:
                    _collect_from_html(extra_url, ebody)

            candidate_pdfs.sort(key=lambda pair: pair[0])
            pdf_digests: list[str] = []
            for _prio, pdf_url in candidate_pdfs[:MAX_PDFS_PER_PORTAL]:
                if len(entries) >= MAX_PARSED_ENTRIES or time.monotonic() >= deadline:
                    break
                _check_robots(
                    client, portal, target_url=pdf_url, cache=robots_cache, deadline=deadline
                )
                try:
                    _ps, _pct, pdf_bytes, _pe, _plm = _stream_bounded_get(
                        client, pdf_url, max_bytes=MAX_PDF_BYTES, deadline=deadline
                    )
                except CauseListSourceError:
                    # Keep already-parsed PDFs if a later bench PDF stalls or exceeds budget.
                    if entries:
                        break
                    raise
                if pdf_bytes.startswith(b"%PDF"):
                    resolved_source_url = pdf_url
                    pdf_sha, parsed_pdf_entries = _parse_pdf_with_sha_cache(pdf_url, pdf_bytes)
                    pdf_digests.append(pdf_sha)
                    _append_unique(parsed_pdf_entries)
            if pdf_digests:
                raw_digest = hashlib.sha256("|".join(pdf_digests).encode("utf-8")).hexdigest()

    payload_to_cache: dict[str, object] = {
        "source_url": resolved_source_url,
        "content_sha256": raw_digest,
        "entries": [entry.model_dump(mode="json") for entry in entries],
    }
    return _UncachedPortalOutcome(
        result=PublicCauseListFetchResult(
            portal_key=portal.portal_key,
            court_name=portal.court_name,
            listing_date=listing_date,
            list_type=list_type,
            source_name=portal.display_name,
            source_url=resolved_source_url,
            entries=entries,
            from_cache=False,
            content_sha256=raw_digest,
            status="fetched",
            detail=f"Fetched {len(entries)} official cause-list item(s) from {portal.origin}.",
        ),
        cache_payload=payload_to_cache,
        etag=resp_etag,
        last_modified=resp_lm,
        parsed_pdfs=parsed_pdfs_out,
    )


def _persist_uncached_outcome(
    session: Session,
    *,
    portal: PublicCauseListPortal,
    listing_date: date,
    list_type: str,
    cache_key: str,
    outcome: _UncachedPortalOutcome,
    ttl_seconds: int,
) -> PublicCauseListFetchResult:
    now_utc = datetime.now(UTC)
    if outcome.cache_payload is not None:
        upsert_cached_json(
            session,
            provider=PROVIDER_KEY,
            resource_kind=RESOURCE_PUBLIC_FEED,
            cache_key=cache_key,
            canonical_ref=f"{portal.portal_key}:{listing_date.isoformat()}:{list_type}",
            payload=outcome.cache_payload,
            ttl_seconds=ttl_seconds,
            etag=outcome.etag,
            last_modified=outcome.last_modified,
            now=now_utc,
        )
    for pdf_url, pdf_sha, rows in outcome.parsed_pdfs:
        pdf_cache_key = make_cache_key("pdf", pdf_sha)
        upsert_cached_json(
            session,
            provider=PROVIDER_KEY,
            resource_kind=RESOURCE_PDF_PARSED,
            cache_key=pdf_cache_key,
            canonical_ref=f"{portal.portal_key}:{pdf_url[:180]}",
            payload={"pdf_url": pdf_url, "pdf_sha256": pdf_sha, "entries": rows},
            ttl_seconds=PDF_PARSE_CACHE_TTL_SECONDS,
            now=now_utc,
        )
    return outcome.result


def _load_known_pdf_parse_cache(
    session: Session, *, stale_payload: dict[str, object] | None
) -> dict[str, list[dict[str, object]]]:
    """Preload cached PDF parse payload for stale digest if available."""
    cache_map: dict[str, list[dict[str, object]]] = {}
    if not isinstance(stale_payload, dict):
        return cache_map
    sha = str(stale_payload.get("content_sha256") or "").strip()
    if len(sha) == 64:
        hit = get_cached_json(
            session,
            provider=PROVIDER_KEY,
            resource_kind=RESOURCE_PDF_PARSED,
            cache_key=make_cache_key("pdf", sha),
        )
        if hit is not None and isinstance(hit.payload.get("entries"), list):
            cache_map[sha] = hit.payload["entries"]
    return cache_map


def fetch_public_official_causelist(
    session: Session,
    *,
    portal: PublicCauseListPortal,
    listing_date: date,
    list_type: str = "daily",
    transport: httpx.BaseTransport | None = None,
    wall_budget_seconds: float = PORTAL_WALL_BUDGET_SECONDS,
) -> PublicCauseListFetchResult:
    """Politely fetch and parse a CAPTCHA-free public cause list."""
    settings = get_settings()
    if not (settings.cause_list_live_sync_enabled and settings.cause_list_public_feed_enabled):
        return PublicCauseListFetchResult(
            portal_key=portal.portal_key,
            court_name=portal.court_name,
            listing_date=listing_date,
            list_type=list_type,
            source_name=portal.display_name,
            source_url=portal.listing_url,
            status="disabled",
            detail="Public cause-list live sync is disabled.",
        )

    cache_key = make_cache_key("v2", portal.portal_key, listing_date.isoformat(), list_type)
    cached = get_cached_json(
        session,
        provider=PROVIDER_KEY,
        resource_kind=RESOURCE_PUBLIC_FEED,
        cache_key=cache_key,
    )
    if cached is not None:
        raw_entries = cached.payload.get("entries") or []
        return PublicCauseListFetchResult(
            portal_key=portal.portal_key,
            court_name=portal.court_name,
            listing_date=listing_date,
            list_type=list_type,
            source_name=portal.display_name,
            source_url=str(cached.payload.get("source_url") or portal.listing_url),
            entries=[
                OfficialCauseListIngestEntryInput.model_validate(item)
                for item in raw_entries
                if isinstance(item, dict)
            ],
            from_cache=True,
            content_sha256=cached.content_sha256,
            status="cached",
            detail="Served from shared public cause-list cache.",
        )

    stale = get_cached_json(
        session,
        provider=PROVIDER_KEY,
        resource_kind=RESOURCE_PUBLIC_FEED,
        cache_key=cache_key,
        allow_expired=True,
    )
    pdf_parse_cache = _load_known_pdf_parse_cache(
        session, stale_payload=stale.payload if stale else None
    )
    outcome = _fetch_portal_over_network(
        portal=portal,
        listing_date=listing_date,
        list_type=list_type,
        stale_payload=stale.payload if stale else None,
        stale_etag=stale.etag if stale else None,
        stale_last_modified=stale.last_modified if stale else None,
        stale_sha256=stale.content_sha256 if stale else None,
        pdf_parse_cache=pdf_parse_cache,
        transport=transport,
        wall_budget_seconds=wall_budget_seconds,
    )
    return _persist_uncached_outcome(
        session,
        portal=portal,
        listing_date=listing_date,
        list_type=list_type,
        cache_key=cache_key,
        outcome=outcome,
        ttl_seconds=settings.cause_list_cache_ttl_seconds,
    )


def fetch_public_portals_concurrently(
    session: Session,
    *,
    portals: list[PublicCauseListPortal],
    listing_date: date,
    list_type: str = "daily",
    transport: httpx.BaseTransport | None = None,
    wall_budget_seconds: float = PORTAL_WALL_BUDGET_SECONDS,
) -> tuple[dict[str, PublicCauseListFetchResult], dict[str, str]]:
    """Fetch multiple public portals concurrently with thread-safe main-thread cache I/O."""
    settings = get_settings()
    results: dict[str, PublicCauseListFetchResult] = {}
    refused: dict[str, str] = {}
    if not portals:
        return results, refused
    if not (settings.cause_list_live_sync_enabled and settings.cause_list_public_feed_enabled):
        for portal in portals:
            refused[portal.portal_key] = "live_sync_disabled"
        return results, refused

    # Step 1 (main thread): satisfy hits from shared cache and prepare stale metadata for misses.
    misses: list[
        tuple[PublicCauseListPortal, str, object | None, dict[str, list[dict[str, object]]]]
    ] = []
    for portal in portals:
        cache_key = make_cache_key("v2", portal.portal_key, listing_date.isoformat(), list_type)
        cached = get_cached_json(
            session,
            provider=PROVIDER_KEY,
            resource_kind=RESOURCE_PUBLIC_FEED,
            cache_key=cache_key,
        )
        if cached is not None:
            raw_entries = cached.payload.get("entries") or []
            results[portal.portal_key] = PublicCauseListFetchResult(
                portal_key=portal.portal_key,
                court_name=portal.court_name,
                listing_date=listing_date,
                list_type=list_type,
                source_name=portal.display_name,
                source_url=str(cached.payload.get("source_url") or portal.listing_url),
                entries=[
                    OfficialCauseListIngestEntryInput.model_validate(item)
                    for item in raw_entries
                    if isinstance(item, dict)
                ],
                from_cache=True,
                content_sha256=cached.content_sha256,
                status="cached",
                detail="Served from shared public cause-list cache.",
            )
            continue
        stale = get_cached_json(
            session,
            provider=PROVIDER_KEY,
            resource_kind=RESOURCE_PUBLIC_FEED,
            cache_key=cache_key,
            allow_expired=True,
        )
        pdf_cache = _load_known_pdf_parse_cache(
            session, stale_payload=stale.payload if stale else None
        )
        misses.append((portal, cache_key, stale, pdf_cache))

    if not misses:
        return results, refused

    # Step 2 (worker threads): concurrent bounded HTTP + PDF parsing (zero DB session access).
    max_workers = min(MAX_CONCURRENT_PORTALS, len(misses))
    outcomes: list[tuple[PublicCauseListPortal, str, _UncachedPortalOutcome]] = []
    if max_workers <= 1:
        portal, cache_key, stale, pdf_cache = misses[0]
        try:
            outcome = _fetch_portal_over_network(
                portal=portal,
                listing_date=listing_date,
                list_type=list_type,
                stale_payload=stale.payload if stale else None,
                stale_etag=stale.etag if stale else None,
                stale_last_modified=stale.last_modified if stale else None,
                stale_sha256=stale.content_sha256 if stale else None,
                pdf_parse_cache=pdf_cache,
                transport=transport,
                wall_budget_seconds=wall_budget_seconds,
            )
            outcomes.append((portal, cache_key, outcome))
        except (CauseListSourceRefused, CauseListSourceError) as exc:
            refused[portal.portal_key] = exc.reason_code
    else:
        with ThreadPoolExecutor(max_workers=max_workers) as pool:
            future_map = {
                pool.submit(
                    _fetch_portal_over_network,
                    portal=portal,
                    listing_date=listing_date,
                    list_type=list_type,
                    stale_payload=stale.payload if stale else None,
                    stale_etag=stale.etag if stale else None,
                    stale_last_modified=stale.last_modified if stale else None,
                    stale_sha256=stale.content_sha256 if stale else None,
                    pdf_parse_cache=pdf_cache,
                    transport=transport,
                    wall_budget_seconds=wall_budget_seconds,
                ): (portal, cache_key)
                for portal, cache_key, stale, pdf_cache in misses
            }
            for fut in as_completed(future_map):
                portal, cache_key = future_map[fut]
                try:
                    outcome = fut.result()
                except (CauseListSourceRefused, CauseListSourceError) as exc:
                    refused[portal.portal_key] = exc.reason_code
                    continue
                except Exception:  # noqa: BLE001 - isolate single portal failure
                    refused[portal.portal_key] = "unexpected_fetch_error"
                    continue
                outcomes.append((portal, cache_key, outcome))

    # Step 3 (main thread): persist newly fetched cache entries cleanly.
    for portal, cache_key, outcome in outcomes:
        results[portal.portal_key] = _persist_uncached_outcome(
            session,
            portal=portal,
            listing_date=listing_date,
            list_type=list_type,
            cache_key=cache_key,
            outcome=outcome,
            ttl_seconds=settings.cause_list_cache_ttl_seconds,
        )

    return results, refused

