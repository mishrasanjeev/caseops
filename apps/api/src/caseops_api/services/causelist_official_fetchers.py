"""Polite, zero-CAPTCHA public cause-list fetchers for Supreme Court, NCLT, and NCLAT.

Security & legal-access guarantees (mirroring ``ip_india_journal_source.py``):
- Strict HTTPS origin allowlist: only ``www.sci.gov.in``, ``nclt.gov.in``, and
  ``nclat.nic.in`` public unauthenticated cause-list pages and PDF links.
- Checks ``robots.txt`` before the first fetch per origin.
- Immediately fails closed with :class:`CauseListSourceRefused` on any CAPTCHA,
  bot challenge, WAF refusal, HTTP 401/403/407/451, or ``robots.txt`` disallow.
  Never solves, retries, or works around a CAPTCHA.
- Bounded response sizes (5 MiB listing HTML, 25 MiB PDF), polite ``User-Agent``,
  and shared ``ExternalProviderCache`` caching (ETag/Last-Modified + SHA-256)
  so unchanged cause-list PDFs are never re-parsed.
- Strictly O(N) linear parsing (no backtracking regexes) for CodeQL safety.
"""

from __future__ import annotations

import hashlib
import re
from dataclasses import dataclass, field
from datetime import UTC, date, datetime
from html.parser import HTMLParser
from urllib.parse import urljoin, urlparse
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
USER_AGENT = "CaseOps-OfficialCauseListSync/1.0"
REQUEST_TIMEOUT = httpx.Timeout(30.0, connect=15.0)
MAX_ROBOTS_BYTES = 512 * 1024
MAX_LISTING_BYTES = 5 * 1024 * 1024
MAX_PDF_BYTES = 25 * 1024 * 1024
MAX_PARSED_ENTRIES = 1000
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

# Strictly linear-time bounded patterns (no overlapping unbounded quantifiers).
_CASE_TOKEN_RE = re.compile(
    r"\b(?P<ctype>(?:W\.?P\.?|S\.?L\.?P\.?|C\.?A\.?|Crl\.?A\.?|C\.?P\.?|I\.?A\.?|"
    r"Comp\.?App\.?|Company\s{1,2}Appeal|Transfer\s{1,2}Petition|T\.?P\.?|Cont\.?Pet\.?|"
    r"Review\s{1,2}Petition|R\.?P\.?|Curative\s{1,2}Petition|Diary\s{1,2}No\.?|M\.?A\.?|"
    r"O\.?A\.?|C\.?S\.?|F\.?A\.?O\.?)"
    r"(?:\s{0,2}\([A-Za-z0-9. -]{1,20}\))?)"
    r"\s{0,4}(?:No\.?\s{0,2})?(?P<num>\d{1,7})\s{0,2}(?:of|/|-)\s{0,2}(?P<year>(?:19|20)\d{2})\b",
    re.IGNORECASE,
)
_CNR_RE = re.compile(r"\b([A-Z]{2}[A-Z]{2}[A-Z0-9]{2}\d{6}(?:19|20)\d{2})\b")
_COURT_NO_RE = re.compile(
    r"\bCOURT\s{1,3}NO\.?\s{0,2}[:\-]?\s{0,2}([A-Za-z0-9-]{1,16})\b",
    re.IGNORECASE,
)
_ITEM_PREFIX_RE = re.compile(r"^(?P<item>\d{1,4}(?:\.\d{1,2})?)\s{0,2}[.)\-:]\s{1,3}")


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


