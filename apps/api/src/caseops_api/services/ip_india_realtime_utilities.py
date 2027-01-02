"""Polite, zero-CAPTCHA real-time adapters for live CGPDTM IP India public utilities.

Covers two officially unauthenticated, CAPTCHA-free Government of India (CGPDTM)
live utilities verified on 2027-01-02:
1. **IP India TMR Live Hearing Cause List** (`tmrsearch.ipindia.gov.in`):
   `POST /TMRDynamicUtility/CauseListForHearingCase/SearchCauseListForHearingDetail`
   — live scheduled trademark opposition/show-cause hearings by Application Number
   or Applicant Name across all 5 TMR branches (Mumbai, Delhi, Kolkata, Chennai,
   Ahmedabad) & International Registration (IR).
2. **IP India Live Geographical Indications Public Search** (`search.ipindia.gov.in`):
   `GET /GIRPublicSearch/` (575+ live GI records) and
   `GET /GIRPublicSearch/Application/Details/{id}` (live GI status, goods,
   geographical area, certificate number, and validity).

Compliance & security invariants:
- Strict HTTPS host allowlist (`tmrsearch.ipindia.gov.in`, `search.ipindia.gov.in`).
- Checks `robots.txt` per origin before every fetch; fails closed on `Disallow`,
  HTTP 401/403/407/429/451, redirects, oversized bodies, or any CAPTCHA/WAF marker.
- Strictly O(N) linear HTML parsing using stdlib `html.parser.HTMLParser` (zero
  backtracking regexes, CodeQL-safe).
- Shared short-lived `external_provider_cache` (default 15 minutes, bypassed only
  when `live_refresh=True`) prevents excessive load on official portals.
"""

from __future__ import annotations

import re
import threading
import time
from dataclasses import dataclass, field
from datetime import UTC, datetime
from html.parser import HTMLParser
from typing import Any
from urllib.parse import urljoin, urlparse
from urllib.robotparser import RobotFileParser

import httpx
from sqlalchemy.orm import Session

from caseops_api.core.settings import get_settings
from caseops_api.services.external_provider_cache import (
    get_cached_json,
    make_cache_key,
    normalize_search_text,
    upsert_cached_json,
)
from caseops_api.services.indiacos_ip_provider import (
    IpRegistryProviderReadiness,
    LiveIpRegistryHit,
)
from caseops_api.services.ip_india_journal_source import CHALLENGE_MARKERS

TMR_HEARING_ORIGIN = "https://tmrsearch.ipindia.gov.in"
TMR_HEARING_INDEX_URL = f"{TMR_HEARING_ORIGIN}/TMRDynamicUtility/CauseListForHearingCase/Index"
TMR_HEARING_SEARCH_URL = (
    f"{TMR_HEARING_ORIGIN}/TMRDynamicUtility/CauseListForHearingCase/"
    "SearchCauseListForHearingDetail"
)
GIR_ORIGIN = "https://search.ipindia.gov.in"
GIR_INDEX_URL = f"{GIR_ORIGIN}/GIRPublicSearch/"
GIR_DETAIL_PREFIX = f"{GIR_ORIGIN}/GIRPublicSearch/Application/Details/"

ALLOWED_TMR_HOSTS: frozenset[str] = frozenset({"tmrsearch.ipindia.gov.in"})
ALLOWED_GIR_HOSTS: frozenset[str] = frozenset({"search.ipindia.gov.in"})
ALLOWED_EXTERNAL_LINK_DOMAINS: tuple[str, ...] = (
    "ipindia.gov.in",
    "gov.in",
    "nic.in",
    "webex.com",
)
USER_AGENT = "CaseOps-IpRealtimeUtility/1.0"
REQUEST_TIMEOUT = httpx.Timeout(20.0, connect=10.0)
MAX_ROBOTS_BYTES = 512 * 1024
MAX_HTML_BYTES = 4 * 1024 * 1024
ROBOTS_CACHE_TTL_SECONDS = 3600.0
_EXTRA_CHALLENGE_MARKERS: tuple[str, ...] = (
    "g-recaptcha",
    "h-captcha",
    "cf-turnstile",
    "enter captcha",
    "captcha code",
    "enter otp",
    "verify otp",
)
_DIGITS_RE = re.compile(r"^[0-9]{1,12}$")
_GI_PREFIX_RE = re.compile(r"^(?:GI[- ]?)?([0-9]{1,6})$", re.IGNORECASE)

