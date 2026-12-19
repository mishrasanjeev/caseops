"""Native Microsoft Word OOXML Track-Changes Redliner, Style-Preserving Import,
Table of Authorities Builder, and Party-Stance Playbook Evaluator (Phase 3 — GAP-31, GAP-32).
"""

from __future__ import annotations

import base64
import copy
import difflib
import io
import json
import os
import posixpath
import re
import tempfile
import zipfile
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from uuid import uuid4
from xml.etree.ElementTree import Element as XmlElement
from xml.sax.saxutils import escape as xml_escape

from defusedxml import ElementTree as DefusedET
from docx import Document as DocxDocument
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from caseops_api.core.redaction import redact_provider_error
from caseops_api.db.models import (
    AuditResult,
    Draft,
    DraftStatus,
    DraftType,
    DraftVersion,
    Matter,
    MatterForumLevel,
    TenantContractPlaybook,
    TenantContractPlaybookRule,
)
from caseops_api.schemas.vaults_and_knowledge import (
    AuthorityEntry,
    DocxImportedParagraph,
    DocxImportedTable,
    DocxImportToDraftRequest,
    DocxImportToDraftResponse,
    OoxmlCommentInspectionEntry,
    OoxmlRedlineInspectionReport,
    OoxmlRevisionInspectionEntry,
    PlaybookDeviationFinding,
    PlaybookRedlineRequest,
    PlaybookRedlineResponse,
    TableOfAuthoritiesResponse,
    WordDiffToken,
)
from caseops_api.services.audit import record_from_context
from caseops_api.services.matter_access import effective_matter_access_level, visible_matters_filter
from caseops_api.services.session_context import SessionContext
from caseops_api.services.virus_scan import reject_if_infected

W_NS_URI = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
XML_SPACE_QNAME = "{http://www.w3.org/XML/1998/namespace}space"
CONTENT_TYPES_NS = "http://schemas.openxmlformats.org/package/2006/content-types"
PKG_RELS_NS = "http://schemas.openxmlformats.org/package/2006/relationships"
COMMENTS_REL_TYPE = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/comments"
COMMENTS_CONTENT_TYPE = (
    "application/vnd.openxmlformats-officedocument.wordprocessingml.comments+xml"
)

MAX_DOCX_COMPRESSED_BYTES = 15 * 1024 * 1024
MAX_DOCX_ARCHIVE_ENTRIES = 500
MAX_DOCX_UNPACKED_BYTES = 64 * 1024 * 1024
MAX_DOCX_SINGLE_MEMBER_BYTES = 16 * 1024 * 1024
MAX_DOCX_EXPANSION_RATIO = 100


def scan_bytes_for_viruses(raw: bytes, *, filename: str = "upload.bin") -> None:
    """Write uploaded bytes to an ephemeral private tempfile and run ClamAV scanning."""
    fd, tmp_path = tempfile.mkstemp(prefix="caseops_scan_", suffix=".tmp")
    try:
        try:
            os.fchmod(fd, 0o600)
        except OSError:
            # Windows/non-POSIX filesystems may not support fchmod; mkstemp already restricts mode.
            pass
        with os.fdopen(fd, "wb") as handle:
            handle.write(raw)
        reject_if_infected(Path(tmp_path), filename=filename)
    finally:
        try:
            os.unlink(tmp_path)
        except OSError:
            # Best-effort cleanup of ephemeral virus-scan temp file; already unlinked.
            pass


def validate_docx_archive_bytes(
    raw: bytes,
    *,
    filename: str = "upload.docx",
    scan_malware: bool = True,
) -> None:
    """Enforce compressed size, zip-bomb expansion ratio, path safety, defusedxml DTD/XXE
    forbiddance across all XML/rels members, and ClamAV scanning before parsing a `.docx`."""
    if not raw:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="DOCX payload is empty.",
        )
    if len(raw) > MAX_DOCX_COMPRESSED_BYTES:
        raise HTTPException(
            status_code=status.HTTP_413_CONTENT_TOO_LARGE,
            detail=f"DOCX payload exceeds {MAX_DOCX_COMPRESSED_BYTES // (1024 * 1024)} MiB limit.",
        )
    if scan_malware:
        scan_bytes_for_viruses(raw, filename=filename)

    try:
        zf = zipfile.ZipFile(io.BytesIO(raw), "r")
    except zipfile.BadZipFile as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Invalid DOCX zip structure.",
        ) from exc

    with zf:
        infos = zf.infolist()
        if len(infos) > MAX_DOCX_ARCHIVE_ENTRIES:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="DOCX archive exceeds maximum entry count.",
            )
        names = set(zf.namelist())
        if "word/document.xml" not in names:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="DOCX archive is missing word/document.xml.",
            )

        total_unpacked = 0
        max_ratio_bytes = max(len(raw) * MAX_DOCX_EXPANSION_RATIO, 2 * 1024 * 1024)
        for info in infos:
            member_name = info.filename
            norm = posixpath.normpath(member_name.replace("\\", "/"))
            if norm.startswith("/") or norm == ".." or norm.startswith("../"):
                raise HTTPException(
                    status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                    detail="DOCX archive contains unsafe member path.",
                )
            if info.is_dir():
                continue
            member_chunks: list[bytes] = []
            member_size = 0
            with zf.open(info, "r") as stream:
                while True:
                    chunk = stream.read(65536)
                    if not chunk:
                        break
                    member_size += len(chunk)
                    total_unpacked += len(chunk)
                    if (
                        member_size > MAX_DOCX_SINGLE_MEMBER_BYTES
                        or total_unpacked > MAX_DOCX_UNPACKED_BYTES
                        or total_unpacked > max_ratio_bytes
                    ):
                        raise HTTPException(
                            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                            detail=(
                                "DOCX archive exceeds safe decompression bounds "
                                "(possible zip bomb)."
                            ),
                        )
                    member_chunks.append(chunk)

            lower_name = member_name.lower()
            if lower_name.endswith(".xml") or lower_name.endswith(".rels"):
                member_bytes = b"".join(member_chunks)
                try:
                    DefusedET.fromstring(
                        member_bytes,
                        forbid_dtd=True,
                        forbid_entities=True,
                        forbid_external=True,
                    )
                except Exception as exc:
                    raise HTTPException(
                        status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                        detail=f"DOCX XML safety validation failed: {redact_provider_error(exc)}",
                    ) from exc

# ReDoS-safe bounded linear-time patterns (no leading \s*, no nested quantifiers)
_WORD_OR_SPACE_RE = re.compile(r"\S+|\s+")
_DEFINED_TERM_DOUBLE_QUOTE_RE = re.compile(
    r'["\u201c]([A-Z][A-Za-z0-9 &/-]{1,60})["\u201d]\s+'
    r"(?:means|shall mean|has the meaning|refers to)\b"
)
_PAGE_TAG_RE = re.compile(r"\[Page (\d{1,5})\]", re.IGNORECASE)
_PARA_PINPOINT_RE = re.compile(
    r"\b(?:para|paras|paragraph|p\.|pp\.)\s*\d{1,4}(?:-\d{1,4})?\b", re.IGNORECASE
)
_SECTION_PINPOINT_RE = re.compile(
    r"\b(?:Section|Sec\.|Article|Order|Rule)\s+\d{1,4}[A-Za-z]?(?:\(\d{1,3}\))?", re.IGNORECASE
)

# Indian Supreme Court, High Court / Tribunal, and Statute citation detectors (bounded & linear)
_SC_CITATION_PATTERNS: tuple[re.Pattern[str], ...] = (
    re.compile(r"\(\d{4}\)\s+\d{1,3}\s+SCC\s+(?:\(Supp\)\s+)?\d{1,5}"),
    re.compile(r"\b\d{4}\s+SCC\s+OnLine\s+SC\s+\d{1,6}\b"),
    re.compile(r"\bAIR\s+\d{4}\s+SC\s+\d{1,6}\b"),
    re.compile(r"\b\d{4}\s+INSC\s+\d{1,5}\b"),
    re.compile(r"\[\d{4}\]\s+\d{1,3}\s+SCR\s+\d{1,5}"),
)

