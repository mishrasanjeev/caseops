"""Multi-website official Indian judgment & order crawlers (Phase 2).

Fetches, extracts, parses, embeds (pgvector via ``corpus_ingest.persist_judgment``),
and indexes full-text PDF judgments & orders from 11 live-verified, zero-CAPTCHA,
``robots.txt``-compliant Indian Tribunal, Regulator, Supreme Court, and High Court
portals:

- IBBI Official Orders Portal (``ibbi.gov.in``): NCLAT, NCLT, Supreme Court,
  High Courts, IBBI Disciplinary Committee, and DRAT.
- NCLAT Direct Judgments Portal (``nclat.nic.in``).
- Competition Commission of India (CCI) Antitrust Orders (``www.cci.gov.in``).
- Securities and Exchange Board of India (SEBI) Adjudication, Whole Time Member,
  and Settlement Orders (``www.sebi.gov.in``).

Security & legal-access invariants (mirroring ``causelist_official_fetchers.py``):
- Strict HTTPS-only host allowlist per portal; manual redirect handling
  (``follow_redirects=False``, max 3 hops, every hop validated against the same
  portal's allowlisted hosts) so SSRF is impossible.
- Checks ``robots.txt`` (RFC 9309 via stdlib ``RobotFileParser``) once per origin
  before fetching listings or PDFs, failing closed on disallow or HTTP 401/403/407/451.
- Immediately fails closed on any CAPTCHA, WAF, or anti-bot challenge page;
  never solves, retries around, or bypasses a CAPTCHA.
- Bounded response streaming (512 KiB robots, 8 MiB listing, 20 MiB PDF) and
  magic-byte ``%PDF-`` validation before PDF parsing.
- Shared 6-hour ``external_provider_cache`` for portal listings plus deterministic
  SHA-256 ``canonical_key`` and ``content_hash`` deduplication so unchanged orders
  are never re-downloaded or re-embedded.
- Zero external HTML parser dependencies (Python stdlib ``html.parser`` + ``json``)
  and strictly bounded linear-time string parsing (no catastrophic backtracking).
"""

from __future__ import annotations

import hashlib
import html
import json
import logging
import os
import re
import tempfile
from dataclasses import dataclass
from datetime import UTC, date, datetime
from html.parser import HTMLParser
from pathlib import Path
from typing import Literal
from urllib.parse import urljoin, urlparse
from urllib.robotparser import RobotFileParser

import httpx
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from caseops_api.db.models import (
    AuthorityDocument,
    AuthorityDocumentType,
)
from caseops_api.schemas.authorities import (
    AuthorityDocumentTypeLiteral,
    AuthorityForumLevelLiteral,
    JudgmentCrawlerSourceRecord,
    JudgmentCrawlerSourcesResponse,
    JudgmentCrawlerSyncRequest,
    JudgmentCrawlerSyncResponse,
    JudgmentCrawlerSyncSourceResult,
)
from caseops_api.services.corpus_ingest import (
    ParsedJudgment,
    parse_judgment_pdf,
    persist_judgment,
)
from caseops_api.services.embeddings import (
    EmbeddingMoneyBudgetError,
    EmbeddingProvider,
    EmbeddingResult,
    build_provider,
)
from caseops_api.services.external_provider_cache import (
    get_cached_json,
    make_cache_key,
    upsert_cached_json,
)
from caseops_api.services.voyage_usage import VoyageDailyCapExceeded

logger = logging.getLogger(__name__)

PROVIDER_KEY = "official-judgment-crawler"
RESOURCE_LISTING_FEED = "listing_feed"
USER_AGENT = "CaseOps-OfficialJudgmentSync/1.0 (+https://caseops.ai)"
REQUEST_TIMEOUT = httpx.Timeout(30.0, connect=12.0)
LISTING_CACHE_TTL_SECONDS = 6 * 3600
MAX_ROBOTS_BYTES = 512 * 1024
MAX_LISTING_BYTES = 8 * 1024 * 1024
MAX_DETAIL_BYTES = 2 * 1024 * 1024
MAX_PDF_BYTES = 20 * 1024 * 1024
MAX_REDIRECT_HOPS = 3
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

ParserKind = Literal["ibbi_table", "nclat_table", "cci_json", "sebi_table"]


@dataclass(frozen=True, slots=True)
class OfficialJudgmentPortal:
    source_key: str
    display_name: str
    court_name: str
    forum_level: AuthorityForumLevelLiteral
    document_type: AuthorityDocumentTypeLiteral
    issuing_body: str
    publisher_name: str
    origin: str
    listing_url: str
    allowed_hosts: tuple[str, ...]
    parser_kind: ParserKind
    source_domain: str

    @property
    def corpus_source_code(self) -> str:
        return f"crawler-{self.source_key}"


