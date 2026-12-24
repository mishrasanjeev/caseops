"""Track 3: Human-solved assisted official capture for CAPTCHA-gated portals.

Zero CAPTCHA / OTP / anti-bot bypass:
- CaseOps NEVER fetches, submits, or automates CAPTCHA-gated official portals
  (`services.ecourts.gov.in`, `hcservices.ecourts.gov.in`, `iprsearch.ipindia.gov.in`,
  `search.ipindia.gov.in/DesignApplicationStatus/`).
- Instead, the lawyer solves the official portal's CAPTCHA in their own browser,
  then either saves the result page ("Save as HTML" / "Print to PDF") or copies
  the visible status text and submits it here.
- This module validates and ClamAV-scans uploaded files, computes SHA-256 lineage,
  deterministically parses official labelled fields (with strict bounds & zero
  HTML injection), matches ONLY ACL-visible Matters or IP Dockets, and on explicit
  lawyer confirmation applies updates through CaseOps's canonical Matter, Tracking,
  Next-Hearing (`next_hearing_manual_lock`-safe), and IP Lifecycle (`M2`-owned)
  writers with full AuditEvent provenance.
"""

from __future__ import annotations

import contextlib
import os
import re
import tempfile
import unicodedata
from dataclasses import dataclass, field
from datetime import UTC, date, datetime
from hashlib import sha256
from html.parser import HTMLParser
from pathlib import PurePath
from typing import Any, Literal

from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from caseops_api.db.models import (
    IpDocketRecord,
    IpIdentifier,
    Matter,
    MatterNextHearingSource,
    TrackedCase,
    TrackedCaseBookmark,
    TrackedCaseUpdate,
)
from caseops_api.schemas.case_tracking import (
    AssistedCaptureApplyRequest,
    AssistedCaptureApplyResponse,
    AssistedCaptureIpDocketCandidate,
    AssistedCaptureMatterCandidate,
    AssistedCaptureOrderRecord,
    AssistedCaptureParseResponse,
    AssistedCapturePortalKind,
    AssistedCapturePortalRecord,
    AssistedCapturePortalsResponse,
    AssistedCaptureReviewItem,
)
from caseops_api.schemas.ip_lifecycle import IpDocketEventCreateRequest
from caseops_api.services.audit import record_from_context
from caseops_api.services.capabilities import membership_has_capability
from caseops_api.services.case_tracking import normalize_case_number, normalize_cnr
from caseops_api.services.document_storage import sanitize_filename
from caseops_api.services.ip_domain_policy import TRADEMARK_RECORD_TYPES
from caseops_api.services.ip_identifier_rules import normalize_ip_identifier
from caseops_api.services.ip_lifecycle import append_ip_docket_event
from caseops_api.services.next_hearing import apply_next_hearing_update
from caseops_api.services.record_access_policy import (
    visible_ip_dockets_filter,
    visible_matters_filter,
)
from caseops_api.services.session_context import SessionContext
from caseops_api.services.virus_scan import reject_if_infected

PARSER_VERSION = "assisted-official-capture-v1"
ASSISTED_PROVIDER_KEY = "assisted_official_capture"
MAX_UPLOAD_BYTES = 5 * 1024 * 1024
MAX_PASTED_TEXT_BYTES = 512 * 1024
MAX_VALUE_CHARS = 500
MAX_CELLS = 20_000
MAX_LINES = 20_000
MAX_ORDERS = 50

ECOURTS_ATTRIBUTION = "eCourts Services, e-Committee Supreme Court of India / NIC (ecourts.gov.in)"
IPINDIA_ATTRIBUTION = (
    "Office of the Controller General of Patents, Designs and Trade Marks, "
    "Government of India (ipindia.gov.in)"
)

_HTML_EXTENSIONS = {".html", ".htm"}
_HTML_CONTENT_TYPES = {"text/html", "application/xhtml+xml", "application/octet-stream"}
_PDF_CONTENT_TYPES = {"application/pdf", "application/octet-stream"}
_HTML_MARKERS = (b"<html", b"<body", b"<table", b"<!doctype html", b"<div")
_SKIPPED_TAGS = {
    "script",
    "style",
    "noscript",
    "template",
    "iframe",
    "frame",
    "frameset",
    "object",
    "embed",
    "svg",
    "math",
    "textarea",
    "select",
    "option",
    "button",
    "head",
    "title",
    "canvas",
    "audio",
    "video",
}
_VOID_TAGS = {
    "area",
    "base",
    "br",
    "col",
    "embed",
    "hr",
    "img",
    "input",
    "link",
    "meta",
    "param",
    "source",
    "track",
    "wbr",
}
_HIDDEN_STYLE = re.compile(r"display ?: ?none|visibility ?: ?hidden", re.IGNORECASE)
_VERIFICATION_WORDS = re.compile(
    r"\b(invalid captcha|enter captcha|enter the captcha|verify captcha|one time password|"
    r"enter otp|security code mismatch)\b",
    re.IGNORECASE,
)

# Canonical fixed server-owned portal registry (URLs are never client-supplied).
ASSISTED_CAPTURE_PORTALS: dict[AssistedCapturePortalKind, AssistedCapturePortalRecord] = {
    "ecourts_district_portal": AssistedCapturePortalRecord(
        portal_kind="ecourts_district_portal",
        display_name="eCourts District & Taluka Courts (services.ecourts.gov.in)",
        domain_scope="ecourts",
        official_url="https://services.ecourts.gov.in/ecourtindia_v6/",
        requires_captcha=True,
        instructions=[
            "Open services.ecourts.gov.in in your browser and search by CNR or Case Number.",
            "Solve the official eCourts CAPTCHA yourself (CaseOps never automates CAPTCHAs).",
            "Save the Case Status page as HTML/PDF or copy the visible status text.",
            "Upload the saved file or paste the copied text to parse and apply to your Matter.",
        ],
        supported_inputs=["html", "pdf", "text"],
    ),
    "ecourts_high_court_portal": AssistedCapturePortalRecord(
        portal_kind="ecourts_high_court_portal",
        display_name="eCourts High Court Services (hcservices.ecourts.gov.in)",
        domain_scope="ecourts",
        official_url="https://hcservices.ecourts.gov.in/hcservices/main.php",
        requires_captcha=True,
        instructions=[
            "Open hcservices.ecourts.gov.in, choose your High Court & Bench, and search your case.",
            "Solve the official CAPTCHA yourself (CaseOps never bypasses CAPTCHAs).",
            "Save the Case Status page as HTML/PDF or copy the visible status block.",
            "Upload or paste below to extract CNR, judge, stage, next hearing date, and orders.",
        ],
        supported_inputs=["html", "pdf", "text"],
    ),
    "ipindia_patent_status": AssistedCapturePortalRecord(
        portal_kind="ipindia_patent_status",
        display_name="IP India Patent e-Register / Application Status (iprsearch.ipindia.gov.in)",
        domain_scope="ipindia",
        official_url="https://iprsearch.ipindia.gov.in/PublicSearch/",
        requires_captcha=True,
        instructions=[
            "Open IP India Patent Public Search / Application Status in your browser.",
            "Solve the official IP India CAPTCHA yourself (CaseOps never bypasses CAPTCHAs).",
            "Save the Patent Application Status page as HTML/PDF or copy the status table.",
            "Upload or paste below to extract status & FER/hearing dates for your IP Docket.",
        ],
        supported_inputs=["html", "pdf", "text"],
    ),
    "ipindia_design_status": AssistedCapturePortalRecord(
        portal_kind="ipindia_design_status",
        display_name="IP India Design Application Status (search.ipindia.gov.in)",
        domain_scope="ipindia",
        official_url="https://search.ipindia.gov.in/DesignApplicationStatus/",
        requires_captcha=True,
        instructions=[
            "Open IP India Design Application Status in your browser and enter the design number.",
            "Solve the official IP India CAPTCHA yourself (CaseOps never bypasses CAPTCHAs).",
            "Save the Design Status page as HTML/PDF or copy the status table.",
            "Upload or paste below to extract design number, class, and status for your IP Docket.",
        ],
        supported_inputs=["html", "pdf", "text"],
    ),
}

