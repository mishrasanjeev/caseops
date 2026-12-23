"""OCR fallback for scanned judgment PDFs.

Two provider paths:

- ``rapidocr``: pure-Python ONNX backend. No native binary, no admin rights.
  Apache-2.0. First use downloads ~100 MB of models. Slower than Tesseract
  on Latin-only text but handles mixed layouts and stamps well.
- ``tesseract``: calls out to the locally-installed Tesseract binary via
  ``pytesseract``. Fastest and most accurate for legal body text — *if*
  the user has Tesseract installed. We never try to install it from here.

The module is import-light: heavy dependencies (onnxruntime, rapidocr,
pytesseract, PIL) are imported only when the corresponding provider is
actually used. If a provider is missing we gracefully return no text and
let the ingester skip / flag the document.

Rendering uses ``pypdfium2`` (already a core dep) so we do not require
poppler on Windows.
"""
from __future__ import annotations

import logging
from dataclasses import dataclass, field
from pathlib import Path
from typing import Protocol

from caseops_api.core.settings import get_settings
from caseops_api.services.pdf_extraction import copy_pdfium_image, pdfium_operation

logger = logging.getLogger(__name__)


@dataclass
class OcrPageResult:
    """Per-page output from an OCR backend.

    ``confidence`` is the mean per-line / per-token recognition score in
    the range 0.0-1.0. Backends that don't expose confidence use 1.0 so
    pure-length filtering still works.
    """
    text: str
    confidence: float
    accepted: bool = True
    reject_reason: str | None = None


@dataclass
class OcrResult:
    text: str
    provider: str
    pages_processed: int
    pages_total: int
    truncated: bool
    # Sprint Q4 — per-page quality telemetry. Populated by every
    # backend so the ingester can log which pages were dropped and why.
    pages: list[OcrPageResult] = field(default_factory=list)
    pages_rejected: int = 0


class _OcrBackend(Protocol):
    name: str

    def ocr_pages(self, images: list[object], languages: str) -> list[OcrPageResult]:

        raise NotImplementedError


@pdfium_operation()
def _render_pdf_pages(
    path: Path, *, dpi: int, max_pages: int
) -> tuple[list[object], int, bool]:
    """Render each page of ``path`` to a PIL image. Returns (images, total_pages, truncated)."""
    try:
        import pypdfium2 as pdfium  # type: ignore[import-not-found]
    except ImportError as exc:  # pragma: no cover - core dep in pyproject
        raise RuntimeError("pypdfium2 is required for OCR rendering.") from exc

    scale = dpi / 72
    pdf = pdfium.PdfDocument(str(path))
    images: list[object] = []
    try:
        total = len(pdf)
        page_count = min(total, max_pages)
        for idx in range(page_count):
            page = pdf[idx]
            try:
                images.append(copy_pdfium_image(page.render(scale=scale)))
            finally:
                page.close()
    except BaseException:
        for image in images:
            image.close()
        raise
    finally:
        pdf.close()
    return images, total, page_count < total


# Sprint Q3 — handwriting retry band. First-pass rapidocr confidence
# inside this window AND with high per-line variance looks like a page
# the printed-text model half-recognised: a retry with the detection +
# recognition path explicitly on (wider beam / character set) sometimes
# recovers a cleaner read of a handwritten page. Outside this band
# we trust the first pass: above it is clean printed text, below it
# is unreadable and a second pass won't help.
_HANDWRITE_BAND_LOW = 0.25
_HANDWRITE_BAND_HIGH = 0.55
_HANDWRITE_VAR_THRESHOLD = 0.04  # ~ stddev 0.2 across per-line scores
_HANDWRITE_MIN_IMPROVEMENT = 0.05


def _score_variance(scores: list[float]) -> float:
    """Population variance of per-line scores. 0 for <2 scores."""
    if len(scores) < 2:
        return 0.0
    mean = sum(scores) / len(scores)
    return sum((s - mean) ** 2 for s in scores) / len(scores)


def _parse_rapidocr_result(result: object) -> tuple[list[str], list[float]]:
    """Normalise rapidocr's v2/v3 return shapes to (txts, scores)."""
    txts = getattr(result, "txts", None)
    scores = getattr(result, "scores", None)
    if txts is None:
        # Older API: list of (box, text, score) tuples.
        triples = [item for item in (result or []) if isinstance(item, tuple)]
        txts = [t[1] for t in triples]
        scores = [float(t[2]) for t in triples]
    return list(txts or []), [float(s) for s in (scores or [])]