OFFICIAL_JUDGMENT_PORTALS: tuple[OfficialJudgmentPortal, ...] = (
    OfficialJudgmentPortal(
        source_key="ibbi_nclat",
        display_name="IBBI — NCLAT Insolvency Orders",
        court_name="National Company Law Appellate Tribunal (NCLAT)",
        forum_level="tribunal",
        document_type="order",
        issuing_body="NCLAT (published via IBBI)",
        publisher_name="Insolvency and Bankruptcy Board of India (ibbi.gov.in)",
        origin="https://ibbi.gov.in",
        listing_url="https://ibbi.gov.in/orders/nclat",
        allowed_hosts=("ibbi.gov.in", "www.ibbi.gov.in"),
        parser_kind="ibbi_table",
        source_domain="ibbi.gov.in",
    ),
    OfficialJudgmentPortal(
        source_key="ibbi_nclt",
        display_name="IBBI — NCLT Bench Orders",
        court_name="National Company Law Tribunal (NCLT)",
        forum_level="tribunal",
        document_type="order",
        issuing_body="NCLT (published via IBBI)",
        publisher_name="Insolvency and Bankruptcy Board of India (ibbi.gov.in)",
        origin="https://ibbi.gov.in",
        listing_url="https://ibbi.gov.in/orders/nclt",
        allowed_hosts=("ibbi.gov.in", "www.ibbi.gov.in"),
        parser_kind="ibbi_table",
        source_domain="ibbi.gov.in",
    ),
    OfficialJudgmentPortal(
        source_key="ibbi_supreme_court",
        display_name="IBBI — Supreme Court Corporate & IBC Judgments",
        court_name="Supreme Court of India",
        forum_level="supreme_court",
        document_type="judgment",
        issuing_body="Supreme Court of India (published via IBBI)",
        publisher_name="Insolvency and Bankruptcy Board of India (ibbi.gov.in)",
        origin="https://ibbi.gov.in",
        listing_url="https://ibbi.gov.in/orders/supreme-court",
        allowed_hosts=("ibbi.gov.in", "www.ibbi.gov.in"),
        parser_kind="ibbi_table",
        source_domain="ibbi.gov.in",
    ),
    OfficialJudgmentPortal(
        source_key="ibbi_high_courts",
        display_name="IBBI — High Court Corporate & IBC Judgments",
        court_name="High Courts of India",
        forum_level="high_court",
        document_type="judgment",
        issuing_body="High Courts of India (published via IBBI)",
        publisher_name="Insolvency and Bankruptcy Board of India (ibbi.gov.in)",
        origin="https://ibbi.gov.in",
        listing_url="https://ibbi.gov.in/orders/high-courts",
        allowed_hosts=("ibbi.gov.in", "www.ibbi.gov.in"),
        parser_kind="ibbi_table",
        source_domain="ibbi.gov.in",
    ),
    OfficialJudgmentPortal(
        source_key="ibbi_regulator",
        display_name="IBBI — Disciplinary Committee Orders",
        court_name="Insolvency and Bankruptcy Board of India (IBBI)",
        forum_level="tribunal",
        document_type="order",
        issuing_body="IBBI Disciplinary Committee",
        publisher_name="Insolvency and Bankruptcy Board of India (ibbi.gov.in)",
        origin="https://ibbi.gov.in",
        listing_url="https://ibbi.gov.in/orders/ibbi",
        allowed_hosts=("ibbi.gov.in", "www.ibbi.gov.in"),
        parser_kind="ibbi_table",
        source_domain="ibbi.gov.in",
    ),
    OfficialJudgmentPortal(
        source_key="ibbi_drat",
        display_name="IBBI — Debt Recovery Appellate Tribunal (DRAT) Orders",
        court_name="Debt Recovery Appellate Tribunal (DRAT)",
        forum_level="tribunal",
        document_type="order",
        issuing_body="DRAT (published via IBBI)",
        publisher_name="Insolvency and Bankruptcy Board of India (ibbi.gov.in)",
        origin="https://ibbi.gov.in",
        listing_url="https://ibbi.gov.in/orders/drat",
        allowed_hosts=("ibbi.gov.in", "www.ibbi.gov.in"),
        parser_kind="ibbi_table",
        source_domain="ibbi.gov.in",
    ),
    OfficialJudgmentPortal(
        source_key="nclat_direct",
        display_name="NCLAT — Direct Official Judgments Portal",
        court_name="National Company Law Appellate Tribunal (NCLAT)",
        forum_level="tribunal",
        document_type="judgment",
        issuing_body="National Company Law Appellate Tribunal",
        publisher_name="National Company Law Appellate Tribunal (nclat.nic.in)",
        origin="https://nclat.nic.in",
        listing_url="https://nclat.nic.in/judgement-data",
        allowed_hosts=("nclat.nic.in", "www.nclat.nic.in"),
        parser_kind="nclat_table",
        source_domain="nclat.nic.in",
    ),
    OfficialJudgmentPortal(
        source_key="cci_antitrust",
        display_name="CCI — Antitrust Orders",
        court_name="Competition Commission of India (CCI)",
        forum_level="tribunal",
        document_type="order",
        issuing_body="Competition Commission of India",
        publisher_name="Competition Commission of India (cci.gov.in)",
        origin="https://www.cci.gov.in",
        listing_url="https://www.cci.gov.in/antitrust/orders/list",
        allowed_hosts=("www.cci.gov.in", "cci.gov.in"),
        parser_kind="cci_json",
        source_domain="www.cci.gov.in",
    ),
    OfficialJudgmentPortal(
        source_key="sebi_adjudication",
        display_name="SEBI — Adjudication Orders",
        court_name="Securities and Exchange Board of India (SEBI)",
        forum_level="tribunal",
        document_type="order",
        issuing_body="SEBI Adjudicating Officer",
        publisher_name="Securities and Exchange Board of India (sebi.gov.in)",
        origin="https://www.sebi.gov.in",
        listing_url="https://www.sebi.gov.in/sebiweb/home/HomeAction.do?doListing=yes&sid=2&ssid=9&smid=6",
        allowed_hosts=("www.sebi.gov.in", "sebi.gov.in"),
        parser_kind="sebi_table",
        source_domain="www.sebi.gov.in",
    ),
    OfficialJudgmentPortal(
        source_key="sebi_wtm",
        display_name="SEBI — Whole Time Member & Chairman Orders",
        court_name="Securities and Exchange Board of India (SEBI)",
        forum_level="tribunal",
        document_type="order",
        issuing_body="SEBI Whole Time Member",
        publisher_name="Securities and Exchange Board of India (sebi.gov.in)",
        origin="https://www.sebi.gov.in",
        listing_url="https://www.sebi.gov.in/sebiweb/home/HomeAction.do?doListing=yes&sid=2&ssid=9&smid=2",
        allowed_hosts=("www.sebi.gov.in", "sebi.gov.in"),
        parser_kind="sebi_table",
        source_domain="www.sebi.gov.in",
    ),
    OfficialJudgmentPortal(
        source_key="sebi_settlement",
        display_name="SEBI — Settlement Orders",
        court_name="Securities and Exchange Board of India (SEBI)",
        forum_level="tribunal",
        document_type="order",
        issuing_body="SEBI Settlement Division",
        publisher_name="Securities and Exchange Board of India (sebi.gov.in)",
        origin="https://www.sebi.gov.in",
        listing_url="https://www.sebi.gov.in/sebiweb/home/HomeAction.do?doListing=yes&sid=2&ssid=9&smid=3",
        allowed_hosts=("www.sebi.gov.in", "sebi.gov.in"),
        parser_kind="sebi_table",
        source_domain="www.sebi.gov.in",
    ),
)

