"""Turn provider OCR markup into plain text and table rows (BUG-001, 2026-12-02).

Sarvam Document AI returns a table block's ``text`` as an HTML ``<table>``
element (and may use inline tags or markdown pipe tables elsewhere). CaseOps
stored and showed that markup verbatim, so reviewers read ``<table><tr><td>``
instead of a table, and translation sent the tags to Google as text.

Rules kept here:

* Only text containing a recognised HTML tag is treated as markup. Ordinary
  text with ``<``, ``>`` or ``&`` ("Section 3 < Section 5", "A & B") is left
  unchanged; only complete named or numeric entities (``&amp;``) are decoded.
* Tables keep their structure: ``colspan`` repeats the column position with
  empty cells and ``rowspan`` reserves the cells below, so every row keeps the
  same column alignment. A ``<br>`` inside a cell stays a line break.
* Malformed or unclosed markup degrades to readable text; nothing here raises.

Standard library only.
"""

from __future__ import annotations

import html
import re
from dataclasses import dataclass, field

# Tags a provider may emit around OCR text. Anything else that looks like a
# tag (``<Section 5>``) is text and is kept verbatim.
_TABLE_TAGS = frozenset({
    "table", "thead", "tbody", "tfoot", "tr", "th", "td", "caption", "colgroup", "col",
})
# Deliberately short: words that are also legal vocabulary ("section",
# "article", "header") are not tags, so "<Section 5>" stays text.
_BLOCK_BREAK = frozenset({"p", "h1", "h2", "h3", "h4", "h5", "h6", "ul", "ol"})
_LINE_BREAK = frozenset({"div", "li", "br", "hr"})
_INLINE = frozenset({"span", "b", "i", "u", "strong", "em", "sup", "sub"})
_KNOWN_TAGS = _TABLE_TAGS | _BLOCK_BREAK | _LINE_BREAK | _INLINE
# Dropped with their content: never readable document text.
_SKIPPED_CONTENT = re.compile(
    r"<\s*(script|style)\b[^>]*>.*?<\s*/\s*\1\s*>", re.IGNORECASE | re.DOTALL,
)
_COMMENT = re.compile(r"<!--.*?-->|<![A-Za-z][^<>]*>|<\?[^<>]*\?>", re.DOTALL)
# As in HTML, the name follows "<" or "</" directly: "x < y" is never a tag.
_TAG = re.compile(
    r"<(?P<close>/)?(?P<name>[A-Za-z][A-Za-z0-9]{0,15})(?=[\s/>])(?P<attrs>[^<>]{0,2000})>"
)
_PARTIAL_TAG = re.compile(r"</?(?P<name>[A-Za-z][A-Za-z0-9]{0,15})(?=[\s/]|$)[^<>]*(?=<|$)")
_IMPLICIT_TABLE_START = frozenset({"tr", "td", "th", "thead", "tbody", "tfoot"})
_ENTITY = re.compile(r"&(?:#[0-9]{1,7}|#[xX][0-9A-Fa-f]{1,6}|[A-Za-z][A-Za-z0-9]{1,31});")
_SPAN_ATTR = re.compile(r"""\b(colspan|rowspan)\s*=\s*["']?\s*(\d{1,4})""", re.IGNORECASE)
_HTML_SPACE = re.compile(r"[ \t\r\n\f\v]+")
_MD_SEPARATOR = re.compile(r"^\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)*\|?$")
_MD_CELL_SPLIT = re.compile(r"(?<!\\)\|")
MAX_COLUMNS = 64
MAX_ROWSPAN = 500
# div/li/hr open and close a line; "</li><li>" must not leave a blank line.
_SOFT_BREAK = "\x01"
_BREAK_RUN = re.compile(r"[\x01\n]*\x01[\x01\n]*")
_NUMERIC_ONLY = re.compile(r"^[\W\d_]*$")

Rows = list[list[str]]


@dataclass(frozen=True, slots=True)
class NormalisedText:
    """Plain text, plus rows when the input was exactly one table."""

    text: str
    table: Rows | None = None
    header: bool = False


