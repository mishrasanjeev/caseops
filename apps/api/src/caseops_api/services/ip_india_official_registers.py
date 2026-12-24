"""Polite, zero-CAPTCHA direct crawlers for official IP India public registers & GI Journal.

Covers three official, unauthenticated Government of India (CGPDTM) publications:
1. Official List of Well-Known Trade Marks (``ipindia.gov.in``) — statutory
   well-known marks under Section 11(6)-(9) & Rule 124 with proprietor,
   determining authority, and court/TMR citation.
2. Official Part A Register of Registered Geographical Indications of India
   (``ipindia.gov.in``) — all registered GIs with application number, goods
   category, and state/origin.
3. Official Geographical Indications (GI) Journal (``search.ipindia.gov.in``) —
   weekly/periodic GI Journals from ``/IPOJournal/Journal/GIR``, reusing
   :class:`IpIndiaJournalClient`.

Security & compliance guarantees:
- Strict HTTPS host allowlist (``ipindia.gov.in``, ``www.ipindia.gov.in``,
  ``search.ipindia.gov.in``). Never calls CAPTCHA-gated portals.
- Checks ``robots.txt`` before the first fetch per origin; fails closed on
  ``Disallow:``, HTTP 401/403/407/451, or any CAPTCHA/WAF challenge.
- Bounded response sizes and bounded page counts with fast ``pypdfium2``
  extraction (zero backtracking regexes, CodeQL-safe).
- Stores only official published public reference rows into existing shared
  ``ip_public_journal_checks``, ``ip_public_journal_documents``, and
  ``ip_public_journal_notices`` (``notice_kind="other_notice"``) with SHA-256
  and official source URLs; zero tenant PII/ACLs.
"""

from __future__ import annotations

import re
from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from hashlib import sha256
from html.parser import HTMLParser
from urllib.parse import urljoin, urlparse
from urllib.robotparser import RobotFileParser

import httpx
import pypdfium2 as pdfium
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from caseops_api.core.settings import Settings, get_settings
from caseops_api.db.models import (
    IpPublicJournalCheck,
    IpPublicJournalDocument,
    IpPublicJournalNotice,
)
from caseops_api.services.ip_identifier_rules import normalize_ip_identifier
from caseops_api.services.ip_india_journal_source import (
    CHALLENGE_MARKERS,
    GI_LISTING_URL,
    GI_SOURCE_KEY,
    REFUSED_STATUS,
    IpIndiaJournalClient,
    JournalSourceError,
    JournalSourceRefused,
)
from caseops_api.services.ip_journal_search import notice_search_text

WELL_KNOWN_TM_SOURCE_KEY = "ipindia-well-known-tm"
GI_REGISTER_SOURCE_KEY = "ipindia-gi-register"

IPINDIA_ORIGIN = "https://ipindia.gov.in"
WELL_KNOWN_TM_PAGE_URL = (
    f"{IPINDIA_ORIGIN}/trade-marks-publications-list-of-well-known-trade-marks"
)
GI_REGISTER_PAGE_URL = (
    f"{IPINDIA_ORIGIN}/geographical-indications-track-application-"
    "list-of-registered-geographical-indications-and-authorised-users-"
    "part-a-register-list-of-registered-gi-of-india"
)
ALLOWED_REGISTER_HOSTS: frozenset[str] = frozenset({"ipindia.gov.in", "www.ipindia.gov.in"})

USER_AGENT = "CaseOps-IpJournalWatch/1.0"
REQUEST_TIMEOUT = httpx.Timeout(30.0, connect=15.0)
MAX_ROBOTS_BYTES = 512 * 1024
MAX_HTML_BYTES = 5 * 1024 * 1024
MAX_REGISTER_PDF_BYTES = 20 * 1024 * 1024
MAX_REGISTER_PAGES = 160
MAX_GI_JOURNAL_INDEX_PAGES = 40
MAX_GI_DOCUMENTS_PER_RUN = 2
MAX_DOCUMENT_ATTEMPTS = 3
REGISTER_CHECK_INTERVAL = timedelta(hours=20)
GI_JOURNAL_CHECK_INTERVAL = timedelta(hours=20)

WELL_KNOWN_PARSER_VERSION = "ipindia-well-known-tm-v1"
GI_REGISTER_PARSER_VERSION = "ipindia-gi-register-v1"
GI_JOURNAL_PARSER_VERSION = "ipindia-gi-journal-v1"