_MONTHS: dict[str, int] = {
    "jan": 1,
    "january": 1,
    "feb": 2,
    "february": 2,
    "mar": 3,
    "march": 3,
    "apr": 4,
    "april": 4,
    "may": 5,
    "jun": 6,
    "june": 6,
    "jul": 7,
    "july": 7,
    "aug": 8,
    "august": 8,
    "sep": 9,
    "sept": 9,
    "september": 9,
    "oct": 10,
    "october": 10,
    "nov": 11,
    "november": 11,
    "dec": 12,
    "december": 12,
}

# Bounded linear regexes (zero nested quantifiers, safe against ReDoS).
_CNR_RE = re.compile(r"\b([A-Z]{4}[0-9]{12})\b")
_CNR_HYPHEN_RE = re.compile(r"\b([A-Z]{4})[-\s]?([0-9]{6})[-\s]?([0-9]{4})[-\s]?([0-9]{2})\b")
_DMY_NUMERIC_RE = re.compile(r"\b(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})\b")
_ISO_DATE_RE = re.compile(r"\b(\d{4})-(\d{2})-(\d{2})\b")
_DMY_WORD_RE = re.compile(
    r"\b(\d{1,2})(?:st|nd|rd|th)?[ ,-]{1,3}([A-Za-z]{3,9})[ ,-]{1,3}(\d{4})\b",
    re.IGNORECASE,
)
_ORDER_LINE_RE = re.compile(
    r"^(?:Order (?:(?:No\.?|#) )?)?(?P<num>\d{1,4})?(?: ?[:|,-] ?| )?"
    r"(?P<dt>\d{1,2}[-/.]\d{1,2}[-/.]\d{4}|\d{4}-\d{2}-\d{2}|"
    r"\d{1,2}(?:st|nd|rd|th)? [A-Za-z]{3,9} \d{4})"
    r"(?: ?[:|,-] ?| )(?P<summary>.{3,300})$",
    re.IGNORECASE,
)

_ECOURTS_LABELS: dict[str, str] = {
    "cnr number": "cnr_number",
    "cnr no": "cnr_number",
    "cnr": "cnr_number",
    "case number": "case_number",
    "case no": "case_number",
    "registration number": "registration_number",
    "registration no": "registration_number",
    "filing number": "filing_number",
    "filing no": "filing_number",
    "case type": "case_type",
    "filing date": "filing_date",
    "date of filing": "filing_date",
    "registration date": "registration_date",
    "first hearing date": "first_hearing_date",
    "next hearing date": "next_hearing_on",
    "next date": "next_hearing_on",
    "next date of hearing": "next_hearing_on",
    "decision date": "decision_date",
    "case status": "case_status",
    "status": "case_status",
    "nature of disposal": "case_status",
    "case stage": "case_stage",
    "stage of case": "case_stage",
    "purpose": "case_stage",
    "court number and judge": "court_number_and_judge",
    "court no and judge": "court_number_and_judge",
    "court name": "court_name",
    "court": "court_name",
    "judge": "judge_name",
    "coram": "judge_name",
    "bench": "judge_name",
    "petitioner": "petitioner",
    "petitioner and advocate": "petitioner",
    "appellant": "petitioner",
    "complainant": "petitioner",
    "plaintiff": "petitioner",
    "respondent": "respondent",
    "respondent and advocate": "respondent",
    "defendant": "respondent",
    "accused": "respondent",
    "under act s": "acts_and_sections",
    "under act": "acts_and_sections",
    "acts": "acts_and_sections",
    "under section s": "sections",
    "under section": "sections",
}

_IPINDIA_LABELS: dict[str, str] = {
    "application number": "application_number",
    "application no": "application_number",
    "patent number": "patent_number",
    "patent no": "patent_number",
    "design number": "design_number",
    "design no": "design_number",
    "title of invention": "ip_title",
    "invention title": "ip_title",
    "article name": "ip_title",
    "name of article": "ip_title",
    "title": "ip_title",
    "applicant name": "applicant_name",
    "name of applicant": "applicant_name",
    "proprietor name": "applicant_name",
    "inventor name": "inventor_name",
    "application status": "ip_status",
    "status": "ip_status",
    "date of filing": "filing_date",
    "filing date": "filing_date",
    "date of application": "filing_date",
    "publication date": "publication_date",
    "date of publication": "publication_date",
    "date of grant": "grant_date",
    "grant date": "grant_date",
    "fer issue date": "fer_date",
    "first examination report date": "fer_date",
    "hearing date": "hearing_date",
    "renewal due date": "renewal_due_date",
    "ipc classification": "classification",
    "class": "classification",
    "locarno class": "classification",
    "appropriate office": "appropriate_office",
    "jurisdiction": "appropriate_office",
}

_IGNORED_CONTACT_LABELS = {
    "address",
    "applicant address",
    "address for service",
    "email",
    "e mail",
    "mobile",
    "phone",
    "telephone",
}


def list_assisted_capture_portals() -> AssistedCapturePortalsResponse:
    return AssistedCapturePortalsResponse(portals=list(ASSISTED_CAPTURE_PORTALS.values()))


def _clean_text(value: str, *, max_len: int = MAX_VALUE_CHARS) -> str:
    text = unicodedata.normalize("NFKC", value or "")
    text = "".join(
        " " if unicodedata.category(ch) in {"Cc", "Cf", "Zl", "Zp"} else ch for ch in text
    )
    return " ".join(text.split())[:max_len]