class _RapidOcrBackend:
    name = "rapidocr"

    def __init__(self) -> None:
        try:
            from rapidocr import RapidOCR  # type: ignore[import-not-found]
        except ImportError as exc:
            raise RuntimeError(
                "The 'rapidocr' package is not installed. Run "
                "`uv sync --extra ocr` or set CASEOPS_OCR_PROVIDER=none.",
            ) from exc
        self._engine = RapidOCR()

    def _run_engine(self, arr: object, *, handwriting: bool) -> object:
        """Invoke rapidocr. ``handwriting=True`` asks for an explicit
        detect+recognise pass (wider beam / character set). Older
        rapidocr builds reject the kwargs — fall back to the plain call
        so a minor API drift never takes the whole ingest down."""
        if not handwriting:
            return self._engine(arr)
        try:
            return self._engine(arr, use_det=True, use_rec=True)
        except TypeError:
            # API drift: retry with the same default call the first
            # pass used. We still exercised a second decode round so
            # the caller gets a fresh result object to compare.
            return self._engine(arr)

    def ocr_pages(
        self, images: list[object], languages: str
    ) -> list[OcrPageResult]:
        import numpy as np  # type: ignore[import-not-found]

        pages: list[OcrPageResult] = []
        for image in images:
            arr = np.asarray(image)
            result = self._engine(arr)
            txts, scores = _parse_rapidocr_result(result)
            text = "\n".join(txts)
            if scores:
                # Mean of the per-line recognition scores. A page with
                # half the lines at 0.9 and half at 0.1 is genuinely a
                # mixed page and should be treated as ~0.5.
                confidence = float(sum(scores) / len(scores))
            else:
                # No lines were detected — confidence 0 so the page is
                # cleanly rejected by the gate.
                confidence = 0.0

            # Sprint Q3 — handwriting retry. The first pass looked
            # half-confident (printed-text model unsure) AND the per-
            # line scores disagree strongly (variance high): plausibly
            # a handwritten page. One retry, keep it only if it beats
            # the first pass by a meaningful margin.
            if (
                _HANDWRITE_BAND_LOW <= confidence < _HANDWRITE_BAND_HIGH
                and _score_variance(scores) >= _HANDWRITE_VAR_THRESHOLD
            ):
                try:
                    retry = self._run_engine(arr, handwriting=True)
                except Exception as exc:  # noqa: BLE001 — never fail a page
                    logger.warning("rapidocr handwriting retry errored: %s", exc)
                else:
                    r_txts, r_scores = _parse_rapidocr_result(retry)
                    r_conf = (
                        float(sum(r_scores) / len(r_scores)) if r_scores else 0.0
                    )
                    if r_conf - confidence >= _HANDWRITE_MIN_IMPROVEMENT:
                        text = "\n".join(r_txts)
                        confidence = r_conf
            pages.append(OcrPageResult(text=text, confidence=confidence))
        return pages


# Sprint Q2 — tesseract language auto-detect. Each tuple is
# (unicode_block_start, unicode_block_end_exclusive, tesseract_lang).
# Ordered so the first match wins; ranges are disjoint so ordering only
# matters for the dominance tie-breaker.
_SCRIPT_BLOCKS: tuple[tuple[int, int, str], ...] = (
    (0x0900, 0x0980, "hin"),  # Devanagari (Hindi / Marathi / Sanskrit)
    (0x0980, 0x0A00, "ben"),  # Bengali (not currently installed)
    (0x0B80, 0x0C00, "tam"),  # Tamil
    (0x0C00, 0x0C80, "tel"),  # Telugu
    (0x0C80, 0x0D00, "kan"),  # Kannada
)
_AUTO_DETECT_SENTINEL = "auto"
_SCRIPT_DOMINANCE_THRESHOLD = 0.20  # >= 20% of alphabetic code points
# Languages whose tesseract data files we actually ship in the Docker
# image. Detected scripts outside this set warn + fall back to the
# caller-supplied fallback (usually 'eng') so we never hand tesseract a
# --lang pack that the binary will reject with a TessdataManager error.
_INSTALLED_TESSERACT_LANGS: frozenset[str] = frozenset(
    {"eng", "hin", "mar", "tam", "tel", "kan"}
)