# Strictly linear bounded patterns evaluated on single-space-collapsed lines (<= 400 chars).
_SNO_PREFIX_RE = re.compile(
    r"^(?P<sno>\d{1,4})\.?(?: ?& ?(?P<sno2>\d{1,4})\.?)? (?P<rest>.+)$"
)
_GI_APP_PREFIX_RE = re.compile(r"^(?P<app>\d{1,5}(?: ?& ?\d{1,5})?) (?P<rest>.+)$")
_GI_GOODS_RE = re.compile(
    r"\b(?P<goods>Agricultural|Handicraft|Manufactured|Food Stuff|Natural Goods|Textile)\b",
    re.IGNORECASE,
)
_WK_AUTHORITY_RE = re.compile(
    r"\b(?P<auth>"
    r"(?:Hon'ble )?(?:Supreme Court|High Court(?: of [A-Za-z &]{2,32}|, ?[A-Za-z ]{2,24})?|"
    r"[A-Za-z]{3,20} High Court(?: \(DB\))?|District Court(?: of [A-Za-z ]{2,28})?|"
    r"IPAB|TMR,? ?[A-Za-z]{3,20}|Registrar of Trade Marks|WIPO [A-Za-z &]{2,36})"
    r")\b",
    re.IGNORECASE,
)
_GI_INDEX_ENTRY_RE = re.compile(
    r"^(?P<name>[^–\-]{2,180}) ?[–\-] ?GI Application No\.? ?(?P<app>\d{1,5}(?: ?& ?\d{1,5})?)",
    re.IGNORECASE,
)
_PUBLISH_DATE_RE = re.compile(r"\b(\d{2})[-/](\d{2})[-/]((?:19|20)\d{2})\b")


@dataclass(frozen=True, slots=True)
class WellKnownTrademarkRow:
    serial_no: str
    trademark: str
    proprietor: str | None
    authority: str | None
    reference: str | None
    raw_text: str


@dataclass(frozen=True, slots=True)
class RegisteredGiRow:
    serial_no: str
    application_number: str
    gi_name: str
    goods_category: str | None
    state: str | None
    raw_text: str


@dataclass(frozen=True, slots=True)
class GiJournalEntryRow:
    application_number: str
    gi_name: str
    page_number: int
    raw_text: str


@dataclass(slots=True)
class OfficialRegisterSyncResult:
    source_key: str
    status: str
    document_url: str | None = None
    content_sha256: str | None = None
    records_stored: int = 0
    unchanged: bool = False
    reason: str | None = None
    external_requests: int = 0


@dataclass(slots=True)
class GiJournalArchiveResult:
    status: str
    listing_checked: bool = False
    check_status: str | None = None
    check_reason: str | None = None
    documents_discovered: int = 0
    documents_fetched: int = 0
    documents_failed: int = 0
    notices_stored: int = 0
    documents_pending: int = 0
    external_requests: int = 0


def _aware(value: datetime) -> datetime:
    return value.replace(tzinfo=UTC) if value.tzinfo is None else value.astimezone(UTC)


def _normalize_line(raw: str) -> str:
    cleaned = (
        (raw or "")
        .replace("\u2018", "'")
        .replace("\u2019", "'")
        .replace("\u2013", "–")
        .replace("\u2014", "–")
        .replace("\u00a0", " ")
        .replace("\ufffe", "")
    )
    return " ".join(cleaned.split())[:400]


def _host_allowed(url: str, allowed_hosts: frozenset[str] = ALLOWED_REGISTER_HOSTS) -> bool:
    parsed = urlparse(url)
    if parsed.scheme.lower() != "https" or not parsed.hostname:
        return False
    return parsed.hostname.lower() in allowed_hosts


def _detect_challenge(content_type: str, head: bytes) -> str | None:
    if "html" not in content_type.lower() and not head.lstrip().startswith(b"<"):
        return None
    lowered = head[:8192].decode("utf-8", errors="ignore").lower()
    if any(marker in lowered for marker in CHALLENGE_MARKERS):
        return "challenge_detected"
    return None


def extract_pdf_pages_fast(pdf_bytes: bytes, *, max_pages: int = MAX_REGISTER_PAGES) -> list[str]:
    """Extract text page-by-page using pypdfium2 with strict page bounds."""
    if not pdf_bytes.startswith(b"%PDF"):
        raise JournalSourceError("not_a_pdf")
    try:
        doc = pdfium.PdfDocument(pdf_bytes)
    except Exception as exc:  # noqa: BLE001
        raise JournalSourceError("pdf_unreadable") from exc
    pages: list[str] = []
    try:
        limit = min(len(doc), max_pages)
        for index in range(limit):
            page = doc[index]
            textpage = page.get_textpage()
            try:
                pages.append(textpage.get_text_range() or "")
            finally:
                textpage.close()
                page.close()
    finally:
        doc.close()
    return pages


