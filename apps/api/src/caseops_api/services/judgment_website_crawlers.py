"""Multi-website official Indian judgment & order crawlers (Phase 2 + Expansion).

Fetches, extracts, parses, embeds (pgvector via ``corpus_ingest.persist_judgment``),
and indexes full-text PDF judgments & orders from 25 live-verified, zero-CAPTCHA,
``robots.txt``-compliant Indian Tribunal, Regulator, Supreme Court, and High Court
portals:

- IBBI Official Orders Portal (``ibbi.gov.in`` — paginated): NCLAT, NCLT,
  Supreme Court, High Courts (resolving exact HC names), IBBI Disciplinary
  Committee, DRAT, DRTs, IPA/RVO Disciplinary, and Other Courts.
- NCLAT Direct Official Portal (``nclat.nic.in``): Live current judgments
  (2021–2026 via CSRF-bound PDF endpoint) + Archive (pre-May 2021).
- Competition Commission of India (``www.cci.gov.in`` — DataTables paginated):
  Antitrust Orders, Combination Section 31 (M&A), and Section 43A/44 Penalty Orders.
- Securities and Exchange Board of India & SAT (``www.sebi.gov.in``):
  SAT Orders, Adjudication Officer, Whole Time Member / Chairman, Settlement,
  Court Orders (SC/HC/Special Courts), ED/CGM Quasi-Judicial, Informal Guidance,
  and Regulatory Circulars.
- Telecom Disputes Settlement & Appellate Tribunal (``tdsat.gov.in`` — rolling
  90-day date-window final judgments).
- Telecom Regulatory Authority of India (``www.trai.gov.in`` — Directions and
  Regulations).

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
import time
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from html.parser import HTMLParser
from pathlib import Path
from typing import Literal
from urllib.parse import parse_qs, quote, urlencode, urljoin, urlparse
from urllib.robotparser import RobotFileParser

import httpx
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from caseops_api.db.models import (
    AuthorityDocument,
    AuthorityDocumentType,
    AuthorityIngestionRun,
    AuthorityIngestionStatus,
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
from caseops_api.services.authorities import (
    _invalidate_corpus_metrics_cache,
    normalize_high_court_name,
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
from caseops_api.services.tenant_time import DEFAULT_TENANT_TIMEZONE, tenant_today
from caseops_api.services.voyage_usage import VoyageDailyCapExceeded

logger = logging.getLogger(__name__)

PROVIDER_KEY = "official-judgment-crawler"
RESOURCE_LISTING_FEED = "listing_feed"
USER_AGENT = "CaseOps-OfficialJudgmentSync/1.0 (+https://caseops.ai)"
REQUEST_TIMEOUT = httpx.Timeout(30.0, connect=12.0)
MAX_INTERACTIVE_PDF_DOWNLOAD_SECONDS = 15.0
MAX_BATCH_PDF_DOWNLOAD_SECONDS = 45.0
LISTING_CACHE_TTL_SECONDS = 6 * 3600
MAX_ROBOTS_BYTES = 512 * 1024
MAX_LISTING_BYTES = 8 * 1024 * 1024
MAX_DETAIL_BYTES = 2 * 1024 * 1024
MAX_PDF_BYTES = 20 * 1024 * 1024
MAX_REDIRECT_HOPS = 3
REFUSED_STATUS = frozenset({401, 403, 407, 451})

CHALLENGE_MARKERS: tuple[str, ...] = (
    "g-recaptcha",
    "hcaptcha",
    "cf-turnstile",
    "captcha_img",
    "enter captcha",
    "are you a robot",
    "verify you are human",
    "request rejected",
    "access denied",
    "bot detection",
    "enable javascript and cookies",
)

ParserKind = Literal[
    "ibbi_table",
    "nclat_table",
    "nclat_live_home",
    "cci_json",
    "cci_combination_json",
    "sebi_table",
    "tdsat_table",
    "trai_drupal",
]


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
    # --- IBBI Official Insolvency & Debt Recovery Portals (9, paginated) ---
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
        source_key="ibbi_drts",
        display_name="IBBI — Debt Recovery Tribunals (DRT) Orders",
        court_name="Debt Recovery Tribunal (DRT)",
        forum_level="tribunal",
        document_type="order",
        issuing_body="DRT (published via IBBI)",
        publisher_name="Insolvency and Bankruptcy Board of India (ibbi.gov.in)",
        origin="https://ibbi.gov.in",
        listing_url="https://ibbi.gov.in/orders/drts",
        allowed_hosts=("ibbi.gov.in", "www.ibbi.gov.in"),
        parser_kind="ibbi_table",
        source_domain="ibbi.gov.in",
    ),
    OfficialJudgmentPortal(
        source_key="ibbi_ipa_rvo",
        display_name="IBBI — IPA & RVO Disciplinary Orders",
        court_name="Insolvency and Bankruptcy Board of India (IBBI)",
        forum_level="tribunal",
        document_type="order",
        issuing_body="IBBI IPA & RVO Disciplinary",
        publisher_name="Insolvency and Bankruptcy Board of India (ibbi.gov.in)",
        origin="https://ibbi.gov.in",
        listing_url="https://ibbi.gov.in/orders/ipa-rvo",
        allowed_hosts=("ibbi.gov.in", "www.ibbi.gov.in"),
        parser_kind="ibbi_table",
        source_domain="ibbi.gov.in",
    ),
    OfficialJudgmentPortal(
        source_key="ibbi_other_courts",
        display_name="IBBI — Other Courts & Special Forum Orders",
        court_name="Insolvency and Bankruptcy Board of India (IBBI)",
        forum_level="tribunal",
        document_type="order",
        issuing_body="Other Courts (published via IBBI)",
        publisher_name="Insolvency and Bankruptcy Board of India (ibbi.gov.in)",
        origin="https://ibbi.gov.in",
        listing_url="https://ibbi.gov.in/orders/other-courts",
        allowed_hosts=("ibbi.gov.in", "www.ibbi.gov.in"),
        parser_kind="ibbi_table",
        source_domain="ibbi.gov.in",
    ),
    # --- NCLAT Direct Official Portal (2: Live Current + Pre-May 2021 Archive) ---
    OfficialJudgmentPortal(
        source_key="nclat_live_judgments",
        display_name="NCLAT — Live Current Judgments (2021–2026)",
        court_name="National Company Law Appellate Tribunal (NCLAT)",
        forum_level="tribunal",
        document_type="judgment",
        issuing_body="National Company Law Appellate Tribunal",
        publisher_name="National Company Law Appellate Tribunal (nclat.nic.in)",
        origin="https://nclat.nic.in",
        listing_url="https://nclat.nic.in/",
        allowed_hosts=("nclat.nic.in", "www.nclat.nic.in"),
        parser_kind="nclat_live_home",
        source_domain="nclat.nic.in",
    ),
    OfficialJudgmentPortal(
        source_key="nclat_direct",
        display_name="NCLAT — Historical Judgments Archive (Pre-May 2021)",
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
    # --- Competition Commission of India (CCI) (3, DataTables paginated) ---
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
        source_key="cci_combination_s31",
        display_name="CCI — Combination / M&A Orders (Section 31)",
        court_name="Competition Commission of India (CCI)",
        forum_level="tribunal",
        document_type="order",
        issuing_body="CCI Combinations Division",
        publisher_name="Competition Commission of India (cci.gov.in)",
        origin="https://www.cci.gov.in",
        listing_url="https://www.cci.gov.in/combination/orders-section31",
        allowed_hosts=("www.cci.gov.in", "cci.gov.in"),
        parser_kind="cci_combination_json",
        source_domain="www.cci.gov.in",
    ),
    OfficialJudgmentPortal(
        source_key="cci_combination_s43a",
        display_name="CCI — Combination Penalty Orders (Section 43A & 44)",
        court_name="Competition Commission of India (CCI)",
        forum_level="tribunal",
        document_type="order",
        issuing_body="CCI Combinations Division",
        publisher_name="Competition Commission of India (cci.gov.in)",
        origin="https://www.cci.gov.in",
        listing_url="https://www.cci.gov.in/combination/orders-section43a_44",
        allowed_hosts=("www.cci.gov.in", "cci.gov.in"),
        parser_kind="cci_combination_json",
        source_domain="www.cci.gov.in",
    ),
    # --- SAT & SEBI Official Portals (8) ---
    OfficialJudgmentPortal(
        source_key="sat_via_sebi",
        display_name="SAT — Securities Appellate Tribunal Orders",
        court_name="Securities Appellate Tribunal (SAT)",
        forum_level="tribunal",
        document_type="order",
        issuing_body="Securities Appellate Tribunal (published via SEBI)",
        publisher_name="Securities and Exchange Board of India (sebi.gov.in)",
        origin="https://www.sebi.gov.in",
        listing_url=(
            "https://www.sebi.gov.in/sebiweb/home/HomeAction.do"
            "?doListing=yes&sid=2&ssid=9&smid=1"
        ),
        allowed_hosts=("www.sebi.gov.in", "sebi.gov.in"),
        parser_kind="sebi_table",
        source_domain="www.sebi.gov.in",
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
        listing_url=(
            "https://www.sebi.gov.in/sebiweb/home/HomeAction.do"
            "?doListing=yes&sid=2&ssid=9&smid=6"
        ),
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
        listing_url=(
            "https://www.sebi.gov.in/sebiweb/home/HomeAction.do"
            "?doListing=yes&sid=2&ssid=9&smid=2"
        ),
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
        listing_url=(
            "https://www.sebi.gov.in/sebiweb/home/HomeAction.do"
            "?doListing=yes&sid=2&ssid=9&smid=3"
        ),
        allowed_hosts=("www.sebi.gov.in", "sebi.gov.in"),
        parser_kind="sebi_table",
        source_domain="www.sebi.gov.in",
    ),
    OfficialJudgmentPortal(
        source_key="sebi_courts",
        display_name="SEBI — SC, High Court & Special Court Orders",
        court_name="SEBI Special Courts & Appellate Courts",
        forum_level="tribunal",
        document_type="order",
        issuing_body="Courts (Securities Law via SEBI)",
        publisher_name="Securities and Exchange Board of India (sebi.gov.in)",
        origin="https://www.sebi.gov.in",
        listing_url=(
            "https://www.sebi.gov.in/sebiweb/home/HomeAction.do"
            "?doListing=yes&sid=2&ssid=9&smid=7"
        ),
        allowed_hosts=("www.sebi.gov.in", "sebi.gov.in"),
        parser_kind="sebi_table",
        source_domain="www.sebi.gov.in",
    ),
    OfficialJudgmentPortal(
        source_key="sebi_ed_cgm",
        display_name="SEBI — ED & CGM Quasi-Judicial Orders",
        court_name="Securities and Exchange Board of India (SEBI)",
        forum_level="tribunal",
        document_type="order",
        issuing_body="SEBI Executive Director / CGM",
        publisher_name="Securities and Exchange Board of India (sebi.gov.in)",
        origin="https://www.sebi.gov.in",
        listing_url=(
            "https://www.sebi.gov.in/sebiweb/home/HomeAction.do"
            "?doListing=yes&sid=2&ssid=9&smid=133"
        ),
        allowed_hosts=("www.sebi.gov.in", "sebi.gov.in"),
        parser_kind="sebi_table",
        source_domain="www.sebi.gov.in",
    ),
    OfficialJudgmentPortal(
        source_key="sebi_informal_guidance",
        display_name="SEBI — Informal Guidance Interpretive Letters",
        court_name="Securities and Exchange Board of India (SEBI)",
        forum_level="tribunal",
        document_type="notice",
        issuing_body="SEBI Informal Guidance",
        publisher_name="Securities and Exchange Board of India (sebi.gov.in)",
        origin="https://www.sebi.gov.in",
        listing_url=(
            "https://www.sebi.gov.in/sebiweb/home/HomeAction.do"
            "?doListing=yes&sid=2&ssid=10&smid=0"
        ),
        allowed_hosts=("www.sebi.gov.in", "sebi.gov.in"),
        parser_kind="sebi_table",
        source_domain="www.sebi.gov.in",
    ),
    OfficialJudgmentPortal(
        source_key="sebi_circulars",
        display_name="SEBI — Regulatory Circulars",
        court_name="Securities and Exchange Board of India (SEBI)",
        forum_level="tribunal",
        document_type="practice_direction",
        issuing_body="Securities and Exchange Board of India",
        publisher_name="Securities and Exchange Board of India (sebi.gov.in)",
        origin="https://www.sebi.gov.in",
        listing_url=(
            "https://www.sebi.gov.in/sebiweb/home/HomeAction.do"
            "?doListing=yes&sid=1&ssid=7&smid=0"
        ),
        allowed_hosts=("www.sebi.gov.in", "sebi.gov.in"),
        parser_kind="sebi_table",
        source_domain="www.sebi.gov.in",
    ),
    # --- Telecom & Broadcasting Tribunals & Regulators (3) ---
    OfficialJudgmentPortal(
        source_key="tdsat_judgments",
        display_name="TDSAT — Telecom Disputes Appellate Final Judgments",
        court_name="Telecom Disputes Settlement and Appellate Tribunal (TDSAT)",
        forum_level="tribunal",
        document_type="judgment",
        issuing_body="Telecom Disputes Settlement and Appellate Tribunal",
        publisher_name="TDSAT (tdsat.gov.in)",
        origin="https://tdsat.gov.in",
        listing_url="https://tdsat.gov.in/Delhi/services/judgment.php",
        allowed_hosts=("tdsat.gov.in", "www.tdsat.gov.in"),
        parser_kind="tdsat_table",
        source_domain="tdsat.gov.in",
    ),
    OfficialJudgmentPortal(
        source_key="trai_directions",
        display_name="TRAI — Telecom Regulatory Directions",
        court_name="Telecom Regulatory Authority of India (TRAI)",
        forum_level="tribunal",
        document_type="order",
        issuing_body="Telecom Regulatory Authority of India",
        publisher_name="TRAI (trai.gov.in)",
        origin="https://www.trai.gov.in",
        listing_url="https://www.trai.gov.in/release-publication/directions",
        allowed_hosts=("www.trai.gov.in", "trai.gov.in"),
        parser_kind="trai_drupal",
        source_domain="www.trai.gov.in",
    ),
    OfficialJudgmentPortal(
        source_key="trai_regulations",
        display_name="TRAI — Telecom & Broadcasting Regulations",
        court_name="Telecom Regulatory Authority of India (TRAI)",
        forum_level="tribunal",
        document_type="practice_direction",
        issuing_body="Telecom Regulatory Authority of India",
        publisher_name="TRAI (trai.gov.in)",
        origin="https://www.trai.gov.in",
        listing_url="https://www.trai.gov.in/release-publication/regulations",
        allowed_hosts=("www.trai.gov.in", "trai.gov.in"),
        parser_kind="trai_drupal",
        source_domain="www.trai.gov.in",
    ),
)

PORTALS_BY_KEY: dict[str, OfficialJudgmentPortal] = {
    portal.source_key: portal for portal in OFFICIAL_JUDGMENT_PORTALS
}

POLICY_NOTE = (
    "All 25 official judgment, tribunal, and regulator portals are accessed strictly "
    "over HTTPS with allowlisted government domains, robots.txt compliance, bounded "
    "downloads, and fail-closed CAPTCHA refusal. CAPTCHA-gated portals (such as NGT, "
    "CESTAT, and direct Delhi HC search) and robots-disallowed portals (IRDAI) are "
    "never bypassed. Nightly scheduled Cloud Run Jobs automatically ingest new orders "
    "and Supreme Court / High Court AWS Open Data releases."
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


def _check_content_length_bound(response: httpx.Response, *, max_bytes: int) -> None:
    raw_len = response.headers.get("content-length")
    if not raw_len:
        return
    try:
        declared = int(raw_len.strip())
    except ValueError:
        return
    if declared > max_bytes:
        raise JudgmentCrawlerFetchError("response_exceeds_byte_limit", response.status_code)


def _stream_timeout_for_deadline(
    request_deadline_monotonic: float | None,
) -> httpx.Timeout | None:
    if request_deadline_monotonic is None:
        return None
    remaining = request_deadline_monotonic - time.monotonic()
    if remaining <= 0.0:
        raise JudgmentCrawlerFetchError("download_timeout_exceeded")
    bounded = max(1.0, min(30.0, remaining))
    return httpx.Timeout(bounded, connect=min(12.0, bounded))


def _http_get_bounded(
    client: httpx.Client,
    url: str,
    *,
    allowed_hosts: tuple[str, ...],
    max_bytes: int,
    accept: str = "text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8",
    extra_headers: dict[str, str] | None = None,
    request_deadline_monotonic: float | None = None,
) -> tuple[str, bytes, str]:
    """Fetch ``url`` with strict allowlist enforcement across manual redirects."""
    current = _validate_portal_url(url, allowed_hosts)
    req_headers = {"User-Agent": USER_AGENT, "Accept": accept}
    if extra_headers:
        req_headers.update(extra_headers)
    for _ in range(MAX_REDIRECT_HOPS + 1):
        try:
            stream_kwargs: dict[str, object] = {
                "headers": req_headers,
                "follow_redirects": False,
            }
            clamped_timeout = _stream_timeout_for_deadline(request_deadline_monotonic)
            if clamped_timeout is not None:
                stream_kwargs["timeout"] = clamped_timeout
            with client.stream("GET", current, **stream_kwargs) as response:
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

                _check_content_length_bound(response, max_bytes=max_bytes)
                content_type = response.headers.get("content-type", "")
                chunks: list[bytes] = []
                total = 0
                for chunk in response.iter_bytes():
                    if (
                        request_deadline_monotonic is not None
                        and time.monotonic() >= request_deadline_monotonic
                    ):
                        raise JudgmentCrawlerFetchError("download_timeout_exceeded", status)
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


def _http_post_bounded(
    client: httpx.Client,
    url: str,
    *,
    form_data: dict[str, str],
    allowed_hosts: tuple[str, ...],
    max_bytes: int,
    accept: str = "text/html,application/pdf,*/*;q=0.8",
    extra_headers: dict[str, str] | None = None,
    request_deadline_monotonic: float | None = None,
) -> tuple[str, bytes, str]:
    """POST form data to an allowlisted HTTPS portal URL with bounded streaming."""
    current = _validate_portal_url(url, allowed_hosts)
    req_headers = {"User-Agent": USER_AGENT, "Accept": accept}
    if extra_headers:
        req_headers.update(extra_headers)
    try:
        stream_kwargs: dict[str, object] = {
            "data": form_data,
            "headers": req_headers,
            "follow_redirects": False,
        }
        clamped_timeout = _stream_timeout_for_deadline(request_deadline_monotonic)
        if clamped_timeout is not None:
            stream_kwargs["timeout"] = clamped_timeout
        with client.stream("POST", current, **stream_kwargs) as response:
            status = response.status_code
            if status in REFUSED_STATUS:
                raise JudgmentCrawlerRefused(f"http_{status}", http_status=status)
            if status in {301, 302, 303, 307, 308}:
                location = response.headers.get("location")
                if not location:
                    raise JudgmentCrawlerFetchError("redirect_missing_location", status)
                next_url = _validate_portal_url(urljoin(current, location), allowed_hosts)
                return _http_get_bounded(
                    client,
                    next_url,
                    allowed_hosts=allowed_hosts,
                    max_bytes=max_bytes,
                    accept=accept,
                    request_deadline_monotonic=request_deadline_monotonic,
                )
            if status >= 400:
                raise JudgmentCrawlerFetchError(f"http_{status}", http_status=status)

            _check_content_length_bound(response, max_bytes=max_bytes)
            content_type = response.headers.get("content-type", "")
            chunks: list[bytes] = []
            total = 0
            for chunk in response.iter_bytes():
                if (
                    request_deadline_monotonic is not None
                    and time.monotonic() >= request_deadline_monotonic
                ):
                    raise JudgmentCrawlerFetchError("download_timeout_exceeded", status)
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
    r"(?:https?://www\.sebi\.gov\.in)?/sebi_data/(?:attachdocs|commondocs)/"
    r"[A-Za-z0-9._/% -]{1,220}\.pdf",
    re.IGNORECASE,
)
_NCLAT_TOKEN_RE = re.compile(r"fd\.append\(\s*'_token'\s*,\s*'([A-Za-z0-9_-]{16,120})'\s*\)")
_TRAI_DATE_RE = re.compile(r"(\d{2})(\d{2})(20\d{2})")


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
        section_col = row[4][0].strip()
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
        sections = (section_col[:120],) if section_col and section_col.upper() != "NULL" else ()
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
        raw = match.group(0).strip()
        if raw.lower().startswith("http://"):
            raw = "https://" + raw[7:]
        resolved = raw if raw.lower().startswith("https://") else urljoin(origin, raw)
        # Percent-encode literal spaces without double-encoding existing escapes.
        resolved = resolved.replace(" ", "%20")
        try:
            return _validate_portal_url(resolved, allowed_hosts)
        except JudgmentCrawlerFetchError:
            continue
    return None


class _AnchorExtractor(HTMLParser):
    """Extract all ``<a>`` links with their href, aria-label, title, and visible text."""

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.links: list[tuple[str, str, str]] = []
        self._href: str | None = None
        self._label: str = ""
        self._text: list[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag.lower() != "a":
            return
        attr_map = {k.lower(): (v or "").strip() for k, v in attrs}
        href = attr_map.get("href", "")
        if not href:
            return
        self._href = href
        self._label = attr_map.get("aria-label") or attr_map.get("title") or ""
        self._text = []

    def handle_endtag(self, tag: str) -> None:
        if tag.lower() == "a" and self._href is not None:
            visible = " ".join("".join(self._text).split())
            self.links.append((self._href, self._label, visible))
            self._href = None
            self._label = ""
            self._text = []

    def handle_data(self, data: str) -> None:
        if self._href is not None and data:
            self._text.append(data)


def parse_nclat_live_home_html(
    html_text: str,
    *,
    base_url: str,
    allowed_hosts: tuple[str, ...],
) -> list[CrawledListingItem]:
    """Parse latest 2021–2026 NCLAT judgment links from ``https://nclat.nic.in/``."""
    extractor = _AnchorExtractor()
    extractor.feed(html_text)
    items: list[CrawledListingItem] = []
    seen_details: set[str] = set()
    for href, label, visible in extractor.links:
        if "view_order_pdf" not in href.lower():
            continue
        cleaned_href = href.replace("&&", "&")
        try:
            detail_url = _validate_portal_url(urljoin(base_url, cleaned_href), allowed_hosts)
        except JudgmentCrawlerFetchError:
            continue
        parsed_q = parse_qs(urlparse(detail_url).query)
        order_type = (parsed_q.get("order_type") or [""])[0].strip().upper()
        if order_type and order_type != "J":
            continue
        if detail_url in seen_details:
            continue
        seen_details.add(detail_url)
        fid = (parsed_q.get("fid") or [""])[0].strip()
        bench_raw = (parsed_q.get("l") or [""])[0].strip()
        date_raw = (parsed_q.get("d") or [""])[0].strip()
        order_date = _parse_portal_date(date_raw)
        title = (visible or label or f"NCLAT Judgment {fid}").strip()[:255]
        bench_name = f"NCLAT {bench_raw.title()} Bench" if bench_raw else None
        items.append(
            CrawledListingItem(
                title=title,
                detail_url=detail_url,
                decision_date=order_date,
                case_reference=f"Filing No. {fid}" if fid else None,
                bench_name=bench_name,
                parties=_extract_parties_from_caption(title),
            )
        )
    return items