_HC_TRIBUNAL_PATTERNS: tuple[re.Pattern[str], ...] = (
    re.compile(
        r"\b\d{4}\s+SCC\s+OnLine\s+(?:Del|Bom|Mad|Kar|Cal|Guj|All|P&H|Tel|Ker|Pat|Ori|Raj|NCLAT|NCLT|SAT|ITAT|APTEL|CCI)\s+\d{1,6}\b"
    ),
    re.compile(r"\bAIR\s+\d{4}\s+(?:Del|Bom|Mad|Kar|Cal|Guj|All|Kant|AP|Ker)\s+\d{1,6}\b"),
    re.compile(r"\(\d{4}\)\s+\d{1,4}\s+(?:Comp\s+Cas|Bom\s+CR|DLT|MLJ|KLT|GLR)\s+\d{1,5}"),
    re.compile(r"\b\d{4}:(?:DHC|BHC|MHC|KHC):\d{1,6}\b"),
)

_CANONICAL_STATUTES: tuple[str, ...] = (
    "Indian Contract Act, 1872",
    "Companies Act, 2013",
    "Arbitration and Conciliation Act, 1996",
    "Digital Personal Data Protection Act, 2023",
    "Insolvency and Bankruptcy Code, 2016",
    "Foreign Exchange Management Act, 1999",
    "Specific Relief Act, 1963",
    "Transfer of Property Act, 1882",
    "Indian Stamp Act, 1899",
    "Maharashtra Stamp Act, 1958",
    "Registration Act, 1908",
    "Copyright Act, 1957",
    "Trade Marks Act, 1999",
    "Patents Act, 1970",
    "Competition Act, 2002",
    "Information Technology Act, 2000",
    "Bharatiya Sakshya Adhiniyam, 2023",
    "Code of Civil Procedure, 1908",
    "Limitation Act, 1963",
    "Real Estate (Regulation and Development) Act, 2016",
    "Prevention of Money-Laundering Act, 2002",
    "Income-tax Act, 1961",
    "Central Goods and Services Tax Act, 2017",
)

_GENERIC_ACT_RE = re.compile(
    r"\b(?:[A-Z][A-Za-z&()-]{1,35}\s+){1,6}(?:Act|Code|Rules|Regulations),\s+(?:18|19|20)\d{2}\b"
)


# ---------------------------------------------------------------------------
# 1. Intra-Line Word-Level Diffing
# ---------------------------------------------------------------------------


def compute_word_level_diff(old_text: str, new_text: str) -> list[WordDiffToken]:
    """Compute crisp intra-line word-and-whitespace diff tokens preserving exact spacing."""
    if old_text == new_text:
        return [WordDiffToken(op="equal", text=old_text)] if old_text else []

    old_tokens = _WORD_OR_SPACE_RE.findall(old_text)
    new_tokens = _WORD_OR_SPACE_RE.findall(new_text)

    matcher = difflib.SequenceMatcher(a=old_tokens, b=new_tokens, autojunk=False)
    raw_ops: list[WordDiffToken] = []

    for tag, i1, i2, j1, j2 in matcher.get_opcodes():
        if tag == "equal":
            chunk = "".join(old_tokens[i1:i2])
            if chunk:
                raw_ops.append(WordDiffToken(op="equal", text=chunk))
        elif tag == "delete":
            chunk = "".join(old_tokens[i1:i2])
            if chunk:
                raw_ops.append(WordDiffToken(op="delete", text=chunk))
        elif tag == "insert":
            chunk = "".join(new_tokens[j1:j2])
            if chunk:
                raw_ops.append(WordDiffToken(op="insert", text=chunk))
        elif tag == "replace":
            del_chunk = "".join(old_tokens[i1:i2])
            ins_chunk = "".join(new_tokens[j1:j2])
            if del_chunk:
                raw_ops.append(WordDiffToken(op="delete", text=del_chunk))
            if ins_chunk:
                raw_ops.append(WordDiffToken(op="insert", text=ins_chunk))

    # Coalesce adjacent tokens of the same operation
    merged: list[WordDiffToken] = []
    for item in raw_ops:
        if merged and merged[-1].op == item.op:
            merged[-1] = WordDiffToken(op=item.op, text=merged[-1].text + item.text)
        else:
            merged.append(item)
    return merged


# ---------------------------------------------------------------------------
# 2. Automatic Table of Authorities Generator
# ---------------------------------------------------------------------------


def _extract_case_title_prefix(line: str, match_start: int) -> str:
    """Recover preceding `Party A v. Party B` title on the same line when present."""
    prefix = line[max(0, match_start - 110) : match_start].strip(" ,;:-")
    if " v. " in prefix or " vs. " in prefix or " v " in prefix:
        # Find clean start of party title
        for sep in (". ", "; ", "in ", "In ", "("):
            pos = prefix.rfind(sep)
            if pos >= 0 and (" v" in prefix[pos:]):
                candidate = prefix[pos + len(sep) :].strip(" ,;:-")
                if len(candidate) >= 6:
                    return candidate
        return prefix[-95:].strip(" ,;:-")
    return ""


def build_table_of_authorities(text: str) -> TableOfAuthoritiesResponse:
    """Scan a brief, memo, or contract and group authorities into SC, HC/Tribunals, and Statutes."""
    normalized = (text or "").replace("\r\n", "\n")
    current_page = 1

    sc_map: dict[str, dict[str, object]] = {}
    hc_map: dict[str, dict[str, object]] = {}
    statute_map: dict[str, dict[str, object]] = {}

    def _record(
        bucket: dict[str, dict[str, object]],
        citation_label: str,
        pinpoints: list[str],
        context_line: str,
    ) -> None:
        entry = bucket.get(citation_label)
        if entry is None:
            bucket[citation_label] = {
                "pinpoints": list(dict.fromkeys(pinpoints)),
                "occurrences": 1,
                "sample_context": context_line[:220],
            }
        else:
            entry["occurrences"] = int(entry["occurrences"]) + 1  # type: ignore[arg-type]
            existing_pins = list(entry["pinpoints"])  # type: ignore[arg-type]
            for p in pinpoints:
                if p not in existing_pins:
                    existing_pins.append(p)
            entry["pinpoints"] = existing_pins[:8]

    for idx, raw_line in enumerate(normalized.splitlines(), start=1):
        line = raw_line.strip()
        if not line:
            continue

        page_matches = _PAGE_TAG_RE.findall(line)
        if page_matches:
            current_page = int(page_matches[-1])

        para_pins = [m.strip() for m in _PARA_PINPOINT_RE.findall(line)]
        sec_pins = [m.strip() for m in _SECTION_PINPOINT_RE.findall(line)]
        base_locator = f"Page {current_page} (L{idx})"

        for pat in _SC_CITATION_PATTERNS:
            for m in pat.finditer(line):
                cite = " ".join(m.group(0).split())
                party = _extract_case_title_prefix(line, m.start())
                label = f"{party}, {cite}" if party else cite
                pins = [*para_pins, base_locator]
                _record(sc_map, label, pins, line)

        for pat in _HC_TRIBUNAL_PATTERNS:
            for m in pat.finditer(line):
                cite = " ".join(m.group(0).split())
                party = _extract_case_title_prefix(line, m.start())
                label = f"{party}, {cite}" if party else cite
                pins = [*para_pins, base_locator]
                _record(hc_map, label, pins, line)

        # Canonical Indian Statutes
        low_line = line.lower()
        matched_statutes_on_line: set[str] = set()
        for canon in _CANONICAL_STATUTES:
            if canon.lower() in low_line:
                matched_statutes_on_line.add(canon)
                pins = [*sec_pins, base_locator]
                _record(statute_map, canon, pins, line)

        for m in _GENERIC_ACT_RE.finditer(line):
            cand = " ".join(m.group(0).split())
            if not any(
                cand.lower() in s.lower() or s.lower() in cand.lower()
                for s in matched_statutes_on_line
            ):
                pins = [*sec_pins, base_locator]
                _record(statute_map, cand, pins, line)

    sc_entries = [
        AuthorityEntry(
            citation=k,
            category="supreme_court",
            pinpoints=list(v["pinpoints"]),  # type: ignore[arg-type]
            occurrences=int(v["occurrences"]),  # type: ignore[arg-type]
            sample_context=str(v["sample_context"]),
        )
        for k, v in sorted(sc_map.items())
    ]
    hc_entries = [
        AuthorityEntry(
            citation=k,
            category="high_court_tribunal",
            pinpoints=list(v["pinpoints"]),  # type: ignore[arg-type]
            occurrences=int(v["occurrences"]),  # type: ignore[arg-type]
            sample_context=str(v["sample_context"]),
        )
        for k, v in sorted(hc_map.items())
    ]
    st_entries = [
        AuthorityEntry(
            citation=k,
            category="statutes_rules",
            pinpoints=list(v["pinpoints"]),  # type: ignore[arg-type]
            occurrences=int(v["occurrences"]),  # type: ignore[arg-type]
            sample_context=str(v["sample_context"]),
        )
        for k, v in sorted(statute_map.items())
    ]

    md_lines = ["## Table of Authorities", ""]
    for heading, group in (
        ("I. Supreme Court Judgments", sc_entries),
        ("II. High Court & Tribunal Decisions", hc_entries),
        ("III. Statutes, Codes & Regulatory Rules", st_entries),
    ):
        md_lines.append(f"### {heading}")
        if not group:
            md_lines.append("_None cited._")
        else:
            for item in group:
                locs = ", ".join(item.pinpoints) if item.pinpoints else "passim"
                md_lines.append(f"- **{item.citation}** — _{locs}_ ({item.occurrences}x)")
        md_lines.append("")

    return TableOfAuthoritiesResponse(
        supreme_court_cases=sc_entries,
        high_court_tribunal_cases=hc_entries,
        statutes_and_rules=st_entries,
        total_authorities=len(sc_entries) + len(hc_entries) + len(st_entries),
        formatted_markdown="\n".join(md_lines).strip(),
    )