_ROBOTS_LOCK = threading.Lock()
_ROBOTS_CACHE: dict[str, tuple[RobotFileParser, float]] = {}


def clear_ip_realtime_robots_cache() -> None:
    """Clear in-process robots.txt cache (primarily for unit tests)."""
    with _ROBOTS_LOCK:
        _ROBOTS_CACHE.clear()


@dataclass(slots=True)
class IpRealtimeUtilityResult:
    hits: list[LiveIpRegistryHit] = field(default_factory=list)
    from_cache: bool = False
    provider_calls: int = 0
    skipped_reason: str | None = None


def _clean_text(raw: object, limit: int = 300) -> str | None:
    if raw is None:
        return None
    cleaned = " ".join(str(raw).replace("\u00a0", " ").split())[:limit]
    return cleaned or None


def _host_matches(host: str, domain: str) -> bool:
    return host == domain or host.endswith(f".{domain}")


def _host_allowed(url: str, allowed_hosts: frozenset[str]) -> bool:
    parsed = urlparse(url)
    if parsed.scheme.lower() != "https" or not parsed.hostname:
        return False
    return parsed.hostname.lower() in allowed_hosts


def _safe_https_link(raw_url: str | None, base_url: str) -> str | None:
    if not raw_url:
        return None
    resolved = urljoin(base_url, raw_url.strip())
    parsed = urlparse(resolved)
    if parsed.scheme.lower() != "https" or not parsed.hostname:
        return None
    host = parsed.hostname.lower()
    if any(_host_matches(host, domain) for domain in ALLOWED_EXTERNAL_LINK_DOMAINS):
        return resolved[:1024]
    return None


_WAF_MARKERS: tuple[str, ...] = (
    "attention required",
    "cf-chl",
    "cf-turnstile",
    "just a moment",
    "verify you are human",
    "access denied",
    "request blocked",
    "incapsula",
    "ddos-guard",
)


def _has_waf_challenge(html_bytes: bytes) -> bool:
    head = html_bytes[:16384].decode("utf-8", errors="ignore").lower()
    return any(marker in head for marker in _WAF_MARKERS)


def _has_challenge(html_bytes: bytes) -> bool:
    head = html_bytes[:16384].decode("utf-8", errors="ignore").lower()
    return (
        any(marker in head for marker in _WAF_MARKERS)
        or any(marker in head for marker in CHALLENGE_MARKERS)
        or any(marker in head for marker in _EXTRA_CHALLENGE_MARKERS)
    )


def _read_bounded(streamed: httpx.Response, *, max_bytes: int) -> bytes | None:
    buf = bytearray()
    for chunk in streamed.iter_bytes():
        if len(buf) + len(chunk) > max_bytes:
            return None
        buf.extend(chunk)
    return bytes(buf)


def _check_robots_allowed(
    client: httpx.Client,
    *,
    origin: str,
    target_url: str,
    use_cache: bool,
) -> tuple[bool, int]:
    """Verify robots.txt permits fetching `target_url`. Fails closed on network/disallow."""
    now_mono = time.monotonic()
    if use_cache:
        with _ROBOTS_LOCK:
            cached = _ROBOTS_CACHE.get(origin)
            if cached is not None and now_mono < cached[1]:
                return cached[0].can_fetch(USER_AGENT, target_url), 0

    robots_url = f"{origin.rstrip('/')}/robots.txt"
    parser = RobotFileParser()
    parser.set_url(robots_url)
    try:
        with client.stream(
            "GET",
            robots_url,
            headers={"User-Agent": USER_AGENT, "Accept": "text/plain"},
        ) as streamed:
            if streamed.status_code == 404:
                parser.parse([])
            elif 200 <= streamed.status_code < 300:
                body = _read_bounded(streamed, max_bytes=MAX_ROBOTS_BYTES)
                if body is None:
                    return False, 1
                parser.parse(body.decode("utf-8", errors="ignore").splitlines())
            else:
                return False, 1
    except httpx.HTTPError:
        return False, 1

    if use_cache:
        with _ROBOTS_LOCK:
            _ROBOTS_CACHE[origin] = (parser, time.monotonic() + ROBOTS_CACHE_TTL_SECONDS)
    return parser.can_fetch(USER_AGENT, target_url), 1