def parse_cci_combination_json(
    payload_text: str,
    *,
    origin: str,
    allowed_hosts: tuple[str, ...],
) -> list[CrawledListingItem]:
    """Parse CCI Combination Section 31 / Section 43A & 44 DataTables JSON."""
    try:
        data = json.loads(payload_text)
    except ValueError as exc:
        raise JudgmentCrawlerFetchError("cci_combination_invalid_json") from exc
    rows = data.get("data") if isinstance(data, dict) else None
    if not isinstance(rows, list):
        return []
    items: list[CrawledListingItem] = []
    seen_urls: set[str] = set()
    for row in rows:
        if not isinstance(row, dict):
            continue
        pdf_url: str | None = None
        for field_name in ("order_file_content", "summary_file_content"):
            raw_files = row.get(field_name)
            if not isinstance(raw_files, str) or not raw_files.strip() or raw_files == "None":
                continue
            try:
                files_list = json.loads(html.unescape(raw_files))
            except ValueError:
                files_list = []
            if isinstance(files_list, list):
                for entry in files_list:
                    if not isinstance(entry, dict):
                        continue
                    fname = str(entry.get("file_name") or "").strip().lstrip("/")
                    if not fname or not fname.lower().endswith(".pdf"):
                        continue
                    safe_path = quote(fname, safe="/-_.~")
                    try:
                        candidate = f"{origin.rstrip('/')}/{safe_path}"
                        pdf_url = _validate_portal_url(candidate, allowed_hosts)
                    except JudgmentCrawlerFetchError:
                        continue
                    break
            if pdf_url:
                break
        if not pdf_url or pdf_url in seen_urls:
            continue
        seen_urls.add(pdf_url)
        comb_no = str(row.get("combination_no") or "").strip()
        party = " ".join(str(row.get("party_name") or row.get("description") or "").split())
        order_status = str(row.get("order_status") or "").strip()
        order_type = str(row.get("order_type") or "").strip()
        sec_code = str(row.get("section") or "").strip()
        raw_date = str(
            row.get("decision_date")
            or row.get("date_of_order")
            or row.get("notification_date")
            or ""
        )
        order_date = _parse_portal_date(raw_date)
        title_parts = [p for p in (party, comb_no, order_status or order_type) if p]
        title = " — ".join(title_parts)[:255] if title_parts else f"CCI Combination {comb_no}"
        sections = (f"Section {sec_code}"[:120],) if sec_code else (
            (order_type[:120],) if order_type else ()
        )
        items.append(
            CrawledListingItem(
                title=title,
                pdf_url=pdf_url,
                decision_date=order_date,
                case_reference=f"CCI Combination No. {comb_no}" if comb_no else None,
                sections=sections,
                parties=(party[:180],) if party else (),
                remarks=order_status or None,
            )
        )
    return items