# ---------------------------------------------------------------------------
# 3. Party-Stance-Aware Semantic & Rule Playbook Evaluator
# ---------------------------------------------------------------------------


@dataclass(frozen=True)
class _SemanticPlaybookCheck:
    key: str
    rule_name: str
    clause_category: str
    severity: str
    match_concepts: tuple[str, ...]
    mandatory_for_stances: tuple[str, ...]


_SEMANTIC_CHECKS: tuple[_SemanticPlaybookCheck, ...] = (
    _SemanticPlaybookCheck(
        key="indemnity_cap",
        rule_name="Indemnity Cap & Quantitative Exposure Ceiling",
        clause_category="indemnification",
        severity="critical",
        match_concepts=(
            "indemnif",
            "hold harmless",
            "indemnity cap",
            "aggregate indemnity",
            "losses and damages",
        ),
        mandatory_for_stances=("buyer", "seller", "customer", "vendor", "licensee", "licensor"),
    ),
    _SemanticPlaybookCheck(
        key="termination_cure",
        rule_name="Mutual Material Breach Cure Window & Termination Notice",
        clause_category="termination",
        severity="high",
        match_concepts=(
            "terminat",
            "cure period",
            "forthwith",
            "material breach",
            "without notice",
        ),
        mandatory_for_stances=(
            "buyer",
            "seller",
            "customer",
            "vendor",
            "landlord",
            "tenant",
            "licensee",
            "licensor",
        ),
    ),
    _SemanticPlaybookCheck(
        key="dispute_resolution_seat",
        rule_name="Indian Institutional Arbitration Seat & Neutral Appointment (Perkins Eastman)",
        clause_category="dispute_resolution",
        severity="high",
        match_concepts=(
            "arbitrat",
            "governing law",
            "governed by",
            "seat of",
            "jurisdiction",
            "dispute",
        ),
        mandatory_for_stances=(
            "buyer",
            "seller",
            "customer",
            "vendor",
            "landlord",
            "tenant",
            "licensee",
            "licensor",
        ),
    ),
    _SemanticPlaybookCheck(
        key="dpdp_breach_notice",
        rule_name="DPDP Act 2023 & CERT-In 6-Hour Personal Data Breach Notification",
        clause_category="data_protection",
        severity="high",
        match_concepts=(
            "personal data",
            "data breach",
            "security incident",
            "data fiduciary",
            "data processor",
            "dpdp",
            "cert-in",
        ),
        mandatory_for_stances=("buyer", "customer", "licensee"),
    ),
    _SemanticPlaybookCheck(
        key="confidentiality_mutuality",
        rule_name="Symmetrical Mutual Confidentiality & Exclusion of Residuals",
        clause_category="confidentiality",
        severity="medium",
        match_concepts=(
            "confidential",
            "non-disclosure",
            "receiving party",
            "unaided memory",
            "residuals",
        ),
        mandatory_for_stances=("buyer", "seller", "customer", "vendor", "licensor", "licensee"),
    ),
    _SemanticPlaybookCheck(
        key="limitation_of_liability",
        rule_name="Balanced 12-Month Fee Liability Cap & Consequential Loss Exclusion",
        clause_category="limitation_of_liability",
        severity="high",
        match_concepts=(
            "limitation of liability",
            "aggregate liability",
            "consequential",
            "indirect or special",
            "maximum liability",
        ),
        mandatory_for_stances=("customer", "vendor", "buyer", "seller", "licensor", "licensee"),
    ),
)


