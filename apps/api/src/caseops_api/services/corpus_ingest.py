"""Public legal corpus ingestion — Indian High Court and Supreme Court PDFs.

This service is deliberately streaming-friendly: the caller hands us one PDF
at a time (or a small batch) and we extract → chunk → embed → persist before
moving on. ``ingest_from_s3`` adds a batched S3 downloader on top that honours
a disk cap so hundreds of gigabytes never land on the workstation at once.

Assumptions:

- The two buckets we target are public and unsigned:
  ``s3://indian-high-court-judgments`` and
  ``s3://indian-supreme-court-judgments``. Both are anonymous-read.
- AuthorityDocument rows are *tenant-shared* — this is public law. Per-tenant
  overlays (internal notes, private precedents) live in separate tables and
  are out of scope here.
- Canonical dedup lets us re-run ingestion without duplicates.
"""
from __future__ import annotations

import hashlib
import logging
import os
import re
import shutil
import stat
import tarfile
import tempfile
import time
from collections import deque
from collections.abc import Iterable, Iterator
from dataclasses import dataclass, field
from datetime import UTC, date, datetime
from decimal import Decimal
from pathlib import Path
from typing import TYPE_CHECKING

import sqlalchemy as sa
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from caseops_api.core.settings import get_settings
from caseops_api.db.models import (
    AuthorityDocument,
    AuthorityDocumentChunk,
    AuthorityDocumentType,
    AuthorityIngestionRun,
    AuthorityIngestionStatus,
)
from caseops_api.services.authority_search_defaults import language_from_source_reference
from caseops_api.services.embeddings import (
    EmbeddingMoneyBudgetError,
    EmbeddingProvider,
    build_provider,
)
from caseops_api.services.matter_write_fence import require_read_only_upload_session
from caseops_api.services.security import _as_aware
from caseops_api.services.text_chunking import chunk_text as _chunk_text
from caseops_api.services.voyage_usage import VoyageDailyCapExceeded

if TYPE_CHECKING:
    from mypy_boto3_s3.client import S3Client  # pragma: no cover

logger = logging.getLogger(__name__)


HC_BUCKET = "indian-high-court-judgments"
SC_BUCKET = "indian-supreme-court-judgments"

# Reasonable cap per-chunk so embedding calls do not hit provider limits.
MAX_CHUNK_CHARS = 2400

# The S3 bucket partitions each year's PDFs by ``court=<state>_<court>/``:
# the state's code, then the eCourts code of its High Court (the number
# ``20261127_0006_seed_official_court_benches`` records for each court).
# `display` is the value we store on AuthorityDocument.court_name so
# retrieval can filter without depending on the S3 code. Every code is
# pinned to the source in tests/test_hc_court_catalog_source_folders_20261207.
HC_COURT_CATALOG: dict[str, dict[str, str]] = {
    "delhi":      {"code": "7_26",  "display": "Delhi High Court"},
    "bombay":     {"code": "27_1",  "display": "Bombay High Court"},
    "mumbai":     {"code": "27_1",  "display": "Bombay High Court"},  # alias
    "telangana":  {"code": "36_29", "display": "Telangana High Court"},
    "madras":     {"code": "33_10", "display": "Madras High Court"},
    "chennai":    {"code": "33_10", "display": "Madras High Court"},  # alias
    "karnataka":  {"code": "29_3",  "display": "Karnataka High Court"},
    "bangalore":  {"code": "29_3",  "display": "Karnataka High Court"},  # alias
    # The next batch maps the remaining codes we decoded; additions are
    # cheap so future sessions can extend without schema changes.
    "patna":      {"code": "10_8",  "display": "Patna High Court"},
    "calcutta":   {"code": "19_16", "display": "Calcutta High Court"},
    "kolkata":    {"code": "19_16", "display": "Calcutta High Court"},  # alias
    "allahabad":  {"code": "9_13",  "display": "Allahabad High Court"},
    "gujarat":    {"code": "24_17", "display": "Gujarat High Court"},
    "kerala":     {"code": "32_4",  "display": "Kerala High Court"},
    "punjab":     {"code": "3_22",  "display": "Punjab and Haryana High Court"},
    "punjab-haryana": {"code": "3_22", "display": "Punjab and Haryana High Court"},  # alias
    "rajasthan":  {"code": "8_9",   "display": "Rajasthan High Court"},
    "madhya-pradesh": {"code": "23_23", "display": "Madhya Pradesh High Court"},
    "jharkhand":  {"code": "20_7",  "display": "Jharkhand High Court"},
    "andhra-pradesh": {"code": "28_2", "display": "Andhra Pradesh High Court"},
    "tripura":    {"code": "16_20", "display": "Tripura High Court"},
    "meghalaya":  {"code": "17_21", "display": "Meghalaya High Court"},
    "manipur":    {"code": "14_25", "display": "Manipur High Court"},
    "sikkim":     {"code": "11_24", "display": "Sikkim High Court"},
    "uttarakhand": {"code": "5_15", "display": "Uttarakhand High Court"},
    "chhattisgarh": {"code": "22_18", "display": "Chhattisgarh High Court"},
    "himachal":   {"code": "2_5",   "display": "Himachal Pradesh High Court"},
    "himachal-pradesh": {"code": "2_5", "display": "Himachal Pradesh High Court"},  # alias
    "jammu-kashmir": {"code": "1_12", "display": "Jammu & Kashmir High Court"},
    "orissa":     {"code": "21_11", "display": "Orissa High Court"},
    "odisha":     {"code": "21_11", "display": "Orissa High Court"},  # alias
    "gauhati":    {"code": "18_6",  "display": "Gauhati High Court"},
    "guwahati":   {"code": "18_6",  "display": "Gauhati High Court"},  # alias
}


def resolve_hc_courts(names: list[str] | None) -> list[tuple[str, str]]:
    """Resolve human names to ``[(code, display)]``.

    Raises ValueError on unknown names so the CLI can surface a clear
    error instead of silently ingesting the wrong court.
    """
    if not names:
        return []
    resolved: list[tuple[str, str]] = []
    seen: set[str] = set()
    for raw in names:
        key = raw.strip().lower().replace("_", "-")
        if key not in HC_COURT_CATALOG:
            valid = ", ".join(sorted(HC_COURT_CATALOG.keys()))
            raise ValueError(
                f"Unknown HC court {raw!r}. Valid names: {valid}"
            )
        meta = HC_COURT_CATALOG[key]
        code = meta["code"]
        if code not in seen:
            resolved.append((code, meta["display"]))
            seen.add(code)
    return resolved


@dataclass
class IngestionSummary:
    total_files: int = 0
    processed_files: int = 0
    skipped_files: int = 0
    failed_files: int = 0
    inserted_documents: int = 0
    inserted_chunks: int = 0
    errors: list[str] = field(default_factory=list)
    stop_reason: str | None = None


@dataclass
class ParsedJudgment:
    """Raw bytes plus parsed metadata for a single court document."""

    title: str
    court_name: str
    forum_level: str
    document_type: AuthorityDocumentType
    decision_date: date | None
    case_reference: str | None
    canonical_key: str
    source: str
    adapter_name: str
    source_reference: str
    summary: str
    document_text: str
    cnr_number: str | None = None
    ocr_provider: str | None = None
    ocr_confidence_min: Decimal | None = None
    is_substantive_judgment: bool = True
    sensitivity_status: str = "public"
    raw_pdf_gcs_uri: str | None = None
    full_text_gcs_uri: str | None = None


# ---------------------------------------------------------------------------
# Metadata parsing — lightweight heuristics from filenames/paths
# ---------------------------------------------------------------------------


_DOCKET_RE = re.compile(
    r"(?P<type>WP|CRLP|CRLA|SA|RSA|LPA|CA|CS|CRR|OS|OA|SLP|WA|MA|AS|WPL|TA|RFA|MCA|OMP)"
    r"[\s(/_\-]*"
    r"(?:COMM|APPL|PIL|DB|SR|E|H|HC|CR|AD|L)?[\s(/_\-]*"
    r"(?P<number>\d{1,6})"
    r"[\s_\-]*(?:of|/|-|_)[\s_\-]*"
    r"(?P<year>(?:19|20)\d{2})",
    re.IGNORECASE,
)


def _guess_case_reference(stem: str) -> str | None:
    match = _DOCKET_RE.search(stem)
    if not match:
        return None
    return f"{match.group('type').upper()} {match.group('number')} / {match.group('year')}"


def _canonical_key_for(path: Path, court: str, year: int) -> str:
    raw = f"{court}|{year}|{path.name.lower()}|{path.stat().st_size}".encode()
    return hashlib.sha256(raw).hexdigest()[:40]


