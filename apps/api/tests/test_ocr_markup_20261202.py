"""Provider OCR markup -> plain text and table rows (BUG-001, Ram, 2026-12-02).

Tester report: after OCR of a scanned document, the renditions page showed
``<table>``, ``<tr>`` and ``<td>`` instead of a table. Sarvam returns a table
block's text as an HTML table; CaseOps stored and printed it verbatim. These
tests pin the stdlib normaliser every OCR read/write/translate path now uses.
"""

from __future__ import annotations

import random
import re

import pytest

from caseops_api.services.ocr_markup import (
    has_markup,
    needs_translation,
    normalise_block,
    plain_text,
    table_text,
    valid_rows,
)

TAG = re.compile(
    r"</?(table|thead|tbody|tfoot|tr|td|th|caption|p|div|span|b|i|u|strong|em|sup|sub|br|"
    r"ul|ol|li|h[1-6])\b",
    re.IGNORECASE,
)

SARVAM_TABLE = (
    "<table><thead><tr><th>Item</th><th colspan=\"2\">Amount (&#8377;)</th></tr></thead>"
    "<tbody><tr><td rowspan=\"2\"><b>Court fee</b></td><td>&nbsp;1,000</td>"
    "<td>Paid<br>in full</td></tr>"
    "<tr><td>2,000</td><td><span>Due &amp; payable</span></td></tr>"
    "<tr><td>Process fee</td><td>500</td><td>-</td></tr></tbody></table>"
)


def test_html_table_keeps_rows_columns_header_and_cell_line_breaks() -> None:
    result = normalise_block(SARVAM_TABLE, tag="table")

    assert result.table == [
        ["Item", "Amount (₹)", ""],
        ["Court fee", "1,000", "Paid\nin full"],
        ["", "2,000", "Due & payable"],
        ["Process fee", "500", "-"],
    ]
    assert result.header is True
    assert result.text == (
        "Item\tAmount (₹)\t\nCourt fee\t1,000\tPaid in full\n\t2,000\tDue & payable\n"
        "Process fee\t500\t-"
    )
    assert not TAG.search(result.text)
    assert all(not TAG.search(cell) for row in result.table for cell in row)


def test_table_without_th_has_no_header_and_ragged_rows_are_padded() -> None:
    result = normalise_block(
        "<table><tr><td>A</td><td>B</td><td>C</td></tr><tr><td>1</td></tr></table>",
    )
    assert result.table == [["A", "B", "C"], ["1", "", ""]]
    assert result.header is False


def test_rowspan_past_the_last_cell_and_empty_rows_keep_alignment() -> None:
    result = normalise_block(
        "<table><tr><td>1</td><td rowspan=\"3\">merged</td></tr>"
        "<tr><td>2</td></tr><tr></tr><tr><td>4</td><td>x</td></tr></table>"
    )
    assert result.table == [["1", "merged"], ["2", ""], ["4", "x"]]


def test_ordinary_text_with_angle_brackets_and_ampersands_is_unchanged() -> None:
    for text in (
        "Section 3 < Section 5 and Section 7 > Section 2",
        "M/s A & B Associates v. C & D",
        "if x<y then 5>3",
        "<Section 5> applies",
        "<Article 21> and <Order VII Rule 11>",
        "Use <<double>> quotes",
    ):
        assert has_markup(text) is False, text
        assert plain_text(text) == text
        assert normalise_block(text, tag="paragraph").text == text
        assert normalise_block(text, tag="paragraph").table is None


def test_inline_and_block_tags_are_stripped_keeping_text_and_line_breaks() -> None:
    assert plain_text(
        "<p>ORDER <b>dated</b> 12.03.2023</p><p>List on<br/>15.04.2023</p>"
    ) == "ORDER dated 12.03.2023\n\nList on\n15.04.2023"
    assert plain_text(
        "<h2>Directions</h2><ol><li>Pay <i>Rs.</i> 500</li><li>File <u>reply</u></li></ol>"
        "<div>Sd/- <sup>1</sup>Judge</div>"
    ) == "Directions\n\nPay Rs. 500\nFile reply\n\nSd/- 1Judge"


def test_text_around_a_table_stays_and_the_table_is_tab_separated() -> None:
    text = plain_text("Para one<table><tr><th>A</th><th>B</th></tr>"
                      "<tr><td>1</td><td>2</td></tr></table>Para two")
    assert text == "Para one\n\nA\tB\n1\t2\n\nPara two"
    mixed = normalise_block("Intro<table><tr><td>x</td></tr></table>", tag="table")
    assert mixed.table is None and mixed.text == "Intro\n\nx"


