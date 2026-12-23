"""In-app reader for one indexed authority (J05/J06, US-014G, FT-023B, SEC-015A).

Aishwarya 2026-12-03 row 5: the court page linked a case's Source to the raw
``source_reference``. Corpus ingest stores that as the court PDF's bare file
name and deletes the PDF after extraction, so the link resolved inside
CaseOps to a court profile that does not exist. The judgment text is kept in
``AuthorityDocument.document_text``; this module serves it with the case
metadata, the typed source action, and an honest provenance note.

Authority documents are a global corpus: no row carries tenant data apart
from the legal-review actor columns, which this reader never returns.
"""

from __future__ import annotations

import json
import re
from datetime import UTC, datetime
from typing import Any

from fastapi import HTTPException, status
from sqlalchemy.orm import Session

from caseops_api.db.models import AuthorityDocument
from caseops_api.schemas.authority_viewer import (
    AuthorityDocumentPage,
    AuthorityDocumentViewResponse,
    AuthorityPageBoundaries,
    AuthorityTextState,
)
from caseops_api.services.audit import record_from_context
from caseops_api.services.authorities import resolve_display_title
from caseops_api.services.retrieval import (
    OCR_ENCODING_ARTIFACT_WARNING,
    clean_judgment_display_text,
    has_cid_encoding_artifacts,
    has_ocr_encoding_artifacts,
)
from caseops_api.services.session_context import SessionContext
from caseops_api.services.source_actions import (
    inspect_resolved_source_target,
    resolve_source_target,
)

# A judgment's extracted text is normally well under 500k characters; this cap
# bounds one response and is stated to the reader when it applies.
VIEWER_TEXT_CHAR_LIMIT = 1_500_000
_MAX_LIST_ITEMS = 24

_PAGE_MARKER_RE = re.compile(r"\bPage\s+(\d{1,4})\s+of\s+(\d{1,4})\b", re.IGNORECASE)

# Corpus-ingest source keys are deliberately absent from the legal-source
# registry (they come from public bulk mirrors of court-published PDFs).
_UNLISTED_SOURCE_LABELS = {
    "ecourts-hc": (
        "High Court judgment PDF from a public bulk mirror of court-published judgments"
    ),
    "ecourts-sc": (
        "Supreme Court judgment PDF from a public bulk mirror of court-published judgments"
    ),
}


def split_judgment_pages(text: str) -> tuple[list[tuple[int | None, str]], int | None]:
    """Split text on the "Page N of M" markers the judgment itself prints.

    Corpus extraction replaces the PDF's page breaks with spaces, so the only
    trustworthy page boundaries left are the court's own page markers. They
    are used only when they form one unbroken run with one stated total,
    starting on page 1 (footer style: the marker closes its page) or page 2
    (header style: the first page carries no marker). Anything else - one
    marker, a skipped page, mixed totals, two bundled orders - returns the
    whole text as a single unnumbered section rather than guessing.
    """
    whole = [(None, text)]
    markers = list(_PAGE_MARKER_RE.finditer(text))
    if len(markers) < 2:
        return whole, None
    numbers = [int(marker.group(1)) for marker in markers]
    totals = {int(marker.group(2)) for marker in markers}
    if len(totals) != 1:
        return whole, None
    total = totals.pop()
    first = numbers[0]
    if numbers != list(range(first, first + len(numbers))) or numbers[-1] > total:
        return whole, None

    pages: list[tuple[int | None, str]] = []
    if first == 1:
        start = 0
        for number, marker in zip(numbers, markers, strict=True):
            line_end = text.find("\n", marker.end())
            end = len(text) if line_end == -1 else line_end
            pages.append((number, text[start:end].strip()))
            start = end
        tail = text[start:].strip()
        if tail:
            if numbers[-1] < total:
                pages.append((numbers[-1] + 1, tail))
            else:
                last_number, last_text = pages[-1]
                pages[-1] = (last_number, f"{last_text}\n{tail}")
    elif first == 2:
        starts = [text.rfind("\n", 0, marker.start()) + 1 for marker in markers]
        pages.append((1, text[: starts[0]].strip()))
        for index, number in enumerate(numbers):
            end = starts[index + 1] if index + 1 < len(starts) else len(text)
            pages.append((number, text[starts[index] : end].strip()))
    else:
        return whole, None
    return [(number, body) for number, body in pages if body], total


def _json_strings(raw: str | None) -> list[str]:
    if not raw:
        return []
    try:
        value: Any = json.loads(raw)
    except (TypeError, ValueError):
        return []
    if not isinstance(value, list):
        return []
    items = [str(item).strip() for item in value if isinstance(item, str | int | float)]
    return [item for item in items if item][:_MAX_LIST_ITEMS]