def _evaluate_paragraph_for_check(
    check: _SemanticPlaybookCheck,
    para_text: str,
    stance: str,
) -> tuple[str, str, str] | None:
    """Return `(status, proposed_rewrite, rationale)` if paragraph deviates or complies."""
    low = para_text.lower()
    protective_buyer = stance in {"buyer", "customer", "tenant", "licensee"}

    if check.key == "indemnity_cap":
        uncapped = any(
            sig in low
            for sig in (
                "unlimited",
                "uncapped",
                "without limit",
                "without any cap",
                "all losses whatsoever",
                "without monetary ceiling",
            )
        )
        tiny_cap = any(
            sig in low
            for sig in ("1% of", "2% of", "5% of", "one month", "1 month", "inr 1,00,000")
        )
        if not protective_buyer and uncapped:
            rewrite = (
                "The Indemnifying Party shall indemnify and hold harmless "
                "the Indemnified Party solely against direct, adjudicated "
                "Losses arising from a proven breach of Warranties; "
                "provided that the aggregate cumulative liability of the "
                "Indemnifying Party under this Agreement shall in no event "
                "exceed twenty percent (20%) of the Purchase Price "
                "actually received, excluding fraud."
            )
            rationale = (
                f"[{stance.upper()} PLAYBOOK — CRITICAL] Counterparty draft imposes "
                "uncapped / unlimited indemnification. Indian M&A and commercial market "
                "median caps seller/vendor general indemnity at 15%–25% of deal value "
                "(or 12 months' fees) and excludes indirect/consequential losses under "
                "Section 73 of the Indian Contract Act, 1872."
            )
            return ("deviation", rewrite, rationale)
        if protective_buyer and tiny_cap:
            rewrite = (
                "The Seller / Vendor shall indemnify, defend, and hold "
                "harmless the Buyer / Customer and its Affiliates from all "
                "Losses arising out of breach of Representations, "
                "Warranties, or Statutory Covenants, subject to an "
                "aggregate cap of thirty-five percent (35%) of the "
                "Consideration for General Warranties and one hundred "
                "percent (100%) of the Consideration for Fundamental "
                "Title, Tax, and IP Warranties."
            )
            rationale = (
                f"[{stance.upper()} PLAYBOOK — HIGH] Counterparty caps indemnity at an "
                "off-market sub-10% ceiling with no carve-out for Fundamental Title, Tax, "
                "or Third-Party IP claims. Raised general cap to 35% and carved out "
                "Fundamental/Tax warranties to 100%."
            )
            return ("deviation", rewrite, rationale)
        if protective_buyer and (
            "solely" in low and "seller" not in low and "buyer shall indemnify" in low
        ):
            rewrite = (
                "Each Party ('Indemnifying Party') shall mutually "
                "indemnify and hold harmless the other Party against "
                "direct third-party Losses resulting from breach of "
                "Warranties, gross negligence, or wilful misconduct, "
                "capped at 25% of Total Consideration (100% for "
                "Fundamental Title & Tax Warranties)."
            )
            rationale = (
                f"[{stance.upper()} PLAYBOOK — HIGH] Converted unilateral indemnity "
                f"against {stance} into mutual capped protection."
            )
            return ("deviation", rewrite, rationale)
        return (
            "compliant",
            para_text,
            "Indemnification structure aligns with stance risk tolerances.",
        )

    if check.key == "termination_cure":
        no_cure = any(
            sig in low
            for sig in (
                "without notice",
                "without cure",
                "immediately upon written notice",
                "forthwith",
                "sole discretion",
                "3 days",
                "5 days",
                "seven (7) days",
            )
        )
        if no_cure:
            rewrite = (
                "Either Party may terminate this Agreement for material "
                "breach by serving written notice specifying the breach in "
                "reasonable detail, provided the breaching Party fails to "
                "cure such material breach within thirty (30) days from "
                "receipt of such written notice."
            )
            rationale = (
                f"[{stance.upper()} PLAYBOOK — HIGH] Counterparty draft permits "
                "hair-trigger / unilateral termination without an adequate cure window. "
                "Inserted mutual materiality threshold and Indian market-standard "
                "30-day written cure period."
            )
            return ("deviation", rewrite, rationale)
        return (
            "compliant",
            para_text,
            "Termination clause includes adequate notice and cure protection.",
        )

    if check.key == "dispute_resolution_seat":
        foreign_or_unilateral = any(
            sig in low
            for sig in (
                "london",
                "lcia",
                "new york",
                "delaware",
                "english law",
                "laws of england",
                "icc paris",
                "appointed solely by",
                "sole arbitrator appointed by the seller",
                "sole arbitrator appointed by the vendor",
                "sole arbitrator appointed by the lessor",
                "sole arbitrator appointed by the lender",
            )
        )
        if foreign_or_unilateral:
            rewrite = (
                "This Agreement shall be governed by and construed in "
                "accordance with the laws of India. Any dispute arising "
                "out of or in connection with this Agreement shall be "
                "finally resolved by arbitration administered by the "
                "Mumbai Centre for International Arbitration (MCIA) in "
                "accordance with the Arbitration and Conciliation Act, "
                "1996 before a neutral three-member arbitral tribunal. The "
                "seat and venue of arbitration shall be Mumbai, India, and "
                "courts at Mumbai shall have exclusive supervisory "
                "jurisdiction."
            )
            rationale = (
                f"[{stance.upper()} PLAYBOOK — HIGH] Replaced off-market foreign "
                "governing law/seat or unilateral arbitrator appointment (void under "
                "Supreme Court precedent Perkins Eastman Architects DPC v. HSCC (India) "
                "Ltd., (2020) 20 SCC 760) with neutral Indian institutional arbitration "
                "(MCIA Mumbai)."
            )
            return ("deviation", rewrite, rationale)
        return (
            "compliant",
            para_text,
            (
                "Dispute resolution clause complies with Indian arbitral seat and "
                "neutral appointment norms."
            ),
        )

    if check.key == "dpdp_breach_notice":
        slow_breach = any(
            sig in low
            for sig in (
                "72 hours",
                "seventy-two hours",
                "reasonable time",
                "5 business days",
                "five days",
                "commercially reasonable efforts to notify",
            )
        )
        if slow_breach or ("6 hours" not in low and "six (6) hours" not in low):
            rewrite = (
                "In compliance with the Digital Personal Data Protection "
                "Act, 2023 and CERT-In Cyber Security Directions, the Data "
                "Processor shall notify the Data Fiduciary in writing "
                "without undue delay and in no event later than six (6) "
                "hours upon becoming aware of any Personal Data Breach or "
                "reportable cyber security incident, together with "
                "root-cause forensics, affected Data Principals, and "
                "containment measures."
            )
            rationale = (
                f"[{stance.upper()} PLAYBOOK — HIGH] Counterparty breach notice window "
                "('72 hours' / 'reasonable time') exposes the Data Fiduciary to statutory "
                "non-compliance under CERT-In's mandatory 6-hour reporting mandate and "
                "Section 8(6) of the Digital Personal Data Protection Act, 2023 "
                "(penalties up to INR 200 Crore)."
            )
            return ("deviation", rewrite, rationale)
        return ("compliant", para_text, "DPDP & CERT-In 6-hour incident reporting SLA satisfied.")

    if check.key == "confidentiality_mutuality":
        asymmetric_or_residuals = any(
            sig in low
            for sig in (
                "unaided memory",
                "residual",
                "solely the receiving party",
                "vendor alone shall keep confidential",
                "buyer alone shall keep confidential",
            )
        )
        if asymmetric_or_residuals:
            rewrite = (
                "Each Party, acting as a Receiving Party, shall maintain "
                "the strict confidentiality of all Confidential "
                "Information disclosed by the Disclosing Party using at "
                "least the same degree of care as it uses to protect its "
                "own proprietary information (and no less than reasonable "
                "care) for a period of three (3) years post-expiry (and "
                "perpetually for trade secrets). No 'residuals' or "
                "unaided-memory license is granted hereunder."
            )
            rationale = (
                f"[{stance.upper()} PLAYBOOK — MEDIUM] Eliminated asymmetric one-way "
                "confidentiality / unaided-memory residuals loophole that could leak "
                "proprietary deal or technical trade secrets."
            )
            return ("deviation", rewrite, rationale)
        return (
            "compliant",
            para_text,
            "Confidentiality obligations are symmetrical with no residuals loophole.",
        )

    if check.key == "limitation_of_liability":
        off_market_lol = any(
            sig in low
            for sig in (
                "one (1) month",
                "1 month",
                "inr 10,000",
                "inr 50,000",
                "including consequential and punitive",
                "shall not exclude indirect",
                "unlimited liability",
            )
        )
        if off_market_lol:
            rewrite = (
                "Except for breach of Confidentiality, Data Protection "
                "(DPDP Act), Third-Party IP Indemnification, fraud, or "
                "wilful misconduct, neither Party shall be liable for any "
                "indirect, incidental, special, or consequential damages, "
                "and each Party's aggregate cumulative liability shall not "
                "exceed one hundred percent (100%) of the total Fees paid "
                "or payable in the twelve (12) months immediately "
                "preceding the claim."
            )
            rationale = (
                f"[{stance.upper()} PLAYBOOK — HIGH] Calibrated off-market Limitation of "
                "Liability to Indian enterprise median (1x 12-month fees + mutual "
                "consequential damages waiver + super-cap carve-outs for IP/DPDP/fraud)."
            )
            return ("deviation", rewrite, rationale)
        return (
            "compliant",
            para_text,
            "Limitation of liability aligns with 12-month fee cap benchmark.",
        )

    return None


def _missing_protection_clause(check: _SemanticPlaybookCheck, stance: str) -> tuple[str, str]:
    if check.key == "dpdp_breach_notice":
        return (
            (
                "DATA PROTECTION & CERT-In BREACH NOTIFICATION: Each Party "
                "processing Digital Personal Data under this Agreement "
                "shall implement reasonable security safeguards under "
                "Section 8(5) of the Digital Personal Data Protection Act, "
                "2023 and notify the other Party in writing within six (6) "
                "hours of detecting any Personal Data Breach or CERT-In "
                "reportable cyber incident."
            ),
            (
                f"[{stance.upper()} PLAYBOOK — MISSING MANDATORY PROTECTION] "
                "Agreement lacked any DPDP Act 2023 / CERT-In 6-hour data breach "
                "notification covenant. Inserted mandatory statutory safeguard."
            ),
        )
    if check.key == "limitation_of_liability":
        return (
            (
                "LIMITATION OF LIABILITY: Neither Party shall be liable to "
                "the other for any indirect, punitive, or consequential "
                "damages. Save for fraud, wilful misconduct, "
                "Confidentiality, or IP Indemnity, aggregate liability "
                "under this Agreement shall not exceed 100% of the "
                "Fees/Consideration paid or payable in the preceding "
                "twelve (12) months."
            ),
            (
                f"[{stance.upper()} PLAYBOOK — MISSING MANDATORY PROTECTION] "
                "Draft omitted a Limitation of Liability cap, leaving aggregate "
                "damages exposure uncapped under Section 73 of the Indian Contract Act, 1872."
            ),
        )
    if check.key == "dispute_resolution_seat":
        return (
            (
                "GOVERNING LAW & ARBITRATION: This Agreement shall be "
                "governed by the laws of India. Disputes shall be finally "
                "resolved by institutional arbitration under the MCIA "
                "Rules seated in Mumbai, India before three neutral "
                "arbitrators appointed in accordance with the Arbitration "
                "and Conciliation Act, 1996."
            ),
            (
                f"[{stance.upper()} PLAYBOOK — MISSING MANDATORY PROTECTION] "
                "Draft omitted Governing Law and Arbitration Seat."
            ),
        )
    if check.key == "termination_cure":
        return (
            (
                "TERMINATION FOR CAUSE & CURE: Either Party may terminate "
                "this Agreement for material breach upon thirty (30) days' "
                "prior written notice if the breaching Party fails to cure "
                "such breach within the notice period."
            ),
            (
                f"[{stance.upper()} PLAYBOOK — MISSING MANDATORY PROTECTION] "
                "Draft omitted mutual material-breach termination & 30-day cure."
            ),
        )
    if check.key == "indemnity_cap":
        return (
            (
                "INDEMNIFICATION & CAP: Each Party shall indemnify the "
                "other against direct Losses from breach of Warranties, "
                "subject to an aggregate liability cap of twenty-five "
                "percent (25%) of the Total Consideration (100% for "
                "Fundamental Title and Tax Warranties)."
            ),
            (
                f"[{stance.upper()} PLAYBOOK — MISSING MANDATORY PROTECTION] "
                "Draft omitted a capped indemnification clause."
            ),
        )
    return (
        (
            "MUTUAL CONFIDENTIALITY: Each Receiving Party shall keep "
            "all Confidential Information strictly confidential for "
            "three (3) years following expiry or termination, without "
            "any unaided-memory residuals right."
        ),
        (
            f"[{stance.upper()} PLAYBOOK — MISSING MANDATORY PROTECTION] "
            "Draft omitted mutual confidentiality protection."
        ),
    )