# A translator handed table markup as plain text can return it with spaces
# inside the brackets ("< td >", "</ td>"). Only table tags and <br> are
# repaired: no legal prose writes "< tr >", whereas "a < b > c" could be text
# (review finding, 2026-12-03).
_MANGLED_TABLE_TAG = re.compile(
    r"<(?P<lead>\s*)(?P<close>/?)\s*(?P<name>table|thead|tbody|tfoot|tr|th|td|caption|br)"
    r"(?P<trail>\s*)(?P<self>/?)\s*>",
    re.IGNORECASE,
)


def _repair_mangled_tags(text: str) -> str:
    if "<" not in text:
        return text

    def repair(match: re.Match[str]) -> str:
        return f"<{match.group('close')}{match.group('name')}{match.group('self')}>"

    return _MANGLED_TABLE_TAG.sub(repair, text)


def has_markup(text: str) -> bool:
    """True only when ``text`` contains a recognised HTML tag."""

    if not text or "<" not in text:
        return False
    text = _repair_mangled_tags(text)
    return any(
        match.group("name").lower() in _KNOWN_TAGS for match in _TAG.finditer(text)
    )


def decode_entities(text: str) -> str:
    """Decode complete entities only (``&amp;``), never a bare ``&``."""

    if "&" not in text:
        return text
    return _ENTITY.sub(
        lambda match: html.unescape(match.group(0)).replace("\xa0", " "), text,
    )


def table_text(rows: Rows) -> str:
    """Readable plain rendering of a table: one line per row, tab between cells."""

    # Leading/trailing tabs are kept: an empty first cell is still a column.
    return "\n".join("\t".join(" ".join(cell.split()) for cell in row) for row in rows)


def needs_translation(cell: str) -> bool:
    """Empty, numeric-only and punctuation-only cells are kept as they are."""

    return bool(cell.strip()) and not _NUMERIC_ONLY.match(cell.strip())


def valid_rows(value: object) -> Rows | None:
    """Stored table rows as ``list[list[str]]``, or None when malformed/empty."""

    if not isinstance(value, list) or not value:
        return None
    rows: Rows = []
    for row in value:
        if not isinstance(row, list) or not all(isinstance(cell, str) for cell in row):
            return None
        rows.append(list(row))
    return rows if any(row for row in rows) else None


# ------------------------------------------------------------------- HTML


@dataclass(slots=True)
class _Cell:
    parts: list[str] = field(default_factory=list)
    header: bool = False
    colspan: int = 1
    rowspan: int = 1


@dataclass(slots=True)
class _Table:
    rows: list[list[_Cell]] = field(default_factory=list)
    row: list[_Cell] | None = None
    cell: _Cell | None = None
    caption: list[str] = field(default_factory=list)
    in_caption: bool = False
    in_head: bool = False

    def close_cell(self) -> None:
        self.cell = None

    def close_row(self) -> None:
        self.close_cell()
        # An opened row counts even when empty: rowspans above reach into it.
        if self.row is not None:
            self.rows.append(self.row)
        self.row = None

    def open_cell(self, *, header: bool, attrs: str = "") -> _Cell:
        self.close_cell()
        if self.row is None:
            self.row = []
        spans = {name.lower(): int(value) for name, value in _SPAN_ATTR.findall(attrs)}
        cell = _Cell(
            header=header or self.in_head,
            colspan=min(max(spans.get("colspan", 1), 1), MAX_COLUMNS),
            rowspan=min(max(spans.get("rowspan", 1), 1), MAX_ROWSPAN),
        )
        self.row.append(cell)
        self.cell = cell
        return cell


def _resolve_breaks(text: str) -> str:
    """One line break per run of div/li breaks; a paragraph break wins."""

    return _BREAK_RUN.sub(
        lambda match: "\n\n" if match.group(0).count("\n") >= 2 else "\n", text,
    )


def _clean_lines(text: str, *, keep_paragraphs: bool) -> str:
    lines = [" ".join(line.split()) for line in _resolve_breaks(text).split("\n")]
    if not keep_paragraphs:
        return "\n".join(line for line in lines if line)
    joined = "\n".join(lines)
    return re.sub(r"\n{3,}", "\n\n", joined).strip()


def _skip_reserved(out: list[str], column: int, reserved: dict[int, int]) -> int:
    """Leave an empty cell under each column a rowspan above still covers."""

    while reserved.get(column, 0) > 0:
        reserved[column] -= 1
        out.append("")
        column += 1
    return column