class _RegisterLinkParser(HTMLParser):
    """Extract PDF anchor links along with enclosing table-row labels in O(N) time."""

    def __init__(self, base_url: str) -> None:
        super().__init__(convert_charrefs=True)
        self.base_url = base_url
        self.links: list[tuple[str, str]] = []
        self._href: str | None = None
        self._link_buf: list[str] = []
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
                self._href = urljoin(self.base_url, href).replace(" ", "%20")
                self._link_buf = []
        elif tag == "tr":
            self._in_tr = True
            self._row_cells = []
            self._row_links = []
        elif tag in {"td", "th"} and self._in_tr:
            self._in_cell = True
            self._cell_buf = []

    def handle_endtag(self, tag: str) -> None:
        if tag == "a" and self._href is not None:
            label = " ".join("".join(self._link_buf).split())
            if self._in_tr:
                self._row_links.append((self._href, label))
            else:
                self.links.append((self._href, label))
            self._href = None
            self._link_buf = []
        elif tag in {"td", "th"} and self._in_cell:
            self._row_cells.append(" ".join("".join(self._cell_buf).split()))
            self._in_cell = False
            self._cell_buf = []
        elif tag == "tr" and self._in_tr:
            row_context = " ".join(c for c in self._row_cells if c)[:300]
            for href, label in self._row_links:
                combined = f"{label} | {row_context}".strip(" |") if row_context else label
                self.links.append((href, combined))
            self._in_tr = False
            self._row_cells = []
            self._row_links = []

    def handle_data(self, data: str) -> None:
        if self._href is not None:
            self._link_buf.append(data)
        if self._in_cell:
            self._cell_buf.append(data)


def discover_register_pdf_url(
    html_text: str,
    *,
    base_url: str,
    preferred_keywords: tuple[str, ...],
) -> tuple[str | None, date | None]:
    """Find the primary CGPDTM register PDF link (docs-operator/*.pdf) on a listing page."""
    parser = _RegisterLinkParser(base_url)
    parser.feed(html_text)
    parser.close()

    candidates: list[tuple[int, str, str]] = []
    for href, label in parser.links:
        if not _host_allowed(href) or ".pdf" not in href.lower():
            continue
        lower_href = href.lower()
        lower_label = label.lower()
        # Ignore unrelated site-wide header links (e.g. Guidelines / WIPO Action Plan).
        if "guidelines (designs)" in lower_label or "wipo india action plan" in lower_label:
            continue
        score = 0
        if "/docs-operator/" in lower_href:
            score += 10
        if any(kw in lower_label for kw in preferred_keywords):
            score += 5
        if "view / download pdf" in lower_label or "format: pdf" in lower_label:
            score += 3
        if score > 0:
            candidates.append((score, href, label))

    if not candidates:
        return None, None
    candidates.sort(key=lambda item: -item[0])
    _, best_url, best_label = candidates[0]
    pub_date: date | None = None
    dm = _PUBLISH_DATE_RE.search(best_label)
    if dm:
        try:
            pub_date = date(int(dm.group(3)), int(dm.group(2)), int(dm.group(1)))
        except ValueError:
            pub_date = None
    return best_url, pub_date


def _join_monotonic_rows(
    pages: list[str], *, skip_prefixes: tuple[str, ...]
) -> list[tuple[str, str]]:
    """Assemble multi-line PDF table rows anchored by strictly monotonic serial numbers."""
    rows: list[tuple[str, list[str]]] = []
    last_sno = 0
    for page_idx, page in enumerate(pages, start=1):
        for raw_line in (page or "").splitlines():
            line = _normalize_line(raw_line)
            if not line:
                continue
            lower = line.lower()
            if any(lower.startswith(prefix) for prefix in skip_prefixes):
                continue
            # Standalone numeric line: skip page numbers, accept exact next monotonic serial row.
            bare_digits = line.rstrip(".")
            if bare_digits.isdigit():
                val = int(bare_digits)
                is_next_sno = (last_sno == 0 and val == 1) or (last_sno < val <= last_sno + 3)
                if val != page_idx and is_next_sno:
                    last_sno = val
                    rows.append((str(val), []))
                continue
            m = _SNO_PREFIX_RE.match(line)
            if m:
                sno_val = int(m.group("sno"))
                sno2_raw = m.group("sno2")
                if (last_sno == 0 and sno_val == 1) or (last_sno < sno_val <= last_sno + 3):
                    serial_label = f"{sno_val} & {sno2_raw}" if sno2_raw else str(sno_val)
                    last_sno = int(sno2_raw) if sno2_raw else sno_val
                    rows.append((serial_label, [m.group("rest").strip()]))
                    continue
            if rows:
                rows[-1][1].append(line)
    return [(sno, " ".join(parts).strip()) for sno, parts in rows if parts]


