from __future__ import annotations

import json
import logging
import os
import re
import shutil
import subprocess
import zipfile
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path

from sqlalchemy.orm import Session

from caseops_api.core.redaction import redact_provider_error
from caseops_api.core.settings import get_settings
from caseops_api.db.models import (
    ContractAttachment,
    ContractAttachmentChunk,
    DocumentProcessingStatus,
    IpDocumentVersion,
    MatterAttachment,
    MatterAttachmentChunk,
    utcnow,
)
from caseops_api.services.document_storage import resolve_storage_path
from caseops_api.services.pdf_extraction import (
    copy_pdfium_image,
    pdfium_operation,
)
from caseops_api.services.pdf_extraction import extract_pdf_text as pdf_extract_text
from caseops_api.services.text_chunking import chunk_text as _chunk_text

logger = logging.getLogger(__name__)

TEXT_SUFFIXES = {".txt", ".md", ".csv", ".json", ".log", ".yaml", ".yml", ".xml", ".html", ".htm"}
IMAGE_SUFFIXES = {".png", ".jpg", ".jpeg", ".tif", ".tiff", ".bmp", ".webp"}
MAX_DOCX_BYTES = 32 * 1024 * 1024
MAX_DOCX_EXPANDED_BYTES = 64 * 1024 * 1024
MAX_DOCX_XML_PART_BYTES = 8 * 1024 * 1024
MAX_DOCX_OTHER_PART_BYTES = 32 * 1024 * 1024
MAX_DOCX_PARTS = 256
MAX_DOCX_EXTRACTED_CHARS = 1_000_000
MAX_DOCX_TEXT_SEGMENTS = 10_000
MAX_DOCX_CHUNKS = 2_000
HTML_TAG_PATTERN = re.compile(r"<[^>]+>")
PAGE_MARKER_PATTERN = re.compile(r"\[Page\s+(\d+)(?:\s*[-–]\s*\d+)?\]", re.IGNORECASE)
EPHEMERAL_ALLOWED_SUFFIXES = {".pdf", ".docx", ".txt", ".md"}


@dataclass(slots=True)
class ParsedDocument:
    status: str
    extracted_text: str | None
    chunks: list[str]
    error: str | None


def _normalize_whitespace(text: str) -> str:
    return "\n".join(line.rstrip() for line in text.replace("\r\n", "\n").splitlines()).strip()


def infer_page_number_from_chunk(
    content: str,
    chunk_index: int | None = None,
) -> int | None:
    """Extract a 1-based PDF page number from explicit `[Page N]` or `\\f` provenance."""
    _ = chunk_index
    if not content:
        return None
    marker = PAGE_MARKER_PATTERN.search(content)
    if marker is not None:
        page_num = int(marker.group(1))
        return page_num if page_num >= 1 else None
    if "\f" in content:
        leading_prefix = re.match(r"^[\s\f]*", content)
        leading = leading_prefix.group(0) if leading_prefix is not None else ""
        return leading.count("\f") + 1
    return None


def extract_pdf_pages_and_text(
    raw_text: str,
) -> tuple[list[tuple[int, str]], str, int]:
    """Split raw PDF text into `(page_number, clean_text)` pairs, formatted text, and page count.

    Single-page inputs without explicit `[Page N]` markers preserve their exact
    legacy normalized string so single-page extraction callers remain unchanged,
    while multi-page PDFs embed `[Page N]` markers for downstream citation and
    chunk page inference.
    """
    if not raw_text:
        return [], "", 0

    if "\f" in raw_text:
        trimmed = raw_text[:-1] if raw_text.endswith("\f") else raw_text
        raw_pages = trimmed.split("\f")
        page_count = max(1, len(raw_pages))
        pages = [
            (page_num, cleaned)
            for page_num, page_body in enumerate(raw_pages, start=1)
            if (cleaned := _normalize_whitespace(page_body))
        ]
        if not pages:
            return [], "", 0
        if page_count == 1 and not PAGE_MARKER_PATTERN.search(pages[0][1]):
            return pages, pages[0][1], 1
        formatted = "\n\n".join(f"[Page {page_num}]\n{body}" for page_num, body in pages)
        return pages, formatted, page_count

    explicit_matches = list(PAGE_MARKER_PATTERN.finditer(raw_text))
    if explicit_matches:
        pages = []
        max_page = 1
        for idx, match in enumerate(explicit_matches):
            page_num = int(match.group(1))
            if page_num < 1:
                continue
            max_page = max(max_page, page_num)
            start = match.end()
            end = (
                explicit_matches[idx + 1].start()
                if idx + 1 < len(explicit_matches)
                else len(raw_text)
            )
            cleaned = _normalize_whitespace(raw_text[start:end])
            if cleaned:
                pages.append((page_num, cleaned))
        if not pages:
            return [], "", 0
        formatted = "\n\n".join(f"[Page {page_num}]\n{body}" for page_num, body in pages)
        return pages, formatted, max(max_page, len(pages))

    cleaned = _normalize_whitespace(raw_text)
    if not cleaned:
        return [], "", 0
    return [(1, cleaned)], cleaned, 1