def parse_judgment_pdf(
    path: Path,
    *,
    court: str,
    forum_level: str,
    year: int,
    source_reference: str | None = None,
    court_display: str | None = None,
    archive: bool | None = None,
    allow_ocr: bool = True,
) -> ParsedJudgment | None:
    """Extract text + basic metadata from a judgment PDF.

    Falls back to OCR (see ``services/ocr.py``) when pdfminer's output is
    too sparse — typical for scanned HC filings — unless ``allow_ocr=False``
    is passed for latency-bounded interactive requests. Returns ``None`` when
    no meaningful text is extracted.
    """
    text = ""
    try:
        text = _extract_pdf_text(path)
    except Exception as exc:
        logger.warning("Could not extract text from %s: %s", path.name, exc)

    from caseops_api.services.judicial_case_graph import (
        classify_sensitivity_and_pii,
        classify_substantive_judgment,
        extract_cnr_candidates,
    )
    from caseops_api.services.ocr import ocr_pdf_tiered, should_fallback_to_ocr
    from caseops_api.services.retrieval import CID_ARTIFACT_RE, has_cid_encoding_artifacts

    ocr_note: str | None = None
    ocr_provider_used: str | None = "pdf_text_layer" if text.strip() else None
    ocr_conf_min: Decimal | None = None
    if allow_ocr and should_fallback_to_ocr(text):
        ocr_result = ocr_pdf_tiered(path)
        if ocr_result and ocr_result.text.strip():
            # When pdfminer produced non-empty CID-corrupted text, prefer OCR
            # output whenever OCR has fewer CID artifacts (or pdfminer was empty).
            pdf_cid_count = len(CID_ARTIFACT_RE.findall(text)) if text else 0
            ocr_cid_count = len(CID_ARTIFACT_RE.findall(ocr_result.text))
            if (
                not text.strip()
                or not has_cid_encoding_artifacts(text)
                or ocr_cid_count < pdf_cid_count
            ):
                text = ocr_result.text
                ocr_provider_used = ocr_result.provider
                accepted_confs = [p.confidence for p in ocr_result.pages if p.accepted]
                if accepted_confs:
                    ocr_conf_min = Decimal(f"{min(accepted_confs):.4f}")
                ocr_note = (
                    f"ocr:{ocr_result.provider} "
                    f"pages={ocr_result.pages_processed}/{ocr_result.pages_total}"
                )
                if ocr_result.truncated:
                    ocr_note += " truncated"

    if not text.strip():
        logger.warning(
            "No text extracted from %s (%s)",
            path.name,
            "even after OCR" if allow_ocr else "OCR disabled for fast path",
        )
        return None

    cleaned = _normalize_whitespace(text)
    title = _derive_title(path, cleaned)
    case_reference = _guess_case_reference(path.stem)
    decision_date = _guess_decision_date_from_filename(
        path.stem, default_year=year
    ) or _guess_decision_date(cleaned, default_year=year)
    canonical_key = _canonical_key_for(path, court, year)
    court_name = court_display or _court_display_name(court)
    summary = _short_summary(cleaned)
    if ocr_note:
        summary = f"[{ocr_note}] {summary}"

    cnr_candidates = extract_cnr_candidates(path.stem) or extract_cnr_candidates(cleaned[:6000])
    cnr_number = cnr_candidates[0] if cnr_candidates else None
    is_substantive, _ = classify_substantive_judgment(
        cleaned,
        document_type=AuthorityDocumentType.JUDGMENT.value,
    )
    sensitivity = classify_sensitivity_and_pii(
        cleaned,
        title=title,
        forum_level=forum_level,
    )

    raw_pdf_uri: str | None = None
    full_text_uri: str | None = None
    should_archive = get_settings().corpus_archive_enabled if archive is None else bool(archive)
    if should_archive:
        try:
            from caseops_api.services.corpus_archive import archive_judgment_artifacts

            receipt = archive_judgment_artifacts(
                court_slug=court,
                year=decision_date.year if decision_date else year,
                pdf_bytes=path.read_bytes(),
                full_text=cleaned,
            )
            raw_pdf_uri = receipt.raw_pdf_uri
            full_text_uri = receipt.full_text_uri
        except Exception as exc:
            logger.warning("Corpus archive skipped for %s: %s", path.name, exc)

    return ParsedJudgment(
        title=title,
        court_name=court_name,
        forum_level=forum_level,
        document_type=AuthorityDocumentType.JUDGMENT,
        decision_date=decision_date,
        case_reference=case_reference,
        canonical_key=canonical_key,
        source="ecourts-hc" if forum_level == "high_court" else "ecourts-sc",
        adapter_name="corpus-ingest",
        source_reference=source_reference or path.name,
        summary=summary,
        document_text=cleaned,
        cnr_number=cnr_number,
        ocr_provider=ocr_provider_used,
        ocr_confidence_min=ocr_conf_min,
        is_substantive_judgment=is_substantive,
        sensitivity_status=sensitivity.status,
        raw_pdf_gcs_uri=raw_pdf_uri,
        full_text_gcs_uri=full_text_uri,
    )


def _court_display_name(court: str) -> str:
    if court == "sc":
        return "Supreme Court of India"
    if court == "hc":
        return "High Court of India"
    return court


# Titles that the upstream PDFs like to put at the top of every page —
# not a case name. We want the real "X v. Y" line when possible, and if
# there isn't one, fall back to the filename rather than the banner.
_TITLE_BANNER_PATTERNS: tuple[re.Pattern[str], ...] = (
    re.compile(r"^\s*S\.?\s*C\.?\s*R\.?\b", re.IGNORECASE),  # "S.C.R."
    re.compile(r"SUPREME\s+COURT\s+REPORTS?", re.IGNORECASE),
    re.compile(r"INDIAN\s+LAW\s+REPORTS?", re.IGNORECASE),
    re.compile(r"^\s*(page\s*)?\d+(?:\s+of\s+\d+)?\s*$", re.IGNORECASE),
    re.compile(r"^\s*IN\s+THE\s+(HIGH\s+|SUPREME\s+)?COURT\s+OF\b", re.IGNORECASE),
    re.compile(r"^\s*BEFORE\s+THE\b", re.IGNORECASE),
    re.compile(r"^\s*REPORTABLE\s*$", re.IGNORECASE),
    re.compile(r"^\s*NON.REPORTABLE\s*$", re.IGNORECASE),
    re.compile(r"^\s*CORAM\b", re.IGNORECASE),
    re.compile(r"^\s*BENCH\s+AT\b", re.IGNORECASE),
    re.compile(r"^\s*(?:THE\s+)?HON(?:'|’)?BLE\b", re.IGNORECASE),
    re.compile(r"https?://|\bwww\.|ecourts\.gov\.in", re.IGNORECASE),
    re.compile(
        r"^\s*(?:DATED|Date\s+of\s+(?:decision|order|judgment|judgement|disposal)"
        r"|Reserved\s+on|Pronounced\s+on|Decided\s+on|Order\s+dated|Judgment\s+dated)\s*[:\-–—]",
        re.IGNORECASE,
    ),
    re.compile(r"^\s*\d{1,2}[./-]\d{1,2}[./-]\d{2,4}\s*$"),
)
_CASE_NAME_RE = re.compile(
    r"[A-Z][A-Za-z.&' ]{2,}\s+(?:v\.?|vs\.?|versus)\s+[A-Z][A-Za-z.&' ]{2,}",
    re.IGNORECASE,
)
_CITATION_SENTENCE_TITLE_RE = re.compile(
    r"(?:[\(\[]\s*(?:19|20)\d{2}\s*[\)\]]\s*(?:Supp\.?\s*)?\d*\s*"
    r"(?:S\.?\s*C\.?\s*C\.?|A\.?\s*I\.?\s*R\.?|S\.?\s*C\.?\s*R\.?|Cr\.?\s*L\.?\s*J\.?|SCALE|JT)\b)"
    r"|(?:\bAIR\s+(?:19|20)\d{2}\s+(?:SC|[A-Z]{2,5})\s+\d+\b)"
    r"|(?:^\s*(?:Supreme\s+Court|High\s+Court|this\s+Court|the\s+Court|as\s+held"
    r"|held|relying\s+on|following|in\s+the\s+case\s+of|see\s+also|vide|referred\s+to)\s+in\b)",
    re.IGNORECASE,
)


def _looks_like_banner(line: str) -> bool:
    return any(p.search(line) for p in _TITLE_BANNER_PATTERNS)


