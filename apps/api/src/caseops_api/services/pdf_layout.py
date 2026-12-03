"""Shared fpdf2 helpers for tabular PDF exports.

2026-09-26 (BUG-033): the cause list drew each value with a single-line
``cell()`` of fixed width. fpdf2 neither clips nor wraps such cells, so long
values ran into the neighbouring columns, rows never grew, and the column
widths exceeded the printable page width. Tabular exports must use
``write_wrapped_table``: columns are sized from relative weights to the exact
printable width, every cell wraps inside its own column, each row grows to its
tallest cell, and the heading row repeats on every page.

2026-10-31 (BUG-016): fpdf2's ``Table`` captures the caller's current fill and
text colour (``FPDF.font_face()``) as the style of every body cell. The invoice
set a dark fill for its title bar first, so every line item was painted dark
text on a dark fill. Both helpers now draw inside a local graphics state with
the default (unpainted) fill and ``TEXT_COLOR``, so no caller state can leak in
or out.
"""

from __future__ import annotations

from collections.abc import Iterator, Sequence
from contextlib import contextmanager
from functools import cache
from typing import Any

# Body text colour for generated PDFs: near-black on the white page.
TEXT_COLOR = (17, 24, 39)
HEADING_FILL = (236, 239, 244)


def pdf_text(value: object) -> str:
    """Keep source text unchanged; the pinned Unicode font policy renders it."""

    if value is None:
        return ""
    return str(value)


@cache
def safe_pdf_class() -> type:
    """All application PDFs use lossless pinned fonts and forbid external I/O."""
    from caseops_api.services.pdf_fonts import unicode_pdf_class

    return unicode_pdf_class()


@contextmanager
def neutral_table_state(pdf: Any) -> Iterator[None]:
    """Draw with the default (unpainted) fill and ``TEXT_COLOR``, then restore.

    The default fill is what ``font_face()`` reports as "no fill", so table body
    cells are not painted whatever colour the caller left set (BUG-016).
    """

    with pdf.local_context(fill_color=0, text_color=TEXT_COLOR):
        yield


def write_wrapped_table(
    pdf: Any,
    *,
    headings: Sequence[str],
    rows: Sequence[Sequence[object]],
    weights: Sequence[float],
    font_size: float = 8,
) -> None:
    """Draw a table whose cells wrap inside their columns and rows grow.

    ``weights`` are relative column widths; fpdf2 scales them to the full
    effective page width, so the table can never overrun the margins. Empty
    ``headings`` draw a table with no heading row (an OCR table without one).
    """

    if (headings and len(headings) != len(weights)) or any(
        len(row) != len(weights) for row in rows
    ):
        raise ValueError("Every table row must have one value per column.")
    from fpdf.fonts import FontFace  # type: ignore[import-not-found]

    pdf.set_font(pdf.font_family or "Helvetica", "", font_size)
    with neutral_table_state(pdf), pdf.table(
        col_widths=tuple(weights),
        width=pdf.epw,
        line_height=font_size * 0.55,
        text_align="LEFT",
        headings_style=FontFace(emphasis="BOLD", color=TEXT_COLOR, fill_color=HEADING_FILL),
        first_row_as_headings=bool(headings),
        repeat_headings=1,
        padding=1,
    ) as table:
        if headings:
            heading = table.row()
            for label in headings:
                heading.cell(pdf_text(label))
        for values in rows:
            row = table.row()
            for value in values:
                row.cell(pdf_text(value))


def write_wrapped_pairs(
    pdf: Any,
    rows: Sequence[Sequence[object]],
    *,
    font_size: float = 9,
) -> None:
    """Draw borderless side-by-side label/value text that wraps in its half.

    Replaces ``cell(95, ...)`` followed by ``cell(0, ...)``: a long value in the
    left half could overwrite the right half, and nothing wrapped.
    """

    if not rows:
        return
    width = len(rows[0])
    if any(len(row) != width for row in rows):
        raise ValueError("Every pair row must have the same number of columns.")
    pdf.set_font(pdf.font_family or "Helvetica", "", font_size)
    with neutral_table_state(pdf), pdf.table(
        col_widths=tuple(1 for _ in range(width)),
        width=pdf.epw,
        line_height=font_size * 0.5,
        text_align="LEFT",
        borders_layout="NONE",
        first_row_as_headings=False,
        padding=(0.5, 1),
    ) as table:
        for values in rows:
            row = table.row()
            for value in values:
                row.cell(pdf_text(value))