PORTALS_BY_KEY: dict[str, OfficialJudgmentPortal] = {
    portal.source_key: portal for portal in OFFICIAL_JUDGMENT_PORTALS
}

POLICY_NOTE = (
    "All 11 official judgment and order portals are accessed strictly over HTTPS "
    "with allowlisted government domains, robots.txt compliance, bounded downloads, "
    "and fail-closed CAPTCHA refusal. CAPTCHA-gated portals are never bypassed."
)


class JudgmentCrawlerRefused(RuntimeError):
    """Raised when a portal disallows crawling via robots.txt, HTTP refusal, or CAPTCHA."""

    def __init__(self, reason_code: str, http_status: int | None = None) -> None:
        super().__init__(reason_code)
        self.reason_code = reason_code
        self.http_status = http_status


class JudgmentCrawlerFetchError(RuntimeError):
    """Raised on transient network, host-allowlist, or payload errors."""

    def __init__(self, reason_code: str, http_status: int | None = None) -> None:
        super().__init__(reason_code)
        self.reason_code = reason_code
        self.http_status = http_status


@dataclass(slots=True)
class CrawledListingItem:
    title: str
    pdf_url: str | None = None
    detail_url: str | None = None
    decision_date: date | None = None
    case_reference: str | None = None
    bench_name: str | None = None
    judges: tuple[str, ...] = ()
    sections: tuple[str, ...] = ()
    parties: tuple[str, ...] = ()
    remarks: str | None = None

    def to_cache_dict(self) -> dict[str, object]:
        return {
            "title": self.title,
            "pdf_url": self.pdf_url,
            "detail_url": self.detail_url,
            "decision_date": self.decision_date.isoformat() if self.decision_date else None,
            "case_reference": self.case_reference,
            "bench_name": self.bench_name,
            "judges": list(self.judges),
            "sections": list(self.sections),
            "parties": list(self.parties),
            "remarks": self.remarks,
        }

    @classmethod
    def from_cache_dict(cls, raw: dict[str, object]) -> CrawledListingItem | None:
        title = str(raw.get("title") or "").strip()
        if not title:
            return None
        raw_date = raw.get("decision_date")
        parsed_date: date | None = None
        if isinstance(raw_date, str) and raw_date:
            try:
                parsed_date = date.fromisoformat(raw_date)
            except ValueError:
                parsed_date = None
        return cls(
            title=title[:255],
            pdf_url=str(raw.get("pdf_url")) if raw.get("pdf_url") else None,
            detail_url=str(raw.get("detail_url")) if raw.get("detail_url") else None,
            decision_date=parsed_date,
            case_reference=str(raw.get("case_reference")) if raw.get("case_reference") else None,
            bench_name=str(raw.get("bench_name")) if raw.get("bench_name") else None,
            judges=tuple(str(v) for v in (raw.get("judges") or []) if v),
            sections=tuple(str(v) for v in (raw.get("sections") or []) if v),
            parties=tuple(str(v) for v in (raw.get("parties") or []) if v),
            remarks=str(raw.get("remarks")) if raw.get("remarks") else None,
        )


class _DisabledEmbeddingProvider:
    """Returns empty vectors so callers can persist metadata without embeddings when requested."""

    name = "disabled"
    model = "disabled"
    dimensions = 0

    def embed(self, texts: list[str]) -> EmbeddingResult:
        del texts
        return EmbeddingResult(vectors=[], model="disabled", dimensions=0)


# ---------------------------------------------------------------------------
# Strict URL allowlist, robots.txt & bounded HTTP fetching
# ---------------------------------------------------------------------------


def _validate_portal_url(url: str, allowed_hosts: tuple[str, ...]) -> str:
    candidate = (url or "").strip()
    parsed = urlparse(candidate)
    if parsed.scheme.lower() != "https":
        raise JudgmentCrawlerFetchError("non_https_url_rejected")
    host = (parsed.hostname or "").lower()
    if not host or host not in {h.lower() for h in allowed_hosts}:
        raise JudgmentCrawlerFetchError("disallowed_host_rejected")
    if parsed.username or parsed.password:
        raise JudgmentCrawlerFetchError("userinfo_url_rejected")
    if len(candidate) > 500:
        raise JudgmentCrawlerFetchError("url_too_long")
    return candidate


def _detect_challenge(content_type: str, head: bytes) -> str | None:
    ct = (content_type or "").lower()
    if "pdf" in ct and head.lstrip().startswith(b"%PDF-"):
        return None
    if "html" not in ct and not head.lstrip().startswith(b"<"):
        return None
    sample = head[:16384].decode("utf-8", errors="ignore").lower()
    for marker in CHALLENGE_MARKERS:
        if marker in sample:
            return marker
    return None


def _http_get_bounded(
    client: httpx.Client,
    url: str,
    *,
    allowed_hosts: tuple[str, ...],
    max_bytes: int,
    accept: str = "text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8",
) -> tuple[str, bytes, str]:
    """Fetch ``url`` with strict allowlist enforcement across manual redirects."""
    current = _validate_portal_url(url, allowed_hosts)
    for _ in range(MAX_REDIRECT_HOPS + 1):
        try:
            with client.stream(
                "GET",
                current,
                headers={"User-Agent": USER_AGENT, "Accept": accept},
                follow_redirects=False,
            ) as response:
                status = response.status_code
                if status in REFUSED_STATUS:
                    raise JudgmentCrawlerRefused(f"http_{status}", http_status=status)
                if status in {301, 302, 303, 307, 308}:
                    location = response.headers.get("location")
                    if not location:
                        raise JudgmentCrawlerFetchError("redirect_missing_location", status)
                    current = _validate_portal_url(urljoin(current, location), allowed_hosts)
                    continue
                if status >= 400:
                    raise JudgmentCrawlerFetchError(f"http_{status}", http_status=status)

                content_type = response.headers.get("content-type", "")
                chunks: list[bytes] = []
                total = 0
                for chunk in response.iter_bytes():
                    total += len(chunk)
                    if total > max_bytes:
                        raise JudgmentCrawlerFetchError("response_exceeds_byte_limit", status)
                    chunks.append(chunk)
                body = b"".join(chunks)
                challenge = _detect_challenge(content_type, body)
                if challenge is not None:
                    raise JudgmentCrawlerRefused(f"challenge_detected:{challenge}", status)
                return current, body, content_type
        except (JudgmentCrawlerRefused, JudgmentCrawlerFetchError):
            raise
        except httpx.HTTPError as exc:
            raise JudgmentCrawlerFetchError(f"transport_error:{type(exc).__name__}") from exc
    raise JudgmentCrawlerFetchError("too_many_redirects")