def parse_tdsat_judgments_html(
    html_text: str,
    *,
    base_url: str,
    allowed_hosts: tuple[str, ...],
) -> list[CrawledListingItem]:
    """Parse TDSAT ``judgment.php`` HTML result rows into structured PDF items."""
    extractor = _HtmlTableExtractor()
    extractor.feed(html_text)
    items: list[CrawledListingItem] = []
    seen_urls: set[str] = set()
    for row in extractor.rows:
        if len(row) < 6:
            continue
        pdf_url: str | None = None
        for _, links in row:
            for href in links:
                if href.lower().endswith(".pdf"):
                    try:
                        pdf_url = _validate_portal_url(urljoin(base_url, href), allowed_hosts)
                    except JudgmentCrawlerFetchError:
                        continue
                    break
            if pdf_url:
                break
        if not pdf_url or pdf_url in seen_urls:
            continue
        seen_urls.add(pdf_url)
        case_ref = row[1][0].strip()
        member_raw = row[2][0].strip().rstrip(",")
        party_caption = row[3][0].strip()
        order_date = _parse_portal_date(row[4][0])
        title_parts = [p for p in (party_caption, case_ref) if p]
        title = " — ".join(title_parts)[:255] if title_parts else "TDSAT Judgment"
        judges = (member_raw[:140],) if member_raw else ()
        items.append(
            CrawledListingItem(
                title=title,
                pdf_url=pdf_url,
                decision_date=order_date,
                case_reference=case_ref[:160] if case_ref else None,
                bench_name="TDSAT Principal Bench, New Delhi",
                judges=judges,
                parties=_extract_parties_from_caption(party_caption),
            )
        )
    return items