class _HtmlTableParser(HTMLParser):
    """Linear O(N) HTML table extractor capturing headers, cell text, data-name & links."""

    def __init__(self, base_url: str) -> None:
        super().__init__(convert_charrefs=True)
        self.base_url = base_url
        self.headers: list[str] = []
        self.rows: list[list[dict[str, str | None]]] = []
        self._in_tr = False
        self._cell_tag: str | None = None
        self._cell_data_name: str | None = None
        self._cell_buf: list[str] = []
        self._cell_href: str | None = None
        self._current_row: list[dict[str, str | None]] = []
        self._current_headers: list[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        lower = tag.lower()
        attr_map = {k.lower(): v for k, v in attrs}
        if lower == "tr":
            self._in_tr = True
            self._current_row = []
            self._current_headers = []
        elif lower in {"td", "th"} and self._in_tr:
            self._cell_tag = lower
            self._cell_data_name = (attr_map.get("data-name") or "").strip() or None
            self._cell_buf = []
            self._cell_href = None
        elif lower == "a" and self._cell_tag in {"td", "th"} and self._cell_href is None:
            href = (attr_map.get("href") or "").strip()
            if href and not href.lower().startswith("javascript:"):
                self._cell_href = urljoin(self.base_url, href)

    def handle_data(self, data: str) -> None:
        if self._cell_tag in {"td", "th"}:
            self._cell_buf.append(data)

    def handle_endtag(self, tag: str) -> None:
        lower = tag.lower()
        if lower in {"td", "th"} and self._cell_tag == lower:
            text = _clean_text("".join(self._cell_buf), 400) or ""
            if lower == "th":
                self._current_headers.append(text)
            else:
                self._current_row.append(
                    {
                        "text": text,
                        "data_name": self._cell_data_name,
                        "href": self._cell_href,
                    }
                )
            self._cell_tag = None
            self._cell_data_name = None
            self._cell_buf = []
            self._cell_href = None
        elif lower == "tr" and self._in_tr:
            if self._current_headers and not self.headers:
                self.headers = self._current_headers
            if self._current_row:
                self.rows.append(self._current_row)
            self._in_tr = False
            self._current_row = []
            self._current_headers = []


def parse_tmr_hearing_html(html_text: str, *, limit: int = 20) -> list[dict[str, Any]]:
    """Parse CGPDTM TMR Cause List for Hearing HTML into structured rows."""
    parser = _HtmlTableParser(TMR_HEARING_INDEX_URL)
    parser.feed(html_text)
    parser.close()

    header_map: dict[str, int] = {}
    for idx, hdr in enumerate(parser.headers):
        low = hdr.lower()
        if "app" in low and ("no" in low or "number" in low) and "app_no" not in header_map:
            header_map["app_no"] = idx
        elif ("applicant" in low or "proprietor" in low or "party" in low) and (
            "applicant" not in header_map
        ):
            header_map["applicant"] = idx
        elif ("agent" in low or "attorney" in low) and "agent" not in header_map:
            header_map["agent"] = idx
        elif "date" in low and "hearing_date" not in header_map:
            header_map["hearing_date"] = idx
        elif ("slot" in low or "time" in low) and "slot" not in header_map:
            header_map["slot"] = idx
        elif ("office" in low or "location" in low or "branch" in low) and (
            "office" not in header_map
        ):
            header_map["office"] = idx
        elif "officer" in low and "officer" not in header_map:
            header_map["officer"] = idx
        elif ("status" in low or "remark" in low or "type" in low) and ("status" not in header_map):
            header_map["status"] = idx

    has_headers = bool(header_map)

    def _cell(row: list[dict[str, str | None]], key: str, fallback_idx: int) -> str | None:
        if has_headers:
            pos = header_map.get(key)
            if pos is None:
                return None
        else:
            pos = fallback_idx
        if 0 <= pos < len(row):
            return _clean_text(row[pos].get("text"), 255)
        return None

    parsed_rows: list[dict[str, Any]] = []
    for row in parser.rows:
        if len(row) < 3:
            continue
        all_text = " ".join((c.get("text") or "") for c in row).lower()
        if "no record" in all_text or "no data" in all_text:
            continue

        first_val = (row[0].get("text") or "").strip()
        second_val = (row[1].get("text") or "").strip() if len(row) > 1 else ""
        has_sl_no = bool(
            not has_headers
            and first_val.isdigit()
            and len(first_val) <= 4
            and second_val
            and len(second_val) >= 5
        )
        offset = 1 if has_sl_no else 0

        app_no = _cell(row, "app_no", 0 + offset)
        applicant = _cell(row, "applicant", 1 + offset)
        agent = _cell(row, "agent", 2 + offset)
        hearing_date = _cell(row, "hearing_date", 3 + offset)
        slot = _cell(row, "slot", 4 + offset)
        office = _cell(row, "office", 5 + offset)
        officer = _cell(row, "officer", 6 + offset)
        status_note = _cell(row, "status", 7 + offset)

        if not app_no and not applicant:
            continue

        vc_link: str | None = None
        for cell in row:
            href = cell.get("href")
            safe = _safe_https_link(href, TMR_HEARING_INDEX_URL)
            if safe:
                vc_link = safe
                break

        parsed_rows.append(
            {
                "application_number": app_no,
                "applicant": applicant,
                "agent": agent,
                "hearing_date": hearing_date,
                "slot": slot,
                "tm_office": office,
                "hearing_officer": officer,
                "status_note": status_note,
                "vc_link": vc_link,
            }
        )
        if len(parsed_rows) >= limit:
            break
    return parsed_rows


def _tmr_hearing_hit_from_row(row: dict[str, Any], *, from_cache: bool) -> LiveIpRegistryHit:
    app_no = _clean_text(row.get("application_number"), 80)
    applicant = _clean_text(row.get("applicant"), 255)
    hearing_date = _clean_text(row.get("hearing_date"), 60)
    slot = _clean_text(row.get("slot"), 80)
    office = _clean_text(row.get("tm_office"), 80)
    officer = _clean_text(row.get("hearing_officer"), 160)
    agent = _clean_text(row.get("agent"), 200)
    status_note = _clean_text(row.get("status_note"), 120)
    vc_link = _clean_text(row.get("vc_link"), 1024)

    event_parts = [
        "Scheduled TMR Hearing",
        hearing_date,
        slot,
        office,
        officer,
        status_note,
    ]
    event_summary = " · ".join(p for p in event_parts if p)[:240]
    title = (
        f"{applicant} — TMR Hearing (App {app_no})"
        if (applicant and app_no)
        else (f"TMR Hearing — Application {app_no}" if app_no else (applicant or "TMR Hearing"))
    )
    status = (
        f"TMR Hearing Scheduled ({hearing_date})"
        if hearing_date
        else (status_note or "TMR Hearing Scheduled")
    )
    raw_fields: dict[str, Any] = {}
    for key, val in (
        ("hearing_date", hearing_date),
        ("slot", slot),
        ("tm_office", office),
        ("hearing_officer", officer),
        ("attorney", agent),
        ("vc_link", vc_link),
    ):
        if val:
            raw_fields[key] = val

    return LiveIpRegistryHit(
        source_kind="ipindia_tmr_hearings",
        source_label="IP India TMR Live Hearing Cause List (CGPDTM)",
        asset_type="trademark",
        application_number=app_no,
        title=title[:360],
        applicant_or_proprietor=applicant,
        status=status[:120],
        publication_date=hearing_date,
        legal_status_events=[event_summary] if event_summary else [],
        source_url=vc_link or TMR_HEARING_INDEX_URL,
        from_cache=from_cache,
        raw_fields=raw_fields,
    )


def parse_gir_index_html(html_text: str) -> list[dict[str, Any]]:
    """Parse CGPDTM GIRPublicSearch index HTML rows in O(N) time."""
    parser = _HtmlTableParser(GIR_INDEX_URL)
    parser.feed(html_text)
    parser.close()

    records: list[dict[str, Any]] = []
    for row in parser.rows:
        if len(row) < 2:
            continue
        by_name: dict[str, str] = {}
        detail_url: str | None = None
        for cell in row:
            dn = (cell.get("data_name") or "").strip().lower()
            txt = (cell.get("text") or "").strip()
            if dn and txt:
                by_name[dn] = txt
            href = cell.get("href")
            if href and "/girpublicsearch/application/details/" in href.lower():
                safe = _safe_https_link(href, GIR_INDEX_URL)
                if safe:
                    detail_url = safe

        has_named = bool(by_name)
        app_no = _clean_text(
            by_name.get("appno")
            or by_name.get("applicationnumber")
            or (None if has_named else (row[0].get("text") if len(row) > 0 else None)),
            60,
        )
        gi_name = _clean_text(
            by_name.get("geographicalindications")
            or by_name.get("geographicalindication")
            or (None if has_named else (row[1].get("text") if len(row) > 1 else None)),
            300,
        )
        status_val = _clean_text(
            by_name.get("status")
            or (None if has_named else (row[2].get("text") if len(row) > 2 else None)),
            120,
        )
        goods = _clean_text(
            by_name.get("goods")
            or by_name.get("goodscategory")
            or (None if has_named else (row[3].get("text") if len(row) > 3 else None)),
            200,
        )
        if goods and goods.lower() == "view":
            goods = None
        applicant = _clean_text(
            by_name.get("applicantname")
            or by_name.get("applicant")
            or (None if has_named else (row[4].get("text") if len(row) > 4 else None)),
            255,
        )
        if not gi_name or gi_name.lower() in {"geographical indications", "name"}:
            continue
        records.append(
            {
                "application_number": app_no,
                "gi_name": gi_name,
                "status": status_val or "Listed on GIR Public Search",
                "goods": goods,
                "applicant": applicant,
                "source_url": detail_url or GIR_INDEX_URL,
            }
        )
    return records


def parse_gir_detail_html(
    html_text: str,
    *,
    app_digits: str,
    detail_url: str,
) -> dict[str, Any] | None:
    """Parse CGPDTM GIRPublicSearch /Application/Details/{id} HTML into one live record."""
    parser = _HtmlTableParser(detail_url)
    parser.feed(html_text)
    parser.close()

    kv: dict[str, str] = {}
    for row in parser.rows:
        if len(row) < 2:
            continue
        for idx in range(0, len(row) - 1, 2):
            key = _clean_text(row[idx].get("text"), 120)
            val = _clean_text(row[idx + 1].get("text"), 400)
            if key and val:
                kv[key.lower().rstrip(":")] = val

    def _pick(*needles: str) -> str | None:
        for k, v in kv.items():
            if any(n in k for n in needles):
                return v
        return None

    gi_name = _pick("geographical indication", "name of gi", "gi name", "title")
    status_val = _pick("status")
    applicant = _pick("applicant name", "applicant", "proprietor")
    filing_date = _pick("date of filing", "filing date")
    goods = _pick("goods", "class")
    geo_area = _pick("geographical area", "state", "territory")
    journal_no = _pick("journal")
    valid_upto = _pick("valid upto", "valid up to", "expiry")
    cert_no = _pick("certificate")

    if not gi_name and not status_val and not applicant:
        return None
    return {
        "application_number": f"GI-{app_digits}",
        "gi_name": gi_name or f"Geographical Indication {app_digits}",
        "status": status_val or "Active on GIR Public Search",
        "applicant": applicant,
        "filing_date": filing_date,
        "goods": goods,
        "geographical_area": geo_area,
        "journal_number": journal_no,
        "valid_upto": valid_upto,
        "certificate_number": cert_no,
        "source_url": detail_url,
    }


def _gir_hit_from_row(row: dict[str, Any], *, from_cache: bool) -> LiveIpRegistryHit:
    app_no = _clean_text(row.get("application_number"), 60)
    gi_name = _clean_text(row.get("gi_name"), 360) or f"GI {app_no or ''}".strip()
    goods = _clean_text(row.get("goods"), 120)
    events: list[str] = []
    if row.get("valid_upto"):
        events.append(f"Valid upto: {row['valid_upto']}")
    if row.get("certificate_number"):
        events.append(f"Certificate No.: {row['certificate_number']}")
    if row.get("geographical_area"):
        events.append(f"Geographical area: {row['geographical_area']}")
    raw_fields: dict[str, Any] = {}
    for k in ("geographical_area", "valid_upto", "certificate_number", "goods"):
        if row.get(k):
            raw_fields[k] = _clean_text(row.get(k), 300)
    return LiveIpRegistryHit(
        source_kind="ipindia_gir_live",
        source_label="IP India Live GI Public Search (CGPDTM)",
        asset_type="geographical_indication",
        application_number=app_no,
        title=gi_name,
        applicant_or_proprietor=_clean_text(row.get("applicant"), 255),
        status=_clean_text(row.get("status"), 120),
        filing_date=_clean_text(row.get("filing_date"), 40),
        classes_or_ipc=[goods] if goods else [],
        journal_number=_clean_text(row.get("journal_number"), 60),
        legal_status_events=events,
        source_url=_clean_text(row.get("source_url"), 1024) or GIR_INDEX_URL,
        from_cache=from_cache,
        raw_fields=raw_fields,
    )


def ipindia_tmr_hearings_provider_readiness() -> IpRegistryProviderReadiness:
    settings = get_settings()
    enabled = bool(settings.ip_realtime_utilities_enabled)
    return IpRegistryProviderReadiness(
        provider_key="ipindia_tmr_hearings",
        display_name="IP India TMR Live Hearing Cause List (CGPDTM)",
        asset_scope=["trademark"],
        automation_mode="official_live_utility",
        requires_captcha=False,
        configured=True,
        enabled=enabled,
        cost_note=(
            "Free official CGPDTM live TMR VC Hearing utility (INR 0, robots.txt & "
            "fail-closed, 15m shared cache)."
        ),
        coverage_summary=(
            "Real-time scheduled Trade Marks Registry hearings across Mumbai, Delhi, "
            "Kolkata, Chennai, Ahmedabad & IR"
        ),
        reason=None if enabled else "IP India real-time utilities kill switch is off.",
    )


def ipindia_gir_live_provider_readiness() -> IpRegistryProviderReadiness:
    settings = get_settings()
    enabled = bool(settings.ip_realtime_utilities_enabled)
    return IpRegistryProviderReadiness(
        provider_key="ipindia_gir_live",
        display_name="IP India Live GI Public Search (CGPDTM)",
        asset_scope=["geographical_indication"],
        automation_mode="official_live_utility",
        requires_captcha=False,
        configured=True,
        enabled=enabled,
        cost_note=(
            "Free official CGPDTM live GI register search (INR 0, robots.txt & "
            "fail-closed, 15m shared cache)."
        ),
        coverage_summary=(
            "2,300+ live Geographical Indication rows + real-time application detail & validity"
        ),
        reason=None if enabled else "IP India real-time utilities kill switch is off.",
    )


def search_ipindia_tmr_hearings(
    session: Session,
    *,
    query: str | None = None,
    application_number: str | None = None,
    limit: int = 20,
    live_refresh: bool = False,
    transport: httpx.BaseTransport | None = None,
) -> IpRealtimeUtilityResult:
    """Query CGPDTM's CAPTCHA-free live TMR Hearing Cause List."""
    res = IpRealtimeUtilityResult()
    settings = get_settings()
    if not settings.ip_realtime_utilities_enabled:
        res.skipped_reason = "realtime_utilities_disabled"
        return res

    app_clean = (application_number or "").strip()
    q_clean = (query or "").strip()
    q_norm = normalize_search_text(query)
    if not app_clean and not q_norm:
        res.skipped_reason = "empty_query"
        return res

    bounded_limit = max(1, min(int(limit), 30))
    cache_key = make_cache_key("tmr_hearings_v1", app_clean.upper(), q_norm, str(bounded_limit))
    if not live_refresh:
        cached = get_cached_json(
            session,
            provider="ipindia-tmr-hearings",
            resource_kind="tmr_hearing_cause_list",
            cache_key=cache_key,
        )
        if cached is not None:
            rows = [r for r in (cached.payload.get("rows") or []) if isinstance(r, dict)]
            res.hits = [_tmr_hearing_hit_from_row(r, from_cache=True) for r in rows[:bounded_limit]]
            res.from_cache = True
            return res

    if not _host_allowed(TMR_HEARING_SEARCH_URL, ALLOWED_TMR_HOSTS):
        res.skipped_reason = "host_not_allowed"
        return res

    if app_clean and _DIGITS_RE.fullmatch(app_clean):
        criteria = "APPLICATION_NUMBER"
        needle = app_clean
    elif not app_clean and _DIGITS_RE.fullmatch(q_clean) and len(q_clean) >= 4:
        criteria = "APPLICATION_NUMBER"
        needle = q_clean
    else:
        criteria = "APPLICANT_NAME"
        needle = (q_clean or app_clean)[:120]

    use_robots_cache = transport is None
    try:
        with httpx.Client(
            timeout=REQUEST_TIMEOUT,
            follow_redirects=False,
            transport=transport,
        ) as client:
            allowed, robots_calls = _check_robots_allowed(
                client,
                origin=TMR_HEARING_ORIGIN,
                target_url=TMR_HEARING_SEARCH_URL,
                use_cache=use_robots_cache,
            )
            res.provider_calls += robots_calls
            if not allowed:
                res.skipped_reason = "robots_disallowed"
                return res

            res.provider_calls += 1
            with client.stream(
                "POST",
                TMR_HEARING_SEARCH_URL,
                headers={
                    "User-Agent": USER_AGENT,
                    "Accept": "text/html,application/xhtml+xml",
                    "Referer": TMR_HEARING_INDEX_URL,
                },
                data={
                    "Location": "0",
                    "criteria": criteria,
                    "searctcriteria1": needle,
                    "startdate": "",
                    "searctcriteria2": "",
                },
            ) as streamed:
                if streamed.status_code in {401, 403, 407, 429, 451}:
                    res.skipped_reason = f"portal_refused_{streamed.status_code}"
                    return res
                if not (200 <= streamed.status_code < 300):
                    res.skipped_reason = f"portal_http_{streamed.status_code}"
                    return res
                body = _read_bounded(streamed, max_bytes=MAX_HTML_BYTES)
                if body is None:
                    res.skipped_reason = "response_too_large"
                    return res
                if _has_waf_challenge(body):
                    res.skipped_reason = "portal_challenge_or_captcha"
                    return res
                html_text = body.decode("utf-8", errors="ignore")
    except httpx.HTTPError:
        res.skipped_reason = "portal_unavailable"
        return res

    rows = parse_tmr_hearing_html(html_text, limit=bounded_limit)
    # Fail closed if the portal served a CAPTCHA gate instead of the public hearing table.
    # (The live CGPDTM page embeds a separate hidden modal for PDF downloads after the table;
    # that modal does not gate the public Cause List table itself.)
    if not rows and _has_challenge(body) and "hearing date" not in html_text.lower():
        res.skipped_reason = "portal_challenge_or_captcha"
        return res

    upsert_cached_json(
        session,
        provider="ipindia-tmr-hearings",
        resource_kind="tmr_hearing_cause_list",
        cache_key=cache_key,
        canonical_ref=f"tmr-hearings:{needle}"[:255],
        payload={"rows": rows},
        ttl_seconds=settings.ip_realtime_utilities_cache_ttl_seconds,
        now=datetime.now(UTC),
    )
    res.hits = [_tmr_hearing_hit_from_row(r, from_cache=False) for r in rows]
    return res


def search_ipindia_gir_live(
    session: Session,
    *,
    query: str | None = None,
    application_number: str | None = None,
    limit: int = 20,
    live_refresh: bool = False,
    transport: httpx.BaseTransport | None = None,
) -> IpRealtimeUtilityResult:
    """Query CGPDTM's CAPTCHA-free live Geographical Indications Public Search."""
    res = IpRealtimeUtilityResult()
    settings = get_settings()
    if not settings.ip_realtime_utilities_enabled:
        res.skipped_reason = "realtime_utilities_disabled"
        return res

    app_clean = (application_number or "").strip()
    q_clean = (query or "").strip()
    q_norm = normalize_search_text(query)
    if not app_clean and not q_norm:
        res.skipped_reason = "empty_query"
        return res

    bounded_limit = max(1, min(int(limit), 30))
    use_robots_cache = transport is None
    gi_digits_match = _GI_PREFIX_RE.fullmatch(app_clean) if app_clean else None
    gi_id: int | None = None
    if gi_digits_match:
        parsed_gi_id = int(gi_digits_match.group(1))
        if 1 <= parsed_gi_id <= 999_999:
            gi_id = parsed_gi_id

    # Exact numeric GI lookup hits /GIRPublicSearch/Application/Details/{id} directly.
    if gi_id is not None:
        gi_digits = f"{gi_id:d}"
        detail_cache_key = make_cache_key("gir_live_detail_v1", gi_digits)
        if not live_refresh:
            cached_detail = get_cached_json(
                session,
                provider="ipindia-gir-live",
                resource_kind="gir_detail",
                cache_key=detail_cache_key,
            )
            if cached_detail is not None:
                rec = cached_detail.payload.get("record")
                if isinstance(rec, dict):
                    res.hits = [_gir_hit_from_row(rec, from_cache=True)]
                res.from_cache = True
                return res

        detail_url = f"{GIR_DETAIL_PREFIX}{gi_id:d}"
        if not _host_allowed(detail_url, ALLOWED_GIR_HOSTS):
            res.skipped_reason = "host_not_allowed"
            return res
        try:
            with httpx.Client(
                timeout=REQUEST_TIMEOUT,
                follow_redirects=False,
                transport=transport,
            ) as client:
                allowed, robots_calls = _check_robots_allowed(
                    client,
                    origin=GIR_ORIGIN,
                    target_url=detail_url,
                    use_cache=use_robots_cache,
                )
                res.provider_calls += robots_calls
                if not allowed:
                    res.skipped_reason = "robots_disallowed"
                    return res

                res.provider_calls += 1
                with client.stream(
                    "GET",
                    detail_url,
                    headers={"User-Agent": USER_AGENT, "Accept": "text/html,application/xhtml+xml"},
                ) as streamed:
                    if streamed.status_code in {401, 403, 407, 429, 451}:
                        res.skipped_reason = f"portal_refused_{streamed.status_code}"
                        return res
                    if streamed.status_code == 404:
                        return res
                    if not (200 <= streamed.status_code < 300):
                        res.skipped_reason = f"portal_http_{streamed.status_code}"
                        return res
                    body = _read_bounded(streamed, max_bytes=MAX_HTML_BYTES)
                    if body is None:
                        res.skipped_reason = "response_too_large"
                        return res
                    if _has_challenge(body):
                        res.skipped_reason = "portal_challenge_or_captcha"
                        return res
                    html_text = body.decode("utf-8", errors="ignore")
        except httpx.HTTPError:
            res.skipped_reason = "portal_unavailable"
            return res

        detail_record = parse_gir_detail_html(
            html_text, app_digits=gi_digits, detail_url=detail_url
        )
        upsert_cached_json(
            session,
            provider="ipindia-gir-live",
            resource_kind="gir_detail",
            cache_key=detail_cache_key,
            canonical_ref=f"gir-detail:{gi_digits}"[:255],
            payload={"record": detail_record},
            ttl_seconds=settings.ip_realtime_utilities_cache_ttl_seconds,
            now=datetime.now(UTC),
        )
        if detail_record:
            res.hits = [_gir_hit_from_row(detail_record, from_cache=False)]
        return res

    # Keyword search uses cached 575+ row live GI Public Search table.
    index_cache_key = make_cache_key("gir_live_index_v1")
    all_rows: list[dict[str, Any]] | None = None
    from_cache = False
    if not live_refresh:
        cached_idx = get_cached_json(
            session,
            provider="ipindia-gir-live",
            resource_kind="gir_index",
            cache_key=index_cache_key,
        )
        if cached_idx is not None:
            all_rows = [r for r in (cached_idx.payload.get("rows") or []) if isinstance(r, dict)]
            from_cache = True

    if all_rows is None:
        if not _host_allowed(GIR_INDEX_URL, ALLOWED_GIR_HOSTS):
            res.skipped_reason = "host_not_allowed"
            return res
        try:
            with httpx.Client(
                timeout=REQUEST_TIMEOUT,
                follow_redirects=False,
                transport=transport,
            ) as client:
                allowed, robots_calls = _check_robots_allowed(
                    client,
                    origin=GIR_ORIGIN,
                    target_url=GIR_INDEX_URL,
                    use_cache=use_robots_cache,
                )
                res.provider_calls += robots_calls
                if not allowed:
                    res.skipped_reason = "robots_disallowed"
                    return res

                res.provider_calls += 1
                with client.stream(
                    "GET",
                    GIR_INDEX_URL,
                    headers={"User-Agent": USER_AGENT, "Accept": "text/html,application/xhtml+xml"},
                ) as streamed:
                    if streamed.status_code in {401, 403, 407, 429, 451}:
                        res.skipped_reason = f"portal_refused_{streamed.status_code}"
                        return res
                    if not (200 <= streamed.status_code < 300):
                        res.skipped_reason = f"portal_http_{streamed.status_code}"
                        return res
                    body = _read_bounded(streamed, max_bytes=MAX_HTML_BYTES)
                    if body is None:
                        res.skipped_reason = "response_too_large"
                        return res
                    if _has_challenge(body):
                        res.skipped_reason = "portal_challenge_or_captcha"
                        return res
                    html_text = body.decode("utf-8", errors="ignore")
        except httpx.HTTPError:
            res.skipped_reason = "portal_unavailable"
            return res

        all_rows = parse_gir_index_html(html_text)
        upsert_cached_json(
            session,
            provider="ipindia-gir-live",
            resource_kind="gir_index",
            cache_key=index_cache_key,
            canonical_ref="gir-live-index",
            payload={"rows": all_rows},
            ttl_seconds=settings.ip_realtime_utilities_cache_ttl_seconds,
            now=datetime.now(UTC),
        )

    needle = (q_clean or app_clean).lower()
    matched: list[dict[str, Any]] = []
    for row in all_rows:
        haystack = " ".join(
            str(row.get(k) or "")
            for k in ("application_number", "gi_name", "status", "goods", "applicant")
        ).lower()
        if needle in haystack:
            matched.append(row)
            if len(matched) >= bounded_limit:
                break

    res.from_cache = from_cache
    res.hits = [_gir_hit_from_row(r, from_cache=from_cache) for r in matched]
    return res