def _grid(table: _Table) -> tuple[Rows, bool]:
    """Expand spans so every row has one string per column position."""

    grid: Rows = []
    header_rows: list[bool] = []
    reserved: dict[int, int] = {}  # column -> rows still covered by a rowspan
    for row in table.rows:
        out: list[str] = []
        column = 0
        for cell in row:
            column = _skip_reserved(out, column, reserved)
            if column >= MAX_COLUMNS:
                break
            text = _clean_lines("".join(cell.parts), keep_paragraphs=False)
            width = min(cell.colspan, MAX_COLUMNS - column)
            out.append(text)
            out.extend("" for _ in range(width - 1))
            if cell.rowspan > 1:
                for offset in range(width):
                    reserved[column + offset] = cell.rowspan - 1
            column += width
        # Rowspans reaching past this row's last cell still take their place.
        for later in sorted(key for key, left in reserved.items() if left > 0):
            if later < column:
                continue
            out.extend("" for _ in range(later - column))
            column = _skip_reserved(out, later, reserved)
        grid.append(out)
        header_rows.append(bool(row) and all(cell.header for cell in row))
    width = max((len(row) for row in grid), default=0)
    padded = [row + [""] * (width - len(row)) for row in grid]
    keep_columns = [
        index for index in range(width) if any(row[index] for row in padded)
    ]
    rows: Rows = []
    first_is_header = False
    for row, is_header in zip(padded, header_rows, strict=True):
        values = [row[index] for index in keep_columns]
        if any(values):
            if not rows:
                first_is_header = is_header
            rows.append(values)
    return rows, first_is_header


def _parse_html(text: str) -> list[str | tuple[Rows, bool, str]]:
    """Split markup into plain-text runs and finished tables, in order."""

    text = _SKIPPED_CONTENT.sub(" ", text)
    text = _COMMENT.sub(" ", text)
    # A known tag cut off before its ">" (truncated output) is dropped too.
    text = _PARTIAL_TAG.sub(
        lambda match: " " if match.group("name").lower() in _KNOWN_TAGS else match.group(0),
        text,
    )
    flow: list[str | tuple[Rows, bool, str]] = []
    buffer: list[str] = []
    stack: list[_Table] = []

    def emit(value: str) -> None:
        if not stack:
            buffer.append(value)
            return
        table = stack[-1]
        if table.in_caption:
            table.caption.append(value)
            return
        if table.cell is None:
            if not value.replace(_SOFT_BREAK, "").strip():
                return
            # Text between cells of a malformed table: keep it in a cell.
            table.open_cell(header=False)
        assert table.cell is not None
        table.cell.parts.append(value)

    def finish_table() -> None:
        table = stack.pop()
        table.close_row()
        rows, header = _grid(table)
        caption = _clean_lines("".join(table.caption), keep_paragraphs=False)
        if stack:
            # A nested table is flattened into its parent cell, row by row.
            nested = "\n".join(" | ".join(cell for cell in row if cell) for row in rows)
            emit("\n" + "\n".join(part for part in (caption, nested) if part) + "\n")
            return
        if buffer:
            flow.append("".join(buffer))
            buffer.clear()
        if rows or caption:
            flow.append((rows, header, caption))

    position = 0
    for match in _TAG.finditer(text):
        name = match.group("name").lower()
        if name not in _KNOWN_TAGS:
            continue
        if match.start() > position:
            emit(decode_entities(_HTML_SPACE.sub(" ", text[position:match.start()])))
        position = match.end()
        closing = bool(match.group("close"))
        attrs = match.group("attrs")
        if name == "table":
            if closing:
                if stack:
                    finish_table()
            else:
                stack.append(_Table())
            continue
        if name in _TABLE_TAGS and not stack:
            if closing or name not in _IMPLICIT_TABLE_START:
                continue
            # Rows or cells without a <table> wrapper still form a table.
            stack.append(_Table())
        table = stack[-1] if stack else None
        if table is not None and name in _TABLE_TAGS:
            if name == "tr":
                table.close_row()
                if not closing:
                    table.row = []
            elif name in {"td", "th"}:
                if closing:
                    table.close_cell()
                else:
                    table.open_cell(header=name == "th", attrs=attrs)
            elif name == "caption":
                table.in_caption = not closing
            elif name in {"thead", "tbody", "tfoot"}:
                table.close_row()
                table.in_head = name == "thead" and not closing
            continue
        if name in _BLOCK_BREAK:
            emit("\n\n")
        elif name == "br":
            emit("\n")
        elif name in _LINE_BREAK:
            emit(_SOFT_BREAK)
    if position < len(text):
        emit(decode_entities(_HTML_SPACE.sub(" ", text[position:])))
    while stack:
        finish_table()
    if buffer:
        flow.append("".join(buffer))
    return flow