def _check_robots_allowed(
    client: httpx.Client,
    portal: OfficialJudgmentPortal,
    target_url: str,
    robots_cache: dict[str, RobotFileParser | None],
) -> None:
    origin_key = portal.origin.lower()
    if origin_key not in robots_cache:
        robots_url = f"{portal.origin.rstrip('/')}/robots.txt"
        parser = RobotFileParser()
        parser.set_url(robots_url)
        try:
            _, body, _ = _http_get_bounded(
                client,
                robots_url,
                allowed_hosts=portal.allowed_hosts,
                max_bytes=MAX_ROBOTS_BYTES,
                accept="text/plain,*/*;q=0.5",
            )
            text = body.decode("utf-8", errors="replace")
            parser.parse(text.splitlines())
            robots_cache[origin_key] = parser
        except JudgmentCrawlerRefused:
            raise
        except JudgmentCrawlerFetchError as exc:
            # 404 on robots.txt means no robots restrictions per RFC 9309; other errors
            # allow only if clearly 404/410, otherwise fail closed.
            if exc.http_status in {404, 410}:
                robots_cache[origin_key] = None
            else:
                raise JudgmentCrawlerRefused(f"robots_fetch_failed:{exc.reason_code}") from exc

    parser = robots_cache.get(origin_key)
    if parser is not None and not parser.can_fetch(USER_AGENT, target_url):
        raise JudgmentCrawlerRefused("robots_txt_disallowed")


# ---------------------------------------------------------------------------
# Stdlib HTML & JSON parsers (zero external libs, linear time)
# ---------------------------------------------------------------------------


class _HtmlTableExtractor(HTMLParser):
    """Tolerant stdlib table extractor that also flushes unclosed <td> cells (SEBI HTML)."""

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.rows: list[list[tuple[str, list[str]]]] = []
        self._in_tr = False
        self._in_cell = False
        self._cur_row: list[tuple[str, list[str]]] = []
        self._cell_text: list[str] = []
        self._cell_links: list[str] = []

    def _flush_cell(self) -> None:
        if not self._in_cell:
            return
        self._in_cell = False
        text = " ".join("".join(self._cell_text).split())
        self._cur_row.append((text, list(self._cell_links)))
        self._cell_text = []
        self._cell_links = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        lower = tag.lower()
        if lower == "tr":
            if self._in_tr:
                self._flush_cell()
                if self._cur_row:
                    self.rows.append(self._cur_row)
            self._in_tr = True
            self._cur_row = []
        elif lower in ("td", "th") and self._in_tr:
            self._flush_cell()
            self._in_cell = True
            self._cell_text = []
            self._cell_links = []
        elif lower == "a" and self._in_cell:
            for k, v in attrs:
                if k.lower() == "href" and v:
                    href = v.strip()
                    if href:
                        self._cell_links.append(href)
                    break

    def handle_endtag(self, tag: str) -> None:
        lower = tag.lower()
        if lower in ("td", "th") and self._in_cell:
            self._flush_cell()
        elif lower == "tr" and self._in_tr:
            self._flush_cell()
            self._in_tr = False
            if self._cur_row:
                self.rows.append(self._cur_row)
            self._cur_row = []

    def handle_data(self, data: str) -> None:
        if self._in_cell and data:
            self._cell_text.append(data)


_SIZE_SUFFIX_RE = re.compile(r"\(\s*\d+(?:\.\d+)?\s*(?:KB|MB|GB|Bytes?)\s*\)\s*$", re.IGNORECASE)
_BRACKET_REF_RE = re.compile(r"\[([^\[\]]{3,120})\]")
_VS_SPLIT_RE = re.compile(r"\s+(?:v\.?s\.?|v/s|versus)\s+", re.IGNORECASE)
_IN_MATTER_PREFIX_RE = re.compile(r"^in\s+the\s+matter\s+of\s+", re.IGNORECASE)
_SEBI_PDF_RE = re.compile(
    r'(?:https://www\.sebi\.gov\.in)?/sebi_data/attachdocs/[A-Za-z0-9._/%-]{1,220}\.pdf',
    re.IGNORECASE,
)


def _parse_portal_date(raw: str | None) -> date | None:
    cleaned = " ".join((raw or "").strip().split())
    if not cleaned:
        return None
    for fmt in (
        "%d %b, %Y",
        "%d %b %Y",
        "%b %d, %Y",
        "%b %d %Y",
        "%d %B, %Y",
        "%d %B %Y",
        "%B %d, %Y",
        "%d/%m/%Y",
        "%d-%m-%Y",
        "%Y-%m-%d",
    ):
        try:
            return datetime.strptime(cleaned, fmt).date()
        except ValueError:
            continue
    return None


def _extract_parties_from_caption(raw_title: str) -> tuple[str, ...]:
    cleaned = _IN_MATTER_PREFIX_RE.sub("", (raw_title or "").strip())
    bracket_idx = cleaned.find("[")
    if bracket_idx > 0:
        cleaned = cleaned[:bracket_idx].strip()
    parts = _VS_SPLIT_RE.split(cleaned, maxsplit=1)
    if len(parts) != 2:
        return ()
    left = parts[0].strip(" ,;:-")
    right = parts[1].strip(" ,;:-")
    if len(left) < 2 or len(right) < 2:
        return ()
    return (left[:180], right[:180])


def _clean_ibbi_title(raw: str) -> tuple[str, str | None]:
    text = _SIZE_SUFFIX_RE.sub("", " ".join((raw or "").split())).strip()
    case_ref: str | None = None
    match = _BRACKET_REF_RE.search(text)
    if match:
        case_ref = match.group(1).strip()[:200]
    return text[:255], case_ref