def parse_trai_listing_html(
    html_text: str,
    *,
    base_url: str,
    allowed_hosts: tuple[str, ...],
) -> list[CrawledListingItem]:
    """Parse TRAI Drupal directions / regulations PDF listing pages."""
    extractor = _AnchorExtractor()
    extractor.feed(html_text)
    items: list[CrawledListingItem] = []
    seen_urls: set[str] = set()
    for href, label, visible in extractor.links:
        if "/sites/default/files/" not in href.lower() or not href.lower().endswith(".pdf"):
            continue
        try:
            pdf_url = _validate_portal_url(
                urljoin(base_url, href.replace(" ", "%20")),
                allowed_hosts,
            )
        except JudgmentCrawlerFetchError:
            continue
        if pdf_url in seen_urls:
            continue
        seen_urls.add(pdf_url)
        raw_title = label or visible
        raw_title = re.sub(r"^Download\s+PDF\s+for\s+", "", raw_title, flags=re.IGNORECASE)
        raw_title = re.sub(
            r"\s*-\s*\(\s*\d+(?:\.\d+)?\s*(?:KB|MB|GB)\s*\).*$",
            "",
            raw_title,
            flags=re.IGNORECASE,
        ).strip()
        if not raw_title or raw_title.lower().startswith("download"):
            raw_title = Path(urlparse(pdf_url).path).stem.replace("_", " ")
        order_date: date | None = None
        m_date = _TRAI_DATE_RE.search(Path(urlparse(pdf_url).path).name)
        if m_date:
            try:
                day_val, mon_val, yr_val = (
                    int(m_date.group(1)),
                    int(m_date.group(2)),
                    int(m_date.group(3)),
                )
                order_date = date(yr_val, mon_val, day_val)
            except ValueError:
                order_date = None
        items.append(
            CrawledListingItem(
                title=raw_title[:255],
                pdf_url=pdf_url,
                decision_date=order_date,
            )
        )
    return items