def _chunk_pdf_pages(
    pages: list[tuple[int, str]],
    *,
    page_count: int,
    had_explicit_markers: bool = False,
) -> list[str]:
    if not pages:
        return []
    if page_count <= 1 and not had_explicit_markers:
        return _chunk_text(pages[0][1])
    chunks: list[str] = []
    for page_num, body in pages:
        prefix = f"[Page {page_num}] "
        page_chunks = _chunk_text(body, max_size=max(500, 4000 - len(prefix)))
        for item in page_chunks:
            if PAGE_MARKER_PATTERN.match(item.lstrip()):
                chunks.append(item)
            else:
                chunks.append(f"{prefix}{item}")
    return chunks


def _load_text(path: Path, suffix: str) -> str:
    if suffix == ".json":
        raw = path.read_text(encoding="utf-8", errors="ignore")
        try:
            return json.dumps(json.loads(raw), indent=2, ensure_ascii=True)
        except json.JSONDecodeError:
            return raw

    raw = path.read_text(encoding="utf-8", errors="ignore")
    if suffix in {".html", ".htm"}:
        raw = HTML_TAG_PATTERN.sub(" ", raw)
    return raw


def _resolve_tesseract_command() -> str | None:
    settings = get_settings()
    return settings.tesseract_command or shutil.which("tesseract")


def _extract_pdf_with_docling(path: Path) -> str:
    """Use Docling to extract text + layout-aware structure from a PDF.

    Docling preserves tables, headings, and reading order better than
    pdfminer on multi-column / structured legal documents. We import
    lazily because the package pulls PyTorch (~600 MB) and only
    deployments that set ``CASEOPS_PDF_EXTRACTOR=docling`` pay that
    cost.

    Raises ImportError when the package is not installed; callers fall
    back to ``_extract_pdf_text``.
    """
    from docling.document_converter import DocumentConverter  # type: ignore[import-not-found]

    converter = DocumentConverter()
    result = converter.convert(source=str(path))
    # Markdown preserves headings + tables in a form that survives
    # _chunk_text() better than raw text does.
    return result.document.export_to_markdown()


def _extract_pdf_text(path: Path) -> str:
    backend = (os.environ.get("CASEOPS_PDF_EXTRACTOR") or "pdfminer").strip().lower()
    if backend == "docling":
        try:
            return _extract_pdf_with_docling(path)
        except ImportError:
            logger.warning(
                "CASEOPS_PDF_EXTRACTOR=docling but the docling package is not "
                "installed; falling back to pdfminer."
            )
        except Exception as exc:  # noqa: BLE001
            logger.warning("Docling extraction failed for %s: %s; falling back", path, exc)
    return pdf_extract_text(str(path))


def _run_tesseract(command: str, path: Path) -> str:
    try:
        completed = subprocess.run(
            [command, str(path), "stdout"],
            check=False,
            capture_output=True,
            text=True,
            timeout=60,
        )
    except subprocess.TimeoutExpired as exc:
        raise RuntimeError("Tesseract OCR timed out.") from exc
    if completed.returncode != 0:
        message = completed.stderr.strip() or completed.stdout.strip() or "Tesseract OCR failed."
        raise RuntimeError(message)
    return completed.stdout


def _extract_image_text(path: Path) -> str:
    command = _resolve_tesseract_command()
    if not command:
        raise RuntimeError("OCR is not configured yet because no tesseract binary is available.")
    return _run_tesseract(command, path)