def parse_ibbi_listing_html(
    html_text: str,
    *,
    base_url: str,
    allowed_hosts: tuple[str, ...],
) -> list[CrawledListingItem]:
    extractor = _HtmlTableExtractor()
    extractor.feed(html_text)
    items: list[CrawledListingItem] = []
    seen_urls: set[str] = set()
    for row in extractor.rows:
        if len(row) < 3:
            continue
        pdf_url: str | None = None
        raw_title = ""
        parsed_date: date | None = None
        remarks: str | None = None
        for cell_text, cell_links in row:
            for href in cell_links:
                if ".pdf" in href.lower():
                    try:
                        resolved = _validate_portal_url(urljoin(base_url, href), allowed_hosts)
                    except JudgmentCrawlerFetchError:
                        continue
                    pdf_url = resolved
                    raw_title = cell_text
                    break
            if parsed_date is None:
                maybe_date = _parse_portal_date(cell_text)
                if maybe_date is not None:
                    parsed_date = maybe_date
        if not pdf_url or pdf_url in seen_urls:
            continue
        seen_urls.add(pdf_url)
        if len(row) >= 4:
            last_cell = row[-1][0].strip()
            if last_cell and last_cell.lower() not in {"others", "null", "-"}:
                remarks = last_cell[:180]
        title, case_ref = _clean_ibbi_title(raw_title)
        if not title:
            title = Path(urlparse(pdf_url).path).stem
        parties = _extract_parties_from_caption(title)
        items.append(
            CrawledListingItem(
                title=title,
                pdf_url=pdf_url,
                decision_date=parsed_date,
                case_reference=case_ref,
                parties=parties,
                remarks=remarks,
            )
        )
    return items


def parse_nclat_listing_html(
    html_text: str,
    *,
    base_url: str,
    allowed_hosts: tuple[str, ...],
) -> list[CrawledListingItem]:
    extractor = _HtmlTableExtractor()
    extractor.feed(html_text)
    items: list[CrawledListingItem] = []
    seen_urls: set[str] = set()
    for row in extractor.rows:
        if len(row) < 8:
            continue
        first_cell = row[0][0].strip().lower()
        if first_cell.startswith("sr"):
            continue
        appeal_no = row[1][0].strip()
        order_date = _parse_portal_date(row[2][0])
        party_caption = row[3][0].strip()
        section_text = row[4][0].strip()
        bench_text = row[5][0].strip()
        judges_raw = row[6][0].strip()
        pdf_url: str | None = None
        for href in row[7][1]:
            if ".pdf" in href.lower():
                try:
                    pdf_url = _validate_portal_url(urljoin(base_url, href), allowed_hosts)
                except JudgmentCrawlerFetchError:
                    continue
                break
        if not pdf_url or pdf_url in seen_urls:
            continue
        seen_urls.add(pdf_url)
        case_ref = f"Company Appeal (AT) No. {appeal_no}" if appeal_no else None
        title = party_caption[:255] if party_caption else (case_ref or "NCLAT Judgment")
        judges = tuple(
            part.strip()
            for part in re.split(r",\s*(?=(?:Justice|Mr\.|Ms\.|Dr\.|Shri|Justice))", judges_raw)
            if part.strip() and part.strip().upper() != "NULL"
        )
        sections = (section_text[:120],) if section_text and section_text.upper() != "NULL" else ()
        parties = _extract_parties_from_caption(party_caption)
        bench_clean = bench_text[:180] if bench_text and bench_text.upper() != "NULL" else None
        items.append(
            CrawledListingItem(
                title=title,
                pdf_url=pdf_url,
                decision_date=order_date,
                case_reference=case_ref,
                bench_name=bench_clean,
                judges=judges[:6],
                sections=sections,
                parties=parties,
            )
        )
    return items


def parse_cci_antitrust_json(
    payload_text: str,
    *,
    origin: str,
    allowed_hosts: tuple[str, ...],
) -> list[CrawledListingItem]:
    try:
        data = json.loads(payload_text)
    except ValueError as exc:
        raise JudgmentCrawlerFetchError("cci_invalid_json") from exc
    rows = data.get("data") if isinstance(data, dict) else None
    if not isinstance(rows, list):
        return []
    items: list[CrawledListingItem] = []
    seen_urls: set[str] = set()
    for row in rows:
        if not isinstance(row, dict):
            continue
        raw_files = row.get("file_content")
        pdf_url: str | None = None
        if isinstance(raw_files, str) and raw_files.strip():
            unescaped = html.unescape(raw_files)
            try:
                files_list = json.loads(unescaped)
            except ValueError:
                files_list = []
            if isinstance(files_list, list):
                for entry in files_list:
                    if not isinstance(entry, dict):
                        continue
                    fname = str(entry.get("file_name") or "").strip().lstrip("/")
                    if not fname or not fname.lower().endswith(".pdf"):
                        continue
                    try:
                        candidate_url = f"{origin.rstrip('/')}/{fname}"
                        pdf_url = _validate_portal_url(candidate_url, allowed_hosts)
                    except JudgmentCrawlerFetchError:
                        continue
                    break
        if not pdf_url or pdf_url in seen_urls:
            continue
        seen_urls.add(pdf_url)
        case_no = str(row.get("case_no") or "").strip()
        order_type = str(row.get("type") or "").strip()
        desc = " ".join(str(row.get("description") or "").split())
        raw_date = str(row.get("order_date") or row.get("main_order_date") or "")
        order_date = _parse_portal_date(raw_date)
        title_parts = [
            p for p in (desc, order_type, f"Case No. {case_no}" if case_no else "") if p
        ]
        fallback_title = f"CCI Order {case_no or row.get('id', '')}"
        title = " — ".join(title_parts)[:255] if title_parts else fallback_title
        sections = (order_type[:120],) if order_type else ()
        parties = _extract_parties_from_caption(desc)
        items.append(
            CrawledListingItem(
                title=title,
                pdf_url=pdf_url,
                decision_date=order_date,
                case_reference=f"CCI Case No. {case_no}" if case_no else None,
                sections=sections,
                parties=parties,
            )
        )
    return items