def evaluate_contract_against_playbook(
    paragraphs: list[str],
    *,
    party_stance: str = "buyer",
    tenant_rules: list[TenantContractPlaybookRule] | None = None,
) -> list[PlaybookDeviationFinding]:
    """Evaluate contract paragraphs against party-stance semantic playbook + custom tenant rules."""
    findings: list[PlaybookDeviationFinding] = []
    comment_seq = 1
    used_paragraph_indices: set[int] = set()

    for check in _SEMANTIC_CHECKS:
        best_idx: int | None = None
        best_hits = 0
        for p_idx, p_text in enumerate(paragraphs):
            if p_idx in used_paragraph_indices or len(p_text.strip()) < 15:
                continue
            low = p_text.lower()
            hits = sum(1 for c in check.match_concepts if c in low)
            if hits > best_hits:
                best_hits = hits
                best_idx = p_idx

        if best_idx is not None and best_hits >= 1:
            orig = paragraphs[best_idx].strip()
            eval_res = _evaluate_paragraph_for_check(check, orig, party_stance)
            if eval_res is None:
                continue
            status_val, rewrite, rationale = eval_res
            used_paragraph_indices.add(best_idx)
            cid = comment_seq if status_val != "compliant" else None
            if cid is not None:
                comment_seq += 1
            findings.append(
                PlaybookDeviationFinding(
                    finding_id=f"pb-{check.key}",
                    rule_name=check.rule_name,
                    clause_category=check.clause_category,
                    severity=check.severity,  # type: ignore[arg-type]
                    party_stance=party_stance,
                    status=status_val,  # type: ignore[arg-type]
                    matched_paragraph_index=best_idx,
                    section_heading=orig.split(":", 1)[0][:120] if ":" in orig[:80] else None,
                    original_excerpt=orig,
                    proposed_rewrite=rewrite,
                    negotiation_rationale=rationale,
                    word_diff=compute_word_level_diff(orig, rewrite),
                    comment_id=cid,
                )
            )
        elif party_stance in check.mandatory_for_stances and check.key in {
            "dpdp_breach_notice",
            "limitation_of_liability",
            "dispute_resolution_seat",
            "termination_cure",
        }:
            ins_clause, rationale = _missing_protection_clause(check, party_stance)
            cid = comment_seq
            comment_seq += 1
            findings.append(
                PlaybookDeviationFinding(
                    finding_id=f"pb-missing-{check.key}",
                    rule_name=check.rule_name,
                    clause_category=check.clause_category,
                    severity=check.severity,  # type: ignore[arg-type]
                    party_stance=party_stance,
                    status="missing_protection",
                    matched_paragraph_index=None,
                    section_heading="Added Playbook Protection",
                    original_excerpt="",
                    proposed_rewrite=ins_clause,
                    negotiation_rationale=rationale,
                    word_diff=compute_word_level_diff("", ins_clause),
                    comment_id=cid,
                )
            )

    # Evaluate custom tenant playbook rules if provided
    if tenant_rules:
        for rule in tenant_rules:
            if rule.is_archived:
                continue
            kw_tokens = [
                t.lower()
                for t in re.findall(
                    r"[A-Za-z0-9]+",
                    f"{rule.clause_type} {rule.keyword_pattern or ''} {rule.rule_name}",
                )
                if len(t) >= 4
            ]
            matched_idx: int | None = None
            for p_idx, p_text in enumerate(paragraphs):
                if p_idx in used_paragraph_indices:
                    continue
                low = p_text.lower()
                if any(tok in low for tok in kw_tokens[:5]):
                    matched_idx = p_idx
                    break

            expected_present = False
            if rule.keyword_pattern:
                expected_present = any(
                    rule.keyword_pattern.lower() in p.lower() for p in paragraphs
                )

            if expected_present and matched_idx is not None:
                orig = paragraphs[matched_idx].strip()
                findings.append(
                    PlaybookDeviationFinding(
                        finding_id=f"tenant-rule-{rule.id[:8]}",
                        rule_name=rule.rule_name,
                        clause_category=rule.clause_type,
                        severity=rule.severity
                        if rule.severity in {"low", "medium", "high", "critical"}
                        else "medium",  # type: ignore[arg-type]
                        party_stance=party_stance,
                        status="compliant",
                        matched_paragraph_index=matched_idx,
                        original_excerpt=orig,
                        proposed_rewrite=orig,
                        negotiation_rationale=rule.rationale
                        or "Complies with firm playbook position.",
                        word_diff=compute_word_level_diff(orig, orig),
                        comment_id=None,
                    )
                )
            else:
                rewrite = (rule.fallback_text or rule.expected_position).strip()
                rationale = (
                    f"[FIRM PLAYBOOK RULE — {rule.rule_name}] "
                    f"{rule.rationale or rule.expected_position}"
                )
                cid = comment_seq
                comment_seq += 1
                if matched_idx is not None:
                    orig = paragraphs[matched_idx].strip()
                    used_paragraph_indices.add(matched_idx)
                    findings.append(
                        PlaybookDeviationFinding(
                            finding_id=f"tenant-rule-{rule.id[:8]}",
                            rule_name=rule.rule_name,
                            clause_category=rule.clause_type,
                            severity=rule.severity
                            if rule.severity in {"low", "medium", "high", "critical"}
                            else "high",  # type: ignore[arg-type]
                            party_stance=party_stance,
                            status="deviation",
                            matched_paragraph_index=matched_idx,
                            original_excerpt=orig,
                            proposed_rewrite=rewrite,
                            negotiation_rationale=rationale,
                            word_diff=compute_word_level_diff(orig, rewrite),
                            comment_id=cid,
                        )
                    )
                else:
                    findings.append(
                        PlaybookDeviationFinding(
                            finding_id=f"tenant-rule-{rule.id[:8]}",
                            rule_name=rule.rule_name,
                            clause_category=rule.clause_type,
                            severity=rule.severity
                            if rule.severity in {"low", "medium", "high", "critical"}
                            else "high",  # type: ignore[arg-type]
                            party_stance=party_stance,
                            status="missing_protection",
                            matched_paragraph_index=None,
                            original_excerpt="",
                            proposed_rewrite=rewrite,
                            negotiation_rationale=rationale,
                            word_diff=compute_word_level_diff("", rewrite),
                            comment_id=cid,
                        )
                    )

    return findings


# ---------------------------------------------------------------------------
# 4. Genuine OOXML Track-Changes (<w:ins>, <w:del>) & word/comments.xml Writer
# ---------------------------------------------------------------------------


def _build_base_docx_from_text(contract_text: str) -> bytes:
    doc = DocxDocument()
    blocks = [b.strip() for b in contract_text.replace("\r\n", "\n").split("\n\n") if b.strip()]
    if not blocks:
        blocks = [line.strip() for line in contract_text.splitlines() if line.strip()] or [
            "DRAFT AGREEMENT"
        ]
    for idx, block in enumerate(blocks):
        if idx == 0 and len(block) <= 100 and block.isupper():
            doc.add_heading(block, level=1)
        else:
            doc.add_paragraph(block)
    buf = io.BytesIO()
    doc.save(buf)
    return buf.getvalue()


def _make_text_run(text: str, *, is_deleted: bool, template_rpr: OxmlElement | None) -> OxmlElement:
    run = OxmlElement("w:r")
    if template_rpr is not None:
        run.append(copy.deepcopy(template_rpr))
    t_el = OxmlElement("w:delText" if is_deleted else "w:t")
    t_el.set(XML_SPACE_QNAME, "preserve")
    t_el.text = text
    run.append(t_el)
    return run