def test_entities_are_decoded_once_and_never_reparsed_as_tags() -> None:
    result = normalise_block(
        "<table><tr><td>&lt;td&gt; &amp;amp; &#2309; &#x905;</td></tr></table>"
    )
    assert result.table == [["<td> &amp; अ अ"]]
    # Complete entities only: a bare ampersand is text.
    assert plain_text("AT&T &amp; Co &nbsp;x") == "AT&T & Co  x"


def test_markdown_pipe_table_is_accepted_for_table_blocks_only() -> None:
    markdown = (
        "| Name | Amount |\n|:---|---:|\n| Court fee | 1,000 |\n"
        "| Tax<br>(GST) | 180 |\n| A \\| B | 2 |"
    )
    result = normalise_block(markdown, tag="table")
    assert result.table == [
        ["Name", "Amount"], ["Court fee", "1,000"], ["Tax\n(GST)", "180"], ["A | B", "2"],
    ]
    assert result.header is True
    plain = "| a | b |\n|---|---|\n| 1 | 2 |"
    assert normalise_block(plain, tag="paragraph").table is None
    assert normalise_block(plain, tag="paragraph").text == plain


def test_rows_without_a_table_wrapper_still_form_a_table() -> None:
    result = normalise_block("<tr><td>a</td><td>b</td></tr><tr><td>c</td><td>d</td></tr>")
    assert result.table == [["a", "b"], ["c", "d"]]


@pytest.mark.parametrize("markup", [
    "<table><tr><td>a<td>b<tr><td>c",
    "<table><tr><td>a</td><td cla",
    "</td></tr></table> stray close tags <b>",
    "<<<>>> <table <tr> </td",
    "<table><tr><td colspan=\"99999\" rowspan=\"99999\">x</td></tr></table>",
    "<table><caption>Fees</caption><tr><td>a</td></tr></table>",
    "<table><tr><td>outer<table><tr><td>in1</td><td>in2</td></tr></table></td></tr></table>",
    "<!-- note --><p>kept</p><script>alert(1)</script><style>p{}</style>",
    "<table>" * 50 + "<tr><td>deep</td>",
])
def test_malformed_markup_degrades_to_readable_text_without_raising(markup: str) -> None:
    result = normalise_block(markup, tag="table")
    rendered = result.text + "".join(cell for row in result.table or [] for cell in row)
    assert not TAG.search(rendered), rendered
    assert "alert(1)" not in rendered and "p{}" not in rendered
    if result.table:
        assert len({len(row) for row in result.table}) == 1


def test_random_markup_fragments_never_raise_or_leak_tags() -> None:
    pieces = ["<table>", "</table>", "<tr>", "</tr>", "<td>", "</td>", "<th colspan=2>",
              "<br>", "<p>", "</p>", "<b>", "</b>", "text", " 1,000 ", "&nbsp;", "&amp;",
              "<", ">", "&", "\n", "<td rowspan='3'>", "<thead>", "</tbody>", "<li>"]
    rng = random.Random(20261202)
    for _ in range(400):
        markup = "".join(rng.choice(pieces) for _ in range(rng.randint(1, 30)))
        result = normalise_block(markup, tag=rng.choice(["table", "paragraph"]))
        assert not TAG.search(result.text), markup
        for row in result.table or []:
            assert not any(TAG.search(cell) for cell in row), markup
        assert not TAG.search(plain_text(markup)), markup


def test_numeric_and_empty_cells_need_no_translation() -> None:
    for cell in ("", "  ", "1,000", "12.03.2023", "₹ 5,00,000", "१२३", "-", "(3)"):
        assert needs_translation(cell) is False, cell
    for cell in ("Fee", "शुल्क", "Rs. 500", "Paid\nin full"):
        assert needs_translation(cell) is True, cell


def test_table_text_and_stored_row_validation() -> None:
    assert table_text([["", "Total", "500"], ["A", "B\nC", ""]]) == "\tTotal\t500\nA\tB C\t"
    assert valid_rows([["a", "b"], ["c", "d"]]) == [["a", "b"], ["c", "d"]]
    for bad in (None, [], "rows", [["a", 1]], [[]], [["a"], "b"]):
        assert valid_rows(bad) is None, bad


def test_translator_mangled_table_tags_are_still_tables_and_prose_is_untouched() -> None:
    # Review finding (2026-12-03): a pre-fix translation of table markup sent
    # as plain text can come back as "< td >" or "</ td>"; it must still be read
    # as a table, while prose comparisons like "a < b > c" stay text.
    from caseops_api.services.ocr_markup import has_markup, normalise_block, plain_text

    mangled = "< table >< tr >< td >शुल्क</ td >< td >1,000</ td ></ tr ></ table >"
    assert has_markup(mangled)
    block = normalise_block(mangled, tag="table")
    assert block.table == [["शुल्क", "1,000"]]
    assert "<" not in plain_text(mangled)
    prose = "Where a < b > c, the lesser amount applies."
    assert not has_markup(prose)
    assert plain_text(prose) == prose