def _flow_text(flow: list[str | tuple[Rows, bool, str]]) -> str:
    parts: list[str] = []
    for item in flow:
        if isinstance(item, str):
            parts.append(item)
        else:
            rows, _header, caption = item
            rendered = "\n".join(part for part in (caption, table_text(rows)) if part)
            parts.append(f"\n\n{rendered}\n\n")
    # Tabs separate table cells and keep their positions; tidy other spacing.
    lines = [
        "\t".join(" ".join(cell.split()) for cell in line.split("\t"))
        for line in _resolve_breaks("".join(parts)).split("\n")
    ]
    return re.sub(r"\n{3,}", "\n\n", "\n".join(lines)).strip(" \n")


# --------------------------------------------------------------- markdown


def _markdown_table(text: str) -> tuple[Rows, bool] | None:
    """Rows of a GitHub-style pipe table (header + ``---`` separator), else None."""

    lines = [line.strip() for line in text.strip().splitlines() if line.strip()]
    if len(lines) < 2 or not all("|" in line for line in lines):
        return None
    if not _MD_SEPARATOR.match(lines[1]):
        return None
    rows: Rows = []
    for index, line in enumerate(lines):
        if index == 1:
            continue
        if _MD_SEPARATOR.match(line):
            return None
        body = line[1:] if line.startswith("|") else line
        body = body[:-1] if body.endswith("|") and not body.endswith("\\|") else body
        cells = []
        for cell in _MD_CELL_SPLIT.split(body):
            value = cell.replace("\\|", "|").strip()
            if has_markup(value):
                value = _flow_text(_parse_html(value))
            cells.append(_clean_lines(decode_entities(value), keep_paragraphs=False))
        rows.append(cells[:MAX_COLUMNS])
    width = max(len(row) for row in rows)
    rows = [row + [""] * (width - len(row)) for row in rows]
    if not any(any(row) for row in rows):
        return None
    return rows, True


# ------------------------------------------------------------------ entry


def plain_text(text: str) -> str:
    """Readable text for mixed provider output; unchanged when it has no tags."""

    if not isinstance(text, str):
        return ""
    if not has_markup(text):
        return decode_entities(text)
    text = _repair_mangled_tags(text)
    try:
        return _flow_text(_parse_html(text))
    except Exception:  # pragma: no cover - defensive: never fail a read
        return decode_entities(_TAG.sub(" ", text)).strip()


def normalise_block(text: str, *, tag: str | None = None) -> NormalisedText:
    """Plain text for one provider block, plus rows when it is a table."""

    if not isinstance(text, str) or not text.strip():
        return NormalisedText(text="")
    text = _repair_mangled_tags(text)
    is_table_tag = bool(tag) and "table" in str(tag).lower()
    try:
        markup = has_markup(text)
        if is_table_tag and not re.search(r"<\s*table\b", text, re.IGNORECASE):
            parsed = _markdown_table(text)
            if parsed is not None:
                rows, header = parsed
                return NormalisedText(text=table_text(rows), table=rows, header=header)
        if not markup:
            return NormalisedText(text=decode_entities(text))
        flow = _parse_html(text)
        tables = [item for item in flow if not isinstance(item, str)]
        outside = "".join(item for item in flow if isinstance(item, str))
        if len(tables) == 1 and not outside.strip():
            rows, header, caption = tables[0]
            if rows and not caption:
                return NormalisedText(text=table_text(rows), table=rows, header=header)
        return NormalisedText(text=_flow_text(flow))
    except Exception:  # pragma: no cover - defensive: never fail a read
        return NormalisedText(text=decode_entities(_TAG.sub(" ", text)).strip())


__all__ = [
    "NormalisedText",
    "decode_entities",
    "has_markup",
    "needs_translation",
    "normalise_block",
    "plain_text",
    "table_text",
    "valid_rows",
]