def _inject_track_changes_into_paragraph(
    p_element: OxmlElement,
    diff_tokens: list[WordDiffToken],
    *,
    author: str,
    iso_date: str,
    rev_counter: list[int],
    comment_id: int | None,
) -> None:
    """Replace paragraph content runs in-place while preserving `<w:pPr>` and `<w:rPr>`."""
    existing_ppr: OxmlElement | None = None
    template_rpr: OxmlElement | None = None

    for child in list(p_element):
        if child.tag == qn("w:pPr"):
            existing_ppr = child
        elif child.tag == qn("w:r") and template_rpr is None:
            for r_child in child:
                if r_child.tag == qn("w:rPr"):
                    template_rpr = copy.deepcopy(r_child)
                    break

    for child in list(p_element):
        if child is not existing_ppr:
            p_element.remove(child)

    if comment_id is not None:
        c_start = OxmlElement("w:commentRangeStart")
        c_start.set(qn("w:id"), str(comment_id))
        p_element.append(c_start)

    for token in diff_tokens:
        if not token.text:
            continue
        if token.op == "equal":
            p_element.append(
                _make_text_run(token.text, is_deleted=False, template_rpr=template_rpr)
            )
        elif token.op == "delete":
            rev_counter[0] += 1
            del_el = OxmlElement("w:del")
            del_el.set(qn("w:id"), str(rev_counter[0]))
            del_el.set(qn("w:author"), author)
            del_el.set(qn("w:date"), iso_date)
            del_el.append(_make_text_run(token.text, is_deleted=True, template_rpr=template_rpr))
            p_element.append(del_el)
        elif token.op == "insert":
            rev_counter[0] += 1
            ins_el = OxmlElement("w:ins")
            ins_el.set(qn("w:id"), str(rev_counter[0]))
            ins_el.set(qn("w:author"), author)
            ins_el.set(qn("w:date"), iso_date)
            ins_el.append(_make_text_run(token.text, is_deleted=False, template_rpr=template_rpr))
            p_element.append(ins_el)

    if comment_id is not None:
        c_end = OxmlElement("w:commentRangeEnd")
        c_end.set(qn("w:id"), str(comment_id))
        p_element.append(c_end)

        ref_run = OxmlElement("w:r")
        c_ref = OxmlElement("w:commentReference")
        c_ref.set(qn("w:id"), str(comment_id))
        ref_run.append(c_ref)
        p_element.append(ref_run)


def _build_comments_xml_bytes(
    comments: list[tuple[int, str]],
    *,
    author: str,
    iso_date: str,
) -> bytes:
    initials = "".join(part[0].upper() for part in author.split() if part)[:4] or "CO"
    esc_author = xml_escape(author, {'"': "&quot;"})
    esc_initials = xml_escape(initials, {'"': "&quot;"})
    esc_date = xml_escape(iso_date, {'"': "&quot;"})

    parts = [
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
        f'<w:comments xmlns:w="{W_NS_URI}">',
    ]
    for cid, rationale_text in comments:
        esc_body = xml_escape(rationale_text)
        parts.append(
            f'  <w:comment w:id="{cid}" w:author="{esc_author}" '
            f'w:date="{esc_date}" w:initials="{esc_initials}">'
            f'<w:p><w:r><w:t xml:space="preserve">{esc_body}</w:t></w:r></w:p>'
            f"</w:comment>"
        )
    parts.append("</w:comments>")
    return "\n".join(parts).encode("utf-8")


def _wire_comments_part_in_docx_zip(
    base_docx_bytes: bytes,
    comments: list[tuple[int, str]],
    *,
    author: str,
    iso_date: str,
) -> bytes:
    """Attach `word/comments.xml` and register it cleanly in `[Content_Types].xml`
    and `word/_rels/document.xml.rels`.
    """
    if not comments:
        return base_docx_bytes

    comments_xml = _build_comments_xml_bytes(comments, author=author, iso_date=iso_date)
    in_zip = zipfile.ZipFile(io.BytesIO(base_docx_bytes), "r")
    out_buf = io.BytesIO()

    with in_zip, zipfile.ZipFile(out_buf, "w", compression=zipfile.ZIP_DEFLATED) as out_zip:
        existing_names = set(in_zip.namelist())
        for item in in_zip.infolist():
            if item.filename == "word/comments.xml":
                continue
            raw = in_zip.read(item.filename)

            if item.filename == "[Content_Types].xml":
                ct_root = DefusedET.fromstring(raw)
                has_override = any(
                    el.attrib.get("PartName") == "/word/comments.xml"
                    for el in ct_root
                    if el.tag.endswith("Override")
                )
                if not has_override:
                    override_el = XmlElement(
                        f"{{{CONTENT_TYPES_NS}}}Override",
                        {
                            "PartName": "/word/comments.xml",
                            "ContentType": COMMENTS_CONTENT_TYPE,
                        },
                    )
                    ct_root.append(override_el)
                raw = DefusedET.tostring(ct_root, encoding="utf-8", xml_declaration=True)

            elif item.filename == "word/_rels/document.xml.rels":
                rels_root = DefusedET.fromstring(raw)
                has_rel = any(
                    el.attrib.get("Type") == COMMENTS_REL_TYPE
                    for el in rels_root
                    if el.tag.endswith("Relationship")
                )
                if not has_rel:
                    existing_rids = {
                        el.attrib.get("Id", "")
                        for el in rels_root
                        if el.tag.endswith("Relationship")
                    }
                    rid_num = 900
                    while f"rId{rid_num}" in existing_rids:
                        rid_num += 1
                    rel_el = XmlElement(
                        f"{{{PKG_RELS_NS}}}Relationship",
                        {
                            "Id": f"rId{rid_num}",
                            "Type": COMMENTS_REL_TYPE,
                            "Target": "comments.xml",
                        },
                    )
                    rels_root.append(rel_el)
                raw = DefusedET.tostring(rels_root, encoding="utf-8", xml_declaration=True)

            out_zip.writestr(item, raw)

        if "word/_rels/document.xml.rels" not in existing_names:
            fresh_rels = (
                '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
                f'<Relationships xmlns="{PKG_RELS_NS}">'
                f'<Relationship Id="rId900" Type="{COMMENTS_REL_TYPE}" Target="comments.xml"/>'
                "</Relationships>"
            ).encode()
            out_zip.writestr("word/_rels/document.xml.rels", fresh_rels)

        out_zip.writestr("word/comments.xml", comments_xml)

    return out_buf.getvalue()


def generate_ooxml_redline_docx(
    *,
    source_docx_bytes: bytes | None = None,
    contract_text: str | None = None,
    findings: list[PlaybookDeviationFinding],
    author_name: str = "CaseOps Legal AI",
    timestamp_iso: str | None = None,
) -> bytes:
    """Produce a genuine Microsoft Word Track-Changes + Margin-Comments `.docx` binary."""
    if source_docx_bytes is None:
        if not contract_text:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="Provide either docx_base64 or contract_text.",
            )
        source_docx_bytes = _build_base_docx_from_text(contract_text)

    try:
        doc = DocxDocument(io.BytesIO(source_docx_bytes))
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=f"Invalid .docx file: {redact_provider_error(exc)}",
        ) from exc

    iso_date = timestamp_iso or datetime.now(UTC).replace(microsecond=0).isoformat().replace(
        "+00:00", "Z"
    )
    rev_counter = [100]
    comments_to_write: list[tuple[int, str]] = []

    non_Empty_paras = [p for p in doc.paragraphs if p.text.strip()]

    for finding in findings:
        if finding.status == "deviation" and finding.matched_paragraph_index is not None:
            if 0 <= finding.matched_paragraph_index < len(non_Empty_paras):
                target_para = non_Empty_paras[finding.matched_paragraph_index]
                diff_tokens = finding.word_diff or compute_word_level_diff(
                    target_para.text, finding.proposed_rewrite
                )
                _inject_track_changes_into_paragraph(
                    target_para._p,  # noqa: SLF001
                    diff_tokens,
                    author=author_name,
                    iso_date=iso_date,
                    rev_counter=rev_counter,
                    comment_id=finding.comment_id,
                )
                if finding.comment_id is not None:
                    comments_to_write.append(
                        (
                            finding.comment_id,
                            (
                                f"[{finding.severity.upper()} | {finding.rule_name}] "
                                f"{finding.negotiation_rationale}"
                            ),
                        )
                    )
        elif finding.status == "missing_protection":
            added_para = doc.add_paragraph()
            ins_tokens = [WordDiffToken(op="insert", text=finding.proposed_rewrite)]
            _inject_track_changes_into_paragraph(
                added_para._p,  # noqa: SLF001
                ins_tokens,
                author=author_name,
                iso_date=iso_date,
                rev_counter=rev_counter,
                comment_id=finding.comment_id,
            )
            if finding.comment_id is not None:
                comments_to_write.append(
                    (
                        finding.comment_id,
                        (
                            f"[MISSING PROTECTION | {finding.rule_name}] "
                            f"{finding.negotiation_rationale}"
                        ),
                    )
                )

    staged = io.BytesIO()
    doc.save(staged)
    return _wire_comments_part_in_docx_zip(
        staged.getvalue(),
        comments_to_write,
        author=author_name,
        iso_date=iso_date,
    )