def _registry_entry(source: str) -> Any:
    from caseops_api.services.authority_sources import LEGAL_SOURCE_REGISTRY_BY_KEY

    return LEGAL_SOURCE_REGISTRY_BY_KEY.get((source or "").strip())


def _source_label(source: str) -> str:
    entry = _registry_entry(source)
    if entry is not None:
        return str(entry.source_name)
    return _UNLISTED_SOURCE_LABELS.get(
        source, f"Indexed source '{source}' (not in the CaseOps legal-source registry)"
    )


def _as_utc(value: datetime | None) -> datetime | None:
    if value is None:
        return None
    return value.replace(tzinfo=UTC) if value.tzinfo is None else value.astimezone(UTC)


def licensed_document_display_permitted(
    now: datetime | None = None,
    *,
    retrieved_at: datetime | None = None,
) -> bool:
    """Whether stored Indian Kanoon text may be shown to a reader right now.

    Showing already-imported text makes no provider call, so the runtime kill
    switch and cost profiles do not apply; the contracted terms and retention
    window do. Terms must be approved, unexpired, list ``document_display`` as
    a permitted use, and any recorded ``retrieved_at`` must remain within
    ``indian_kanoon_retention_days``.
    Settings are read through the adapter module so one configuration governs
    both provider calls and display.
    """
    from datetime import timedelta

    from caseops_api.services import indian_kanoon

    settings = indian_kanoon.get_settings()
    permitted = {
        item.strip().lower()
        for item in settings.indian_kanoon_permitted_uses.split(",")
        if item.strip()
    }
    current = now or datetime.now(UTC)
    approved_at = _as_utc(settings.indian_kanoon_terms_approved_at)
    expires_at = _as_utc(settings.indian_kanoon_terms_expires_at)
    if not (
        "document_display" in permitted
        and approved_at is not None
        and expires_at is not None
        and approved_at <= current < expires_at
    ):
        return False
    retention_days = int(getattr(settings, "indian_kanoon_retention_days", 0) or 0)
    retrieved_utc = _as_utc(retrieved_at)
    if retrieved_utc is not None and retention_days > 0:
        if current >= retrieved_utc + timedelta(days=retention_days):
            return False
    return True


def text_display_decision(document: AuthorityDocument) -> tuple[AuthorityTextState, str | None]:
    """Whether the stored text may be shown, applying the source rules fail-closed."""
    from caseops_api.services.authority_sources import (
        SOURCE_TYPE_LICENSED,
        SOURCE_TYPE_UNLICENSED,
    )

    if (getattr(document, "takedown_status", "active") or "active").strip() != "active":
        return (
            "withheld",
            "This judgment has been removed under a right-to-be-forgotten or "
            "court suppression order.",
        )
    if (getattr(document, "sensitivity_status", "public") or "public").strip() != "public":
        return (
            "withheld",
            "This judgment is withheld pending statutory privacy and "
            "identity-masking review.",
        )
    if (document.source_access_state or "").strip() != "available":
        return (
            "withheld",
            "The source has marked this judgment unavailable, so CaseOps does not "
            "display its text.",
        )
    if document.legal_review_status == "rejected":
        return (
            "withheld",
            "A legal-source review rejected this text, so it is not displayed.",
        )
    entry = _registry_entry(document.source)
    if entry is not None and entry.source_type == SOURCE_TYPE_UNLICENSED:
        return (
            "withheld",
            "This source is not licensed for display in CaseOps.",
        )
    if entry is not None and entry.source_type == SOURCE_TYPE_LICENSED:
        from caseops_api.services.indian_kanoon import (
            SOURCE_KEY as INDIAN_KANOON_SOURCE_KEY,
        )

        if document.source != INDIAN_KANOON_SOURCE_KEY or not (
            licensed_document_display_permitted(retrieved_at=document.retrieved_at)
        ):
            return (
                "withheld",
                "The licence for this source does not currently permit displaying "
                "its text in CaseOps.",
            )
    if not (document.document_text or "").strip():
        return (
            "not_extracted",
            "No text could be extracted from this judgment when it was indexed.",
        )
    return "available", None


def _bare_file_name(reference: str | None) -> str | None:
    value = (reference or "").strip()
    if not value or "://" in value or value.startswith("/"):
        return None
    if "/" in value or "\\" in value:
        return None
    return value if value.lower().endswith(".pdf") else None


def _provenance_note(
    *,
    file_name: str | None,
    source_label: str,
    open_available: bool,
    text_state: AuthorityTextState,
    page_boundaries: AuthorityPageBoundaries,
) -> str:
    if file_name:
        note = (
            f"Indexed from the court-published PDF '{file_name}' ({source_label}). "
            "CaseOps kept the text extracted from it; the original PDF file was not "
            "retained, so there is no file to download here."
        )
    elif open_available:
        note = (
            f"Text extracted from the published judgment ({source_label}). "
            "Open the official source to see the original document."
        )
    else:
        note = (
            f"Text indexed from {source_label}. No verified original document link is "
            "recorded for this judgment."
        )
    if text_state == "available":
        if page_boundaries == "source_page_markers":
            note += " Page divisions follow the page numbers printed in the judgment."
        else:
            note += (
                " Page boundaries were not preserved when the text was extracted, so "
                "the judgment is shown as continuous text."
            )
    return note