def _looks_like_citation_sentence(line: str) -> bool:
    """True when a line looks like a body citation to another precedent, not a cause title."""
    stripped = (line or "").strip()
    if not stripped:
        return False
    if _CITATION_SENTENCE_TITLE_RE.search(stripped):
        return True
    # Prose sentences that mention another case mid-sentence ("in Vishaka v. ...")
    if re.match(r"^(?:in|see|vide|per|cf\.?)\s+[A-Z]", stripped, re.IGNORECASE):
        return True
    return False


def _derive_title(path: Path, text: str) -> str:
    """Return the most useful title we can find for this judgment.

    Priority:
      0. Structured / multi-line / squashed HC or regional cause title via
         ``_extract_case_caption_from_text`` (handles Madras, Calcutta,
         Allahabad, Bombay, Karnataka, and Marathi/Hindi captions).
      1. First clean "X v. Y" line in the first ~80 lines (rejecting banners
         and precedent citation sentences).
      2. First non-banner, non-citation-sentence line between 10 and 220 chars.
      3. Filename stem as a last resort.
    """
    from caseops_api.services.authority_captions import _extract_case_caption_from_text

    extracted_caption = _extract_case_caption_from_text(text)
    if extracted_caption:
        return extracted_caption[:220]

    lines = [line.strip() for line in text.splitlines()]
    # Pass 1 — find an explicit "v." case name in the first 80 lines.
    for line in lines[:80]:
        if (
            10 <= len(line) <= 220
            and _CASE_NAME_RE.search(line)
            and not _looks_like_banner(line)
            and not _looks_like_citation_sentence(line)
        ):
            return line[:220]
    # Pass 2 — first non-banner line of reasonable length.
    for line in lines:
        if not (10 <= len(line) <= 220):
            continue
        if _looks_like_banner(line) or _looks_like_citation_sentence(line):
            continue
        return line[:220]
    # Pass 3 — filename as last resort.
    return path.stem.replace("_", " ")[:220]


_FILENAME_ISO_DATE_RE = re.compile(
    r"(?:^|[_\-])((?:19|20)\d{2})-(\d{2})-(\d{2})(?:$|[_\-])"
)


def _guess_decision_date_from_filename(stem: str, *, default_year: int) -> date | None:
    """Extract ISO decision date from eCourts filenames like ``UPHC01..._2026-05-06``."""
    match = _FILENAME_ISO_DATE_RE.search(stem or "")
    if not match:
        return None
    try:
        yr, month, day = int(match.group(1)), int(match.group(2)), int(match.group(3))
        if not (1940 <= yr <= default_year + 1):
            return None
        return date(yr, month, day)
    except ValueError:
        return None


def _guess_decision_date(text: str, *, default_year: int) -> date | None:
    """Return the parsed decision date or ``None`` when we can't be honest
    about it. The legacy fallback returned Jan 1 of the S3-prefix year,
    which silently synthesised ~73% of all dates; we'd rather show a
    blank and let operators backfill than mislead downstream UI and
    filters.

    ``default_year`` is used as a sanity range, not a fallback value.
    """
    # Common legal date patterns.
    patterns = [
        r"(\d{1,2})(?:st|nd|rd|th)?(?:\s+of)?\s+(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{4})",
        r"(\d{1,2})[./-](\d{1,2})[./-](\d{4})",
    ]
    months = {
        m.lower(): i
        for i, m in enumerate(
            [
                "January", "February", "March", "April", "May", "June",
                "July", "August", "September", "October", "November", "December",
            ],
            start=1,
        )
    }
    for pattern in patterns:
        match = re.search(pattern, text, re.IGNORECASE)
        if not match:
            continue
        try:
            groups = match.groups()
            if len(groups) == 3 and groups[1].isdigit():
                day, month, year = int(groups[0]), int(groups[1]), int(groups[2])
            else:
                day = int(groups[0])
                month = months[groups[1].lower()]
                year = int(groups[2])
            # Reject obvious OCR misreads (e.g. "1358-F Hyderabad Reg.").
            if not (1940 <= year <= default_year + 1):
                continue
            return date(year, month, day)
        except (ValueError, KeyError):
            continue
    return None


def _short_summary(text: str, *, max_chars: int = 600) -> str:
    snippet = " ".join(text.split())
    return snippet[:max_chars]


def _normalize_whitespace(text: str) -> str:
    # Strip NUL bytes first — some scanned / corrupted PDFs emit them
    # during pdfminer extraction or OCR, and PostgreSQL `text` columns
    # reject any string containing 0x00. Letting a NUL through crashes
    # the whole judgment insert mid-transaction; scrub at the source.
    text = text.replace("\x00", "")
    return re.sub(r"[\t\x0b\x0c\r]+", " ", text).strip()


def _extract_pdf_text(path: Path) -> str:
    # Keep this module import-light; the shared reader retains ordinary output.
    from caseops_api.services.pdf_extraction import extract_pdf_text

    return extract_pdf_text(path)


# ---------------------------------------------------------------------------
# Persistence + embedding
# ---------------------------------------------------------------------------


def _already_indexed(session: Session, canonical_key: str) -> bool:
    existing = session.scalar(
        select(AuthorityDocument.id).where(AuthorityDocument.canonical_key == canonical_key)
    )
    return existing is not None


def _already_indexed_source_reference(
    session: Session, *, source: str, source_reference: str
) -> bool:
    existing = session.scalar(
        select(AuthorityDocument.id)
        .where(AuthorityDocument.source == source)
        .where(AuthorityDocument.source_reference == source_reference)
    )
    return existing is not None


def _is_duplicate_canonical_key_error(exc: IntegrityError) -> bool:
    message = str(getattr(exc, "orig", exc))
    return "canonical_key" in message and (
        "uq_authority_document_canonical_key" in message
        or "UNIQUE constraint failed" in message
        or "duplicate key value violates unique constraint" in message
    )