def inspect_ooxml_redline_docx(docx_bytes: bytes) -> OoxmlRedlineInspectionReport:
    """Lossless round-trip OOXML parser inspecting `<w:ins>`, `<w:del>`, and `word/comments.xml`."""
    try:
        zf = zipfile.ZipFile(io.BytesIO(docx_bytes), "r")
    except zipfile.BadZipFile as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Invalid DOCX zip structure.",
        ) from exc

    with zf:
        names = set(zf.namelist())
        has_comments_part = "word/comments.xml" in names
        has_comments_rel = False
        has_comments_ct = False

        if "[Content_Types].xml" in names:
            ct_root = DefusedET.fromstring(zf.read("[Content_Types].xml"))
            has_comments_ct = any(
                el.attrib.get("PartName") == "/word/comments.xml"
                and el.attrib.get("ContentType") == COMMENTS_CONTENT_TYPE
                for el in ct_root
                if el.tag.endswith("Override")
            )

        if "word/_rels/document.xml.rels" in names:
            rels_root = DefusedET.fromstring(zf.read("word/_rels/document.xml.rels"))
            has_comments_rel = any(
                el.attrib.get("Type") == COMMENTS_REL_TYPE
                for el in rels_root
                if el.tag.endswith("Relationship")
            )

        doc_root = DefusedET.fromstring(zf.read("word/document.xml"))
        w_p = f"{{{W_NS_URI}}}p"
        w_ins = f"{{{W_NS_URI}}}ins"
        w_del = f"{{{W_NS_URI}}}del"
        w_t = f"{{{W_NS_URI}}}t"
        w_del_text = f"{{{W_NS_URI}}}delText"
        w_id_attr = f"{{{W_NS_URI}}}id"
        w_author_attr = f"{{{W_NS_URI}}}author"
        w_date_attr = f"{{{W_NS_URI}}}date"
        w_c_start = f"{{{W_NS_URI}}}commentRangeStart"
        w_c_end = f"{{{W_NS_URI}}}commentRangeEnd"

        revisions: list[OoxmlRevisionInspectionEntry] = []
        active_comments: dict[str, list[str]] = {}
        anchored_by_cid: dict[str, str] = {}

        for p_idx, p_el in enumerate(doc_root.iter(w_p)):
            for elem in p_el.iter():
                if elem.tag == w_c_start:
                    cid = elem.attrib.get(w_id_attr, "")
                    if cid:
                        active_comments[cid] = []
                elif elem.tag == w_c_end:
                    cid = elem.attrib.get(w_id_attr, "")
                    if cid in active_comments:
                        anchored_by_cid[cid] = "".join(active_comments.pop(cid)).strip()
                elif elem.tag in {w_t, w_del_text} and elem.text:
                    for buf in active_comments.values():
                        buf.append(elem.text)

            for child in p_el:
                if child.tag == w_ins:
                    txt = "".join(t.text for t in child.iter(w_t) if t.text)
                    revisions.append(
                        OoxmlRevisionInspectionEntry(
                            revision_id=child.attrib.get(w_id_attr, ""),
                            kind="insertion",
                            author=child.attrib.get(w_author_attr, ""),
                            date=child.attrib.get(w_date_attr),
                            text=txt,
                            paragraph_index=p_idx,
                        )
                    )
                elif child.tag == w_del:
                    txt = "".join(t.text for t in child.iter(w_del_text) if t.text)
                    revisions.append(
                        OoxmlRevisionInspectionEntry(
                            revision_id=child.attrib.get(w_id_attr, ""),
                            kind="deletion",
                            author=child.attrib.get(w_author_attr, ""),
                            date=child.attrib.get(w_date_attr),
                            text=txt,
                            paragraph_index=p_idx,
                        )
                    )

        comments: list[OoxmlCommentInspectionEntry] = []
        if has_comments_part:
            c_root = DefusedET.fromstring(zf.read("word/comments.xml"))
            w_comment = f"{{{W_NS_URI}}}comment"
            for c_el in c_root.iter(w_comment):
                cid = c_el.attrib.get(w_id_attr, "")
                c_text = "".join(t.text for t in c_el.iter(w_t) if t.text).strip()
                comments.append(
                    OoxmlCommentInspectionEntry(
                        comment_id=cid,
                        author=c_el.attrib.get(w_author_attr, ""),
                        date=c_el.attrib.get(w_date_attr),
                        text=c_text,
                        anchored_text=anchored_by_cid.get(cid, ""),
                    )
                )

    ins_count = sum(1 for r in revisions if r.kind == "insertion")
    del_count = sum(1 for r in revisions if r.kind == "deletion")
    return OoxmlRedlineInspectionReport(
        insertion_count=ins_count,
        deletion_count=del_count,
        comment_count=len(comments),
        has_comments_xml_part=has_comments_part,
        has_comments_relationship=has_comments_rel,
        has_comments_content_type=has_comments_ct,
        revisions=revisions,
        comments=comments,
    )


def run_playbook_ooxml_redline(
    session: Session,
    *,
    context: SessionContext,
    payload: PlaybookRedlineRequest,
) -> tuple[PlaybookRedlineResponse, bytes]:
    """End-to-end Playbook evaluation + genuine OOXML Track-Changes `.docx` generation."""
    raw_docx_bytes: bytes | None = None
    if payload.docx_base64:
        try:
            raw_docx_bytes = base64.b64decode(payload.docx_base64, validate=True)
        except Exception as exc:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Invalid base64 encoding for docx_base64.",
            ) from exc
        validate_docx_archive_bytes(raw_docx_bytes, filename=payload.filename or "redline.docx")

    if raw_docx_bytes is None and not (payload.contract_text and payload.contract_text.strip()):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Provide either contract_text or docx_base64.",
        )

    if raw_docx_bytes is None:
        raw_docx_bytes = _build_base_docx_from_text(payload.contract_text or "")

    try:
        parsed_doc = DocxDocument(io.BytesIO(raw_docx_bytes))
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=f"Cannot read .docx payload: {redact_provider_error(exc)}",
        ) from exc

    paragraphs = [p.text.strip() for p in parsed_doc.paragraphs if p.text.strip()]
    full_text = "\n\n".join(paragraphs)

    tenant_rules: list[TenantContractPlaybookRule] = []
    if payload.playbook_id:
        playbook = session.scalar(
            select(TenantContractPlaybook).where(
                TenantContractPlaybook.id == payload.playbook_id,
                TenantContractPlaybook.company_id == context.company.id,
            )
        )
        if playbook is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Playbook not found.")
        tenant_rules = list(
            session.scalars(
                select(TenantContractPlaybookRule).where(
                    TenantContractPlaybookRule.playbook_id == playbook.id,
                    TenantContractPlaybookRule.is_archived.is_(False),
                )
            )
        )

    findings = evaluate_contract_against_playbook(
        paragraphs,
        party_stance=payload.party_stance,
        tenant_rules=tenant_rules,
    )
    redlined_bytes = generate_ooxml_redline_docx(
        source_docx_bytes=raw_docx_bytes,
        findings=findings,
        author_name=payload.author_name,
    )
    inspection = inspect_ooxml_redline_docx(redlined_bytes)
    toa = build_table_of_authorities(full_text)

    compliant_count = sum(1 for f in findings if f.status == "compliant")
    deviation_count = sum(1 for f in findings if f.status == "deviation")
    missing_count = sum(1 for f in findings if f.status == "missing_protection")
    severity_weights = {"critical": 30, "high": 20, "medium": 10, "low": 4}
    risk_score = min(
        100,
        sum(
            severity_weights.get(f.severity, 10)
            for f in findings
            if f.status in {"deviation", "missing_protection"}
        ),
    )

    resp = PlaybookRedlineResponse(
        filename=payload.filename,
        party_stance=payload.party_stance,
        contract_type_key=payload.contract_type_key,
        overall_risk_score=risk_score,
        compliant_count=compliant_count,
        deviation_count=deviation_count,
        missing_protection_count=missing_count,
        findings=findings,
        ooxml_inspection=inspection,
        redlined_docx_base64=base64.b64encode(redlined_bytes).decode("ascii"),
        table_of_authorities=toa,
    )
    return resp, redlined_bytes