_MARATHI_DISTINGUISHING_WORDS: tuple[str, ...] = (
    "आहे",
    "आहेत",
    "असून",
    "केलेल्या",
    "मराठीत",
    "न्यायनिर्णय",
    "अनुवाद",
    "करण्यात",
    "महाराष्ट्र",
    "कलम",
    "अर्जदार",
    "प्रतिवादी",
    "याचिकाकर्ता",
    "न्यायालयात",
    "आदेशाविरुद्ध",
)


def _looks_like_marathi(sample_text: str) -> bool:
    """True when Devanagari text exhibits Marathi-specific script/vocabulary."""
    if "\u0933" in sample_text:  # 'ळ' is standard in Marathi and rare in Hindi
        return True
    hits = sum(1 for word in _MARATHI_DISTINGUISHING_WORDS if word in sample_text)
    return hits >= 2


def _tesseract_lang_fallback_chain(lang: str) -> list[str]:
    """Build ordered Tesseract ``--lang`` candidates with safe pack fallback."""
    cleaned = (lang or "").strip() or "eng"
    candidates: list[str] = []

    def _add(code: str) -> None:
        if code and code not in candidates:
            candidates.append(code)

    if cleaned == "mar":
        _add("mar+hin+eng")
        _add("mar")
        _add("hin+eng")
        _add("hin")
        _add("eng")
    elif "+" in cleaned:
        _add(cleaned)
        parts = [part.strip() for part in cleaned.split("+") if part.strip()]
        for part in parts:
            _add(part)
        _add("eng")
    else:
        _add(cleaned)
        if cleaned != "eng":
            _add("eng")
    return candidates


def _detect_tesseract_lang(sample_text: str, fallback: str) -> str:
    """Pick a tesseract ``--lang`` code from a sample of recognised text.

    Counts alphabetic-ish code points (letters only; digits, whitespace,
    and punctuation are ignored so a page header like "2024 SCC 123" does
    not drown out a paragraph of Devanagari). A script wins if it
    accounts for ``_SCRIPT_DOMINANCE_THRESHOLD`` or more of the alpha
    pool. When no script dominates — or the winning script is not
    installed — we return ``fallback``.
    """
    if not sample_text:
        return fallback
    alpha_total = 0
    block_counts: dict[str, int] = {}
    for ch in sample_text:
        if not ch.isalpha():
            continue
        alpha_total += 1
        cp = ord(ch)
        matched = False
        for start, end, lang in _SCRIPT_BLOCKS:
            if start <= cp < end:
                block_counts[lang] = block_counts.get(lang, 0) + 1
                matched = True
                break
        if not matched:
            # Latin / ASCII / other → treated as English for the pool.
            block_counts["eng"] = block_counts.get("eng", 0) + 1
    if alpha_total == 0:
        return fallback
    # Consider non-English scripts first: they're the point of auto
    # detect. If none dominates, default to English.
    for _, _, lang in _SCRIPT_BLOCKS:
        count = block_counts.get(lang, 0)
        if count / alpha_total >= _SCRIPT_DOMINANCE_THRESHOLD:
            if lang == "hin" and _looks_like_marathi(sample_text):
                lang = "mar"
            if lang not in _INSTALLED_TESSERACT_LANGS:
                logger.warning(
                    "OCR auto-detect chose %r but that tesseract language "
                    "pack is not installed; falling back to %r.",
                    lang,
                    fallback,
                )
                return fallback
            return lang
    return "eng"