def parse_well_known_trademarks_pages(pages: list[str]) -> list[WellKnownTrademarkRow]:
    """Deterministically parse CGPDTM's Official List of Well-Known Trade Marks PDF."""
    raw_rows = _join_monotonic_rows(
        pages,
        skip_prefixes=(
            "s no.",
            "s. no",
            "sl. no",
            "trademark proprietor",
            "list of well",
            "reference of the case",
            "determining authority",
        ),
    )
    parsed: list[WellKnownTrademarkRow] = []
    for serial_no, body in raw_rows:
        bounded = body[:600]
        auth_match = _WK_AUTHORITY_RE.search(bounded)
        authority: str | None = None
        reference: str | None = None
        lead = bounded
        if auth_match:
            authority = auth_match.group("auth").strip(" .,")[:160]
            lead = bounded[: auth_match.start()].strip(" ,-")
            ref_tail = bounded[auth_match.end() :].strip(" ,.-:")
            reference = ref_tail[:300] if ref_tail else None

        # Separate leading mark from proprietor heuristic (uppercase mark head or short lead).
        mark = lead[:180] if lead else f"Well-Known Mark #{serial_no}"
        proprietor: str | None = None
        if lead:
            tokens = lead.split()
            # Many CGPDTM rows print UPPERCASE MARK followed by Title-Case Proprietor.
            split_idx: int | None = None
            for i in range(1, min(len(tokens), 10)):
                tok = tokens[i]
                prev = tokens[i - 1]
                if (
                    prev.isupper()
                    and len(prev) >= 2
                    and tok[0].isupper()
                    and any(ch.islower() for ch in tok)
                    and tok.lower() not in {"for", "of", "in", "the", "and", "with"}
                ):
                    split_idx = i
                    break
            if split_idx is not None:
                mark = " ".join(tokens[:split_idx]).strip(" ,-")[:180]
                proprietor = " ".join(tokens[split_idx:]).strip(" ,-")[:240] or None

        parsed.append(
            WellKnownTrademarkRow(
                serial_no=serial_no,
                trademark=mark,
                proprietor=proprietor,
                authority=authority,
                reference=reference,
                raw_text=bounded[:500],
            )
        )
    return parsed


def parse_registered_gi_pages(pages: list[str]) -> list[RegisteredGiRow]:
    """Deterministically parse CGPDTM's Part A Register of Registered GIs of India PDF."""
    raw_rows = _join_monotonic_rows(
        pages,
        skip_prefixes=(
            "registration details of geographical",
            "s.",
            "s. no",
            "application",
            "geographical indications",
            "goods",
            "(as per sec",
            "of gi act",
            "state",
            "from april",
        ),
    )
    parsed: list[RegisteredGiRow] = []
    for serial_no, body in raw_rows:
        bounded = body[:500]
        app_match = _GI_APP_PREFIX_RE.match(bounded)
        if not app_match:
            continue
        app_no = " ".join(app_match.group("app").split())[:40]
        rest = app_match.group("rest").strip()
        goods_match = _GI_GOODS_RE.search(rest)
        if goods_match:
            gi_name = rest[: goods_match.start()].strip(" ,-")[:240]
            goods_cat = goods_match.group("goods").strip()[:80]
            state = rest[goods_match.end() :].strip(" ,-")[:120] or None
        else:
            gi_name = rest[:240]
            goods_cat = None
            state = None
        if not gi_name:
            continue
        parsed.append(
            RegisteredGiRow(
                serial_no=serial_no,
                application_number=app_no,
                gi_name=gi_name,
                goods_category=goods_cat,
                state=state,
                raw_text=bounded,
            )
        )
    return parsed


def parse_gi_journal_pages(pages: list[str]) -> list[GiJournalEntryRow]:
    """Parse GI Journal INDEX & application listings from bounded leading pages."""
    entries: list[GiJournalEntryRow] = []
    seen_apps: set[str] = set()
    for page_idx, page in enumerate(pages, start=1):
        for raw_line in (page or "").splitlines():
            line = _normalize_line(raw_line)
            if not line or "gi application no" not in line.lower():
                continue
            m = _GI_INDEX_ENTRY_RE.match(line)
            if not m:
                continue
            gi_name = m.group("name").strip(" –-,.:")[:240]
            app_no = " ".join(m.group("app").split())[:40]
            if not gi_name or not app_no or app_no in seen_apps:
                continue
            seen_apps.add(app_no)
            entries.append(
                GiJournalEntryRow(
                    application_number=app_no,
                    gi_name=gi_name,
                    page_number=page_idx,
                    raw_text=line[:360],
                )
            )
    return entries


def _stream_register_get(
    client: httpx.Client,
    url: str,
    *,
    max_bytes: int,
) -> tuple[int, str, bytes]:
    if not _host_allowed(url):
        raise JournalSourceError("url_not_allowed")
    try:
        with client.stream(
            "GET",
            url,
            headers={"User-Agent": USER_AGENT, "Accept": "text/html,application/pdf,*/*;q=0.8"},
        ) as response:
            status_code = response.status_code
            content_type = response.headers.get("content-type", "")
            if status_code in REFUSED_STATUS:
                raise JournalSourceRefused("access_refused", status_code)
            if status_code >= 400:
                raise JournalSourceError(f"http_{status_code}", status_code)
            buf = bytearray()
            for chunk in response.iter_bytes():
                if len(buf) + len(chunk) > max_bytes:
                    raise JournalSourceError("response_too_large", status_code)
                buf.extend(chunk)
            body = bytes(buf)
    except (JournalSourceRefused, JournalSourceError):
        raise
    except httpx.HTTPError as exc:
        raise JournalSourceError("network_error") from exc
    if _detect_challenge(content_type, body):
        raise JournalSourceRefused("challenge_detected", status_code)
    return status_code, content_type, body