# ---------------------------------------------------------------------------
# 5. Style-Preserving .docx Import into CaseOps Drafting Studio
# ---------------------------------------------------------------------------


def resolve_or_create_drafting_matter(
    session: Session,
    context: SessionContext,
    matter_id: str | None,
) -> Matter:
    """Resolve an accessible operational Matter for Draft persistence, honoring Ethical Walls."""
    if matter_id:
        level = effective_matter_access_level(session, context, matter_id)
        if level is None:
            record_from_context(
                session,
                context,
                action="access_denied",
                target_type="matter",
                target_id=matter_id,
                matter_id=matter_id,
                result=AuditResult.DENIED,
                metadata={"reason": "draft_import_on_walled_or_hidden_matter"},
            )
            session.commit()
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Matter not found.")
        if level == "view":
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Read-only matter access cannot create drafts.",
            )
        matter = session.scalar(
            select(Matter).where(
                Matter.id == matter_id,
                Matter.company_id == context.company.id,
            )
        )
        if matter is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Matter not found.")
        return matter

    # Reuse existing accessible Corporate Drafting matter or first operational accessible matter
    existing = session.scalar(
        select(Matter)
        .where(
            Matter.company_id == context.company.id,
            Matter.is_active.is_(True),
            visible_matters_filter(session, context=context),
        )
        .order_by(Matter.created_at.asc())
        .limit(1)
    )
    if existing is not None:
        lvl = effective_matter_access_level(session, context, existing)
        if lvl in {"edit", "manage"}:
            return existing

    # Create a dedicated Corporate & Commercial Drafting hub matter in the tenant workspace
    code = f"CORP-DRAFT-{uuid4().hex[:6].upper()}"
    created = Matter(
        company_id=context.company.id,
        assignee_membership_id=context.membership.id,
        responsible_lawyer_membership_id=context.membership.id,
        title="Corporate & Commercial Precedents Hub",
        matter_code=code,
        matter_type="Corporate & Commercial",
        practice_area="Corporate & Commercial",
        forum_level=MatterForumLevel.HIGH_COURT,
        status="intake",
        is_active=True,
    )
    session.add(created)
    session.flush()
    return created


def import_docx_into_draft(
    session: Session,
    *,
    context: SessionContext,
    payload: DocxImportToDraftRequest,
) -> DocxImportToDraftResponse:
    """Import a `.docx` preserving heading hierarchy, numbering, defined
    terms, and tables into a Draft."""
    try:
        raw_bytes = base64.b64decode(payload.docx_base64, validate=True)
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid base64 encoding for docx_base64.",
        ) from exc
    validate_docx_archive_bytes(raw_bytes, filename=payload.filename or "import.docx")

    try:
        doc = DocxDocument(io.BytesIO(raw_bytes))
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=f"Invalid .docx file: {redact_provider_error(exc)}",
        ) from exc

    imported_paragraphs: list[DocxImportedParagraph] = []
    md_blocks: list[str] = []
    defined_terms: list[str] = []
    seen_terms: set[str] = set()
    heading_count = 0
    list_counter = 0

    for idx, para in enumerate(doc.paragraphs):
        txt = para.text.strip()
        if not txt:
            continue

        style_name = para.style.name if para.style and para.style.name else "Normal"
        heading_lvl: int | None = None
        if style_name.lower().startswith("heading"):
            tail = style_name.split()[-1]
            if tail.isdigit():
                heading_lvl = min(6, max(1, int(tail)))
                heading_count += 1
        elif style_name.lower() == "title":
            heading_lvl = 1
            heading_count += 1

        # Check OOXML numbering properties (<w:numPr>) or explicit numbered clause prefix
        has_num_pr = para._p.find(f".//{{{W_NS_URI}}}numPr") is not None  # noqa: SLF001
        num_prefix: str | None = None
        if has_num_pr:
            list_counter += 1
            num_prefix = f"{list_counter}."
        else:
            list_counter = 0
            lead_token = txt.split(" ", 1)[0]
            if (
                len(lead_token) <= 12
                and any(ch.isdigit() for ch in lead_token)
                and lead_token.rstrip(".)").replace(".", "").isdigit()
            ):
                num_prefix = lead_token

        for term_match in _DEFINED_TERM_DOUBLE_QUOTE_RE.finditer(txt):
            term = term_match.group(1).strip()
            if term and term not in seen_terms:
                seen_terms.add(term)
                defined_terms.append(term)

        imported_paragraphs.append(
            DocxImportedParagraph(
                index=idx,
                style_name=style_name,
                heading_level=heading_lvl,
                numbering_prefix=num_prefix,
                text=txt,
            )
        )

        if heading_lvl is not None:
            md_blocks.append(f"{'#' * heading_lvl} {txt}")
        elif has_num_pr and num_prefix and not txt.startswith(num_prefix):
            md_blocks.append(f"{num_prefix} {txt}")
        else:
            md_blocks.append(txt)

    imported_tables: list[DocxImportedTable] = []
    for t_idx, table in enumerate(doc.tables):
        rows_data: list[list[str]] = []
        for row in table.rows:
            cells = [c.text.strip().replace("\n", " ") for c in row.cells]
            if any(cells):
                rows_data.append(cells)
        if rows_data:
            imported_tables.append(DocxImportedTable(table_index=t_idx, rows=rows_data))
            header = rows_data[0]
            md_table = [
                "| " + " | ".join(header) + " |",
                "| " + " | ".join("---" for _ in header) + " |",
            ]
            for r in rows_data[1:]:
                padded = (r + [""] * len(header))[: len(header)]
                md_table.append("| " + " | ".join(padded) + " |")
            md_blocks.append("\n".join(md_table))

    markdown_body = "\n\n".join(md_blocks).strip() or "# Imported Document"
    matter = resolve_or_create_drafting_matter(session, context, payload.matter_id)
    draft_title = (
        payload.title or payload.filename.rsplit(".", 1)[0] or "Imported DOCX Agreement"
    ).strip()[:255]

    draft = Draft(
        company_id=context.company.id,
        matter_id=matter.id,
        created_by_membership_id=context.membership.id,
        title=draft_title,
        draft_type=DraftType.OTHER,
        template_type="ooxml_docx_import",
        status=DraftStatus.DRAFT,
        review_required=True,
        facts_json=json.dumps(
            {
                "source_filename": payload.filename,
                "defined_terms": defined_terms[:40],
                "heading_count": heading_count,
                "table_count": len(imported_tables),
            },
            ensure_ascii=False,
        ),
    )
    session.add(draft)
    session.flush()

    version = DraftVersion(
        draft_id=draft.id,
        generated_by_membership_id=context.membership.id,
        revision=1,
        body=markdown_body,
        summary=(
            f"Style-preserving OOXML import from {payload.filename} "
            f"({len(imported_paragraphs)} paragraphs, {len(imported_tables)} tables)."
        ),
    )
    session.add(version)
    session.flush()
    draft.current_version_id = version.id

    record_from_context(
        session,
        context,
        action="draft.imported_ooxml",
        target_type="draft",
        target_id=draft.id,
        matter_id=matter.id,
        metadata={
            "paragraph_count": len(imported_paragraphs),
            "heading_count": heading_count,
            "table_count": len(imported_tables),
        },
    )
    session.commit()

    return DocxImportToDraftResponse(
        draft_id=draft.id,
        version_id=version.id,
        matter_id=matter.id,
        title=draft.title,
        paragraph_count=len(imported_paragraphs),
        heading_count=heading_count,
        table_count=len(imported_tables),
        defined_terms=defined_terms,
        paragraphs=imported_paragraphs,
        tables=imported_tables,
        markdown_body=markdown_body,
    )