def _fetch_nclat_live_pdf_bytes(
    client: httpx.Client,
    portal: OfficialJudgmentPortal,
    detail_url: str,
    robots_cache: dict[str, RobotFileParser | None],
    request_deadline_monotonic: float | None = None,
) -> tuple[str, bytes]:
    """Fetch a live 2021–2026 NCLAT judgment PDF via its official view_order POST endpoint."""
    _check_robots_allowed(client, portal, detail_url, robots_cache)
    final_detail_url, detail_body, _ = _http_get_bounded(
        client,
        detail_url,
        allowed_hosts=portal.allowed_hosts,
        max_bytes=MAX_DETAIL_BYTES,
        request_deadline_monotonic=request_deadline_monotonic,
    )
    detail_html = detail_body.decode("utf-8", errors="replace")
    m_token = _NCLAT_TOKEN_RE.search(detail_html)
    if not m_token:
        raise JudgmentCrawlerFetchError("nclat_missing_csrf_token")
    parsed_q = parse_qs(urlparse(final_detail_url).query)
    fid = (parsed_q.get("fid") or [""])[0].strip()
    bench = (parsed_q.get("l") or ["delhi"])[0].strip()
    order_date = (parsed_q.get("d") or [""])[0].strip()
    order_type = (parsed_q.get("order_type") or ["J"])[0].strip()
    if not fid:
        raise JudgmentCrawlerFetchError("nclat_missing_filing_no")
    post_url = f"{portal.origin.rstrip('/')}/display-board/view_order"
    _check_robots_allowed(client, portal, post_url, robots_cache)
    _, pdf_bytes, _ = _http_post_bounded(
        client,
        post_url,
        form_data={
            "_token": m_token.group(1),
            "search_type": "view_order",
            "bench_name": bench,
            "filing_no": fid,
            "order_date": order_date,
            "order_type": order_type,
        },
        allowed_hosts=portal.allowed_hosts,
        max_bytes=MAX_PDF_BYTES,
        accept="application/pdf,*/*;q=0.5",
        extra_headers={"Referer": final_detail_url},
        request_deadline_monotonic=request_deadline_monotonic,
    )
    return final_detail_url, pdf_bytes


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
    """Return all 25 official crawler portals with live corpus ingestion counts."""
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