def _label_key(value: str) -> str:
    cleaned = _clean_text(value, max_len=120).casefold().rstrip(":").strip()
    return " ".join(re.sub(r"[^0-9a-z]+", " ", cleaned).split())


def _parse_indian_date(raw: str | None) -> date | None:
    if not raw:
        return None
    text = _clean_text(raw, max_len=100)
    m_iso = _ISO_DATE_RE.search(text)
    if m_iso:
        try:
            return date(int(m_iso.group(1)), int(m_iso.group(2)), int(m_iso.group(3)))
        except ValueError:
            return None
    m_dmy = _DMY_NUMERIC_RE.search(text)
    if m_dmy:
        try:
            return date(int(m_dmy.group(3)), int(m_dmy.group(2)), int(m_dmy.group(1)))
        except ValueError:
            return None
    m_word = _DMY_WORD_RE.search(text)
    if m_word:
        month = _MONTHS.get(m_word.group(2).casefold())
        if month:
            try:
                return date(int(m_word.group(3)), month, int(m_word.group(1)))
            except ValueError:
                return None
    return None


class _SafeVisibleHtmlExtractor(HTMLParser):
    """Extract table rows and visible lines from untrusted HTML without scripts/styles."""

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self._stack: list[tuple[str, bool]] = []
        self.rows: list[list[str]] = []
        self.lines: list[str] = []
        self._row: list[str] | None = None
        self._cell: list[str] | None = None
        self._line: list[str] = []
        self.cells = 0
        self.truncated = False

    @property
    def _skipping(self) -> bool:
        return any(skip for _, skip in self._stack)

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        values = {name.casefold(): value or "" for name, value in attrs}
        hidden = (
            tag in _SKIPPED_TAGS
            or "hidden" in values
            or values.get("aria-hidden", "").casefold() == "true"
            or bool(_HIDDEN_STYLE.search(" ".join(values.get("style", "")[:500].split())))
            or tag == "input"
        )
        if tag in _VOID_TAGS:
            if tag == "br":
                self._flush_line()
            return
        self._stack.append((tag, hidden))
        if self._skipping:
            return
        if tag == "tr":
            self._close_row()
            self._row = []
        elif tag in {"td", "th"}:
            self._close_cell()
            if self._row is None:
                self._row = []
            self._cell = []
        elif tag in {"p", "div", "li", "dt", "dd", "h1", "h2", "h3", "h4", "h5", "h6", "table"}:
            self._flush_line()

    def handle_startendtag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag == "br":
            self._flush_line()

    def handle_endtag(self, tag: str) -> None:
        if not any(open_tag == tag for open_tag, _ in self._stack):
            return
        was_skipping = self._skipping
        while self._stack:
            open_tag, _ = self._stack.pop()
            if open_tag == tag:
                break
        if was_skipping and self._skipping:
            return
        if tag in {"td", "th"}:
            self._close_cell()
        elif tag == "tr":
            self._close_row()
        elif tag == "table":
            self._close_row()
            self._flush_line()
        elif tag in {"p", "div", "li", "dt", "dd", "h1", "h2", "h3", "h4", "h5", "h6"}:
            self._flush_line()

    def handle_data(self, data: str) -> None:
        if self._skipping or self.truncated:
            return
        if self._cell is not None:
            self._cell.append(data)
        else:
            self._line.append(data)

    def _close_cell(self) -> None:
        if self._cell is not None and self._row is not None:
            self.cells += 1
            if self.cells > MAX_CELLS:
                self.truncated = True
            else:
                self._row.append(_clean_text("".join(self._cell)))
        self._cell = None

    def _close_row(self) -> None:
        self._close_cell()
        if self._row:
            self.rows.append(self._row)
        self._row = None

    def _flush_line(self) -> None:
        text = _clean_text("".join(self._line))
        if text:
            if len(self.lines) >= MAX_LINES:
                self.truncated = True
            else:
                self.lines.append(text)
        self._line = []

    def finish(self) -> None:
        self.close()
        self._close_row()
        self._flush_line()


@dataclass
class ParsedAssistedCapture:
    status: Literal["parsed", "needs_review", "unreadable"]
    fields: dict[str, Any] = field(default_factory=dict)
    orders: list[AssistedCaptureOrderRecord] = field(default_factory=list)
    review_items: list[AssistedCaptureReviewItem] = field(default_factory=list)


def _extract_pairs_from_rows_and_lines(
    rows: list[list[str]],
    lines: list[str],
    *,
    label_map: dict[str, str],
) -> dict[str, list[str]]:
    collected: dict[str, list[str]] = {}

    def _record(key: str, val: str) -> None:
        cleaned = _clean_text(val)
        if not cleaned or cleaned in {"-", "--", "NA", "N/A", "Not Available", "Nil"}:
            return
        existing = collected.setdefault(key, [])
        if cleaned not in existing:
            existing.append(cleaned)

    for row in rows:
        idx = 0
        while idx < len(row):
            cell = row[idx]
            lk = _label_key(cell)
            if lk in _IGNORED_CONTACT_LABELS:
                idx += 2
                continue
            target = label_map.get(lk)
            if target and idx + 1 < len(row):
                _record(target, row[idx + 1])
                idx += 2
                continue
            if ":" in cell:
                left, right = cell.split(":", 1)
                lk_left = _label_key(left)
                if lk_left not in _IGNORED_CONTACT_LABELS and lk_left in label_map:
                    _record(label_map[lk_left], right)
            idx += 1

    all_lines = list(lines)
    for row in rows:
        if len(row) == 1 and row[0]:
            all_lines.append(row[0])

    i = 0
    while i < len(all_lines):
        line = all_lines[i]
        matched_inline = False
        for sep in (":", "\t", " - "):
            if sep in line:
                left, right = line.split(sep, 1)
                lk = _label_key(left)
                if lk in _IGNORED_CONTACT_LABELS:
                    matched_inline = True
                    break
                if lk in label_map and right.strip():
                    _record(label_map[lk], right)
                    matched_inline = True
                    break
        if not matched_inline:
            lk_full = _label_key(line)
            if lk_full in label_map and i + 1 < len(all_lines):
                nxt = all_lines[i + 1]
                nxt_lk = _label_key(nxt)
                if nxt_lk not in label_map and nxt_lk not in _IGNORED_CONTACT_LABELS:
                    _record(label_map[lk_full], nxt)
                    i += 2
                    continue
        i += 1

    return collected


def _split_court_number_and_judge(raw: str) -> tuple[str | None, str | None]:
    cleaned = _clean_text(raw, max_len=300)
    if not cleaned:
        return None, None
    # eCourts format: "12-Additional District Judge" or "Court No. 5 - Hon'ble Justice X"
    parts = re.split(r"\s*[-–—]\s*", cleaned, maxsplit=1)
    if len(parts) == 2 and parts[0].strip() and parts[1].strip():
        return parts[0].strip()[:120], parts[1].strip()[:255]
    return None, cleaned[:255]