def _ensure_ipindia_robots(client: httpx.Client, target_url: str) -> None:
    robots_url = f"{IPINDIA_ORIGIN}/robots.txt"
    try:
        status_code, _ct, body = _stream_register_get(
            client, robots_url, max_bytes=MAX_ROBOTS_BYTES
        )
    except JournalSourceRefused as exc:
        if exc.reason_code == "access_refused" and exc.http_status == 403:
            return
        raise
    except JournalSourceError:
        return
    if status_code == 200:
        rp = RobotFileParser()
        rp.parse(body.decode("utf-8", errors="ignore").splitlines())
        if not rp.can_fetch(USER_AGENT, target_url):
            raise JournalSourceRefused("robots_disallowed", status_code)


def _record_check(
    session: Session,
    *,
    source_key: str,
    now: datetime,
    status: str,
    reason: str | None = None,
    http_status: int | None = None,
    listing_sha256: str | None = None,
    issues: int = 0,
    discovered: int = 0,
) -> None:
    session.add(
        IpPublicJournalCheck(
            source_key=source_key,
            status=status,
            reason_code=reason,
            http_status=http_status,
            listing_sha256=listing_sha256,
            issues_listed=issues,
            documents_discovered=discovered,
            checked_at=now,
        )
    )
    session.commit()