def parse_sebi_listing_html(
    html_text: str,
    *,
    base_url: str,
    allowed_hosts: tuple[str, ...],
) -> list[CrawledListingItem]:
    extractor = _HtmlTableExtractor()
    extractor.feed(html_text)
    items: list[CrawledListingItem] = []
    seen_details: set[str] = set()
    for row in extractor.rows:
        if len(row) < 2:
            continue
        order_date = _parse_portal_date(row[0][0])
        if order_date is None:
            continue
        title = row[1][0].strip()
        detail_url: str | None = None
        for href in row[1][1]:
            if href.lower().endswith(".html"):
                try:
                    detail_url = _validate_portal_url(urljoin(base_url, href), allowed_hosts)
                except JudgmentCrawlerFetchError:
                    continue
                break
        if not detail_url or detail_url in seen_details:
            continue
        seen_details.add(detail_url)
        items.append(
            CrawledListingItem(
                title=title[:255] if title else "SEBI Order",
                detail_url=detail_url,
                decision_date=order_date,
                parties=_extract_parties_from_caption(title),
            )
        )
    return items


def extract_sebi_pdf_url_from_detail(
    detail_html: str,
    *,
    origin: str,
    allowed_hosts: tuple[str, ...],
) -> str | None:
    for match in _SEBI_PDF_RE.finditer(detail_html):
        raw = match.group(0)
        resolved = raw if raw.lower().startswith("https://") else urljoin(origin, raw)
        try:
            return _validate_portal_url(resolved, allowed_hosts)
        except JudgmentCrawlerFetchError:
            continue
    return None


# ---------------------------------------------------------------------------
# Outcome classification (lightweight bounded linear scan of closing text)
# ---------------------------------------------------------------------------


def infer_outcome_label(document_text: str, *, source_key: str) -> str | None:
    """Infer a concise outcome label from the closing portion of an order/judgment."""
    if source_key == "sebi_settlement":
        return "Settled"
    tail = " ".join((document_text or "")[-3500:].lower().split())
    if not tail:
        return None
    if "partly allowed" in tail or "partially allowed" in tail:
        return "Partly Allowed"
    if "remanded" in tail or "remit the matter" in tail or "remitted back" in tail:
        return "Remanded"
    if "settlement order" in tail or "settled in terms" in tail:
        return "Settled"
    if "impose a penalty" in tail or "imposes a penalty" in tail or "monetary penalty" in tail:
        return "Penalty Imposed"
    if (
        "appeal is dismissed" in tail
        or "petition is dismissed" in tail
        or "application is dismissed" in tail
        or "case is closed" in tail
        or "hereby dismissed" in tail
        or "dismissed as devoid of merit" in tail
    ):
        return "Dismissed"
    if (
        "appeal is allowed" in tail
        or "petition is allowed" in tail
        or "application is allowed" in tail
        or "hereby allowed" in tail
        or "impugned order is set aside" in tail
    ):
        return "Allowed"
    if "disposed of" in tail or "stands disposed" in tail:
        return "Disposed"
    return None


# ---------------------------------------------------------------------------
# Public listing discovery + ingestion pipeline
# ---------------------------------------------------------------------------


def list_judgment_crawler_sources(session: Session) -> JudgmentCrawlerSourcesResponse:
    """Return all 11 official crawler portals with live corpus ingestion counts."""
    source_codes = [portal.corpus_source_code for portal in OFFICIAL_JUDGMENT_PORTALS]
    rows = session.execute(
        select(
            AuthorityDocument.source,
            func.count(AuthorityDocument.id),
            func.max(AuthorityDocument.decision_date),
            func.max(AuthorityDocument.ingested_at),
        )
        .where(AuthorityDocument.source.in_(source_codes))
        .where(AuthorityDocument.takedown_status == "active")
        .group_by(AuthorityDocument.source)
    ).all()
    stats_by_source = {
        str(src): (int(cnt), latest_dt, last_ing) for src, cnt, latest_dt, last_ing in rows
    }
    records: list[JudgmentCrawlerSourceRecord] = []
    total_docs = 0
    for portal in OFFICIAL_JUDGMENT_PORTALS:
        count, latest_decision_date, last_ingested_at = stats_by_source.get(
            portal.corpus_source_code, (0, None, None)
        )
        total_docs += count
        records.append(
            JudgmentCrawlerSourceRecord(
                source_key=portal.source_key,
                display_name=portal.display_name,
                court_name=portal.court_name,
                forum_level=portal.forum_level,
                document_type=portal.document_type,
                issuing_body=portal.issuing_body,
                source_domain=portal.source_domain,
                zero_captcha=True,
                robots_compliant=True,
                ingested_count=count,
                latest_decision_date=latest_decision_date,
                last_ingested_at=last_ingested_at,
            )
        )
    return JudgmentCrawlerSourcesResponse(
        sources=records,
        total_crawler_documents=total_docs,
        policy_note=POLICY_NOTE,
    )


def _canonical_key_for_crawler(source_key: str, pdf_url: str) -> str:
    digest = hashlib.sha256(f"{source_key}|{pdf_url}".encode()).hexdigest()[:36]
    return f"crawler:{source_key}:{digest}"


def _fetch_listing_items(
    session: Session,
    client: httpx.Client,
    portal: OfficialJudgmentPortal,
    *,
    force_refresh: bool,
    robots_cache: dict[str, RobotFileParser | None],
) -> tuple[list[CrawledListingItem], bool]:
    cache_key = make_cache_key("judgment_listing_v1", portal.source_key, portal.listing_url)
    if not force_refresh:
        cached = get_cached_json(
            session,
            provider=PROVIDER_KEY,
            resource_kind=RESOURCE_LISTING_FEED,
            cache_key=cache_key,
        )
        if cached is not None:
            raw_items = cached.payload.get("items")
            if isinstance(raw_items, list):
                restored = [
                    item
                    for raw in raw_items
                    if isinstance(raw, dict)
                    and (item := CrawledListingItem.from_cache_dict(raw)) is not None
                ]
                return restored, True

    _check_robots_allowed(client, portal, portal.listing_url, robots_cache)
    final_url, body, _ = _http_get_bounded(
        client,
        portal.listing_url,
        allowed_hosts=portal.allowed_hosts,
        max_bytes=MAX_LISTING_BYTES,
    )
    decoded = body.decode("utf-8", errors="replace")
    if portal.parser_kind == "ibbi_table":
        items = parse_ibbi_listing_html(
            decoded, base_url=final_url, allowed_hosts=portal.allowed_hosts
        )
    elif portal.parser_kind == "nclat_table":
        items = parse_nclat_listing_html(
            decoded, base_url=final_url, allowed_hosts=portal.allowed_hosts
        )
    elif portal.parser_kind == "cci_json":
        items = parse_cci_antitrust_json(
            decoded, origin=portal.origin, allowed_hosts=portal.allowed_hosts
        )
    else:
        items = parse_sebi_listing_html(
            decoded, base_url=final_url, allowed_hosts=portal.allowed_hosts
        )

    upsert_cached_json(
        session,
        provider=PROVIDER_KEY,
        resource_kind=RESOURCE_LISTING_FEED,
        cache_key=cache_key,
        canonical_ref=portal.listing_url,
        payload={"items": [item.to_cache_dict() for item in items[:200]]},
        ttl_seconds=LISTING_CACHE_TTL_SECONDS,
    )
    session.commit()
    return items, False