class _TesseractBackend:
    name = "tesseract"

    def __init__(self) -> None:
        try:
            import pytesseract  # type: ignore[import-not-found]
        except ImportError as exc:
            raise RuntimeError(
                "pytesseract is not installed. Run `uv sync --extra ocr` "
                "and install the Tesseract binary, or set "
                "CASEOPS_OCR_PROVIDER=none.",
            ) from exc
        settings = get_settings()
        if settings.tesseract_command:
            pytesseract.pytesseract.tesseract_cmd = settings.tesseract_command
        self._pytesseract = pytesseract

    def _ocr_one(self, image: object, lang: str) -> OcrPageResult:
        from pytesseract import Output  # type: ignore[import-not-found]

        last_exc: Exception | None = None
        data: dict[str, object] | None = None
        candidates = _tesseract_lang_fallback_chain(lang)
        for index, candidate_lang in enumerate(candidates):
            try:
                data = self._pytesseract.image_to_data(
                    image, lang=candidate_lang, output_type=Output.DICT
                )
                break
            except Exception as exc:  # noqa: BLE001 - fall back when pack missing
                last_exc = exc
                if index + 1 < len(candidates):
                    logger.warning(
                        "Tesseract lang=%r unavailable (%s); falling back to %r.",
                        candidate_lang,
                        exc,
                        candidates[index + 1],
                    )
                    continue
                raise
        if data is None:  # pragma: no cover - defensive
            if last_exc is not None:
                raise last_exc
            return OcrPageResult(text="", confidence=0.0)
        tokens = data.get("text", []) or []
        confs = data.get("conf", []) or []
        word_confs: list[float] = []
        words: list[str] = []
        for tok, conf in zip(tokens, confs, strict=False):
            try:
                c = float(conf)
            except (TypeError, ValueError):
                continue
            if c < 0:
                continue
            if tok and tok.strip():
                words.append(tok)
                word_confs.append(c / 100.0)
        text = " ".join(words)
        confidence = (
            float(sum(word_confs) / len(word_confs)) if word_confs else 0.0
        )
        return OcrPageResult(text=text, confidence=confidence)

    def ocr_pages(
        self, images: list[object], languages: str
    ) -> list[OcrPageResult]:
        # Sprint Q2 — when the operator opted in with
        # CASEOPS_OCR_LANGUAGES=auto, probe the first page with a cheap
        # eng pass, detect the dominant script, then use that lang for
        # every page. For Marathi judgments, fall back safely across
        # mar+hin+eng -> mar -> hin -> eng so missing packs never abort OCR.
        effective_lang = languages
        if languages.strip().lower() == _AUTO_DETECT_SENTINEL:
            if images:
                probe = self._ocr_one(images[0], "eng")
                effective_lang = _detect_tesseract_lang(
                    probe.text, fallback="eng"
                )
                logger.info(
                    "OCR auto-detect selected lang=%r from page 1 sample.",
                    effective_lang,
                )
            else:
                effective_lang = "eng"

        pages: list[OcrPageResult] = []
        for image in images:
            pages.append(self._ocr_one(image, effective_lang))
        return pages


def _build_backend(provider: str) -> _OcrBackend | None:
    provider = provider.lower().strip()
    if provider in {"none", "off", ""}:
        return None
    if provider == "rapidocr":
        return _RapidOcrBackend()
    if provider == "tesseract":
        return _TesseractBackend()
    raise ValueError(
        f"Unknown CASEOPS_OCR_PROVIDER={provider!r}. "
        "Use 'rapidocr', 'tesseract', or 'none'."
    )


def ocr_pdf(path: Path) -> OcrResult | None:
    """Run OCR over ``path`` using the configured provider.

    Returns ``None`` when OCR is disabled or the backend cannot load (e.g.,
    the user has not installed the ocr extras). A best-effort partial
    result is returned when only some pages succeed — we never let a
    single bad page abort a whole document.
    """
    settings = get_settings()
    if settings.ocr_provider.lower().strip() in {"none", "off", ""}:
        return None

    try:
        images, total_pages, truncated = _render_pdf_pages(
            path,
            dpi=settings.ocr_render_dpi,
            max_pages=settings.ocr_max_pages,
        )
    except Exception as exc:
        logger.warning("Could not render %s for OCR: %s", path.name, exc)
        return None

    try:
        backend = _build_backend(settings.ocr_provider)
    except RuntimeError as exc:
        logger.warning("OCR unavailable (%s); skipping %s.", exc, path.name)
        return None
    if backend is None:
        return None

    try:
        pages_result = backend.ocr_pages(images, settings.ocr_languages)
    except Exception as exc:
        logger.warning(
            "%s OCR failed on %s: %s", backend.name, path.name, exc
        )
        return None

    # Q4 quality gate — drop pages below the per-page confidence or
    # char-count floor before joining. Pages remain in ``pages`` for
    # telemetry so downstream jobs can surface what was skipped, but
    # their text never reaches the embedding pipeline.
    gated = _apply_page_quality_gate(
        pages_result,
        min_confidence=settings.ocr_min_page_confidence,
        min_chars=settings.ocr_min_page_chars,
    )
    accepted_text = [p.text.strip() for p in gated if p.accepted and p.text.strip()]
    text = "\n\n".join(accepted_text)
    rejected = sum(1 for p in gated if not p.accepted)
    if rejected:
        logger.info(
            "%s OCR on %s: %d / %d pages dropped by quality gate.",
            backend.name,
            path.name,
            rejected,
            len(gated),
        )
    return OcrResult(
        text=text,
        provider=backend.name,
        pages_processed=len(gated),
        pages_total=total_pages,
        truncated=truncated,
        pages=gated,
        pages_rejected=rejected,
    )


