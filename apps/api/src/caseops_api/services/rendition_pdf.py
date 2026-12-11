"""Readable PDF of a machine translation, keeping source page references.

Each source page becomes a "Source page N" section with its paragraphs in the
original order; headings stay headings and a table paragraph is drawn as a
table with its rows and columns (BUG-001, 2026-12-02: provider HTML such as
``<table><tr><td>`` was printed as text). The document says plainly that it
is an unreviewed machine translation until a reviewer signs off; it is never
labelled certified or verified.
"""

from __future__ import annotations

from datetime import UTC, datetime
from typing import Any

from caseops_api.services import ocr_markup
from caseops_api.services.display_dates import format_display_date
from caseops_api.services.pdf_layout import safe_pdf_class, write_wrapped_table

_FONT = "Helvetica"
# Narrowest column a table cell may get; wider tables are printed as text.
_MIN_COLUMN_MM = 12.0


def _translated_table(
    paragraph: dict[str, Any], text: str, *, ocr: bool,
) -> tuple[str, list[list[str]] | None, bool]:
    """Translated text and rows; legacy OCR HTML is normalised, never printed."""

    rows = ocr_markup.valid_rows(paragraph.get("translated_table"))
    if rows is not None:
        return text, rows, bool(paragraph.get("table_header"))
    if not ocr:
        return text, None, False
    normalised = ocr_markup.normalise_block(text, tag=str(paragraph.get("kind") or ""))
    return normalised.text, normalised.table, normalised.header


def _column_weights(rows: list[list[str]], width: int, page_width: float) -> list[float] | None:
    """Column widths (mm) from content length, each at least ``_MIN_COLUMN_MM``."""

    if width * _MIN_COLUMN_MM > page_width:
        return None
    lengths = [
        max(1, min(40, max(len(line) for row in rows for line in row[index].split("\n"))))
        for index in range(width)
    ]
    spare = page_width - width * _MIN_COLUMN_MM
    total = sum(lengths)
    return [_MIN_COLUMN_MM + spare * length / total for length in lengths]


def _write_table(pdf: Any, rows: list[list[str]], *, header: bool) -> None:
    width = max(len(row) for row in rows)
    padded = [row + [""] * (width - len(row)) for row in rows]
    weights = _column_weights(padded, width, pdf.epw)
    if weights is None:
        # Too many columns to print legibly side by side: one line per row.
        pdf.set_font(_FONT, size=9)
        for row in padded:
            pdf.multi_cell(
                0, 4.8, " | ".join(" ".join(cell.split()) for cell in row),
                new_x="LMARGIN", new_y="NEXT",
            )
        return
    headings, body = (padded[0], padded[1:]) if header else ([], padded)
    pdf.set_font(_FONT, size=9)
    write_wrapped_table(pdf, headings=headings, rows=body, weights=weights, font_size=8.5)


def render_translation_pdf(
    *,
    title: str,
    source_language: str,
    target_language: str,
    model: str,
    version: int,
    generated_at: datetime,
    pages: list[dict[str, Any]],
) -> bytes:
    pdf_class = safe_pdf_class()

    class TranslationPDF(pdf_class):
        def footer(self) -> None:  # noqa: D401 - fpdf2 hook
            self.set_y(-12)
            self.set_font(_FONT, size=8)
            self.cell(
                0,
                5,
                f"Machine translation v{version} - not reviewed or certified - page "
                f"{self.page_no()}/{{nb}}",
                align="C",
            )

    pdf = TranslationPDF(format="A4")
    pdf.set_title(f"{title} ({target_language})")
    pdf.set_creation_date(
        generated_at if generated_at.tzinfo else generated_at.replace(tzinfo=UTC)
    )
    pdf.set_margins(18, 16, 18)
    pdf.set_auto_page_break(auto=True, margin=16)
    pdf.alias_nb_pages()
    pdf.add_page()
    pdf.set_font(_FONT, size=13, style="B")
    pdf.multi_cell(0, 7, title, new_x="LMARGIN", new_y="NEXT")
    pdf.set_font(_FONT, size=8.5)
    _ = model
    pdf.multi_cell(
        0,
        4.5,
        (
            f"Machine translation ({source_language} to {target_language}). "
            f"Generated {format_display_date(generated_at)}. "
            "Unreviewed machine output: compare with the source before reliance. "
            "Page references point to the original document."
        ),
        new_x="LMARGIN",
        new_y="NEXT",
    )
    pdf.ln(3)
    for page in pages:
        ocr = page.get("source") == "ocr"
        pdf.set_font(_FONT, size=9, style="B")
        pdf.multi_cell(0, 5, f"Source page {page['page']}", new_x="LMARGIN", new_y="NEXT")
        pdf.ln(1)
        paragraphs = page.get("paragraphs") or []
        if not paragraphs:
            pdf.set_font(_FONT, size=9)
            pdf.multi_cell(
                0, 5, "[No readable text on this page.]", new_x="LMARGIN", new_y="NEXT",
            )
        for paragraph in paragraphs:
            text = paragraph.get("translated")
            if paragraph.get("source_unavailable") or text is None:
                pdf.set_font(_FONT, size=9)
                pdf.multi_cell(
                    0,
                    5,
                    "[Source text unclear or unreadable - see the original page.]",
                    new_x="LMARGIN",
                    new_y="NEXT",
                )
                pdf.ln(1.5)
                continue
            text, rows, header = _translated_table(paragraph, text, ocr=ocr)
            if rows:
                _write_table(pdf, rows, header=header)
            else:
                heading = paragraph.get("kind") in {"heading", "title", "section-header"}
                pdf.set_font(_FONT, size=10.5 if heading else 10, style="B" if heading else "")
                pdf.multi_cell(0, 5.2, text, new_x="LMARGIN", new_y="NEXT")
            if paragraph.get("flags"):
                pdf.set_font(_FONT, size=7.5)
                pdf.multi_cell(
                    0,
                    4,
                    "Review: " + ", ".join(str(flag) for flag in paragraph["flags"]),
                    new_x="LMARGIN",
                    new_y="NEXT",
                )
            pdf.ln(1.5)
        pdf.ln(2)
    return bytes(pdf.output())


__all__ = ["render_translation_pdf"]