def _sync_single_register_pdf(
    session: Session,
    *,
    source_key: str,
    page_url: str,
    preferred_keywords: tuple[str, ...],
    parser_version: str,
    record_kind: str,
    parse_rows: Callable[[list[str]], list[dict[str, object]]],
    now: datetime,
    force: bool = False,
    transport: httpx.BaseTransport | None = None,
    settings: Settings | None = None,
) -> OfficialRegisterSyncResult:
    active = settings or get_settings()
    if not active.ip_official_registers_enabled:
        return OfficialRegisterSyncResult(
            source_key=source_key,
            status="disabled",
            reason="ip_official_registers_disabled",
        )

    if not force:
        last = session.scalar(
            select(IpPublicJournalCheck)
            .where(IpPublicJournalCheck.source_key == source_key)
            .order_by(IpPublicJournalCheck.checked_at.desc())
            .limit(1)
        )
        if last is not None and now - _aware(last.checked_at) < REGISTER_CHECK_INTERVAL:
            return OfficialRegisterSyncResult(
                source_key=source_key,
                status="skipped",
                unchanged=True,
                reason="recently_checked",
            )

    requests_made = 0
    with httpx.Client(
        timeout=REQUEST_TIMEOUT,
        follow_redirects=False,
        transport=transport,
    ) as client:
        try:
            requests_made += 1
            _ensure_ipindia_robots(client, page_url)
            requests_made += 1
            _sc, _ct, html_bytes = _stream_register_get(
                client, page_url, max_bytes=MAX_HTML_BYTES
            )
            html_text = html_bytes.decode("utf-8", errors="ignore")
            pdf_url, pub_date = discover_register_pdf_url(
                html_text, base_url=page_url, preferred_keywords=preferred_keywords
            )
            if not pdf_url:
                _record_check(
                    session,
                    source_key=source_key,
                    now=now,
                    status="failed",
                    reason="register_pdf_not_found",
                    http_status=200,
                    listing_sha256=sha256(html_bytes).hexdigest(),
                )
                return OfficialRegisterSyncResult(
                    source_key=source_key,
                    status="failed",
                    reason="register_pdf_not_found",
                    external_requests=requests_made,
                )
            _ensure_ipindia_robots(client, pdf_url)
            requests_made += 1
            _psc, _pct, pdf_bytes = _stream_register_get(
                client, pdf_url, max_bytes=MAX_REGISTER_PDF_BYTES
            )
        except JournalSourceRefused as exc:
            _record_check(
                session,
                source_key=source_key,
                now=now,
                status="refused",
                reason=exc.reason_code,
                http_status=exc.http_status,
            )
            return OfficialRegisterSyncResult(
                source_key=source_key,
                status="refused",
                reason=exc.reason_code,
                external_requests=requests_made,
            )
        except JournalSourceError as exc:
            _record_check(
                session,
                source_key=source_key,
                now=now,
                status="failed",
                reason=exc.reason_code,
                http_status=exc.http_status,
            )
            return OfficialRegisterSyncResult(
                source_key=source_key,
                status="failed",
                reason=exc.reason_code,
                external_requests=requests_made,
            )

    digest = sha256(pdf_bytes).hexdigest()
    existing_doc = session.scalar(
        select(IpPublicJournalDocument)
        .where(IpPublicJournalDocument.source_key == source_key)
        .order_by(IpPublicJournalDocument.updated_at.desc())
        .limit(1)
    )
    if (
        existing_doc is not None
        and existing_doc.content_sha256 == digest
        and existing_doc.status == "parsed"
        and existing_doc.entry_count > 0
    ):
        _record_check(
            session,
            source_key=source_key,
            now=now,
            status="succeeded",
            http_status=200,
            listing_sha256=digest,
            issues=1,
            discovered=0,
        )
        return OfficialRegisterSyncResult(
            source_key=source_key,
            status="unchanged",
            document_url=pdf_url,
            content_sha256=digest,
            records_stored=existing_doc.entry_count,
            unchanged=True,
            external_requests=requests_made,
        )

    try:
        pages = extract_pdf_pages_fast(pdf_bytes, max_pages=MAX_REGISTER_PAGES)
    except JournalSourceError as exc:
        _record_check(
            session,
            source_key=source_key,
            now=now,
            status="failed",
            reason=exc.reason_code,
            http_status=200,
        )
        return OfficialRegisterSyncResult(
            source_key=source_key,
            status="failed",
            reason=exc.reason_code,
            external_requests=requests_made,
        )

    parsed_items = parse_rows(pages)
    journal_dt = pub_date or now.date()
    file_name = urlparse(pdf_url).path.rsplit("/", 1)[-1][:400] or f"{source_key}.pdf"
    journal_number = f"REG-{journal_dt.isoformat()}"[:40]

    # Replace previous register snapshot notices cleanly (only one active official register list).
    if existing_doc is not None:
        session.execute(
            delete(IpPublicJournalNotice).where(
                IpPublicJournalNotice.document_id == existing_doc.id
            )
        )
        doc = existing_doc
        doc.journal_number = journal_number
        doc.journal_date = journal_dt
        doc.file_name = file_name
        doc.source_url = pdf_url[:800]
        doc.content_sha256 = digest
        doc.byte_size = len(pdf_bytes)
        doc.page_count = len(pages)
        doc.parser_version = parser_version
        doc.retrieved_at = now
        doc.updated_at = now
        doc.attempts += 1
    else:
        doc = IpPublicJournalDocument(
            source_key=source_key,
            journal_number=journal_number,
            journal_date=journal_dt,
            available_on=journal_dt,
            file_name=file_name,
            source_url=pdf_url[:800],
            status="pending",
            attempts=1,
            content_sha256=digest,
            byte_size=len(pdf_bytes),
            page_count=len(pages),
            entry_count=0,
            review_count=0,
            parser_version=parser_version,
            discovered_at=now,
            retrieved_at=now,
            updated_at=now,
        )
        session.add(doc)
    session.flush()

    stored = 0
    for idx, item in enumerate(parsed_items, start=1):
        app_no = str(item["application_number"])[:40]
        app_key = (normalize_ip_identifier(app_no) or app_no)[:40]
        title = str(item["title"])[:1000]
        parties = [str(p)[:300] for p in (item.get("parties") or []) if p]
        fields = dict(item.get("fields") or {})
        fields["record_kind"] = record_kind
        office = str(item["office"])[:80] if item.get("office") else None
        raw_text = str(item.get("raw_text") or title)
        session.add(
            IpPublicJournalNotice(
                document_id=doc.id,
                notice_index=idx,
                notice_kind="other_notice",
                status="parsed",
                page_start=1,
                page_end=max(1, len(pages)),
                application_number=app_no,
                application_key=app_key,
                title=title,
                party_names_json=parties,
                office=office,
                event_date=journal_dt,
                fields_json=fields,
                search_text=notice_search_text(title, parties, fields),
                text_sha256=sha256(raw_text.encode("utf-8", errors="ignore")).hexdigest(),
                created_at=now,
            )
        )
        stored += 1

    doc.entry_count = stored
    doc.review_count = 0
    doc.status = "parsed" if stored > 0 else "needs_review"
    doc.error_code = None if stored > 0 else "no_records_parsed"
    _record_check(
        session,
        source_key=source_key,
        now=now,
        status="succeeded",
        http_status=200,
        listing_sha256=digest,
        issues=1,
        discovered=1,
    )
    return OfficialRegisterSyncResult(
        source_key=source_key,
        status="synced",
        document_url=pdf_url,
        content_sha256=digest,
        records_stored=stored,
        unchanged=False,
        external_requests=requests_made,
    )