def _extract_docx_text(path: Path) -> str:
    if path.stat().st_size > MAX_DOCX_BYTES:
        raise ValueError("DOCX exceeds the processing size limit.")
    with zipfile.ZipFile(path) as archive:
        entries = archive.infolist()
        if len(entries) > MAX_DOCX_PARTS:
            raise ValueError("DOCX contains too many archive parts.")
        expanded = 0
        for entry in entries:
            part_limit = (
                MAX_DOCX_XML_PART_BYTES
                if entry.filename.lower().endswith((".xml", ".rels"))
                else MAX_DOCX_OTHER_PART_BYTES
            )
            if entry.file_size > part_limit or entry.file_size > MAX_DOCX_EXPANDED_BYTES - expanded:
                raise ValueError("DOCX exceeds the expanded processing size limit.")
            part_size = 0
            with archive.open(entry) as stream:
                while chunk := stream.read(64 * 1024):
                    part_size += len(chunk)
                    expanded += len(chunk)
                    if part_size > part_limit or expanded > MAX_DOCX_EXPANDED_BYTES:
                        raise ValueError("DOCX exceeds the expanded processing size limit.")
    from docx import Document

    document = Document(str(path))
    parts: list[str] = []
    extracted_chars = 0

    def add_part(value: str) -> None:
        nonlocal extracted_chars
        if not value.strip():
            return
        extracted_chars += len(value) + 1
        if extracted_chars > MAX_DOCX_EXTRACTED_CHARS or len(parts) >= MAX_DOCX_TEXT_SEGMENTS:
            raise ValueError("DOCX exceeds the extracted text limit.")
        parts.append(value)

    for paragraph in document.paragraphs:
        add_part(paragraph.text)
    for table in document.tables:
        for row in table.rows:
            cells = []
            for cell in row.cells:
                value = " ".join(cell.text.split())
                if len(value) > MAX_DOCX_EXTRACTED_CHARS - extracted_chars:
                    raise ValueError("DOCX exceeds the extracted text limit.")
                cells.append(value)
            if any(cells):
                add_part(" | ".join(cells))
    return "\n".join(parts)


def _extract_scanned_pdf_text(path: Path) -> str:
    from caseops_api.services.ocr import ocr_pdf

    result = ocr_pdf(path)
    if result is None:
        # ocr_pdf returns None when no native OCR backend (rapidocr,
        # paddle, ...) is loadable. Keep OCR usable in slim container
        # builds that ship without OCR extras by falling back to the
        # legacy direct-tesseract path. Honors CASEOPS_OCR_MAX_PAGES /
        # CASEOPS_OCR_RENDER_DPI so the resource caps from the upload-
        # hardening pass still apply on the fallback.
        text = _extract_scanned_pdf_text_via_tesseract(path)
        if not text.strip():
            raise RuntimeError("OCR is not configured for scanned PDF extraction.")
        return text
    if not result.text.strip():
        scope = (
            f"{result.pages_processed}/{result.pages_total} pages"
            if result.pages_total
            else "0 pages"
        )
        suffix = " (truncated by configured OCR page cap)" if result.truncated else ""
        raise RuntimeError(f"OCR returned no accepted text after {scope}{suffix}.")
    return result.text


@pdfium_operation()
def _extract_scanned_pdf_text_via_tesseract(path: Path) -> str:
    """Last-resort tesseract fallback when ocr_pdf returns None.

    Returns "" if tesseract is unavailable or no page yields text; the
    caller treats empty as ``OCR is not configured``.
    """
    command = _resolve_tesseract_command()
    if not command:
        return ""

    import tempfile

    try:
        import pypdfium2 as pdfium  # type: ignore[import-not-found]
    except ImportError:
        return ""

    settings = get_settings()
    scale = settings.ocr_render_dpi / 72
    document = pdfium.PdfDocument(str(path))
    total_pages = min(len(document), settings.ocr_max_pages)
    page_slots: list[str] = []
    try:
        for page_index in range(total_pages):
            page = document.get_page(page_index)
            temp_path: Path | None = None
            try:
                bitmap = page.render(scale=scale)
                image = copy_pdfium_image(bitmap)
                try:
                    with tempfile.NamedTemporaryFile(suffix=".png", delete=False) as temp_file:
                        temp_path = Path(temp_file.name)
                    image.save(temp_path, format="PNG")
                    text = _normalize_whitespace(_run_tesseract(command, temp_path))
                finally:
                    image.close()
                    if temp_path is not None:
                        temp_path.unlink(missing_ok=True)
                page_slots.append(text)
            finally:
                page.close()
    finally:
        document.close()
    if not any(page_slots):
        return ""
    if total_pages > 1:
        return "\f".join(page_slots)
    return "\n\n".join(slot for slot in page_slots if slot)