def _portal_supports_multi_page(parser_kind: ParserKind) -> bool:
    return parser_kind in {
        "ibbi_table",
        "cci_json",
        "cci_combination_json",
        "tdsat_table",
        "trai_drupal",
    }


_HC_POST_RE = re.compile(
    r"high\s+court\s+(?:of|at|for)\s+(?:judicature\s+(?:at|for)\s+)?[A-Za-z& .-]{3,60}",
    re.IGNORECASE,
)
_HC_PRE_RE = re.compile(
    r"[A-Za-z& .-]{3,40}\s+high\s+court",
    re.IGNORECASE,
)


def _resolve_court_and_forum(
    portal: OfficialJudgmentPortal,
    *,
    title: str,
    remarks: str | None,
    text_prefix: str,
) -> tuple[str, AuthorityForumLevelLiteral]:
    """Resolve concrete SC/HC court names for multi-court aggregator feeds."""
    if portal.source_key not in {"ibbi_high_courts", "sebi_courts"}:
        return portal.court_name, portal.forum_level
    header_window = f"{title}\n{remarks or ''}\n{text_prefix[:1800]}"
    # Check title + top 500 chars first for Supreme Court masthead on SEBI Courts feed
    masthead_lower = f"{title} {remarks or ''} {text_prefix[:500]}".lower()
    if portal.source_key == "sebi_courts" and (
        "supreme court of india" in masthead_lower
        or "in the supreme court" in masthead_lower
        or "hon'ble supreme court" in masthead_lower
    ):
        return "Supreme Court of India", "supreme_court"
    # Probe explicit High Court phrases individually so body mentions of "Tribunal" or
    # "Supreme Court" cannot cause normalize_high_court_name to return None.
    candidates = (
        title,
        remarks or "",
        *_HC_POST_RE.findall(header_window),
        *_HC_PRE_RE.findall(header_window),
    )
    for candidate in candidates:
        cleaned = " ".join(candidate.split())
        if not cleaned:
            continue
        resolved_hc = normalize_high_court_name(cleaned)
        if resolved_hc and resolved_hc != "High Courts of India":
            return resolved_hc, "high_court"
    return portal.court_name, portal.forum_level