def sync_well_known_trademarks_register(
    session: Session,
    *,
    now: datetime | None = None,
    force: bool = False,
    transport: httpx.BaseTransport | None = None,
    settings: Settings | None = None,
) -> OfficialRegisterSyncResult:
    """Sync CGPDTM's Official List of Well-Known Trade Marks PDF into public reference store."""

    def _convert(pages: list[str]) -> list[dict[str, object]]:
        rows = parse_well_known_trademarks_pages(pages)
        return [
            {
                "application_number": f"WKTM-{row.serial_no}",
                "title": row.trademark,
                "parties": [row.proprietor] if row.proprietor else [],
                "office": row.authority,
                "raw_text": row.raw_text,
                "fields": {
                    "serial_no": row.serial_no,
                    "determining_authority": row.authority,
                    "case_reference": row.reference,
                    "raw_entry": row.raw_text,
                },
            }
            for row in rows
        ]

    return _sync_single_register_pdf(
        session,
        source_key=WELL_KNOWN_TM_SOURCE_KEY,
        page_url=WELL_KNOWN_TM_PAGE_URL,
        preferred_keywords=("well-known", "well known", "view / download pdf"),
        parser_version=WELL_KNOWN_PARSER_VERSION,
        record_kind="well_known_trademark",
        parse_rows=_convert,
        now=now or datetime.now(UTC),
        force=force,
        transport=transport,
        settings=settings,
    )


def sync_registered_gi_register(
    session: Session,
    *,
    now: datetime | None = None,
    force: bool = False,
    transport: httpx.BaseTransport | None = None,
    settings: Settings | None = None,
) -> OfficialRegisterSyncResult:
    """Sync CGPDTM's Official Part A Register of Registered GIs of India into public store."""

    def _convert(pages: list[str]) -> list[dict[str, object]]:
        rows = parse_registered_gi_pages(pages)
        return [
            {
                "application_number": f"GI-{row.application_number}",
                "title": row.gi_name,
                "parties": [row.state] if row.state else [],
                "office": row.state,
                "raw_text": row.raw_text,
                "fields": {
                    "serial_no": row.serial_no,
                    "gi_application_no": row.application_number,
                    "goods_category": row.goods_category,
                    "state": row.state,
                    "raw_entry": row.raw_text,
                },
            }
            for row in rows
        ]

    return _sync_single_register_pdf(
        session,
        source_key=GI_REGISTER_SOURCE_KEY,
        page_url=GI_REGISTER_PAGE_URL,
        preferred_keywords=("total registered gi", "registered gi details", "part a"),
        parser_version=GI_REGISTER_PARSER_VERSION,
        record_kind="geographical_indication_register",
        parse_rows=_convert,
        now=now or datetime.now(UTC),
        force=force,
        transport=transport,
        settings=settings,
    )