def _apply_page_quality_gate(
    pages: list[OcrPageResult],
    *,
    min_confidence: float,
    min_chars: int,
) -> list[OcrPageResult]:
    """Mark pages as accepted / rejected using the Q4 thresholds.

    Returns a fresh list so ``pages_result`` from the backend stays
    untouched (easier to diff from the raw backend output when debugging).
    """
    out: list[OcrPageResult] = []
    for page in pages:
        stripped = page.text.strip()
        if page.confidence < min_confidence:
            reason = f"confidence {page.confidence:.2f} < {min_confidence:.2f}"
            out.append(OcrPageResult(
                text=page.text,
                confidence=page.confidence,
                accepted=False,
                reject_reason=reason,
            ))
            continue
        if len(stripped) < min_chars:
            reason = f"length {len(stripped)} < {min_chars}"
            out.append(OcrPageResult(
                text=page.text,
                confidence=page.confidence,
                accepted=False,
                reject_reason=reason,
            ))
            continue
        out.append(OcrPageResult(
            text=page.text,
            confidence=page.confidence,
            accepted=True,
        ))
    return out


def should_fallback_to_ocr(extracted_text: str) -> bool:
    """True when the pdfminer output is too sparse or CID-corrupted to trust."""
    from caseops_api.services.retrieval import (
        has_cid_encoding_artifacts,
        is_low_quality_ocr_text,
    )

    settings = get_settings()
    threshold = settings.ocr_min_chars_before_fallback
    stripped = (extracted_text or "").strip()
    if len(stripped) < threshold:
        return True
    if has_cid_encoding_artifacts(stripped) or is_low_quality_ocr_text(stripped):
        return True
    return False


def _needs_sarvam_escalation(
    tier1: OcrResult | None,
    *,
    confidence_threshold: float,
) -> bool:
    if tier1 is None or not tier1.text.strip():
        return True
    accepted_pages = [page for page in tier1.pages if page.accepted]
    if not accepted_pages:
        return True
    mean_conf = sum(page.confidence for page in accepted_pages) / len(accepted_pages)
    if mean_conf < confidence_threshold:
        return True
    if tier1.pages_processed > 0 and (tier1.pages_rejected / tier1.pages_processed) >= 0.4:
        return True
    return False