def _extract_orders(rows: list[list[str]], lines: list[str]) -> list[AssistedCaptureOrderRecord]:
    orders: list[AssistedCaptureOrderRecord] = []
    seen: set[tuple[str | None, str]] = set()

    for row in rows:
        if len(row) >= 2:
            order_date = None
            order_num = None
            summary_parts: list[str] = []
            for cell in row:
                if order_date is None:
                    dt = _parse_indian_date(cell)
                    if dt is not None and len(cell) <= 32:
                        order_date = dt
                        continue
                if order_num is None and cell.isdigit() and len(cell) <= 4:
                    order_num = cell
                    continue
                if cell and _label_key(cell) not in {"order number", "order date", "order details"}:
                    summary_parts.append(cell)
            if order_date is not None and summary_parts:
                summary = " — ".join(summary_parts)[:300]
                if any(
                    kw in summary.lower()
                    for kw in ("order", "judgment", "view", "interim", "adjourn", "dispos", "bail")
                ):
                    key = (order_date.isoformat(), summary.lower()[:80])
                    if key not in seen:
                        seen.add(key)
                        orders.append(
                            AssistedCaptureOrderRecord(
                                order_number=order_num,
                                order_date=order_date,
                                summary=summary,
                            )
                        )
        if len(orders) >= MAX_ORDERS:
            return orders

    for line in lines:
        if len(orders) >= MAX_ORDERS:
            break
        norm_line = " ".join(line[:350].split())
        m = _ORDER_LINE_RE.match(norm_line)
        if not m:
            continue
        dt = _parse_indian_date(m.group("dt"))
        summary = _clean_text(m.group("summary"), max_len=300)
        if dt is None or not summary:
            continue
        if any(
            kw in summary.lower() or kw in line.lower()
            for kw in ("order", "judgment", "interim", "adjourn", "dispos", "hearing")
        ):
            key = (dt.isoformat(), summary.lower()[:80])
            if key not in seen:
                seen.add(key)
                orders.append(
                    AssistedCaptureOrderRecord(
                        order_number=m.group("num"),
                        order_date=dt,
                        summary=summary,
                    )
                )
    return orders


def parse_assisted_capture_content(
    *,
    portal_kind: AssistedCapturePortalKind,
    input_kind: Literal["html", "pdf", "text"],
    text_or_html: str,
) -> ParsedAssistedCapture:
    """Deterministically parse official eCourts or IP India Patent/Design status text/HTML."""
    rows: list[list[str]] = []
    lines: list[str] = []
    if input_kind == "html":
        extractor = _SafeVisibleHtmlExtractor()
        extractor.feed(text_or_html)
        extractor.finish()
        rows = extractor.rows
        lines = extractor.lines
    else:
        for raw_line in text_or_html.splitlines()[:MAX_LINES]:
            cleaned = _clean_text(raw_line)
            if cleaned:
                lines.append(cleaned)

    full_text = "\n".join(lines + [" ".join(r) for r in rows])
    review_items: list[AssistedCaptureReviewItem] = []

    if not full_text.strip():
        return ParsedAssistedCapture(
            status="unreadable",
            review_items=[AssistedCaptureReviewItem(field="page", reason="empty_content")],
        )

    portal = ASSISTED_CAPTURE_PORTALS[portal_kind]
    label_map = _ECOURTS_LABELS if portal.domain_scope == "ecourts" else _IPINDIA_LABELS
    collected = _extract_pairs_from_rows_and_lines(rows, lines, label_map=label_map)

    if _VERIFICATION_WORDS.search(full_text[:20_000]) and not collected:
        return ParsedAssistedCapture(
            status="unreadable",
            review_items=[
                AssistedCaptureReviewItem(
                    field="page",
                    reason="verification_page_not_result",
                )
            ],
        )

    fields: dict[str, Any] = {}
    orders: list[AssistedCaptureOrderRecord] = []

    if portal.domain_scope == "ecourts":
        raw_cnr = (collected.get("cnr_number") or [None])[0]
        if raw_cnr:
            fields["cnr_number"] = normalize_cnr(raw_cnr) or raw_cnr[:32]
        else:
            upper_sample = full_text[:50_000].upper()
            m_cnr = _CNR_RE.search(upper_sample)
            if m_cnr:
                fields["cnr_number"] = m_cnr.group(1)
            else:
                m_h = _CNR_HYPHEN_RE.search(upper_sample)
                if m_h:
                    fields["cnr_number"] = "".join(m_h.groups())

        reg_no = (collected.get("registration_number") or [None])[0]
        case_no = (collected.get("case_number") or [None])[0]
        filing_no = (collected.get("filing_number") or [None])[0]
        case_type = (collected.get("case_type") or [None])[0]
        resolved_case_no = case_no or reg_no or filing_no
        if resolved_case_no:
            if case_type and case_type.lower() not in resolved_case_no.lower():
                resolved_case_no = f"{case_type} {resolved_case_no}"[:120]
            fields["case_number"] = resolved_case_no[:120]
        if filing_no:
            fields["filing_number"] = filing_no[:120]
        if reg_no:
            fields["registration_number"] = reg_no[:120]

        if collected.get("court_name"):
            fields["court_name"] = collected["court_name"][0][:255]
        if collected.get("court_number_and_judge"):
            cnum, jname = _split_court_number_and_judge(collected["court_number_and_judge"][0])
            if cnum:
                fields["court_number"] = cnum
            if jname:
                fields["judge_name"] = jname
        if collected.get("judge_name") and "judge_name" not in fields:
            fields["judge_name"] = collected["judge_name"][0][:255]
        if collected.get("case_status"):
            fields["case_status"] = collected["case_status"][0][:160]
        if collected.get("case_stage"):
            fields["case_stage"] = collected["case_stage"][0][:160]

        pet = (collected.get("petitioner") or [None])[0]
        resp = (collected.get("respondent") or [None])[0]
        if pet:
            fields["petitioner"] = pet[:240]
        if resp:
            fields["respondent"] = resp[:240]
        if pet and resp:
            fields["case_title"] = f"{pet[:220]} vs {resp[:220]}"[:500]
        elif pet:
            fields["case_title"] = pet[:500]

        acts = (collected.get("acts_and_sections") or [None])[0]
        secs = (collected.get("sections") or [None])[0]
        if acts and secs:
            fields["acts_and_sections"] = f"{acts} ({secs})"[:300]
        elif acts:
            fields["acts_and_sections"] = acts[:300]

        for date_field in (
            "filing_date",
            "registration_date",
            "first_hearing_date",
            "next_hearing_on",
            "decision_date",
        ):
            raw_dt = (collected.get(date_field) or [None])[0]
            if raw_dt:
                parsed_dt = _parse_indian_date(raw_dt)
                if parsed_dt is not None:
                    fields[date_field] = parsed_dt.isoformat()
                else:
                    review_items.append(
                        AssistedCaptureReviewItem(field=date_field, reason="unrecognised_date")
                    )

        orders = _extract_orders(rows, lines)

        if not fields.get("cnr_number") and not fields.get("case_number"):
            review_items.append(
                AssistedCaptureReviewItem(field="identifier", reason="missing_cnr_and_case_number")
            )
    else:
        # IP India Patent / Design status capture
        app_no = (
            (collected.get("application_number") or [None])[0]
            or (collected.get("design_number") or [None])[0]
            or (collected.get("patent_number") or [None])[0]
        )
        if app_no:
            fields["application_number"] = app_no[:64]
        if collected.get("patent_number"):
            fields["patent_number"] = collected["patent_number"][0][:64]
        if collected.get("design_number"):
            fields["design_number"] = collected["design_number"][0][:64]
        if collected.get("ip_title"):
            fields["ip_title"] = collected["ip_title"][0][:300]
        if collected.get("applicant_name"):
            fields["applicant_name"] = collected["applicant_name"][0][:255]
        if collected.get("inventor_name"):
            fields["inventor_name"] = collected["inventor_name"][0][:255]
        if collected.get("ip_status"):
            fields["ip_status"] = collected["ip_status"][0][:160]
        if collected.get("classification"):
            fields["classification"] = collected["classification"][0][:120]
        if collected.get("appropriate_office"):
            fields["appropriate_office"] = collected["appropriate_office"][0][:120]
        fields["asset_kind"] = "patent" if portal_kind == "ipindia_patent_status" else "design"

        for date_field in (
            "filing_date",
            "publication_date",
            "grant_date",
            "fer_date",
            "hearing_date",
            "renewal_due_date",
        ):
            raw_dt = (collected.get(date_field) or [None])[0]
            if raw_dt:
                parsed_dt = _parse_indian_date(raw_dt)
                if parsed_dt is not None:
                    fields[date_field] = parsed_dt.isoformat()
                else:
                    review_items.append(
                        AssistedCaptureReviewItem(field=date_field, reason="unrecognised_date")
                    )

        if not fields.get("application_number"):
            review_items.append(
                AssistedCaptureReviewItem(
                    field="application_number",
                    reason="missing_application_number",
                )
            )

    if not fields or (
        portal.domain_scope == "ipindia" and set(fields.keys()) == {"asset_kind"}
    ):
        status_val: Literal["parsed", "needs_review", "unreadable"] = "unreadable"
    elif review_items:
        status_val = "needs_review"
    else:
        status_val = "parsed"

    return ParsedAssistedCapture(
        status=status_val,
        fields=fields,
        orders=orders,
        review_items=review_items,
    )