def persist_judgment(
    session: Session,
    *,
    parsed: ParsedJudgment,
    embedding_provider: EmbeddingProvider,
    chunk_target_size: int = MAX_CHUNK_CHARS,
    link_docket: bool = False,
    skip_non_substantive_embeddings: bool | None = None,
) -> tuple[AuthorityDocument, list[AuthorityDocumentChunk]]:
    require_read_only_upload_session(
        session, detail="Corpus embedding requires a session without caller-owned writes."
    )
    provider_name = getattr(embedding_provider, "name", "")
    skip_non_sub = (
        provider_name in {"voyage", "gemini"}
        if skip_non_substantive_embeddings is None
        else bool(skip_non_substantive_embeddings)
    )
    should_embed = parsed.sensitivity_status == "public" and (
        parsed.is_substantive_judgment or not skip_non_sub
    )
    chunks_text = (
        _chunk_text(parsed.document_text, target_size=chunk_target_size) if should_embed else []
    )
    header = _build_title_header(parsed) if should_embed else ""
    has_header = bool(header)
    if chunks_text and has_header:
        # Case-name queries need a dedicated metadata target beside the judgment prose.
        chunks_text = [header, *chunks_text]

    # Provider I/O precedes every source insert/flush and owns no database transaction.
    session.rollback()
    if (
        chunks_text
        and getattr(embedding_provider, "name", "") in {"voyage", "gemini"}
        and get_settings().effective_corpus_pipeline_budget_enabled
    ):
        from caseops_api.services.corpus_pipeline_budget import (
            CORPUS_STAGE_VOYAGE_EMBED,
            CorpusPipelineBudgetError,
            estimate_voyage_embed_minor,
            reserve_corpus_stage_spend,
        )

        # Conservative token estimate (~1 token per 3 UTF-8 bytes) before calling Voyage.
        estimated_tokens = max(
            1, sum(max(1, (len(chunk.encode("utf-8")) + 2) // 3) for chunk in chunks_text)
        )
        try:
            reserve_corpus_stage_spend(
                stage=CORPUS_STAGE_VOYAGE_EMBED,
                amount_minor=estimate_voyage_embed_minor(token_count=estimated_tokens),
                units=estimated_tokens,
            )
        except CorpusPipelineBudgetError as exc:
            raise EmbeddingMoneyBudgetError(str(exc)) from exc

    embed_result = embedding_provider.embed(chunks_text) if chunks_text else None
    document = AuthorityDocument(
        source=parsed.source,
        adapter_name=parsed.adapter_name,
        court_name=parsed.court_name,
        forum_level=parsed.forum_level,
        document_type=parsed.document_type,
        title=parsed.title,
        case_reference=parsed.case_reference,
        decision_date=parsed.decision_date,
        canonical_key=parsed.canonical_key,
        source_reference=parsed.source_reference,
        summary=parsed.summary,
        document_text=parsed.document_text,
        extracted_char_count=len(parsed.document_text),
        language=language_from_source_reference(parsed.source_reference),
        cnr_number=parsed.cnr_number,
        raw_pdf_gcs_uri=parsed.raw_pdf_gcs_uri,
        full_text_gcs_uri=parsed.full_text_gcs_uri,
        ocr_provider=parsed.ocr_provider,
        ocr_confidence_min=parsed.ocr_confidence_min,
        is_substantive_judgment=parsed.is_substantive_judgment,
        sensitivity_status=parsed.sensitivity_status,
        takedown_status="active",
        ingested_at=datetime.now(UTC),
    )
    session.add(document)
    session.flush()

    if link_docket or (
        parsed.cnr_number
        and session.bind is not None
        and sa.inspect(session.bind).has_table("public_case_dockets")
    ):
        from caseops_api.services.judicial_case_graph import (
            PublicDocketUpsertInput,
            extract_fir_and_statutes,
            extract_impugned_order_references,
            upsert_public_case_docket,
        )

        fir_details, statutes = extract_fir_and_statutes(parsed.document_text)
        lineage_refs = extract_impugned_order_references(
            parsed.document_text,
            own_cnr=parsed.cnr_number,
            own_case_number=parsed.case_reference,
        )
        upsert_public_case_docket(
            session,
            PublicDocketUpsertInput(
                court_name=parsed.court_name,
                forum_level=parsed.forum_level,
                source_key=parsed.source,
                cnr_number=parsed.cnr_number,
                case_number=parsed.case_reference,
                case_title=parsed.title,
                decision_date=parsed.decision_date,
                acts_sections=statutes or None,
                fir_details=fir_details,
                sensitivity_status=parsed.sensitivity_status,
                lineage_refs=lineage_refs,
            ),
            link_authority_document=document,
        )

    if embed_result is None:
        return document, []

    is_pg = _postgres_backend(session)
    chunk_rows: list[AuthorityDocumentChunk] = []
    pgvector_chunks: list[AuthorityDocumentChunk] = []
    pgvector_vectors: list[list[float]] = []
    for idx, (content, vector) in enumerate(zip(chunks_text, embed_result.vectors, strict=False)):
        use_pgvector = is_pg and len(vector) == PGVECTOR_DIMENSIONS
        chunk = AuthorityDocumentChunk(
            authority_document_id=document.id,
            chunk_index=idx,
            content=content,
            token_count=len(content.split()),
            embedding_model=embed_result.model,
            embedding_dimensions=embed_result.dimensions,
            embedding_json=None if use_pgvector else _encode_vector(vector),
            embedded_at=datetime.now(UTC),
            chunk_role="metadata" if has_header and idx == 0 else None,
        )
        session.add(chunk)
        chunk_rows.append(chunk)
        if use_pgvector:
            pgvector_chunks.append(chunk)
            pgvector_vectors.append(vector)

    # Best-effort pgvector sync. SQLite tests and non-1024 synthetic vectors
    # keep embedding_json and skip the fixed-width pgvector column update.
    if pgvector_chunks:
        session.flush()
        _apply_pgvector_batch(session, chunks=pgvector_chunks, vectors=pgvector_vectors)
    return document, chunk_rows


_CASE_NAME_SIGNAL_INGEST = ("v.", " vs ", "versus", "v/s")


def _build_title_header(parsed: ParsedJudgment) -> str:
    """Compact header for a synthetic chunk 0 — title + case-ref + court + date.

    Embedded as a stand-alone chunk so case-name queries (short, proper-noun
    heavy) have a concentrated cosine target rather than hunting through
    prose. Order is semantic weight: the title itself carries the most
    signal, the citation anchors it, the court disambiguates same-name
    petitions across jurisdictions, the date settles ties.

    Quality gate: returns ``""`` (→ caller skips the chunk) when the
    ingest-time title is a filename placeholder or citation-only string
    (no "v." / "vs" / "versus"). Ingest has no parties_json yet — better
    no title-chunk than a noisy one. The post-Layer-2 refresh pass in
    `caseops-backfill-title-chunks --refresh` will add the chunk once
    real metadata exists.
    """
    title = (parsed.title or "").strip()
    if not any(s in title.lower() for s in _CASE_NAME_SIGNAL_INGEST):
        return ""
    parts = [
        parsed.title,
        parsed.case_reference,
        parsed.court_name,
        parsed.decision_date.isoformat() if parsed.decision_date else None,
    ]
    return "\n".join(p.strip() for p in parts if p and p.strip())


PGVECTOR_DIMENSIONS = 1024


def _encode_vector(vector: list[float]) -> str:
    import json

    return json.dumps([round(float(v), 6) for v in vector], separators=(",", ":"))


def _postgres_backend(session: Session) -> bool:
    try:
        return session.bind is not None and session.bind.dialect.name == "postgresql"
    except Exception:
        return False


def _apply_pgvector_batch(
    session: Session,
    *,
    chunks: list[AuthorityDocumentChunk],
    vectors: list[list[float]],
) -> None:
    """Populate the pgvector column for Postgres deployments in one batch."""
    from sqlalchemy import text

    params = [
        {"vec": vector, "id": chunk.id}
        for chunk, vector in zip(chunks, vectors, strict=False)
    ]
    if not params:
        return
    session.execute(
        text(
            "UPDATE authority_document_chunks "
            "SET embedding_vector = :vec "
            "WHERE id = :id"
        ),
        params,
    )


def _apply_pgvector_batch_for_matter(
    session: Session,
    *,
    chunks: list,  # list[MatterAttachmentChunk] — untyped to avoid circular import
    vectors: list[list[float]],
) -> None:
    """Populate pgvector for matter_attachment_chunks on Postgres in one batch."""
    from sqlalchemy import text

    params = [
        {"vec": vector, "id": chunk.id}
        for chunk, vector in zip(chunks, vectors, strict=False)
    ]
    if not params:
        return
    session.execute(
        text(
            "UPDATE matter_attachment_chunks "
            "SET embedding_vector = :vec "
            "WHERE id = :id"
        ),
        params,
    )


# ---------------------------------------------------------------------------
# Ingestion orchestration
# ---------------------------------------------------------------------------


# SC corpus filename convention: ``S_<year>_<vol>_<startpg>_<endpg>_<LANG>.pdf``
# where LANG ∈ {EN, HIN, BEN, TAM, TEL, KAN, MAR, GUJ, PAN, ORI, URD, ASS, MAL}.
# HC files generally have no language tag. The matcher below extracts the
# 2-4-letter caps suffix immediately before ``.pdf``.
_LANG_SUFFIX_RE = re.compile(r"_([A-Z]{2,4})\.pdf$", re.IGNORECASE)


def _matches_language_filter(
    path: Path, allowed: tuple[str, ...] | None
) -> bool:
    """Return True if ``path`` should be kept under the language filter.

    No filter (None / empty) → keep everything (legacy behaviour).
    Filter set → keep files whose ``_<LANG>.pdf`` suffix matches AND files
    that have no recognisable language tag (e.g. HC ``WP_1234_of_2019.pdf``
    has no ``_<LANG>``, so we don't second-guess it). This means
    ``--language-suffix EN`` on a SC tar drops all ``_HIN/_BEN/...`` PDFs
    without breaking HC workflows that pass through untagged files.
    """
    if not allowed:
        return True
    m = _LANG_SUFFIX_RE.search(path.name)
    if m is None:
        return True
    return m.group(1).upper() in {s.upper() for s in allowed}


def ingest_local_directory(
    session: Session,
    *,
    directory: Path,
    court: str,
    forum_level: str,
    year: int,
    embedding_provider: EmbeddingProvider | None = None,
    limit: int | None = None,
    delete_after: bool = False,
    court_display: str | None = None,
    min_chars: int = 0,
    language_suffixes: tuple[str, ...] | None = None,
    max_new_documents: int | None = None,
    deadline_monotonic: float | None = None,
) -> IngestionSummary:
    """Walk ``directory`` for PDFs and ingest them one at a time.

    If ``delete_after`` is True, each PDF is unlinked from disk after its
    chunks are persisted. Use this when working against a downloaded batch
    that should not linger on the workstation.

    ``min_chars`` skips documents whose extracted text is below the
    threshold. Use this to drop 1-page stay orders, adjournment notes,
    and other procedural filings that otherwise pollute retrieval and
    burn embedding credit. A reasoned judgment is typically ≥ 4,000
    chars (~2 pages of extracted text). Default 0 keeps legacy behaviour.

    ``language_suffixes`` (e.g. ``("EN",)``) filters by the SC filename
    language tag BEFORE PDF parse + OCR. Avoids ~30s of wasted CPU per
    HIN/BEN/TAM PDF that would have been skipped at the OCR-unavailable
    fallback anyway. Files without a recognisable ``_<LANG>.pdf`` suffix
    pass through (HC convention).
    """
    require_read_only_upload_session(
        session, detail="Corpus ingestion requires a session without caller-owned writes."
    )
    embedder = embedding_provider or build_provider()
    summary = IngestionSummary()
    pdfs = sorted(p for p in directory.rglob("*.pdf") if p.is_file())
    if language_suffixes:
        before = len(pdfs)
        pdfs = [p for p in pdfs if _matches_language_filter(p, language_suffixes)]
        if before != len(pdfs):
            logger.info(
                "language filter %s: kept %d of %d PDFs",
                "+".join(language_suffixes), len(pdfs), before,
            )
    if limit is not None:
        pdfs = pdfs[:limit]
    summary.total_files = len(pdfs)

    run = AuthorityIngestionRun(
        adapter_name="corpus-ingest",
        status=AuthorityIngestionStatus.FAILED,
        source="ecourts-hc" if forum_level == "high_court" else "ecourts-sc",
        started_at=datetime.now(UTC),
        completed_at=datetime.now(UTC),
        summary=(
            f"{_court_display_name(court)} — year {year} — pending"
        ),
        imported_document_count=0,
    )
    session.add(run)
    # Commit only this driver's run marker before transport; no caller writes are admitted.
    session.commit()
    run_id = run.id
    session.rollback()

    for path in pdfs:
        if max_new_documents is not None and summary.inserted_documents >= max_new_documents:
            break
        if deadline_monotonic is not None and time.monotonic() >= deadline_monotonic:
            summary.stop_reason = "time_budget_reached"
            break
        try:
            canonical_key = _canonical_key_for(path, court, year)
            source = "ecourts-hc" if forum_level == "high_court" else "ecourts-sc"
            if _already_indexed(
                session,
                canonical_key,
            ) or _already_indexed_source_reference(
                session,
                source=source,
                source_reference=path.name,
            ):
                summary.skipped_files += 1
                if delete_after:
                    path.unlink(missing_ok=True)
                continue
            parsed = parse_judgment_pdf(
                path,
                court=court,
                forum_level=forum_level,
                year=year,
                court_display=court_display,
            )
            if parsed is None:
                summary.failed_files += 1
                continue
            if min_chars > 0 and len(parsed.document_text) < min_chars:
                # Short procedural orders add retrieval noise and cost
                # Voyage credits for no precedent-weight gain. Skip before
                # we chunk/embed, but record so the summary is honest.
                summary.skipped_files += 1
                if delete_after:
                    path.unlink(missing_ok=True)
                continue
            _, chunks = persist_judgment(
                session, parsed=parsed, embedding_provider=embedder
            )
            session.commit()
            summary.inserted_documents += 1
            summary.inserted_chunks += len(chunks)
            summary.processed_files += 1
        except EmbeddingMoneyBudgetError:
            session.rollback()
            summary.stop_reason = "ai_money_budget_denied"
            logger.warning("Corpus ingestion stopped: AI money budget denied further submission.")
            break
        except VoyageDailyCapExceeded as exc:
            session.rollback()
            summary.stop_reason = "voyage_daily_cap_exceeded"
            summary.errors.append(str(exc))
            logger.warning("Corpus ingestion stopped: %s", exc)
            break
        except IntegrityError as exc:
            session.rollback()
            if _is_duplicate_canonical_key_error(exc):
                summary.skipped_files += 1
                logger.info(
                    "Skipped duplicate corpus PDF after concurrent insert: %s",
                    path.name,
                )
                continue
            summary.failed_files += 1
            summary.errors.append(f"{path.name}: {exc}")
            logger.exception("Failed to ingest %s", path.name)
        except Exception as exc:
            session.rollback()
            summary.failed_files += 1
            summary.errors.append(f"{path.name}: {exc}")
            logger.exception("Failed to ingest %s", path.name)
        finally:
            if delete_after and summary.stop_reason is None:
                path.unlink(missing_ok=True)

    run = session.get(AuthorityIngestionRun, run_id, populate_existing=True)
    run.status = (
        AuthorityIngestionStatus.FAILED
        if summary.stop_reason and summary.stop_reason != "time_budget_reached"
        else AuthorityIngestionStatus.COMPLETED
    )
    run.completed_at = datetime.now(UTC)
    run.imported_document_count = summary.inserted_documents
    run.summary = (
        f"{_court_display_name(court)} / {year}: "
        f"processed={summary.processed_files} "
        f"inserted_docs={summary.inserted_documents} "
        f"inserted_chunks={summary.inserted_chunks} "
        f"skipped={summary.skipped_files} "
        f"failed={summary.failed_files} "
        f"stop_reason={summary.stop_reason or 'none'}"
    )
    session.commit()
    return summary


# ---------------------------------------------------------------------------
# S3 streaming ingestion
# ---------------------------------------------------------------------------


_BENCH_SEGMENT_RE = re.compile(r"(?:^|/)bench=([^/]+)(?:/|$)", re.IGNORECASE)
_COURT_SUBFOLDER_RE = re.compile(
    r"(?:^|/)court=([^/]+)/([^/]+)/[^/]+$",
    re.IGNORECASE,
)
_COURT_SEGMENT_RE = re.compile(r"(?:^|/)court=([^/]+)(?:/|$)", re.IGNORECASE)


def _bench_bucket_for_s3_key(key: str) -> str:
    """Derive a bench/sub-forum bucket key from an S3 object key."""
    m = _BENCH_SEGMENT_RE.search(key)
    if m is not None:
        return f"bench={m.group(1).lower()}"
    m = _COURT_SUBFOLDER_RE.search(key)
    if m is not None:
        return f"court={m.group(1).lower()}/{m.group(2).lower()}"
    m = _COURT_SEGMENT_RE.search(key)
    if m is not None:
        return f"court={m.group(1).lower()}"
    if "/" in key:
        return key.rsplit("/", 1)[0].lower()
    return ""


def interleave_s3_keys_by_bench(keys: Iterable[str]) -> list[str]:
    """Round-robin S3 object keys across bench folders.

    Prevents alphabetical sub-benches (e.g. ``hcaurdb``, Dharwad) from
    starving principal seats when ``--limit`` is applied.
    """
    buckets: dict[str, deque[str]] = {}
    for key in keys:
        bucket = _bench_bucket_for_s3_key(key)
        buckets.setdefault(bucket, deque()).append(key)
    if len(buckets) <= 1:
        return [item for queue in buckets.values() for item in queue]

    active = [queue for queue in buckets.values() if queue]
    interleaved: list[str] = []
    while active:
        next_round: list[deque[str]] = []
        for queue in active:
            interleaved.append(queue.popleft())
            if queue:
                next_round.append(queue)
        active = next_round
    return interleaved


def _iter_s3_keys(
    client: S3Client,
    *,
    bucket: str,
    prefix: str,
    suffix: str | None = None,
    limit: int | None = None,
) -> Iterator[str]:
    paginator = client.get_paginator("list_objects_v2")
    yielded = 0
    for page in paginator.paginate(Bucket=bucket, Prefix=prefix):
        for obj in page.get("Contents", []):
            key = obj["Key"]
            if suffix and not key.lower().endswith(suffix):
                continue
            yield key
            yielded += 1
            if limit is not None and yielded >= limit:
                return


def _open_s3_client():
    try:
        import boto3
        from botocore import UNSIGNED
        from botocore.client import Config
    except ImportError as exc:
        raise RuntimeError(
            "boto3 is not installed. Run 'uv add boto3' to enable S3 corpus "
            "ingestion.",
        ) from exc
    return boto3.client(
        "s3",
        config=Config(
            signature_version=UNSIGNED,
            connect_timeout=10,
            read_timeout=60,
            retries={"max_attempts": 10, "mode": "standard"},
        ),
        region_name="us-east-1",
    )


def _bytes_to_mb(n: int) -> float:
    return n / (1024 * 1024)


def _dir_size_mb(path: Path) -> float:
    total = 0
    for root, _dirs, files in os.walk(path):
        for f in files:
            try:
                total += (Path(root) / f).stat().st_size
            except OSError:
                continue
    return _bytes_to_mb(total)


_STAGING_SLOT = "caseops-corpus-staging"
# Bound local inventory work to twice the configured maximum HC batch (500).
_STAGING_SCAN_LIMIT = 1000


def _staging_inventory(root: Path, max_bytes: int) -> tuple[int, int, int]:
    """Count only owned staging candidates; never follow links or read file bodies."""
    candidates = files = total_bytes = inspected = 0
    pending = [(root, False)]
    while pending:
        directory, owned = pending.pop()
        with os.scandir(directory) as entries:
            for entry in entries:
                inspected += 1
                if inspected > _STAGING_SCAN_LIMIT:
                    raise ValueError("staging inventory entry bound exceeded")
                if not owned and not (
                    entry.name == _STAGING_SLOT
                    or entry.name.startswith(("caseops-hc-", "caseops-sc-"))
                ):
                    continue
                if not owned:
                    candidates += 1
                info = entry.stat(follow_symlinks=False)
                if stat.S_ISLNK(info.st_mode) or (
                    getattr(info, "st_file_attributes", 0)
                    & getattr(stat, "FILE_ATTRIBUTE_REPARSE_POINT", 0)
                ):
                    raise ValueError("staging inventory contains an alias")
                path = Path(entry.path)
                if not path.resolve().is_relative_to(root):
                    raise ValueError("staging inventory escaped its root")
                if stat.S_ISDIR(info.st_mode):
                    pending.append((path, True))
                elif stat.S_ISREG(info.st_mode):
                    files += 1
                    total_bytes += info.st_size
                    if total_bytes > max_bytes:
                        raise ValueError("staging inventory byte bound exceeded")
                else:
                    raise ValueError("staging inventory contains an unsupported entry")
    return candidates, files, total_bytes


def _staging_available(root: Path, max_workdir_mb: int, summary: IngestionSummary) -> bool:
    try:
        candidates, files, retained_bytes = _staging_inventory(
            root, max_workdir_mb * 1024 * 1024
        )
    except (OSError, ValueError):
        summary.stop_reason = "corpus_staging_unavailable"
        detail = (
            "Corpus staging inventory could not be safely bounded. Preserve retained sources; "
            "inspect the configured temp root before resuming."
        )
    else:
        if not candidates:
            return True
        summary.stop_reason = "corpus_staging_pending"
        detail = (
            f"Corpus staging has {candidates} pending candidate(s), {files} file(s), "
            f"{retained_bytes} bytes. Wait for active ingestion or resume retained PDFs "
            "with --path after billing recovery; clear only confirmed-empty owned workdirs."
        )
    summary.errors.append(detail)
    logger.warning("%s", detail)
    return False


def _create_staging_workdir(
    root: Path, prefix: str, max_workdir_mb: int, summary: IngestionSummary
) -> Path | None:
    if not _staging_available(root, max_workdir_mb, summary):
        return None
    slot = root / _STAGING_SLOT
    try:
        # Atomic mkdir admits only one remote batch under a root, including HC versus SC.
        slot.mkdir()
    except FileExistsError:
        summary.stop_reason = "corpus_staging_pending"
        summary.errors.append("Corpus staging is already occupied; no new source was downloaded.")
        return None
    try:
        return Path(tempfile.mkdtemp(prefix=prefix, dir=str(slot)))
    except OSError:
        slot.rmdir()  # Only the empty slot this call created; never recursive cleanup.
        raise


def _finish_staging_workdir(workdir: Path, root: Path, *, retain: bool) -> None:
    if retain:
        return
    slot = root / _STAGING_SLOT
    # Recursive cleanup is restricted to this call's direct, non-aliased mkdtemp child.
    if (
        slot.resolve() != slot
        or workdir.resolve() != workdir
        or workdir.parent != slot
        or not workdir.name.startswith(("caseops-hc-", "caseops-sc-"))
    ):
        logger.warning("Corpus staging cleanup refused an unexpected path; sources retained.")
        return
    shutil.rmtree(workdir, ignore_errors=True)
    try:
        slot.rmdir()
    except OSError:
        pass  # Nonempty/crashed work is retained and blocks the next remote admission.


_BENCH_KEY_RE = re.compile(r"/bench=([^/]+)/", re.IGNORECASE)
_CNR_PREFIX_RE = re.compile(r"^([A-Z]{4}\d{2})")


def _bench_bucket_for_s3_key(key: str) -> str:
    match = _BENCH_KEY_RE.search(key)
    if match:
        return match.group(1).strip().lower()
    stem = Path(key).name.upper()
    cnr = _CNR_PREFIX_RE.match(stem)
    if cnr:
        return cnr.group(1)
    return "default"


def select_bench_balanced_keys(keys: list[str], *, limit: int | None) -> list[str]:
    """Round-robin sample S3 keys across bench folders/CNR prefixes.

    Prevents multi-bench High Courts (e.g. Bombay, Karnataka, Madhya Pradesh,
    Rajasthan, Allahabad, Calcutta, Gauhati) from filling a per-year ``limit``
    solely from whichever bench sorts first alphabetically.
    """
    if not keys:
        return []
    buckets: dict[str, list[str]] = {}
    for key in keys:
        buckets.setdefault(_bench_bucket_for_s3_key(key), []).append(key)
    ordered_names = sorted(buckets.keys())
    selected: list[str] = []
    index = 0
    while True:
        added_any = False
        for name in ordered_names:
            items = buckets[name]
            if index < len(items):
                selected.append(items[index])
                added_any = True
                if limit is not None and len(selected) >= limit:
                    return selected
        if not added_any:
            break
        index += 1
    return selected


def _check_postgres_disk_headroom(
    session: Session,
    *,
    min_headroom_gb: float,
    capacity_gb: float,
) -> tuple[bool, float | None]:
    if min_headroom_gb <= 0 or not _postgres_backend(session):
        return True, None
    from sqlalchemy import text as sa_text

    size_bytes = session.scalar(sa_text("SELECT pg_database_size(current_database())"))
    if size_bytes is None:
        return True, None
    used_gb = float(size_bytes) / (1024.0**3)
    headroom_gb = capacity_gb - used_gb
    return headroom_gb >= min_headroom_gb, headroom_gb


def _filter_unindexed_hc_keys(
    session: Session,
    candidate_keys: list[str],
    *,
    limit: int | None,
) -> tuple[list[str], int]:
    """Skip already-indexed HC filenames via indexed source_reference before applying limit."""
    selected: list[str] = []
    skipped = 0
    chunk_size = 200
    try:
        for start in range(0, len(candidate_keys), chunk_size):
            chunk = candidate_keys[start : start + chunk_size]
            names = [Path(key).name for key in chunk]
            existing = set(
                session.scalars(
                    select(AuthorityDocument.source_reference)
                    .where(AuthorityDocument.source == "ecourts-hc")
                    .where(AuthorityDocument.source_reference.in_(names))
                ).all()
            )
            for key, name in zip(chunk, names, strict=True):
                if name in existing:
                    skipped += 1
                    continue
                selected.append(key)
                if limit is not None and len(selected) >= limit:
                    return selected, skipped
    finally:
        # Leave no open read transaction before staging/persistence fences.
        session.rollback()
    return selected, skipped


def ingest_hc_from_s3(
    session: Session,
    *,
    year: int,
    limit: int | None = 50,
    batch_size: int | None = None,
    max_workdir_mb: int | None = None,
    temp_root: Path | None = None,
    embedding_provider: EmbeddingProvider | None = None,
    hc_courts: list[tuple[str, str]] | None = None,
    min_chars: int = 0,
    language_suffixes: tuple[str, ...] | None = None,
    bench_balanced: bool = False,
    skip_existing_before_limit: bool = False,
    deadline_monotonic: float | None = None,
    min_disk_headroom_gb: float = 0.0,
    db_disk_capacity_gb: float = 200.0,
) -> IngestionSummary:
    """Stream High Court judgments for a given year from S3.

    When ``hc_courts`` is provided (``[(s3_code, display_name), …]``) the
    stream is constrained to those courts; otherwise all HCs in the year
    are in scope. Each court gets its own set of batches so the progress
    logs tell you where you are.

    When ``bench_balanced=True``, keys within each court/year are grouped by
    ``bench=<name>`` subfolder (or 6-char CNR establishment prefix) and sampled
    round-robin up to ``limit`` so principal seats are never starved.

    When ``skip_existing_before_limit=True``, already-indexed filenames are
    filtered out via the ``source_reference`` index BEFORE applying ``limit``
    so repeated nightly runs advance into genuinely new judgments.

    When ``min_disk_headroom_gb > 0`` on PostgreSQL, checks database headroom
    before each batch and stops cleanly with ``stop_reason="db_disk_headroom_low"``
    before exhausting Cloud SQL storage.
    """
    require_read_only_upload_session(
        session, detail="Corpus staging requires a session without caller-owned writes."
    )
    session.rollback()
    settings = get_settings()
    batch_size = batch_size or settings.corpus_ingest_batch_size
    max_workdir_mb = max_workdir_mb or settings.corpus_ingest_max_workdir_mb
    root = Path(temp_root or settings.corpus_ingest_temp_root or tempfile.gettempdir())
    root.mkdir(parents=True, exist_ok=True)
    root = root.resolve()
    overall = IngestionSummary()
    if not _staging_available(root, max_workdir_mb, overall):
        return overall
    headroom_ok, headroom_gb = _check_postgres_disk_headroom(
        session,
        min_headroom_gb=min_disk_headroom_gb,
        capacity_gb=db_disk_capacity_gb,
    )
    if not headroom_ok:
        overall.stop_reason = "db_disk_headroom_low"
        overall.errors.append(
            f"Database disk headroom ({headroom_gb:.1f} GB) is below minimum floor "
            f"({min_disk_headroom_gb:.1f} GB of {db_disk_capacity_gb:.1f} GB capacity)."
        )
        return overall
    embedder = embedding_provider or build_provider()

    client = _open_s3_client()
    scopes: list[tuple[str, str | None, str | None]]
    if hc_courts:
        scopes = [
            (f"data/pdf/year={year}/court={code}/", code, display)
            for code, display in hc_courts
        ]
    else:
        scopes = [(f"data/pdf/year={year}/", None, None)]

    for scope_prefix, scope_code, scope_display in scopes:
        if deadline_monotonic is not None and time.monotonic() >= deadline_monotonic:
            overall.stop_reason = "time_budget_reached"
            return overall
        scan_limit = (
            max(limit * 20, 50_000)
            if ((bench_balanced or skip_existing_before_limit) and limit is not None)
            else limit
        )
        raw_keys = list(
            _iter_s3_keys(
                client,
                bucket=HC_BUCKET,
                prefix=scope_prefix,
                suffix=".pdf",
                limit=scan_limit,
            )
        )
        if skip_existing_before_limit:
            candidates = (
                select_bench_balanced_keys(raw_keys, limit=None)
                if bench_balanced
                else raw_keys
            )
            keys, pre_skipped = _filter_unindexed_hc_keys(session, candidates, limit=limit)
            overall.skipped_files += pre_skipped
        else:
            keys = (
                select_bench_balanced_keys(raw_keys, limit=limit)
                if bench_balanced
                else raw_keys
            )
        overall.total_files += len(keys)
        court_label = scope_display or "all-courts"
        if not keys:
            logger.info("[hc/%s %s] nothing to ingest (empty prefix)", year, court_label)
            continue

        total_batches = max(1, (len(keys) + batch_size - 1) // batch_size)
        for batch_idx, batch_start in enumerate(
            range(0, len(keys), batch_size), start=1
        ):
            if deadline_monotonic is not None and time.monotonic() >= deadline_monotonic:
                overall.stop_reason = "time_budget_reached"
                return overall
            headroom_ok, headroom_gb = _check_postgres_disk_headroom(
                session,
                min_headroom_gb=min_disk_headroom_gb,
                capacity_gb=db_disk_capacity_gb,
            )
            if not headroom_ok:
                overall.stop_reason = "db_disk_headroom_low"
                overall.errors.append(
                    f"Database disk headroom ({headroom_gb:.1f} GB) dropped below "
                    f"{min_disk_headroom_gb:.1f} GB before batch {batch_idx}."
                )
                return overall
            batch = keys[batch_start : batch_start + batch_size]
            workdir = _create_staging_workdir(root, "caseops-hc-", max_workdir_mb, overall)
            if workdir is None:
                return overall
            retain_workdir = False
            logger.info(
                "[hc/%s %s] batch %d/%d — %d keys staged",
                year,
                court_label,
                batch_idx,
                total_batches,
                len(batch),
            )
            try:
                for key in batch:
                    if _dir_size_mb(workdir) > max_workdir_mb:
                        logger.warning(
                            "Workdir reached %.1f MB (cap %d MB); flushing early",
                            _dir_size_mb(workdir),
                            max_workdir_mb,
                        )
                        break
                    local_path = workdir / Path(key).name
                    try:
                        client.download_file(HC_BUCKET, key, str(local_path))
                    except Exception as exc:
                        overall.failed_files += 1
                        overall.errors.append(f"s3:{key}: {exc}")
                        continue

                # A failed finalization can raise after ingestion retained pending PDFs.
                retain_workdir = True
                batch_summary = ingest_local_directory(
                    session,
                    directory=workdir,
                    court="hc",
                    forum_level="high_court",
                    year=year,
                    embedding_provider=embedder,
                    delete_after=True,
                    court_display=scope_display,
                    min_chars=min_chars,
                    language_suffixes=language_suffixes,
                    deadline_monotonic=deadline_monotonic,
                )
                overall.processed_files += batch_summary.processed_files
                overall.skipped_files += batch_summary.skipped_files
                overall.failed_files += batch_summary.failed_files
                overall.inserted_documents += batch_summary.inserted_documents
                overall.inserted_chunks += batch_summary.inserted_chunks
                overall.errors.extend(batch_summary.errors)
                if batch_summary.stop_reason:
                    overall.stop_reason = batch_summary.stop_reason
                    if batch_summary.stop_reason == "time_budget_reached":
                        retain_workdir = False
                    else:
                        logger.warning(
                            "Corpus ingestion stopped; unprocessed PDFs retained at %s", workdir
                        )
                    return overall
                retain_workdir = False
                logger.info(
                    "[hc/%s %s] batch %d/%d done — processed=%d inserted=%d "
                    "skipped=%d failed=%d (totals: processed=%d inserted=%d)",
                    year,
                    court_label,
                    batch_idx,
                    total_batches,
                    batch_summary.processed_files,
                    batch_summary.inserted_documents,
                    batch_summary.skipped_files,
                    batch_summary.failed_files,
                    overall.processed_files,
                    overall.inserted_documents,
                )
            finally:
                _finish_staging_workdir(workdir, root, retain=retain_workdir)
        # scope code is informational; keep lint quiet in case it is unused
        _ = scope_code

    return overall


def ingest_sc_from_s3(
    session: Session,
    *,
    year: int,
    limit: int | None = 5,
    max_new_documents: int | None = None,
    deadline_monotonic: float | None = None,
    temp_root: Path | None = None,
    embedding_provider: EmbeddingProvider | None = None,
    max_workdir_mb: int | None = None,
    min_chars: int = 0,
    language_suffixes: tuple[str, ...] | None = None,
) -> IngestionSummary:
    """Stream Supreme Court tarballs for a year, extract + ingest + delete."""
    require_read_only_upload_session(
        session, detail="Corpus staging requires a session without caller-owned writes."
    )
    session.rollback()
    settings = get_settings()
    max_workdir_mb = max_workdir_mb or settings.corpus_ingest_max_workdir_mb
    root = Path(temp_root or settings.corpus_ingest_temp_root or tempfile.gettempdir())
    root.mkdir(parents=True, exist_ok=True)
    root = root.resolve()
    overall = IngestionSummary()
    if not _staging_available(root, max_workdir_mb, overall):
        return overall
    embedder = embedding_provider or build_provider()

    client = _open_s3_client()
    prefix = f"data/tar/year={year}/"
    keys = list(
        _iter_s3_keys(client, bucket=SC_BUCKET, prefix=prefix, suffix=".tar", limit=limit)
    )

    overall.total_files = len(keys)

    for key in keys:
        if max_new_documents is not None and overall.inserted_documents >= max_new_documents:
            break
        if deadline_monotonic is not None and time.monotonic() >= deadline_monotonic:
            overall.stop_reason = "time_budget_reached"
            return overall
        workdir = _create_staging_workdir(root, "caseops-sc-", max_workdir_mb, overall)
        if workdir is None:
            return overall
        retain_workdir = False
        try:
            tar_path = workdir / Path(key).name
            try:
                client.download_file(SC_BUCKET, key, str(tar_path))
            except Exception as exc:
                overall.failed_files += 1
                overall.errors.append(f"s3:{key}: {exc}")
                continue
            extract_dir = workdir / "extract"
            extract_dir.mkdir()
            try:
                with tarfile.open(tar_path) as tf:
                    _safe_extract_tar(tf, extract_dir)
            except Exception as exc:
                overall.failed_files += 1
                overall.errors.append(f"extract:{key}: {exc}")
                continue
            tar_path.unlink(missing_ok=True)
            if _dir_size_mb(workdir) > max_workdir_mb:
                overall.failed_files += 1
                overall.errors.append(
                    f"extract:{key}: workdir exceeded {max_workdir_mb} MB"
                )
                continue

            remaining_new = (
                max(0, max_new_documents - overall.inserted_documents)
                if max_new_documents is not None
                else None
            )
            retain_workdir = True
            batch_summary = ingest_local_directory(
                session,
                directory=extract_dir,
                court="sc",
                forum_level="supreme_court",
                year=year,
                embedding_provider=embedder,
                delete_after=True,
                min_chars=min_chars,
                language_suffixes=language_suffixes,
                max_new_documents=remaining_new,
                deadline_monotonic=deadline_monotonic,
            )
            overall.processed_files += batch_summary.processed_files
            overall.skipped_files += batch_summary.skipped_files
            overall.failed_files += batch_summary.failed_files
            overall.inserted_documents += batch_summary.inserted_documents
            overall.inserted_chunks += batch_summary.inserted_chunks
            overall.errors.extend(batch_summary.errors)
            if batch_summary.stop_reason:
                overall.stop_reason = batch_summary.stop_reason
                if batch_summary.stop_reason == "time_budget_reached":
                    retain_workdir = False
                else:
                    logger.warning(
                        "Corpus ingestion stopped; unprocessed PDFs retained at %s", workdir
                    )
                return overall
            retain_workdir = False
        finally:
            _finish_staging_workdir(workdir, root, retain=retain_workdir)

    return overall


def _safe_extract_tar(tf: tarfile.TarFile, dest: Path) -> None:
    """Extract a tar safely, rejecting path-traversal, absolute paths,
    and link members.

    The earlier implementation validated members in a loop and then
    called ``tf.extractall(dest)`` on the *whole* archive, which kept
    the link members in the extraction set. Worse, the traversal check
    used ``str.startswith()`` on resolved paths, which mis-classifies
    sibling-prefix attacks like ``C:\\extract`` vs ``C:\\extract-evil``
    as safe. Codex's 2026-04-19 cybersecurity review flagged both.

    Fixed implementation:

    - Reject absolute member names and ``..`` segments before any
      filesystem touch.
    - Use ``Path.is_relative_to(resolved_root)`` for the path-containment
      check — strict, not string-prefix.
    - Skip link members (``islnk()``/``issym()``) and device members
      entirely; we only extract regular files and directories.
    - Extract members one at a time so we control exactly which ones
      hit disk; never call ``extractall``.
    """
    resolved_root = dest.resolve()
    safe_members: list[tarfile.TarInfo] = []
    for member in tf.getmembers():
        name = member.name
        # Absolute paths bypass dest entirely.
        if Path(name).is_absolute() or name.startswith("/") or name.startswith("\\"):
            raise RuntimeError(f"Unsafe absolute path in tar: {name!r}")
        # Defence-in-depth — even if resolution would normalise it, refuse
        # explicit ``..`` so the rejection is loud and obvious.
        parts = Path(name).parts
        if any(part == ".." for part in parts):
            raise RuntimeError(f"Path traversal in tar: {name!r}")
        # Link / device members are common tar-bomb vectors. Always skip;
        # we never need them for legal-corpus archives.
        if member.islnk() or member.issym() or member.isdev() or member.isfifo():
            continue
        # Strict containment check via Path.is_relative_to. Sibling
        # prefixes (``/extract`` vs ``/extract-evil``) fail this where
        # str.startswith() would have accepted them.
        target = (dest / name).resolve()
        try:
            target.relative_to(resolved_root)
        except ValueError as exc:
            raise RuntimeError(f"Unsafe path in tar: {name!r}") from exc
        safe_members.append(member)
    # Extract the filtered set explicitly, member-by-member. Never call
    # extractall — that would re-include the rejected link/device
    # members from the archive.
    for member in safe_members:
        tf.extract(member, dest)


__all__ = [
    "HC_BUCKET",
    "HC_COURT_CATALOG",
    "IngestionSummary",
    "ParsedJudgment",
    "ReembedSummary",
    "SC_BUCKET",
    "ingest_hc_from_s3",
    "ingest_local_directory",
    "ingest_sc_from_s3",
    "interleave_s3_keys_by_bench",
    "parse_judgment_pdf",
    "persist_judgment",
    "reembed_corpus",
    "resolve_hc_courts",
]


@dataclass
class ReembedSummary:
    """Counters returned by `reembed_corpus` so the CLI can print a tidy summary."""

    scanned_chunks: int = 0
    reembedded_chunks: int = 0
    skipped_chunks: int = 0
    failed_chunks: int = 0
    errors: list[str] = field(default_factory=list)
    stop_reason: str | None = None


def _reembed_source_identity(chunk: AuthorityDocumentChunk) -> tuple:
    return (
        chunk.id,
        chunk.authority_document_id,
        chunk.chunk_index,
        chunk.content,
        chunk.embedding_model,
        chunk.embedding_dimensions,
        chunk.embedding_json,
        _as_aware(chunk.embedded_at),
    )


def reembed_corpus(
    session: Session,
    *,
    embedding_provider: EmbeddingProvider | None = None,
    batch_size: int = 64,
    target_model: str | None = None,
    force: bool = False,
    limit: int | None = None,
) -> ReembedSummary:
    """Recompute vector embeddings for previously-chunked authorities.

    Text stays put — this is the model-swap path from `docs/runbooks/
    corpus-ingest.md`. By default we only touch chunks whose
    ``embedding_model`` does not match the target (or is NULL), so
    re-running with the same model is a no-op. Pass ``force=True`` to
    recompute every row regardless.

    Returns counters, not rows, so the CLI can print a summary without
    loading the whole table.
    """
    require_read_only_upload_session(
        session, detail="Corpus reembedding requires a session without caller-owned writes."
    )
    provider = embedding_provider or build_provider()
    target = target_model or provider.model
    summary = ReembedSummary()
    is_pg = _postgres_backend(session)

    # Keyset-paginate by chunk id. If we paged with offset/limit the
    # UPDATEs inside the loop would rewrite rows out of the WHERE
    # predicate and the offset cursor would silently skip work (a bug
    # we hit the first time). Keyset on a stable id is immune to that.
    last_id: str | None = None
    while True:
        page_stmt = (
            select(AuthorityDocumentChunk)
            .order_by(AuthorityDocumentChunk.id)
            .limit(batch_size)
        )
        if not force:
            page_stmt = page_stmt.where(
                (AuthorityDocumentChunk.embedding_model.is_(None))
                | (AuthorityDocumentChunk.embedding_model != target)
            )
        if last_id is not None:
            page_stmt = page_stmt.where(AuthorityDocumentChunk.id > last_id)

        if limit is not None:
            remaining = limit - summary.scanned_chunks
            if remaining <= 0:
                break
            page_stmt = page_stmt.limit(min(batch_size, remaining))

        chunks = list(session.scalars(page_stmt))
        if not chunks:
            break
        last_id = chunks[-1].id
        summary.scanned_chunks += len(chunks)
        captured = [_reembed_source_identity(chunk) for chunk in chunks]
        session.rollback()
        try:
            embed_result = provider.embed([source[3] for source in captured])
        except EmbeddingMoneyBudgetError:
            summary.stop_reason = "ai_money_budget_denied"
            logger.warning("Corpus reembedding stopped: AI money budget denied further submission.")
            break
        except Exception as exc:  # pragma: no cover — provider-level failure path
            summary.failed_chunks += len(chunks)
            summary.errors.append(f"embed batch failed: {exc!r}")
            continue

        chunks = list(
            session.scalars(
                select(AuthorityDocumentChunk)
                .where(AuthorityDocumentChunk.id.in_([source[0] for source in captured]))
                .order_by(AuthorityDocumentChunk.id)
                .execution_options(populate_existing=True)
                .with_for_update()
            )
        )
        if [_reembed_source_identity(chunk) for chunk in chunks] != captured:
            session.rollback()
            summary.failed_chunks += len(captured)
            summary.errors.append(
                "Source chunks changed during embedding; vectors were not replaced."
            )
            continue

        pgvector_chunks: list[AuthorityDocumentChunk] = []
        pgvector_vectors: list[list[float]] = []
        for chunk, vector in zip(chunks, embed_result.vectors, strict=False):
            use_pgvector = is_pg and len(vector) == PGVECTOR_DIMENSIONS
            chunk.embedding_model = embed_result.model
            chunk.embedding_dimensions = embed_result.dimensions
            chunk.embedding_json = None if use_pgvector else _encode_vector(vector)
            chunk.embedded_at = datetime.now(UTC)
            session.add(chunk)
            summary.reembedded_chunks += 1
            if use_pgvector:
                pgvector_chunks.append(chunk)
                pgvector_vectors.append(vector)

        session.flush()
        if pgvector_chunks:
            _apply_pgvector_batch(session, chunks=pgvector_chunks, vectors=pgvector_vectors)
        session.commit()

    return summary