def _ocr_pdf_via_sarvam(
    path: Path,
    *,
    page_count: int,
    language_code: str = "en",
) -> OcrResult | None:
    """Invoke Tier-2 Sarvam Document AI Parse API after atomic Option 1 budget reservation."""
    import time

    from caseops_api.services.corpus_pipeline_budget import (
        CORPUS_STAGE_SARVAM_OCR,
        CorpusPipelineBudgetError,
        estimate_sarvam_ocr_minor,
        reserve_corpus_stage_spend,
    )
    from caseops_api.services.sarvam_document_ai import (
        LANGUAGE_CODES,
        MAX_PAGES_PER_JOB,
        SarvamDocumentClient,
        SarvamError,
        parse_output_archive,
    )

    settings = get_settings()
    if not (settings.sarvam_document_ai_enabled and settings.sarvam_api_key):
        return None
    if page_count <= 0 or page_count > MAX_PAGES_PER_JOB:
        logger.info(
            "Skipping Sarvam Tier-2 OCR for %s: page_count=%d outside bound (%d).",
            path.name,
            page_count,
            MAX_PAGES_PER_JOB,
        )
        return None

    lang = language_code if language_code in LANGUAGE_CODES else "en"
    amount_minor = estimate_sarvam_ocr_minor(page_count=page_count)
    try:
        reserve_corpus_stage_spend(
            stage=CORPUS_STAGE_SARVAM_OCR,
            amount_minor=amount_minor,
            units=page_count,
        )
    except CorpusPipelineBudgetError as exc:
        logger.info("Sarvam Tier-2 OCR budget/fence blocked for %s: %s", path.name, exc)
        return None

    client = SarvamDocumentClient(
        api_key=settings.sarvam_api_key,
        base_url=settings.sarvam_api_base_url,
        timeout_seconds=settings.sarvam_request_timeout_seconds,
    )
    try:
        job_id = client.submit_parse(
            filename=path.name,
            content=path.read_bytes(),
            content_type="application/pdf",
            language=lang,
        )
        deadline = time.monotonic() + float(settings.sarvam_job_max_wait_seconds)
        status_obj = client.get_status(job_id)
        while not status_obj.terminal and time.monotonic() < deadline:
            if settings.sarvam_poll_interval_seconds > 0:
                time.sleep(settings.sarvam_poll_interval_seconds)
            status_obj = client.get_status(job_id)
        if status_obj.status not in {"completed", "partially_completed"}:
            logger.warning(
                "Sarvam Tier-2 OCR job %s ended in status=%s for %s.",
                job_id,
                status_obj.status,
                path.name,
            )
            return None
        archive_bytes = client.download_output(job_id)
        parsed_pages = parse_output_archive(archive_bytes, expected_pages=page_count)
        pages_out: list[OcrPageResult] = []
        texts: list[str] = []
        for idx in range(1, page_count + 1):
            parsed_page = parsed_pages.get(idx)
            if parsed_page is None or not parsed_page.text.strip():
                pages_out.append(
                    OcrPageResult(
                        text="",
                        confidence=0.0,
                        accepted=False,
                        reject_reason="sarvam_page_missing",
                    )
                )
                continue
            conf = (
                float(parsed_page.min_confidence)
                if parsed_page.min_confidence is not None
                else 0.9
            )
            pages_out.append(OcrPageResult(text=parsed_page.text, confidence=conf, accepted=True))
            texts.append(parsed_page.text.strip())
        if not texts:
            return None
        return OcrResult(
            text="\n\n".join(texts),
            provider="sarvam",
            pages_processed=len(pages_out),
            pages_total=page_count,
            truncated=False,
            pages=pages_out,
            pages_rejected=sum(1 for p in pages_out if not p.accepted),
        )
    except (SarvamError, OSError) as exc:
        logger.warning("Sarvam Tier-2 OCR failed for %s: %s", path.name, exc)
        return None
    finally:
        client.close()


def ocr_pdf_tiered(
    path: Path,
    *,
    language_hint: str | None = None,
    escalate_sarvam: bool | None = None,
) -> OcrResult | None:
    """Run Tier-1 local OCR, escalating to Tier-2 Sarvam only if enabled and within Option 1 cap."""
    settings = get_settings()
    tier1 = ocr_pdf(path)
    should_escalate = (
        settings.corpus_sarvam_ocr_escalation_enabled
        if escalate_sarvam is None
        else bool(escalate_sarvam)
    )
    if not should_escalate:
        return tier1
    if not _needs_sarvam_escalation(
        tier1,
        confidence_threshold=settings.corpus_ocr_sarvam_confidence_threshold,
    ):
        return tier1

    page_count = tier1.pages_total if tier1 is not None and tier1.pages_total > 0 else 0
    if page_count <= 0:
        try:
            import pypdfium2 as pdfium  # type: ignore[import-not-found]

            pdf = pdfium.PdfDocument(str(path))
            try:
                page_count = len(pdf)
            finally:
                pdf.close()
        except Exception:
            page_count = 0

    tier2 = _ocr_pdf_via_sarvam(
        path,
        page_count=page_count,
        language_code=(language_hint or "en").strip().lower(),
    )
    if tier2 is not None and tier2.text.strip():
        return tier2
    return tier1


__all__ = [
    "OcrPageResult",
    "OcrResult",
    "_apply_page_quality_gate",
    "_detect_tesseract_lang",
    "_tesseract_lang_fallback_chain",
    "ocr_pdf",
    "ocr_pdf_tiered",
    "should_fallback_to_ocr",
]