def _already_ingested(
    session: Session,
    *,
    canonical_key: str,
    content_hash: str | None = None,
) -> bool:
    by_key = session.scalar(
        select(AuthorityDocument.id).where(AuthorityDocument.canonical_key == canonical_key)
    )
    if by_key is not None:
        return True
    if content_hash:
        by_hash = session.scalar(
            select(AuthorityDocument.id).where(AuthorityDocument.content_hash == content_hash)
        )
        if by_hash is not None:
            return True
    return False


def _sync_single_portal(
    session: Session,
    client: httpx.Client,
    portal: OfficialJudgmentPortal,
    *,
    max_per_source: int,
    force_refresh: bool,
    embedder: EmbeddingProvider,
    robots_cache: dict[str, RobotFileParser | None],
) -> JudgmentCrawlerSyncSourceResult:
    try:
        items, from_cache = _fetch_listing_items(
            session,
            client,
            portal,
            force_refresh=force_refresh,
            robots_cache=robots_cache,
        )
    except JudgmentCrawlerRefused as exc:
        return JudgmentCrawlerSyncSourceResult(
            source_key=portal.source_key,
            display_name=portal.display_name,
            status="refused_captcha_or_robots",
            detail=f"Portal refused automated access ({exc.reason_code}); not bypassed.",
        )
    except JudgmentCrawlerFetchError as exc:
        return JudgmentCrawlerSyncSourceResult(
            source_key=portal.source_key,
            display_name=portal.display_name,
            status="error",
            detail=f"Listing fetch failed ({exc.reason_code}).",
        )

    discovered = len(items)
    ingested = 0
    skipped = 0
    failed = 0
    chunks_created = 0
    budget_capped = False
    refused_detail: str | None = None

    for item in items:
        if ingested >= max_per_source:
            break

        pdf_url = item.pdf_url
        if not pdf_url and item.detail_url:
            # SEBI listing links to an HTML detail page that embeds the PDF URL.
            detail_key = _canonical_key_for_crawler(portal.source_key, item.detail_url)
            if _already_ingested(session, canonical_key=detail_key):
                skipped += 1
                continue
            try:
                _check_robots_allowed(client, portal, item.detail_url, robots_cache)
                _, detail_body, _ = _http_get_bounded(
                    client,
                    item.detail_url,
                    allowed_hosts=portal.allowed_hosts,
                    max_bytes=MAX_DETAIL_BYTES,
                )
            except JudgmentCrawlerRefused as exc:
                refused_detail = f"Detail page refused ({exc.reason_code}); stopped."
                break
            except JudgmentCrawlerFetchError:
                failed += 1
                continue
            pdf_url = extract_sebi_pdf_url_from_detail(
                detail_body.decode("utf-8", errors="replace"),
                origin=portal.origin,
                allowed_hosts=portal.allowed_hosts,
            )
            if not pdf_url:
                failed += 1
                continue

        assert pdf_url is not None
        canonical_key = _canonical_key_for_crawler(portal.source_key, pdf_url)
        if _already_ingested(session, canonical_key=canonical_key):
            skipped += 1
            continue

        try:
            _check_robots_allowed(client, portal, pdf_url, robots_cache)
            final_pdf_url, pdf_bytes, _ = _http_get_bounded(
                client,
                pdf_url,
                allowed_hosts=portal.allowed_hosts,
                max_bytes=MAX_PDF_BYTES,
                accept="application/pdf,*/*;q=0.5",
            )
        except JudgmentCrawlerRefused as exc:
            refused_detail = f"PDF fetch refused ({exc.reason_code}); stopped."
            break
        except JudgmentCrawlerFetchError:
            failed += 1
            continue

        if not pdf_bytes.lstrip().startswith(b"%PDF-"):
            failed += 1
            continue

        pdf_sha256 = hashlib.sha256(pdf_bytes).hexdigest()
        if _already_ingested(session, canonical_key=canonical_key, content_hash=pdf_sha256):
            skipped += 1
            continue

        tmp_path: Path | None = None
        try:
            fd, tmp_name = tempfile.mkstemp(prefix=f"caseops_{portal.source_key}_", suffix=".pdf")
            tmp_path = Path(tmp_name)
            with os.fdopen(fd, "wb") as handle:
                handle.write(pdf_bytes)
            year_hint = item.decision_date.year if item.decision_date else datetime.now(UTC).year
            parsed = parse_judgment_pdf(
                tmp_path,
                court=portal.source_key,
                forum_level=portal.forum_level,
                year=year_hint,
                source_reference=final_pdf_url,
                court_display=portal.court_name,
                archive=False,
            )
        except Exception as exc:
            logger.warning("Crawler PDF parse failed for %s: %s", portal.source_key, exc)
            failed += 1
            continue
        finally:
            if tmp_path is not None:
                try:
                    tmp_path.unlink(missing_ok=True)
                except OSError:
                    pass

        if parsed is None:
            failed += 1
            continue

        curated_title = item.title.strip() if len(item.title.strip()) >= 8 else parsed.title
        final_parsed = ParsedJudgment(
            title=curated_title[:255],
            court_name=portal.court_name,
            forum_level=portal.forum_level,
            document_type=AuthorityDocumentType(portal.document_type),
            decision_date=item.decision_date or parsed.decision_date,
            case_reference=(item.case_reference or parsed.case_reference),
            canonical_key=canonical_key,
            source=portal.corpus_source_code,
            adapter_name=PROVIDER_KEY,
            source_reference=final_pdf_url[:500],
            summary=parsed.summary,
            document_text=parsed.document_text,
            cnr_number=parsed.cnr_number,
            ocr_provider=parsed.ocr_provider,
            ocr_confidence_min=parsed.ocr_confidence_min,
            is_substantive_judgment=True,
            sensitivity_status=parsed.sensitivity_status,
            raw_pdf_gcs_uri=parsed.raw_pdf_gcs_uri,
            full_text_gcs_uri=parsed.full_text_gcs_uri,
        )

        # Keep session clean before persist_judgment (requires read-only session).
        session.rollback()
        try:
            document, chunk_rows = persist_judgment(
                session,
                parsed=final_parsed,
                embedding_provider=embedder,
                link_docket=True,
                skip_non_substantive_embeddings=False,
            )
        except (EmbeddingMoneyBudgetError, VoyageDailyCapExceeded):
            session.rollback()
            budget_capped = True
            break
        except IntegrityError:
            session.rollback()
            skipped += 1
            continue
        except Exception as exc:
            session.rollback()
            logger.warning("Crawler persist failed for %s: %s", portal.source_key, exc)
            failed += 1
            continue

        # Enrich structured metadata from official portal table + closing order text.
        now = datetime.now(UTC)
        document.publisher_name = portal.publisher_name[:255]
        document.issuing_body = portal.issuing_body[:255]
        document.jurisdiction = "India"
        document.source_category = "official_portal_crawler"
        document.canonical_url = final_pdf_url[:500]
        document.content_hash = pdf_sha256
        document.retrieved_at = now
        if item.bench_name:
            document.bench_name = item.bench_name[:255]
        if item.parties:
            document.parties_json = json.dumps(list(item.parties), ensure_ascii=False)
        if item.judges:
            document.judges_json = json.dumps(list(item.judges), ensure_ascii=False)
        if item.sections:
            document.sections_cited_json = json.dumps(list(item.sections), ensure_ascii=False)
        if item.case_reference:
            document.case_number = item.case_reference[:255]
        outcome = infer_outcome_label(final_parsed.document_text, source_key=portal.source_key)
        if outcome:
            document.outcome_label = outcome
        document.source_metadata_json = {
            "crawler_source_key": portal.source_key,
            "source_domain": portal.source_domain,
            "detail_url": item.detail_url,
            "remarks": item.remarks,
            "listing_from_cache": from_cache,
        }
        session.commit()
        ingested += 1
        chunks_created += len(chunk_rows)

    status: Literal[
        "synced",
        "no_new_documents",
        "refused_captcha_or_robots",
        "budget_capped",
        "error",
    ]
    if budget_capped:
        status = "budget_capped"
        detail = "Stopped because the embedding spend cap was reached."
    elif refused_detail is not None and ingested == 0:
        status = "refused_captcha_or_robots"
        detail = refused_detail
    elif ingested > 0:
        status = "synced"
        detail = f"Ingested {ingested} new document(s) ({chunks_created} chunks)."
    elif discovered == 0 and failed > 0:
        status = "error"
        detail = "No valid PDF orders could be extracted."
    else:
        status = "no_new_documents"
        detail = (
            f"All {skipped} checked document(s) already indexed."
            if skipped > 0
            else "No new orders found on listing page."
        )

    return JudgmentCrawlerSyncSourceResult(
        source_key=portal.source_key,
        display_name=portal.display_name,
        status=status,
        discovered_count=discovered,
        ingested_count=ingested,
        skipped_existing_count=skipped,
        failed_count=failed,
        chunks_created=chunks_created,
        served_listing_from_cache=from_cache,
        detail=detail,
    )