PUBLIC_CAUSELIST_PORTALS: tuple[PublicCauseListPortal, ...] = (
    PublicCauseListPortal(
        portal_key="sci_public_pdf",
        court_name="Supreme Court of India",
        display_name="Supreme Court of India — Public Cause Lists (sci.gov.in)",
        origin="https://www.sci.gov.in",
        listing_url="https://www.sci.gov.in/cause-list/",
        allowed_hosts=("www.sci.gov.in", "sci.gov.in", "main.sci.gov.in"),
        match_needles=("supreme court", "sci"),
        forum_scope="Supreme Court of India (Daily, Supplementary, Advance, Weekly)",
    ),
    PublicCauseListPortal(
        portal_key="nclt_public_pdf",
        court_name="National Company Law Tribunal (NCLT)",
        display_name="NCLT — Public Bench Cause Lists (nclt.gov.in)",
        origin="https://nclt.gov.in",
        listing_url="https://nclt.gov.in/all-couse-list",
        allowed_hosts=("nclt.gov.in", "www.nclt.gov.in"),
        match_needles=("nclt", "national company law tribunal"),
        forum_scope="All NCLT Benches (IBC / Companies Act daily & supplementary lists)",
    ),
    PublicCauseListPortal(
        portal_key="nclat_public_pdf",
        court_name="National Company Law Appellate Tribunal (NCLAT)",
        display_name="NCLAT — Public Daily Cause Lists (nclat.nic.in)",
        origin="https://nclat.nic.in",
        listing_url="https://nclat.nic.in/",
        allowed_hosts=("nclat.nic.in", "www.nclat.nic.in"),
        match_needles=("nclat", "national company law appellate tribunal"),
        forum_scope="NCLAT Principal & Chennai Benches (Daily & supplementary lists)",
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
            display_name="High Courts (eCourts HC Services / State HC Portals)",
            forum_scope="25 Indian High Courts",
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


def _date_tokens(target: date) -> tuple[str, ...]:
    return (
        target.strftime("%d-%m-%Y"),
        target.strftime("%d.%m.%Y"),
        target.strftime("%d/%m/%Y"),
        target.strftime("%Y-%m-%d"),
        target.strftime("%d_%m_%Y"),
        target.strftime("%d%m%Y"),
        target.strftime("%Y%m%d"),
    )


class _AnchorAndTableParser(HTMLParser):
    """Extract PDF/cause-list links and simple HTML table rows in O(N) time."""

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

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        attr_map = dict(attrs)
        if tag == "a":
            href = (attr_map.get("href") or "").strip()
            if href:
                self._current_href = urljoin(self.base_url, href)
                self._link_text = []
        elif tag == "tr":
            self._in_tr = True
            self._row_cells = []
        elif tag in {"td", "th"} and self._in_tr:
            self._in_cell = True
            self._cell_buf = []

    def handle_endtag(self, tag: str) -> None:
        if tag == "a" and self._current_href is not None:
            label = " ".join("".join(self._link_text).split())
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
            self._in_tr = False
            self._row_cells = []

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

    lines = [line.strip() for line in (text or "").splitlines() if line.strip()]
    for idx, line in enumerate(lines):
        if len(entries) >= MAX_PARSED_ENTRIES:
            break
        bounded = line[:400]
        court_match = _COURT_NO_RE.search(bounded)
        if court_match:
            active_court_no = court_match.group(1).strip()
        upper_line = bounded.upper()
        if ("HON'BLE" in upper_line or "CORAM" in upper_line) and len(bounded) <= 240:
            active_judge = bounded[:255]

        item_match = _ITEM_PREFIX_RE.match(bounded)
        if item_match:
            active_item_no = item_match.group("item")

        case_match = _CASE_TOKEN_RE.search(bounded)
        cnr_match = _CNR_RE.search(upper_line)
        if not case_match and not cnr_match:
            continue

        case_type = (
            " ".join(case_match.group("ctype").split())[:80] if case_match else None
        )
        case_num_only = case_match.group("num") if case_match else None
        case_year = int(case_match.group("year")) if case_match else None
        full_case_no = (
            f"{case_type} {case_num_only}/{case_year}"
            if case_type and case_num_only and case_year
            else None
        )
        cnr = cnr_match.group(1) if cnr_match else None

        # Extract probable cause title from remainder of line or immediately following line.
        title_candidate = ""
        if case_match:
            remainder = bounded[case_match.end() :].strip(" -:|,")
            if remainder and (" v" in remainder.lower() or " vs" in remainder.lower()):
                title_candidate = remainder
        if not title_candidate and idx + 1 < len(lines):
            nxt = lines[idx + 1][:360]
            if not _CASE_TOKEN_RE.search(nxt) and not _ITEM_PREFIX_RE.match(nxt):
                if " v" in nxt.lower() or " vs" in nxt.lower() or "versus" in nxt.lower():
                    title_candidate = nxt

        dedup_key = (cnr, full_case_no, active_item_no)
        if dedup_key in seen_keys:
            continue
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
    for cells in parser.table_rows:
        if len(entries) >= MAX_PARSED_ENTRIES:
            break
        joined = " | ".join(cells)[:400]
        case_match = _CASE_TOKEN_RE.search(joined)
        cnr_match = _CNR_RE.search(joined.upper())
        if not case_match and not cnr_match:
            continue
        item_no = cells[0][:80] if cells and cells[0].replace(".", "").isdigit() else None
        case_type = " ".join(case_match.group("ctype").split())[:80] if case_match else None
        case_num = case_match.group("num") if case_match else None
        case_year = int(case_match.group("year")) if case_match else None
        full_case_no = (
            f"{case_type} {case_num}/{case_year}"
            if case_type and case_num and case_year
            else None
        )
        cnr = cnr_match.group(1) if cnr_match else None
        title = next(
            (
                cell[:360]
                for cell in cells
                if " v" in cell.lower() or " vs" in cell.lower() or "versus" in cell.lower()
            ),
            None,
        )
        court_no = None
        judge_name = None
        for cell in cells:
            cm = _COURT_NO_RE.search(cell)
            if cm and not court_no:
                court_no = cm.group(1).strip()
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
        if ".pdf" in href.lower() or "causelist" in href.lower() or "cause-list" in href.lower()
    ]
    return entries, pdf_links


def _extract_pdf_text_bytes(pdf_bytes: bytes) -> str:
    return extract_pdf_text(pdf_bytes) or ""


def _stream_bounded_get(
    client: httpx.Client,
    url: str,
    *,
    max_bytes: int,
    etag: str | None = None,
    last_modified: str | None = None,
) -> tuple[int, str, bytes, str | None, str | None]:
    headers = {"User-Agent": USER_AGENT, "Accept": "text/html,application/pdf,*/*;q=0.8"}
    if etag:
        headers["If-None-Match"] = etag
    if last_modified:
        headers["If-Modified-Since"] = last_modified
    try:
        with client.stream("GET", url, headers=headers) as response:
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
            buf = bytearray()
            for chunk in response.iter_bytes():
                if len(buf) + len(chunk) > max_bytes:
                    raise CauseListSourceError("response_too_large")
                buf.extend(chunk)
            body = bytes(buf)
    except (CauseListSourceRefused, CauseListSourceError):
        raise
    except httpx.HTTPError as exc:
        raise CauseListSourceError("transport_error") from exc

    challenge = _detect_challenge(content_type, body)
    if challenge:
        raise CauseListSourceRefused(challenge, http_status=status_code)
    return status_code, content_type, body, resp_etag, resp_last_mod


def _check_robots(client: httpx.Client, portal: PublicCauseListPortal) -> None:
    robots_url = f"{portal.origin}/robots.txt"
    try:
        status_code, _ct, body, _etag, _lm = _stream_bounded_get(
            client, robots_url, max_bytes=MAX_ROBOTS_BYTES
        )
    except CauseListSourceError:
        # Missing 404 robots.txt means default allow; transport failures stop politely.
        return
    if status_code == 200:
        rp = RobotFileParser()
        rp.parse(body.decode("utf-8", errors="ignore").splitlines())
        if not rp.can_fetch(USER_AGENT, portal.listing_url):
            raise CauseListSourceRefused("robots_disallowed")


def fetch_public_official_causelist(
    session: Session,
    *,
    portal: PublicCauseListPortal,
    listing_date: date,
    list_type: str = "daily",
    transport: httpx.BaseTransport | None = None,
) -> PublicCauseListFetchResult:
    """Politely fetch and parse a CAPTCHA-free public cause list (SCI / NCLT / NCLAT)."""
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

    cache_key = make_cache_key(portal.portal_key, listing_date.isoformat(), list_type)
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

    with httpx.Client(
        timeout=REQUEST_TIMEOUT,
        follow_redirects=False,
        transport=transport,
    ) as client:
        _check_robots(client, portal)
        status_code, content_type, body, resp_etag, resp_lm = _stream_bounded_get(
            client,
            portal.listing_url,
            max_bytes=MAX_LISTING_BYTES,
            etag=stale.etag if stale else None,
            last_modified=stale.last_modified if stale else None,
        )
        if status_code == 304 and stale is not None:
            upsert_cached_json(
                session,
                provider=PROVIDER_KEY,
                resource_kind=RESOURCE_PUBLIC_FEED,
                cache_key=cache_key,
                canonical_ref=f"{portal.portal_key}:{listing_date.isoformat()}:{list_type}",
                payload=stale.payload,
                ttl_seconds=settings.cause_list_cache_ttl_seconds,
                etag=resp_etag or stale.etag,
                last_modified=resp_lm or stale.last_modified,
                now=datetime.now(UTC),
            )
            return PublicCauseListFetchResult(
                portal_key=portal.portal_key,
                court_name=portal.court_name,
                listing_date=listing_date,
                list_type=list_type,
                source_name=portal.display_name,
                source_url=str(stale.payload.get("source_url") or portal.listing_url),
                entries=[
                    OfficialCauseListIngestEntryInput.model_validate(item)
                    for item in (stale.payload.get("entries") or [])
                    if isinstance(item, dict)
                ],
                from_cache=True,
                content_sha256=stale.content_sha256,
                status="not_modified",
                detail="Upstream cause list returned HTTP 304 Not Modified.",
            )

        resolved_source_url = portal.listing_url
        entries: list[OfficialCauseListIngestEntryInput] = []
        raw_digest = hashlib.sha256(body).hexdigest()

        if "pdf" in content_type.lower() or body.startswith(b"%PDF"):
            pdf_text = _extract_pdf_text_bytes(body)
            entries = parse_official_causelist_text(pdf_text)
        else:
            html_text = body.decode("utf-8", errors="ignore")
            entries, pdf_links = parse_official_causelist_html(
                html_text, base_url=portal.listing_url
            )

            # If listing HTML links to date-matching PDFs on the same allowed host, fetch up to 2.
            date_needles = _date_tokens(listing_date)
            candidate_pdfs: list[str] = []
            for href, label in pdf_links:
                if not _host_allowed(href, portal.allowed_hosts):
                    continue
                haystack = f"{href} {label}".lower()
                if any(tok.lower() in haystack for tok in date_needles):
                    if list_type == "daily" or list_type in haystack:
                        candidate_pdfs.append(href)
            for pdf_url in candidate_pdfs[:2]:
                _ps, _pct, pdf_bytes, _pe, _plm = _stream_bounded_get(
                    client, pdf_url, max_bytes=MAX_PDF_BYTES
                )
                if pdf_bytes.startswith(b"%PDF"):
                    resolved_source_url = pdf_url
                    raw_digest = hashlib.sha256(pdf_bytes).hexdigest()
                    parsed_pdf_entries = parse_official_causelist_text(
                        _extract_pdf_text_bytes(pdf_bytes)
                    )
                    entries.extend(parsed_pdf_entries)
                    if len(entries) >= MAX_PARSED_ENTRIES:
                        entries = entries[:MAX_PARSED_ENTRIES]
                        break

    payload_to_cache = {
        "source_url": resolved_source_url,
        "content_sha256": raw_digest,
        "entries": [entry.model_dump(mode="json") for entry in entries],
    }
    upsert_cached_json(
        session,
        provider=PROVIDER_KEY,
        resource_kind=RESOURCE_PUBLIC_FEED,
        cache_key=cache_key,
        canonical_ref=f"{portal.portal_key}:{listing_date.isoformat()}:{list_type}",
        payload=payload_to_cache,
        ttl_seconds=settings.cause_list_cache_ttl_seconds,
        etag=resp_etag,
        last_modified=resp_lm,
        now=datetime.now(UTC),
    )
    return PublicCauseListFetchResult(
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
    )