def _scan_upload_bytes(data: bytes, *, filename: str) -> None:
    fd, temp_path = tempfile.mkstemp(prefix="caseops-assisted-capture-")
    try:
        with os.fdopen(fd, "wb") as handle:
            handle.write(data)
        reject_if_infected(temp_path, filename=filename)
    finally:
        with contextlib.suppress(OSError):
            os.unlink(temp_path)


def _detect_upload_kind(
    filename: str, content_type: str | None, data: bytes
) -> Literal["html", "pdf"]:
    ext = PurePath(filename.strip()).suffix.casefold()
    declared = (content_type or "").split(";", 1)[0].strip().casefold() or None
    if ext == ".pdf":
        if declared is not None and declared not in _PDF_CONTENT_TYPES:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Uploaded file MIME type does not match .pdf.",
            )
        if not data.startswith(b"%PDF-"):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Uploaded file is not a valid PDF.",
            )
        return "pdf"
    if ext in _HTML_EXTENSIONS:
        if declared is not None and declared not in _HTML_CONTENT_TYPES:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Uploaded file MIME type does not match .html.",
            )
        if b"\x00" in data:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Uploaded file is not valid HTML.",
            )
        head = data[:65536].lower()
        if not any(marker in head for marker in _HTML_MARKERS):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Uploaded file does not look like an HTML page.",
            )
        return "html"
    raise HTTPException(
        status_code=status.HTTP_400_BAD_REQUEST,
        detail="Upload a saved .html, .htm, or .pdf page, or paste the copied status text.",
    )


def _decode_bytes_safely(data: bytes) -> str:
    for enc in ("utf-8-sig", "cp1252"):
        try:
            return data.decode(enc)
        except UnicodeDecodeError:
            continue
    return data.decode("utf-8", errors="replace")


def _extract_pdf_bytes_safely(data: bytes) -> str:
    from caseops_api.services.causelist_official_fetchers import _extract_pdf_text_bytes

    return _extract_pdf_text_bytes(data)


def _find_visible_matter_candidates(
    session: Session,
    *,
    context: SessionContext,
    cnr_number: str | None,
    case_number: str | None,
) -> list[AssistedCaptureMatterCandidate]:
    norm_cnr = normalize_cnr(cnr_number)
    norm_case = normalize_case_number(case_number)
    if not norm_cnr and not norm_case:
        return []

    visible = list(
        session.scalars(
            select(Matter)
            .where(
                Matter.company_id == context.company.id,
                Matter.is_active.is_(True),
                visible_matters_filter(session, context=context),
            )
            .order_by(Matter.updated_at.desc())
            .limit(500)
        ).all()
    )
    matches: list[AssistedCaptureMatterCandidate] = []
    for matter in visible:
        m_cnr = normalize_cnr(matter.cnr_number)
        m_case = normalize_case_number(matter.case_number)
        reason: str | None = None
        if norm_cnr and m_cnr and norm_cnr == m_cnr:
            reason = "exact_cnr_match"
        elif norm_case and m_case and norm_case == m_case:
            reason = "exact_case_number_match"
        if reason:
            matches.append(
                AssistedCaptureMatterCandidate(
                    matter_id=matter.id,
                    matter_code=matter.matter_code,
                    title=matter.title,
                    cnr_number=matter.cnr_number,
                    case_number=matter.case_number,
                    court_name=matter.court_name,
                    match_reason=reason,
                )
            )
        if len(matches) >= 10:
            break
    return matches