def parse_attachment(storage_key: str, content_type: str | None) -> ParsedDocument:
    path = resolve_storage_path(storage_key)
    suffix = path.suffix.lower()

    if content_type and content_type.startswith("text/") or suffix in TEXT_SUFFIXES:
        text = _normalize_whitespace(_load_text(path, suffix))
        if not text:
            return ParsedDocument(
                status=DocumentProcessingStatus.FAILED,
                extracted_text=None,
                chunks=[],
                error="Readable text extraction returned an empty payload.",
            )
        return ParsedDocument(
            status=DocumentProcessingStatus.INDEXED,
            extracted_text=text,
            chunks=_chunk_text(text),
            error=None,
        )
    if (
        suffix == ".docx"
        or content_type == "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    ):
        try:
            text = _normalize_whitespace(_extract_docx_text(path))
        except Exception as exc:  # noqa: BLE001
            return ParsedDocument(
                status=DocumentProcessingStatus.FAILED,
                extracted_text=None,
                chunks=[],
                error=redact_provider_error(exc),
            )
        if not text:
            return ParsedDocument(
                status=DocumentProcessingStatus.FAILED,
                extracted_text=None,
                chunks=[],
                error="DOCX text extraction returned an empty payload.",
            )
        chunks = _chunk_text(text)
        if len(chunks) > MAX_DOCX_CHUNKS:
            return ParsedDocument(
                status=DocumentProcessingStatus.FAILED,
                extracted_text=None,
                chunks=[],
                error="DOCX exceeds the indexed chunk limit.",
            )
        return ParsedDocument(
            status=DocumentProcessingStatus.INDEXED,
            extracted_text=text,
            chunks=chunks,
            error=None,
        )
    if suffix == ".pdf" or content_type == "application/pdf":
        raw_pdf: str = ""
        try:
            raw_pdf = _extract_pdf_text(path)
        except Exception as exc:
            try:
                raw_pdf = _extract_scanned_pdf_text(path)
            except Exception as ocr_exc:
                return ParsedDocument(
                    status=DocumentProcessingStatus.NEEDS_OCR,
                    extracted_text=None,
                    chunks=[],
                    error=(
                        "PDF text extraction could not parse this file yet and OCR "
                        "is still required. "
                        f"{str(ocr_exc).strip() or str(exc).strip() or 'OCR is required.'}"
                    ),
                )
        had_explicit = bool(PAGE_MARKER_PATTERN.search(raw_pdf))
        pages, text, page_count = extract_pdf_pages_and_text(raw_pdf)
        if text:
            return ParsedDocument(
                status=DocumentProcessingStatus.INDEXED,
                extracted_text=text,
                chunks=_chunk_pdf_pages(
                    pages,
                    page_count=page_count,
                    had_explicit_markers=had_explicit,
                ),
                error=None,
            )
        try:
            raw_ocr = _extract_scanned_pdf_text(path)
        except Exception as exc:
            return ParsedDocument(
                status=DocumentProcessingStatus.NEEDS_OCR,
                extracted_text=None,
                chunks=[],
                error=(
                    "PDF has no extractable text yet and still requires OCR. "
                    f"{str(exc).strip() or 'OCR is required.'}"
                ).strip(),
            )
        had_explicit_ocr = bool(PAGE_MARKER_PATTERN.search(raw_ocr))
        ocr_pages, text, ocr_page_count = extract_pdf_pages_and_text(raw_ocr)
        if text:
            return ParsedDocument(
                status=DocumentProcessingStatus.INDEXED,
                extracted_text=text,
                chunks=_chunk_pdf_pages(
                    ocr_pages,
                    page_count=ocr_page_count,
                    had_explicit_markers=had_explicit_ocr,
                ),
                error=None,
            )
        return ParsedDocument(
            status=DocumentProcessingStatus.NEEDS_OCR,
            extracted_text=None,
            chunks=[],
            error="PDF OCR ran but did not return readable text.",
        )
    if content_type and content_type.startswith("image/") or suffix in IMAGE_SUFFIXES:
        try:
            text = _normalize_whitespace(_extract_image_text(path))
        except Exception as exc:
            return ParsedDocument(
                status=DocumentProcessingStatus.NEEDS_OCR,
                extracted_text=None,
                chunks=[],
                error=redact_provider_error(exc),
            )
        if text:
            return ParsedDocument(
                status=DocumentProcessingStatus.INDEXED,
                extracted_text=text,
                chunks=_chunk_text(text),
                error=None,
            )
        return ParsedDocument(
            status=DocumentProcessingStatus.NEEDS_OCR,
            extracted_text=None,
            chunks=[],
            error="OCR ran but did not return readable text.",
        )

    try:
        text = _normalize_whitespace(path.read_text(encoding="utf-8", errors="ignore"))
    except OSError as exc:
        return ParsedDocument(
            status=DocumentProcessingStatus.FAILED,
            extracted_text=None,
            chunks=[],
            error=str(exc),
        )

    if text and "\x00" not in text:
        return ParsedDocument(
            status=DocumentProcessingStatus.INDEXED,
            extracted_text=text,
            chunks=_chunk_text(text),
            error=None,
        )

    return ParsedDocument(
        status=DocumentProcessingStatus.FAILED,
        extracted_text=None,
        chunks=[],
        error="Unsupported file type for text extraction.",
    )


def index_matter_attachment(attachment: MatterAttachment) -> None:
    parsed = parse_attachment(attachment.storage_key, attachment.content_type)
    attachment.processing_status = parsed.status
    attachment.extracted_text = parsed.extracted_text
    attachment.extracted_char_count = len(parsed.extracted_text or "")
    attachment.extraction_error = parsed.error
    attachment.processed_at = utcnow()
    attachment.chunks = [
        MatterAttachmentChunk(
            chunk_index=index,
            content=chunk,
            token_count=len(chunk.split()),
        )
        for index, chunk in enumerate(parsed.chunks)
    ]


def embed_matter_attachment_chunks(
    session: Session,
    attachment: MatterAttachment,
    *,
    before_flush: Callable[[], None] | None = None,
) -> int:
    """Populate embedding_* columns on the attachment's chunks.

    Best-effort: if the embedding provider fails, the chunks remain
    indexed (so lexical retrieval still works) and this function
    returns 0. Returns the number of chunks embedded.
    """
    if not attachment.chunks:
        return 0
    try:
        from caseops_api.services.embeddings import (
            EmbeddingProviderError,
            build_provider,
        )
    except ImportError:
        return 0

    try:
        provider = build_provider()
    except EmbeddingProviderError:
        logger.warning(
            "embedding provider unavailable; matter attachment %s will be lexical-only",
            attachment.id,
        )
        return 0

    try:
        result = provider.embed([chunk.content for chunk in attachment.chunks])
    except EmbeddingProviderError as exc:
        logger.warning(
            "embedding call failed for matter attachment %s: %s",
            attachment.id,
            exc,
        )
        return 0

    # The provider call above can be arbitrarily slow. Callers that need a
    # parent-row lifecycle lock may acquire it here, after the external work
    # but before any ORM or pgvector write is flushed.
    if before_flush is not None:
        before_flush()

    now = utcnow()
    from caseops_api.services.corpus_ingest import (
        PGVECTOR_DIMENSIONS,
        _apply_pgvector_batch_for_matter,
        _encode_vector,
        _postgres_backend,
    )

    is_pg = _postgres_backend(session)
    pgvector_chunks: list[MatterAttachmentChunk] = []
    pgvector_vectors: list[list[float]] = []
    for chunk, vector in zip(attachment.chunks, result.vectors, strict=False):
        use_pgvector = is_pg and len(vector) == PGVECTOR_DIMENSIONS
        chunk.embedding_model = result.model
        chunk.embedding_dimensions = result.dimensions
        chunk.embedding_json = None if use_pgvector else _encode_vector(vector)
        chunk.embedded_at = now
        if use_pgvector:
            pgvector_chunks.append(chunk)
            pgvector_vectors.append(vector)

    if pgvector_chunks:
        session.flush()
        _apply_pgvector_batch_for_matter(
            session, chunks=pgvector_chunks, vectors=pgvector_vectors
        )
    return len(attachment.chunks)


def index_contract_attachment(attachment: ContractAttachment) -> None:
    parsed = parse_attachment(attachment.storage_key, attachment.content_type)
    attachment.processing_status = parsed.status
    attachment.extracted_text = parsed.extracted_text
    attachment.extracted_char_count = len(parsed.extracted_text or "")
    attachment.extraction_error = parsed.error
    attachment.processed_at = utcnow()
    attachment.chunks = [
        ContractAttachmentChunk(
            chunk_index=index,
            content=chunk,
            token_count=len(chunk.split()),
        )
        for index, chunk in enumerate(parsed.chunks)
    ]


def _document_text_quality_score(text: str | None) -> float:
    """Return a conservative, deterministic extraction-quality signal.

    This is not a legal-confidence score. It only prevents sparse or corrupted
    extraction from silently entering AI/search paths until a human reviews the
    original document or replaces the version.
    """
    if not text:
        return 0.0
    length = len(text)
    printable_ratio = sum(character.isprintable() for character in text) / length
    useful_ratio = sum(character.isalnum() or character.isspace() for character in text) / length
    density = min(length / 500, 1.0)
    return round(min(max(0.35 * printable_ratio + 0.25 * useful_ratio + 0.40 * density, 0), 1), 4)


def index_ip_document_version(version: IpDocumentVersion) -> None:
    parsed = parse_attachment(version.storage_key, version.content_type)
    version.processing_status = parsed.status
    version.extracted_text = parsed.extracted_text
    version.extracted_char_count = len(parsed.extracted_text or "")
    version.extraction_error = parsed.error
    version.processed_at = utcnow()
    version.ocr_quality_score = _document_text_quality_score(parsed.extracted_text)


def extract_ephemeral_document(
    path: Path,
    *,
    suffix: str | None = None,
) -> tuple[str, int]:
    """Extract clean text and page count from a temporary `.pdf`, `.docx`, `.txt`, or `.md` file."""
    resolved_suffix = (suffix or path.suffix).lower()
    if resolved_suffix not in EPHEMERAL_ALLOWED_SUFFIXES:
        raise ValueError(
            "Unsupported attachment format. Upload a PDF, DOCX, TXT, or Markdown file."
        )

    if resolved_suffix == ".pdf":
        raw_pdf = ""
        first_exc: Exception | None = None
        try:
            raw_pdf = _extract_pdf_text(path)
        except Exception as exc:  # noqa: BLE001
            first_exc = exc
        pages, formatted, page_count = extract_pdf_pages_and_text(raw_pdf)
        if not formatted:
            try:
                raw_ocr = _extract_scanned_pdf_text(path)
            except Exception as ocr_exc:  # noqa: BLE001
                detail = redact_provider_error(ocr_exc).strip() or (
                    redact_provider_error(first_exc).strip() if first_exc else ""
                )
                raise ValueError(
                    f"PDF has no extractable text ({detail or 'OCR required'})."
                ) from ocr_exc
            pages, formatted, page_count = extract_pdf_pages_and_text(raw_ocr)
        if not formatted or not pages:
            raise ValueError("PDF text extraction returned an empty payload.")
        return formatted, max(1, page_count)

    if resolved_suffix == ".docx":
        text = _normalize_whitespace(_extract_docx_text(path))
        if not text:
            raise ValueError("DOCX text extraction returned an empty payload.")
        return text, 1

    raw_text = _load_text(path, resolved_suffix)
    if "\f" in raw_text or PAGE_MARKER_PATTERN.search(raw_text):
        _pages, formatted, page_count = extract_pdf_pages_and_text(raw_text)
        if not formatted:
            raise ValueError("Readable text extraction returned an empty payload.")
        return formatted, max(1, page_count)
    cleaned = _normalize_whitespace(raw_text)
    if not cleaned:
        raise ValueError("Readable text extraction returned an empty payload.")
    return cleaned, 1