def sync_official_judgment_portals(
    session: Session,
    *,
    payload: JudgmentCrawlerSyncRequest,
    http_client: httpx.Client | None = None,
    embedding_provider: EmbeddingProvider | None = None,
) -> JudgmentCrawlerSyncResponse:
    """Crawl selected (or all 11) official portals and persist new judgments into the corpus."""
    started_at = datetime.now(UTC)
    if payload.sources:
        selected: list[OfficialJudgmentPortal] = []
        seen: set[str] = set()
        for raw_key in payload.sources:
            key = raw_key.strip().lower()
            portal = PORTALS_BY_KEY.get(key)
            if portal is None:
                valid = ", ".join(sorted(PORTALS_BY_KEY.keys()))
                raise ValueError(f"Unknown judgment crawler source {raw_key!r}. Valid: {valid}")
            if key not in seen:
                seen.add(key)
                selected.append(portal)
    else:
        selected = list(OFFICIAL_JUDGMENT_PORTALS)

    embedder: EmbeddingProvider
    if not payload.embed_documents:
        embedder = _DisabledEmbeddingProvider()
    elif embedding_provider is not None:
        embedder = embedding_provider
    else:
        embedder = build_provider()

    robots_cache: dict[str, RobotFileParser | None] = {}
    results: list[JudgmentCrawlerSyncSourceResult] = []
    owns_client = http_client is None
    client = http_client or httpx.Client(timeout=REQUEST_TIMEOUT, follow_redirects=False)
    try:
        for portal in selected:
            res = _sync_single_portal(
                session,
                client,
                portal,
                max_per_source=payload.max_per_source,
                force_refresh=payload.force_refresh,
                embedder=embedder,
                robots_cache=robots_cache,
            )
            results.append(res)
    finally:
        if owns_client:
            client.close()

    completed_at = datetime.now(UTC)
    return JudgmentCrawlerSyncResponse(
        started_at=started_at,
        completed_at=completed_at,
        sources_requested=[p.source_key for p in selected],
        total_discovered=sum(r.discovered_count for r in results),
        total_ingested=sum(r.ingested_count for r in results),
        total_skipped_existing=sum(r.skipped_existing_count for r in results),
        total_failed=sum(r.failed_count for r in results),
        total_chunks_created=sum(r.chunks_created for r in results),
        results=results,
    )