def _find_visible_ip_docket_candidates(
    session: Session,
    *,
    context: SessionContext,
    identifiers: list[str],
) -> list[AssistedCaptureIpDocketCandidate]:
    if not membership_has_capability(session, context.membership, "ip:read"):
        return []
    normalized = [normalize_ip_identifier(v) for v in identifiers if v and v.strip()]
    normalized = [n for n in normalized if n]
    if not normalized:
        return []

    seen_dockets: set[str] = set()
    candidates: list[AssistedCaptureIpDocketCandidate] = []

    rows_ident = session.execute(
        select(IpIdentifier, IpDocketRecord)
        .join(
            IpDocketRecord,
            (IpDocketRecord.id == IpIdentifier.docket_id)
            & (IpDocketRecord.company_id == IpIdentifier.company_id),
        )
        .where(
            IpIdentifier.company_id == context.company.id,
            IpIdentifier.normalized_value.in_(normalized),
            IpIdentifier.effective_until.is_(None),
            IpDocketRecord.is_active.is_(True),
            IpDocketRecord.archived_by_matter_disposal.is_(False),
            visible_ip_dockets_filter(session, context=context),
        )
        .limit(10)
    ).all()
    for ident, docket in rows_ident:
        if docket.id in seen_dockets:
            continue
        seen_dockets.add(docket.id)
        candidates.append(
            AssistedCaptureIpDocketCandidate(
                docket_id=docket.id,
                title=docket.title,
                asset_family=docket.record_type,
                identifier_value=ident.raw_value,
                match_reason="exact_ip_identifier_match",
            )
        )

    raw_candidates = [v.strip() for v in identifiers if v and v.strip()]
    if raw_candidates:
        dockets_primary = list(
            session.scalars(
                select(IpDocketRecord)
                .where(
                    IpDocketRecord.company_id == context.company.id,
                    IpDocketRecord.primary_identifier.is_not(None),
                    IpDocketRecord.is_active.is_(True),
                    IpDocketRecord.archived_by_matter_disposal.is_(False),
                    visible_ip_dockets_filter(session, context=context),
                )
                .limit(200)
            ).all()
        )
        norm_set = set(normalized)
        for docket in dockets_primary:
            if docket.id in seen_dockets or not docket.primary_identifier:
                continue
            if normalize_ip_identifier(docket.primary_identifier) in norm_set:
                seen_dockets.add(docket.id)
                candidates.append(
                    AssistedCaptureIpDocketCandidate(
                        docket_id=docket.id,
                        title=docket.title,
                        asset_family=docket.record_type,
                        identifier_value=docket.primary_identifier,
                        match_reason="exact_primary_identifier_match",
                    )
                )

    return candidates[:10]


def parse_assisted_official_capture(
    session: Session,
    *,
    context: SessionContext,
    portal_kind: AssistedCapturePortalKind,
    file_bytes: bytes | None = None,
    filename: str | None = None,
    content_type: str | None = None,
    pasted_text: str | None = None,
) -> AssistedCaptureParseResponse:
    """Validate, scan, hash, and deterministically parse a human-captured official page."""
    portal = ASSISTED_CAPTURE_PORTALS[portal_kind]
    if file_bytes is not None and pasted_text and pasted_text.strip():
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Provide either a saved file upload or pasted status text, not both.",
        )

    safe_filename: str | None = None
    if file_bytes is not None:
        if len(file_bytes) == 0:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Uploaded file is empty.",
            )
        if len(file_bytes) > MAX_UPLOAD_BYTES:
            raise HTTPException(
                status_code=status.HTTP_413_CONTENT_TOO_LARGE,
                detail="Saved official page exceeds the 5 MB limit.",
            )
        safe_filename = sanitize_filename(filename or "official-page.html")
        input_kind = _detect_upload_kind(safe_filename, content_type, file_bytes)
        _scan_upload_bytes(file_bytes, filename=safe_filename)
        digest = sha256(file_bytes).hexdigest()
        byte_size = len(file_bytes)
        text_or_html = (
            _decode_bytes_safely(file_bytes)
            if input_kind == "html"
            else _extract_pdf_bytes_safely(file_bytes)
        )
    elif pasted_text is not None and pasted_text.strip():
        raw_bytes = pasted_text.encode("utf-8")
        if len(raw_bytes) > MAX_PASTED_TEXT_BYTES:
            raise HTTPException(
                status_code=status.HTTP_413_CONTENT_TOO_LARGE,
                detail="Pasted official status text exceeds the 512 KB limit.",
            )
        input_kind = "text"
        digest = sha256(raw_bytes).hexdigest()
        byte_size = len(raw_bytes)
        text_or_html = pasted_text
    else:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=(
                "Upload a saved .html/.pdf page or paste copied status text "
                "from the official portal."
            ),
        )

    parsed = parse_assisted_capture_content(
        portal_kind=portal_kind,
        input_kind=input_kind,
        text_or_html=text_or_html,
    )

    candidate_matters: list[AssistedCaptureMatterCandidate] = []
    candidate_dockets: list[AssistedCaptureIpDocketCandidate] = []
    if portal.domain_scope == "ecourts":
        candidate_matters = _find_visible_matter_candidates(
            session,
            context=context,
            cnr_number=str(parsed.fields.get("cnr_number") or "") or None,
            case_number=str(parsed.fields.get("case_number") or "") or None,
        )
    else:
        id_values = [
            str(parsed.fields.get(k) or "")
            for k in ("application_number", "patent_number", "design_number")
        ]
        candidate_dockets = _find_visible_ip_docket_candidates(
            session,
            context=context,
            identifiers=id_values,
        )

    record_from_context(
        session,
        context,
        action="case_tracking.assisted_capture_parsed",
        target_type="company",
        target_id=context.company.id,
        metadata={
            "portal_kind": portal_kind,
            "official_url": portal.official_url,
            "input_kind": input_kind,
            "byte_size": byte_size,
            "capture_sha256": digest,
            "parse_status": parsed.status,
            "extracted_field_keys": sorted(parsed.fields.keys()),
            "order_count": len(parsed.orders),
            "candidate_matter_count": len(candidate_matters),
            "candidate_ip_docket_count": len(candidate_dockets),
        },
    )
    session.commit()

    attribution = (
        ECOURTS_ATTRIBUTION if portal.domain_scope == "ecourts" else IPINDIA_ATTRIBUTION
    )
    return AssistedCaptureParseResponse(
        portal_kind=portal_kind,
        domain_scope=portal.domain_scope,
        official_url=portal.official_url,
        attribution=attribution,
        input_kind=input_kind,
        original_filename=safe_filename,
        byte_size=byte_size,
        capture_sha256=digest,
        parser_version=PARSER_VERSION,
        parse_status=parsed.status,
        extracted_fields=parsed.fields,
        orders=parsed.orders,
        review_items=parsed.review_items,
        candidate_matters=candidate_matters,
        candidate_ip_dockets=candidate_dockets,
        parsed_at=datetime.now(UTC),
    )