def read_authority_document_view(
    session: Session,
    *,
    context: SessionContext,
    authority_document_id: str,
) -> AuthorityDocumentViewResponse:
    document = session.get(AuthorityDocument, authority_document_id)
    if document is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Authority not found."
        )
    target = resolve_source_target(
        session,
        target_type="authority_document",
        target_id=document.id,
        context=context,
    )
    if target is None:  # pragma: no cover - the row was just loaded
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Authority not found."
        )
    source_action = inspect_resolved_source_target(target)

    text_state, withheld_reason = text_display_decision(document)
    pages: list[AuthorityDocumentPage] = []
    page_boundaries: AuthorityPageBoundaries = "not_preserved"
    stated_page_count: int | None = None
    full_text = document.document_text or ""
    truncated = False
    if text_state == "available":
        text = full_text
        if len(text) > VIEWER_TEXT_CHAR_LIMIT:
            text = text[:VIEWER_TEXT_CHAR_LIMIT]
            truncated = True
        split, stated_page_count = split_judgment_pages(text)
        if stated_page_count is not None:
            page_boundaries = "source_page_markers"
        pages = [
            AuthorityDocumentPage(
                page_number=number,
                text=clean_judgment_display_text(body),
            )
            for number, body in split
        ]

    # Recover clean display title without touching withheld summary/body (BUG-08/06/03).
    opening_for_title = (
        (full_text[:4500] or document.summary or "")
        if text_state == "available"
        else ""
    )
    display_title, _ = resolve_display_title(document, opening_text=opening_for_title)

    # Honest OCR / CID encoding artifact detection without mutating legal text (BUG-03 / BUG-01).
    has_ocr_artifacts = has_ocr_encoding_artifacts(document.title)
    if text_state == "available" and not has_ocr_artifacts:
        has_ocr_artifacts = (
            has_ocr_encoding_artifacts(document.summary)
            or has_cid_encoding_artifacts(full_text)
            or has_ocr_encoding_artifacts(full_text[:24000])
            or any(has_ocr_encoding_artifacts(page.text) for page in pages[:10])
        )
    text_quality_warning = OCR_ENCODING_ARTIFACT_WARNING if has_ocr_artifacts else None

    source_label = _source_label(document.source)
    file_name = _bare_file_name(document.source_reference)
    cleaned_summary = (
        clean_judgment_display_text(document.summary)
        if text_state != "withheld" and document.summary
        else None
    )
    response = AuthorityDocumentViewResponse(
        id=document.id,
        title=display_title,
        court_name=document.court_name,
        forum_level=document.forum_level,
        document_type=str(getattr(document.document_type, "value", document.document_type)),
        bench_name=document.bench_name,
        judges=_json_strings(document.judges_json),
        decision_date=document.decision_date,
        case_reference=document.case_reference,
        case_number=document.case_number,
        neutral_citation=document.neutral_citation,
        sections_cited=_json_strings(document.sections_cited_json),
        summary=cleaned_summary,
        source=document.source,
        source_label=source_label,
        source_file_name=file_name,
        original_file_retained=False,
        provenance_note=_provenance_note(
            file_name=file_name,
            source_label=source_label,
            open_available=source_action.state == "available",
            text_state=text_state,
            page_boundaries=page_boundaries,
        ),
        source_action=source_action,
        legal_review_status=document.legal_review_status,
        text_state=text_state,
        text_withheld_reason=withheld_reason,
        page_boundaries=page_boundaries,
        stated_page_count=stated_page_count,
        pages=pages,
        text_char_count=len(full_text) if text_state == "available" else 0,
        text_truncated=truncated,
        has_ocr_encoding_artifacts=has_ocr_artifacts,
        text_quality_warning=text_quality_warning,
        ingested_at=document.ingested_at,
        retrieved_at=document.retrieved_at,
    )
    # Reading licensed or public legal text is recorded per tenant so licence
    # use can be reconciled; the row holds no text.
    record_from_context(
        session,
        context,
        action="authority_document.viewed",
        target_type="authority_document",
        target_id=document.id,
        metadata={
            "source": document.source,
            "display_state": text_state,
            "source_state": source_action.state,
            "page_count": len(pages),
        },
    )
    session.commit()
    return response


__all__ = [
    "VIEWER_TEXT_CHAR_LIMIT",
    "licensed_document_display_permitted",
    "read_authority_document_view",
    "split_judgment_pages",
    "text_display_decision",
]