def run_gi_journal_archive(
    session: Session,
    *,
    client_factory: Callable[[], IpIndiaJournalClient] = IpIndiaJournalClient,
    now: datetime | None = None,
    force: bool = False,
    settings: Settings | None = None,
) -> GiJournalArchiveResult:
    """Discover and index official IP India Geographical Indications Journals politely."""
    active = settings or get_settings()
    if not active.ip_gi_journal_archive_enabled:
        return GiJournalArchiveResult(status="disabled")

    run_now = now or datetime.now(UTC)
    result = GiJournalArchiveResult(status="completed")
    backfill_days = active.ip_gi_journal_backfill_days

    client = client_factory()
    try:
        last = session.scalar(
            select(IpPublicJournalCheck)
            .where(IpPublicJournalCheck.source_key == GI_SOURCE_KEY)
            .order_by(IpPublicJournalCheck.checked_at.desc())
            .limit(1)
        )
        recently_checked = (
            not force
            and last is not None
            and run_now - _aware(last.checked_at) < GI_JOURNAL_CHECK_INTERVAL
        )
        if recently_checked and last is not None and last.status == "refused":
            result.check_status, result.check_reason = "skipped", "recently_refused"
            return result

        if not recently_checked:
            result.listing_checked = True
            try:
                body, listing = client.fetch_gi_listing()
            except JournalSourceRefused as exc:
                result.check_status, result.check_reason = "refused", exc.reason_code
                _record_check(
                    session,
                    source_key=GI_SOURCE_KEY,
                    now=run_now,
                    status="refused",
                    reason=exc.reason_code,
                    http_status=exc.http_status,
                )
                return result
            except JournalSourceError as exc:
                result.check_status, result.check_reason = "failed", exc.reason_code
                _record_check(
                    session,
                    source_key=GI_SOURCE_KEY,
                    now=run_now,
                    status="failed",
                    reason=exc.reason_code,
                    http_status=exc.http_status,
                )
                return result

            horizon = run_now.date() - timedelta(days=backfill_days)
            wanted = [
                item
                for item in listing.files
                if item.journal_date >= horizon
                and (item.available_on is None or item.available_on <= run_now.date())
            ]
            known = set(
                session.execute(
                    select(
                        IpPublicJournalDocument.journal_number,
                        IpPublicJournalDocument.file_name,
                    ).where(IpPublicJournalDocument.source_key == GI_SOURCE_KEY)
                ).all()
            )
            discovered = 0
            for item in wanted:
                jnum = item.journal_number[:40]
                if (jnum, item.file_name) in known:
                    continue
                known.add((jnum, item.file_name))
                allowed = item.source_url is not None
                session.add(
                    IpPublicJournalDocument(
                        source_key=GI_SOURCE_KEY,
                        journal_number=jnum,
                        journal_date=item.journal_date,
                        available_on=item.available_on,
                        file_name=item.file_name,
                        source_url=item.source_url or GI_LISTING_URL,
                        status="pending" if allowed else "failed",
                        attempts=0,
                        error_code=None if allowed else "file_name_not_allowed",
                        entry_count=0,
                        review_count=0,
                        discovered_at=run_now,
                        updated_at=run_now,
                    )
                )
                discovered += 1
            result.documents_discovered = discovered
            result.check_status = "succeeded"
            _record_check(
                session,
                source_key=GI_SOURCE_KEY,
                now=run_now,
                status="succeeded",
                http_status=200,
                listing_sha256=sha256(body).hexdigest(),
                issues=listing.issues,
                discovered=discovered,
            )

        pending = list(
            session.scalars(
                select(IpPublicJournalDocument)
                .where(
                    IpPublicJournalDocument.source_key == GI_SOURCE_KEY,
                    IpPublicJournalDocument.status == "pending",
                    IpPublicJournalDocument.attempts < MAX_DOCUMENT_ATTEMPTS,
                )
                .order_by(IpPublicJournalDocument.journal_date.desc())
                .limit(MAX_GI_DOCUMENTS_PER_RUN)
            ).all()
        )
        for doc in pending:
            doc.attempts += 1
            doc.updated_at = run_now
            try:
                pdf_bytes = client.fetch_document(doc.source_url)
            except JournalSourceRefused as exc:
                doc.attempts -= 1
                result.check_status, result.check_reason = "refused", exc.reason_code
                _record_check(
                    session,
                    source_key=GI_SOURCE_KEY,
                    now=run_now,
                    status="refused",
                    reason=exc.reason_code,
                    http_status=exc.http_status,
                )
                break
            except JournalSourceError as exc:
                doc.error_code = exc.reason_code
                if doc.attempts >= MAX_DOCUMENT_ATTEMPTS:
                    doc.status = "failed"
                result.documents_failed += 1
                session.commit()
                continue

            doc.retrieved_at = run_now
            doc.content_sha256 = sha256(pdf_bytes).hexdigest()
            doc.byte_size = len(pdf_bytes)
            doc.parser_version = GI_JOURNAL_PARSER_VERSION
            try:
                pages = extract_pdf_pages_fast(
                    pdf_bytes, max_pages=MAX_GI_JOURNAL_INDEX_PAGES
                )
            except JournalSourceError:
                doc.status = "failed"
                doc.error_code = "pdf_unreadable"
                result.documents_failed += 1
                session.commit()
                continue

            parsed_rows = parse_gi_journal_pages(pages)
            for idx, entry in enumerate(parsed_rows, start=1):
                app_no = f"GI-{entry.application_number}"[:40]
                fields = {
                    "record_kind": "geographical_indication_journal",
                    "gi_application_no": entry.application_number,
                    "journal_number": doc.journal_number,
                    "raw_entry": entry.raw_text,
                }
                session.add(
                    IpPublicJournalNotice(
                        document_id=doc.id,
                        notice_index=idx,
                        notice_kind="other_notice",
                        status="parsed",
                        page_start=entry.page_number,
                        page_end=entry.page_number,
                        application_number=app_no,
                        application_key=(normalize_ip_identifier(app_no) or app_no)[:40],
                        title=entry.gi_name[:1000],
                        party_names_json=[],
                        office="GI Registry, Chennai",
                        event_date=doc.journal_date,
                        fields_json=fields,
                        search_text=notice_search_text(entry.gi_name, [], fields),
                        text_sha256=sha256(entry.raw_text.encode("utf-8")).hexdigest(),
                        created_at=run_now,
                    )
                )
            doc.page_count = len(pages)
            doc.entry_count = len(parsed_rows)
            doc.review_count = 0
            doc.status = "parsed" if parsed_rows else "needs_review"
            result.documents_fetched += 1
            result.notices_stored += len(parsed_rows)
            session.commit()
    finally:
        result.external_requests = client.requests_made
        client.close()

    result.documents_pending = len(
        session.scalars(
            select(IpPublicJournalDocument.id).where(
                IpPublicJournalDocument.source_key == GI_SOURCE_KEY,
                IpPublicJournalDocument.status == "pending",
                IpPublicJournalDocument.attempts < MAX_DOCUMENT_ATTEMPTS,
            )
        ).all()
    )
    return result