def apply_assisted_official_capture(
    session: Session,
    *,
    context: SessionContext,
    payload: AssistedCaptureApplyRequest,
) -> AssistedCaptureApplyResponse:
    """Apply confirmed assisted official capture fields to a visible Matter or IP Docket."""
    portal = ASSISTED_CAPTURE_PORTALS[payload.portal_kind]
    now = datetime.now(UTC)

    if payload.matter_id:
        if portal.domain_scope != "ecourts":
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Use an eCourts portal kind when applying a capture to a Matter.",
            )
        if not membership_has_capability(session, context.membership, "matters:edit"):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=(
                    "matters:edit capability is required to apply assisted capture "
                    "to a Matter."
                ),
            )
        matter = session.scalar(
            select(Matter)
            .where(
                Matter.id == payload.matter_id,
                Matter.company_id == context.company.id,
                Matter.is_active.is_(True),
                visible_matters_filter(session, context=context),
            )
            .with_for_update()
        )
        if matter is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Matter not found or not accessible.",
            )

        updated_fields: list[str] = []
        norm_cnr = normalize_cnr(payload.cnr_number)
        if norm_cnr and matter.cnr_number != norm_cnr:
            matter.cnr_number = norm_cnr
            updated_fields.append("cnr_number")
        if payload.case_number and matter.case_number != payload.case_number.strip():
            matter.case_number = payload.case_number.strip()[:120]
            updated_fields.append("case_number")
        if payload.court_name and matter.court_name != payload.court_name.strip():
            matter.court_name = payload.court_name.strip()[:255]
            updated_fields.append("court_name")
        if payload.judge_name and matter.judge_name != payload.judge_name.strip():
            matter.judge_name = payload.judge_name.strip()[:255]
            updated_fields.append("judge_name")
        if payload.court_number and matter.court_forum_number != payload.court_number.strip():
            matter.court_forum_number = payload.court_number.strip()[:120]
            updated_fields.append("court_forum_number")

        next_hearing_outcome: str | None = None
        if payload.apply_next_hearing and payload.next_hearing_on is not None:
            nh_reason = (
                f"Human-solved official capture ({portal.display_name}, "
                f"sha256={payload.capture_sha256[:12]})"
            )
            nh_result = apply_next_hearing_update(
                session,
                matter=matter,
                new_date=payload.next_hearing_on,
                source=MatterNextHearingSource.CASE_TRACKING,
                actor_membership_id=context.membership.id,
                context=context,
                source_ref_type="assisted_official_capture",
                source_ref_id=payload.capture_sha256[:36],
                reason=nh_reason,
                confidence_label="high",
            )
            if nh_result.applied:
                next_hearing_outcome = "applied"
                updated_fields.append("next_hearing_on")
            elif nh_result.suggestion_id is not None:
                next_hearing_outcome = f"suggested:{nh_result.reason or 'manual_lock_conflict'}"
            else:
                next_hearing_outcome = nh_result.reason or "unchanged"

        tracked_case_id: str | None = None
        bookmark_id: str | None = None
        tracked_update_id: str | None = None

        if payload.create_tracked_case_bookmark:
            norm_case = normalize_case_number(payload.case_number or matter.case_number)
            identity_key = (
                f"cnr:{norm_cnr}"
                if norm_cnr
                else f"matter:{matter.id}:{norm_case or payload.capture_sha256[:16]}"
            )[:260]
            tracked = session.scalar(
                select(TrackedCase)
                .where(
                    TrackedCase.company_id == context.company.id,
                    TrackedCase.provider == ASSISTED_PROVIDER_KEY,
                    TrackedCase.identity_key == identity_key,
                )
                .with_for_update()
            )
            meta: dict[str, Any] = {
                "portal_kind": payload.portal_kind,
                "official_url": portal.official_url,
                "capture_sha256": payload.capture_sha256,
                "captured_by_membership_id": context.membership.id,
                "captured_at": now.isoformat(),
                "court_number": payload.court_number,
                "judge_name": payload.judge_name,
                "filing_date": payload.filing_date.isoformat() if payload.filing_date else None,
                "orders": [o.model_dump(mode="json") for o in payload.orders],
                "notes": payload.notes,
            }
            if tracked is None:
                tracked = TrackedCase(
                    company_id=context.company.id,
                    provider=ASSISTED_PROVIDER_KEY,
                    identity_key=identity_key,
                    cnr_number=norm_cnr or matter.cnr_number,
                    normalized_cnr_number=norm_cnr or normalize_cnr(matter.cnr_number),
                    case_number=payload.case_number or matter.case_number,
                    normalized_case_number=norm_case,
                    court_name=payload.court_name or matter.court_name,
                    case_title=(payload.case_title or matter.title)[:500],
                    current_status=payload.case_status,
                    current_stage=payload.case_stage,
                    next_hearing_on=payload.next_hearing_on,
                    last_snapshot_hash=payload.capture_sha256,
                    last_provider_checked_at=now,
                    last_provider_attempted_at=now,
                    last_provider_successful_at=now,
                    provider_freshness_status="fresh",
                    last_response_class="assisted_official_capture",
                    metadata_json=meta,
                )
                prev_snapshot_hash = None
                session.add(tracked)
                session.flush()
            else:
                prev_snapshot_hash = tracked.last_snapshot_hash
                tracked.cnr_number = norm_cnr or tracked.cnr_number
                tracked.normalized_cnr_number = norm_cnr or tracked.normalized_cnr_number
                tracked.case_number = payload.case_number or tracked.case_number
                tracked.normalized_case_number = norm_case or tracked.normalized_case_number
                tracked.court_name = payload.court_name or tracked.court_name
                if payload.case_title:
                    tracked.case_title = payload.case_title[:500]
                if payload.case_status:
                    tracked.current_status = payload.case_status
                if payload.case_stage:
                    tracked.current_stage = payload.case_stage
                if payload.next_hearing_on:
                    tracked.next_hearing_on = payload.next_hearing_on
                tracked.last_snapshot_hash = payload.capture_sha256
                tracked.last_provider_checked_at = now
                tracked.last_provider_attempted_at = now
                tracked.last_provider_successful_at = now
                tracked.provider_freshness_status = "fresh"
                tracked.last_response_class = "assisted_official_capture"
                tracked.metadata_json = meta
                session.flush()
            tracked_case_id = tracked.id

            scope_key = f"matter:{matter.id}"
            bookmark = session.scalar(
                select(TrackedCaseBookmark).where(
                    TrackedCaseBookmark.company_id == context.company.id,
                    TrackedCaseBookmark.tracked_case_id == tracked.id,
                    TrackedCaseBookmark.created_by_membership_id == context.membership.id,
                    TrackedCaseBookmark.active_scope_key == scope_key,
                )
            )
            if bookmark is None:
                bookmark = TrackedCaseBookmark(
                    company_id=context.company.id,
                    tracked_case_id=tracked.id,
                    created_by_membership_id=context.membership.id,
                    matter_id=matter.id,
                    scope_key=scope_key,
                    active_scope_key=scope_key,
                    name=(matter.matter_code or matter.title)[:160],
                    notification_enabled=True,
                    is_archived=False,
                )
                session.add(bookmark)
                session.flush()
            bookmark_id = bookmark.id

            source_rec_key = f"assisted:{payload.capture_sha256[:32]}"
            existing_upd = session.scalar(
                select(TrackedCaseUpdate).where(
                    TrackedCaseUpdate.tracked_case_id == tracked.id,
                    TrackedCaseUpdate.source_record_key == source_rec_key,
                    TrackedCaseUpdate.update_type == "status_change",
                )
            )
            if existing_upd is None:
                summary_parts = [
                    f"Status: {payload.case_status}" if payload.case_status else None,
                    f"Stage: {payload.case_stage}" if payload.case_stage else None,
                    (
                        f"Next hearing: {payload.next_hearing_on.isoformat()}"
                        if payload.next_hearing_on
                        else None
                    ),
                    f"Orders captured: {len(payload.orders)}" if payload.orders else None,
                ]
                summary_text = (
                    " | ".join(p for p in summary_parts if p) or "Official status captured."
                )
                upd = TrackedCaseUpdate(
                    company_id=context.company.id,
                    tracked_case_id=tracked.id,
                    update_type="status_change",
                    source_record_key=source_rec_key,
                    title=f"Verified official eCourts capture ({portal.display_name})"[:500],
                    summary=summary_text,
                    source_url=portal.official_url,
                    hearing_date=payload.next_hearing_on,
                    previous_hash=prev_snapshot_hash,
                    current_hash=payload.capture_sha256,
                )
                session.add(upd)
                session.flush()
                tracked_update_id = upd.id
            else:
                tracked_update_id = existing_upd.id

        record_from_context(
            session,
            context,
            action="case_tracking.assisted_capture_applied",
            target_type="matter",
            target_id=matter.id,
            matter_id=matter.id,
            metadata={
                "portal_kind": payload.portal_kind,
                "official_url": portal.official_url,
                "capture_sha256": payload.capture_sha256,
                "updated_fields": updated_fields,
                "next_hearing_outcome": next_hearing_outcome,
                "tracked_case_id": tracked_case_id,
                "bookmark_id": bookmark_id,
            },
        )
        session.commit()

        return AssistedCaptureApplyResponse(
            applied=True,
            portal_kind=payload.portal_kind,
            official_url=portal.official_url,
            capture_sha256=payload.capture_sha256,
            target_kind="matter",
            matter_id=matter.id,
            tracked_case_id=tracked_case_id,
            bookmark_id=bookmark_id,
            tracked_update_id=tracked_update_id,
            next_hearing_outcome=next_hearing_outcome,
            updated_fields=updated_fields,
            applied_at=now,
        )

    # IP Docket target (Patent / Design official status capture via canonical M2 writer).
    if portal.domain_scope != "ipindia":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Use an IP India portal kind when applying a capture to an IP Docket.",
        )
    if not membership_has_capability(session, context.membership, "ip:registry_sync"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=(
                "ip:registry_sync capability is required to apply assisted capture "
                "to an IP Docket."
            ),
        )
    docket = session.scalar(
        select(IpDocketRecord)
        .where(
            IpDocketRecord.id == payload.ip_docket_id,
            IpDocketRecord.company_id == context.company.id,
            IpDocketRecord.is_active.is_(True),
            IpDocketRecord.archived_by_matter_disposal.is_(False),
            visible_ip_dockets_filter(session, context=context),
        )
        .with_for_update()
    )
    if docket is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="IP docket not found or not accessible.",
        )

    event_id: str | None = None
    updated_ip_fields: list[str] = []
    if docket.record_type in TRADEMARK_RECORD_TYPES:
        event_row = append_ip_docket_event(
            session,
            context=context,
            docket_id=docket.id,
            payload=IpDocketEventCreateRequest(
                expected_lifecycle_version=docket.lifecycle_version,
                event_kind="registry_change",
                source="registry",
                source_reference=f"{portal.official_url}#sha256={payload.capture_sha256[:16]}"[
                    :255
                ],
                effective_at=now,
                responsible_membership_id=context.membership.id,
                reason=(
                    payload.notes
                    or f"Human-solved official capture from {portal.display_name} "
                    f"(status={payload.ip_status or 'captured'})"
                )[:2000],
                evidence_refs=[f"sha256:{payload.capture_sha256}"],
                payload={
                    "capture_method": "assisted_official_capture",
                    "portal_kind": payload.portal_kind,
                    "official_url": portal.official_url,
                    "capture_sha256": payload.capture_sha256,
                    "application_number": payload.application_number,
                    "ip_title": payload.ip_title,
                    "ip_status": payload.ip_status,
                    "filing_date": (
                        payload.filing_date.isoformat() if payload.filing_date else None
                    ),
                },
            ),
            commit=False,
        )
        event_id = event_row.id
        updated_ip_fields.append("ip_docket_event")
    else:
        # Patent / Design / specialist dockets use IpDocketRecord lifecycle provenance
        # (ip_lifecycle.append_ip_docket_event is strictly trademark-domain scoped).
        docket.lifecycle_version += 1
        docket.lifecycle_effective_at = now
        docket.lifecycle_source = "registry"
        docket.lifecycle_outcome = (payload.ip_status or "registry_status_captured")[:120]
        docket.lifecycle_reason = (
            payload.notes
            or f"Human-solved official capture from {portal.display_name} "
            f"(app={payload.application_number or docket.primary_identifier or 'n/a'})"
        )[:2000]
        docket.lifecycle_evidence_ref = f"sha256:{payload.capture_sha256}"
        updated_ip_fields.append("lifecycle_provenance")
        if payload.application_number and not docket.primary_identifier:
            docket.primary_identifier = payload.application_number.strip()[:120]
            updated_ip_fields.append("primary_identifier")
        session.flush()

    record_from_context(
        session,
        context,
        action="ip_registry.assisted_capture_applied",
        target_type="ip_docket_record",
        target_id=docket.id,
        metadata={
            "portal_kind": payload.portal_kind,
            "official_url": portal.official_url,
            "capture_sha256": payload.capture_sha256,
            "ip_docket_event_id": event_id,
            "application_number": payload.application_number,
            "ip_status": payload.ip_status,
            "updated_fields": updated_ip_fields,
        },
    )
    session.commit()

    return AssistedCaptureApplyResponse(
        applied=True,
        portal_kind=payload.portal_kind,
        official_url=portal.official_url,
        capture_sha256=payload.capture_sha256,
        target_kind="ip_docket",
        ip_docket_id=docket.id,
        ip_docket_event_id=event_id,
        updated_fields=updated_ip_fields,
        applied_at=now,
    )