def _fetch_listing_page(
    session: Session,
    client: httpx.Client,
    portal: OfficialJudgmentPortal,
    *,
    page: int,
    force_refresh: bool,
    robots_cache: dict[str, RobotFileParser | None],
    request_deadline_monotonic: float | None = None,
) -> tuple[list[CrawledListingItem], bool]:
    page_tag = f"p{page}"
    cache_key = make_cache_key(
        "judgment_listing_v2", portal.source_key, portal.listing_url, page_tag
    )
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

    if portal.parser_kind == "tdsat_table":
        today = tenant_today(DEFAULT_TENANT_TIMEZONE)
        end_dt = today - timedelta(days=(page - 1) * 90)
        start_dt = end_dt - timedelta(days=89)
        _check_robots_allowed(client, portal, portal.listing_url, robots_cache)
        final_url, body, _ = _http_post_bounded(
            client,
            portal.listing_url,
            form_data={
                "from_date1": start_dt.strftime("%d/%m/%Y"),
                "to_date1": end_dt.strftime("%d/%m/%Y"),
                "frm3": "",
                "submit11": "Go",
            },
            allowed_hosts=portal.allowed_hosts,
            max_bytes=MAX_LISTING_BYTES,
            request_deadline_monotonic=request_deadline_monotonic,
        )
        decoded = body.decode("utf-8", errors="replace")
        items = parse_tdsat_judgments_html(
            decoded, base_url=final_url, allowed_hosts=portal.allowed_hosts
        )
    else:
        target_url = portal.listing_url
        extra_headers: dict[str, str] | None = None
        if portal.parser_kind == "ibbi_table" and page > 1:
            target_url = f"{portal.listing_url}?page={page}"
        elif portal.parser_kind == "trai_drupal" and page > 1:
            target_url = f"{portal.listing_url}?page={page - 1}"
        elif portal.parser_kind == "cci_combination_json":
            qs = urlencode({"draw": str(page), "start": str((page - 1) * 25), "length": "25"})
            target_url = f"{portal.listing_url}?{qs}"
            extra_headers = {"X-Requested-With": "XMLHttpRequest"}
        elif portal.parser_kind == "cci_json" and page > 1:
            qs = urlencode({"draw": str(page), "start": str((page - 1) * 25), "length": "25"})
            target_url = f"{portal.listing_url}?{qs}"
            extra_headers = {"X-Requested-With": "XMLHttpRequest"}

        _check_robots_allowed(client, portal, target_url, robots_cache)
        final_url, body, _ = _http_get_bounded(
            client,
            target_url,
            allowed_hosts=portal.allowed_hosts,
            max_bytes=MAX_LISTING_BYTES,
            extra_headers=extra_headers,
            request_deadline_monotonic=request_deadline_monotonic,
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
        elif portal.parser_kind == "nclat_live_home":
            items = parse_nclat_live_home_html(
                decoded, base_url=final_url, allowed_hosts=portal.allowed_hosts
            )
        elif portal.parser_kind == "cci_json":
            items = parse_cci_antitrust_json(
                decoded, origin=portal.origin, allowed_hosts=portal.allowed_hosts
            )
        elif portal.parser_kind == "cci_combination_json":
            items = parse_cci_combination_json(
                decoded, origin=portal.origin, allowed_hosts=portal.allowed_hosts
            )
        elif portal.parser_kind == "trai_drupal":
            items = parse_trai_listing_html(
                decoded, base_url=final_url, allowed_hosts=portal.allowed_hosts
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
        canonical_ref=f"{portal.listing_url}#{page_tag}",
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
    max_pages: int,
    force_refresh: bool,
    allow_ocr: bool,
    embedder: EmbeddingProvider,
    robots_cache: dict[str, RobotFileParser | None],
    deadline_monotonic: float | None = None,
) -> JudgmentCrawlerSyncSourceResult:
    effective_max_pages = max_pages if _portal_supports_multi_page(portal.parser_kind) else 1
    discovered = 0
    pages_fetched = 0
    ingested = 0
    skipped = 0
    deferred_ocr = 0
    failed = 0
    chunks_created = 0
    all_from_cache = True
    budget_capped = False
    time_budget_reached = False
    refused_detail: str | None = None
    first_page_error: str | None = None

    for page_num in range(1, effective_max_pages + 1):
        if ingested >= max_per_source:
            break
        if deadline_monotonic is not None and time.monotonic() >= deadline_monotonic:
            time_budget_reached = True
            break

        try:
            items, page_cached = _fetch_listing_page(
                session,
                client,
                portal,
                page=page_num,
                force_refresh=force_refresh,
                robots_cache=robots_cache,
                request_deadline_monotonic=deadline_monotonic,
            )
        except JudgmentCrawlerRefused as exc:
            if page_num == 1:
                return JudgmentCrawlerSyncSourceResult(
                    source_key=portal.source_key,
                    display_name=portal.display_name,
                    status="refused_captcha_or_robots",
                    detail=f"Portal refused automated access ({exc.reason_code}); not bypassed.",
                )
            refused_detail = f"Page {page_num} refused ({exc.reason_code}); stopped."
            break
        except JudgmentCrawlerFetchError as exc:
            if page_num == 1:
                first_page_error = f"Listing fetch failed ({exc.reason_code})."
            break

        pages_fetched += 1
        if not page_cached:
            all_from_cache = False
        if not items:
            break
        discovered += len(items)

        pdf_download_cap = (
            MAX_BATCH_PDF_DOWNLOAD_SECONDS if allow_ocr else MAX_INTERACTIVE_PDF_DOWNLOAD_SECONDS
        )
        for item in items:
            if ingested >= max_per_source:
                break
            now_mono = time.monotonic()
            if deadline_monotonic is not None and now_mono >= deadline_monotonic:
                time_budget_reached = True
                break
            pdf_deadline = now_mono + pdf_download_cap
            if deadline_monotonic is not None:
                pdf_deadline = min(pdf_deadline, deadline_monotonic)

            pdf_url = item.pdf_url
            pdf_bytes: bytes | None = None
            final_pdf_url: str | None = None

            if portal.parser_kind == "nclat_live_home":
                if not item.detail_url:
                    failed += 1
                    continue
                canonical_key = _canonical_key_for_crawler(portal.source_key, item.detail_url)
                if _already_ingested(session, canonical_key=canonical_key):
                    skipped += 1
                    continue
                try:
                    final_pdf_url, pdf_bytes = _fetch_nclat_live_pdf_bytes(
                        client,
                        portal,
                        item.detail_url,
                        robots_cache,
                        request_deadline_monotonic=pdf_deadline,
                    )
                except JudgmentCrawlerRefused as exc:
                    refused_detail = f"NCLAT PDF refused ({exc.reason_code}); stopped."
                    break
                except JudgmentCrawlerFetchError:
                    failed += 1
                    continue
            else:
                if not pdf_url and item.detail_url:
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
                            request_deadline_monotonic=pdf_deadline,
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
                        request_deadline_monotonic=pdf_deadline,
                    )
                except JudgmentCrawlerRefused as exc:
                    refused_detail = f"PDF fetch refused ({exc.reason_code}); stopped."
                    break
                except JudgmentCrawlerFetchError:
                    failed += 1
                    continue

            assert pdf_bytes is not None and final_pdf_url is not None
            if not pdf_bytes.lstrip().startswith(b"%PDF-"):
                failed += 1
                continue

            pdf_sha256 = hashlib.sha256(pdf_bytes).hexdigest()
            if _already_ingested(session, canonical_key=canonical_key, content_hash=pdf_sha256):
                skipped += 1
                continue

            tmp_path: Path | None = None
            try:
                fd, tmp_name = tempfile.mkstemp(
                    prefix=f"caseops_{portal.source_key}_", suffix=".pdf"
                )
                tmp_path = Path(tmp_name)
                with os.fdopen(fd, "wb") as handle:
                    handle.write(pdf_bytes)
                year_hint = (
                    item.decision_date.year if item.decision_date else datetime.now(UTC).year
                )
                parsed = parse_judgment_pdf(
                    tmp_path,
                    court=portal.source_key,
                    forum_level=portal.forum_level,
                    year=year_hint,
                    source_reference=final_pdf_url,
                    court_display=portal.court_name,
                    archive=False,
                    allow_ocr=allow_ocr,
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
                if not allow_ocr:
                    deferred_ocr += 1
                else:
                    failed += 1
                continue

            curated_title = item.title.strip() if len(item.title.strip()) >= 8 else parsed.title
            resolved_court, resolved_forum = _resolve_court_and_forum(
                portal,
                title=curated_title,
                remarks=item.remarks,
                text_prefix=parsed.document_text,
            )
            final_parsed = ParsedJudgment(
                title=curated_title[:255],
                court_name=resolved_court,
                forum_level=resolved_forum,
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

            try:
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
                    document.sections_cited_json = json.dumps(
                        list(item.sections), ensure_ascii=False
                    )
                if item.case_reference:
                    document.case_number = item.case_reference[:255]
                outcome = infer_outcome_label(
                    final_parsed.document_text, source_key=portal.source_key
                )
                if outcome:
                    document.outcome_label = outcome
                document.source_metadata_json = {
                    "crawler_source_key": portal.source_key,
                    "source_domain": portal.source_domain,
                    "detail_url": item.detail_url,
                    "remarks": item.remarks,
                    "listing_from_cache": page_cached,
                    "listing_page": page_num,
                }
                session.commit()
            except Exception as exc:
                session.rollback()
                logger.warning("Crawler metadata commit failed for %s: %s", portal.source_key, exc)
                failed += 1
                continue

            ingested += 1
            chunks_created += len(chunk_rows)

        if budget_capped or time_budget_reached or refused_detail is not None:
            break

    status: Literal[
        "synced",
        "no_new_documents",
        "refused_captcha_or_robots",
        "budget_capped",
        "time_budget_reached",
        "error",
    ]
    if first_page_error is not None:
        status = "error"
        detail = first_page_error
    elif budget_capped:
        status = "budget_capped"
        detail = "Stopped because the embedding spend cap was reached."
    elif refused_detail is not None and ingested == 0:
        status = "refused_captcha_or_robots"
        detail = refused_detail
    elif ingested > 0:
        status = "synced"
        suffix = f" ({deferred_ocr} scanned PDF(s) queued for nightly OCR)" if deferred_ocr else ""
        detail = f"Ingested {ingested} new document(s) ({chunks_created} chunks).{suffix}"
    elif time_budget_reached:
        status = "time_budget_reached"
        detail = "Request time budget reached; remaining portals run on the nightly scheduled job."
    elif deferred_ocr > 0:
        status = "no_new_documents"
        detail = (
            f"{deferred_ocr} scanned PDF(s) deferred to nightly OCR job "
            f"(fast sync skips multi-page OCR)."
        )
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
        pages_fetched=pages_fetched,
        ingested_count=ingested,
        skipped_existing_count=skipped,
        deferred_ocr_count=deferred_ocr,
        failed_count=failed,
        chunks_created=chunks_created,
        served_listing_from_cache=(pages_fetched > 0 and all_from_cache),
        detail=detail,
    )


def sync_official_judgment_portals(
    session: Session,
    *,
    payload: JudgmentCrawlerSyncRequest,
    http_client: httpx.Client | None = None,
    embedding_provider: EmbeddingProvider | None = None,
    max_wall_seconds: float | None = None,
    requested_by_membership_id: str | None = None,
) -> JudgmentCrawlerSyncResponse:
    """Crawl selected (or all 25) official portals and persist new judgments into the corpus."""
    started_at = datetime.now(UTC)
    deadline_monotonic = (
        time.monotonic() + max_wall_seconds if max_wall_seconds is not None else None
    )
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
        total_portals = len(selected)
        for idx, portal in enumerate(selected):
            now_mono = time.monotonic()
            if deadline_monotonic is not None and now_mono >= deadline_monotonic:
                results.append(
                    JudgmentCrawlerSyncSourceResult(
                        source_key=portal.source_key,
                        display_name=portal.display_name,
                        status="time_budget_reached",
                        detail="Skipped due to interactive request budget; runs nightly.",
                    )
                )
                continue
            portal_deadline = deadline_monotonic
            if deadline_monotonic is not None and total_portals > 1:
                remaining_total = max(0.0, deadline_monotonic - now_mono)
                remaining_portals = total_portals - idx
                fair_share = remaining_total / remaining_portals
                if max_wall_seconds is not None and max_wall_seconds <= 60.0:
                    portal_budget = min(
                        remaining_total, max(min(remaining_total, 5.0), fair_share * 1.5)
                    )
                else:
                    portal_budget = min(
                        remaining_total, max(min(remaining_total, 15.0), fair_share * 2.0)
                    )
                portal_deadline = min(deadline_monotonic, now_mono + portal_budget)
            res = _sync_single_portal(
                session,
                client,
                portal,
                max_per_source=payload.max_per_source,
                max_pages=payload.max_pages,
                force_refresh=payload.force_refresh,
                allow_ocr=payload.allow_ocr,
                embedder=embedder,
                robots_cache=robots_cache,
                deadline_monotonic=portal_deadline,
            )
            results.append(res)
            logger.info(
                "crawler_portal_done source=%s status=%s discovered=%d "
                "ingested=%d skipped=%d deferred_ocr=%d failed=%d",
                res.source_key,
                res.status,
                res.discovered_count,
                res.ingested_count,
                res.skipped_existing_count,
                res.deferred_ocr_count,
                res.failed_count,
            )
    finally:
        if owns_client:
            client.close()

    completed_at = datetime.now(UTC)
    total_ingested = sum(r.ingested_count for r in results)
    total_chunks = sum(r.chunks_created for r in results)
    if total_ingested > 0:
        try:
            session.rollback()
            run_row = AuthorityIngestionRun(
                requested_by_membership_id=requested_by_membership_id,
                source=(
                    selected[0].corpus_source_code
                    if len(selected) == 1
                    else "crawler-official-portals"
                ),
                adapter_name=PROVIDER_KEY,
                status=AuthorityIngestionStatus.COMPLETED,
                summary=(
                    f"Crawled {len(selected)} portal(s); ingested {total_ingested} document(s) "
                    f"({total_chunks} chunks)."
                ),
                imported_document_count=total_ingested,
                started_at=started_at,
                completed_at=completed_at,
            )
            session.add(run_row)
            session.commit()
        except Exception as exc:
            session.rollback()
            logger.warning("Failed to record AuthorityIngestionRun for crawler sync: %s", exc)
        _invalidate_corpus_metrics_cache()

    return JudgmentCrawlerSyncResponse(
        started_at=started_at,
        completed_at=completed_at,
        sources_requested=[p.source_key for p in selected],
        total_discovered=sum(r.discovered_count for r in results),
        total_ingested=total_ingested,
        total_skipped_existing=sum(r.skipped_existing_count for r in results),
        total_deferred_ocr=sum(r.deferred_ocr_count for r in results),
        total_failed=sum(r.failed_count for r in results),
        total_chunks_created=total_chunks,
        results=results,
    )
