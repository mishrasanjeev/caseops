"""OCR tables render as tables, never as HTML tags (BUG-001, Ram, 2026-12-02).

Tester report (High): on ``/app/matters/<m>/documents/<a>/renditions/``, after
OCR of an uploaded scanned document, the OCR source text and the translated
output showed raw ``<table>``, ``<tr>`` and ``<td>`` tags instead of a table.

Root cause: CaseOps asks Sarvam for ``output_format=json``; a table block's
``text`` is an HTML ``<table>`` (``layout_tag: "table"``). It was stored in
``pages_json`` verbatim, served verbatim, printed as text by the web page,
sent to Google Translation as ``text/plain`` (tags and all) and printed into the
translated PDF. Production rows already hold that HTML, so reads normalise
legacy rows too.

This file deliberately does not import the new normaliser: on the pre-fix code
every test fails on behaviour, not on an import. All provider traffic goes to
in-process mock transports.
"""

from __future__ import annotations

import io
import json
import re
import zipfile
from datetime import UTC, datetime

from fastapi.testclient import TestClient
from sqlalchemy import select

from caseops_api.db.document_rendition_models import MatterAttachmentRendition
from caseops_api.db.models import BillingUsageEvent, ProviderSpendReservation
from caseops_api.db.session import get_session_factory
from tests.pdf_legibility import assert_legible
from tests.test_auth_company import auth_headers
from tests.test_document_renditions_20261123 import (
    _base,
    _detail,
    _latest,
    _pdf,
    _setup,
    _start,
    _upload,
    _verify_costs,
    _versions,
    providers,  # noqa: F401 (pytest fixture)
)
from tests.test_pdf_unicode_fidelity_20261104 import compact, extracted

TAG = re.compile(
    r"</?(table|thead|tbody|tfoot|tr|td|th|caption|p|div|span|b|i|u|strong|em|sup|sub|br|"
    r"ul|ol|li|h[1-6])\b",
    re.IGNORECASE,
)
# What Sarvam's json output carries for a table block (Parse guide): HTML.
TABLE_HTML = (
    "<table><thead><tr><th>Particulars</th><th>Amount</th></tr></thead>"
    "<tbody><tr><td>Court fee</td><td>1,000</td></tr>"
    "<tr><td>Process fee<br>(paid)</td><td>500</td></tr>"
    "<tr><td colspan=\"2\">Total &amp; payable: 1,500</td></tr></tbody></table>"
)
TABLE_ROWS = [
    ["Particulars", "Amount"],
    ["Court fee", "1,000"],
    ["Process fee\n(paid)", "500"],
    ["Total & payable: 1,500", ""],
]
HEADING = "ORDER dated 12.03.2023"
# Ordinary text with "<" and "&" must survive unchanged.
CLOSING = "Section 3 < Section 5 & costs follow the event."


def _table_archive(sarvam) -> None:
    """Answer every Sarvam job with a heading, an HTML table and a paragraph."""

    def archive(job: str) -> bytes:
        submission = next(item for item in sarvam.submissions if item["job"] == job)
        name = sarvam.uploads[job]["filename"]
        pages = [
            {
                "page_num": page,
                "status": "completed",
                "blocks": [
                    {"block_id": f"p{page}-b1", "layout_tag": "headline", "reading_order": 1,
                     "text": f"<p><b>{HEADING}</b></p>", "confidence": 0.97},
                    {"block_id": f"p{page}-b2", "layout_tag": "table", "reading_order": 2,
                     "text": TABLE_HTML, "confidence": 0.95},
                    {"block_id": f"p{page}-b3", "layout_tag": "paragraph", "reading_order": 3,
                     "text": CLOSING, "confidence": 0.96},
                ],
            }
            for page in range(1, submission["pages"] + 1)
        ]
        buffer = io.BytesIO()
        with zipfile.ZipFile(buffer, "w") as handle:
            handle.writestr("manifest.json", json.dumps({"job_id": job, "files": [name]}))
            handle.writestr(
                f"{name}/{name.rsplit('.', 1)[0]}.json",
                json.dumps({"filename": name, "page_count": submission["pages"],
                            "status": "completed", "pages": pages}),
            )
        return buffer.getvalue()

    sarvam._archive = archive


def _stored_pages(rendition_id: str) -> list[dict]:
    with get_session_factory()() as session:
        row = session.get(MatterAttachmentRendition, rendition_id)
        assert row is not None
        return json.loads(row.pages_json)


def _store_pages(rendition_id: str, pages: list[dict]) -> None:
    with get_session_factory()() as session:
        row = session.get(MatterAttachmentRendition, rendition_id)
        assert row is not None
        row.pages_json = json.dumps(pages, ensure_ascii=False)
        session.commit()


def _all_text(value: object) -> str:
    return json.dumps(value, ensure_ascii=False)


def test_ocr_of_a_scanned_table_stores_and_serves_rows_not_html(
    client: TestClient, providers,  # noqa: F811
) -> None:
    sarvam, _ = providers
    _verify_costs()
    _, token, matter_id = _setup(client, "OCR-TABLE")
    attachment_id = _upload(client, token, matter_id, "scan.pdf", _pdf([None]))
    _table_archive(sarvam)

    assert _start(client, token, matter_id, attachment_id, "en").status_code == 202
    ocr = _latest(_versions(client, token, matter_id, attachment_id), "ocr")
    assert ocr["status"] == "ocr_completed", (ocr["error_code"], ocr["error_message"])

    # Stored: readable text and the rows, never the provider markup.
    stored = _stored_pages(ocr["id"])[0]
    assert not TAG.search(stored["text"]), stored["text"]
    assert HEADING in stored["text"] and CLOSING in stored["text"]
    table_block = stored["blocks"][1]
    assert table_block["tag"] == "table"
    assert table_block["table"] == TABLE_ROWS
    assert table_block["table_header"] is True
    assert not TAG.search(_all_text(stored["blocks"]))

    # Served: the same, through the API the renditions page reads.
    page = _detail(client, token, matter_id, attachment_id, ocr["id"])["pages"][0]
    assert not TAG.search(page["text"])
    assert [block["text"] for block in page["blocks"]][0] == HEADING
    assert page["blocks"][1]["table"] == TABLE_ROWS
    assert page["blocks"][1]["table_header"] is True
    assert page["blocks"][2]["text"] == CLOSING
    assert page["blocks"][2]["table"] is None
    assert page["blocks_truncated"] is False


def test_table_is_translated_cell_by_cell_with_no_markup_sent_or_billed(
    client: TestClient, providers,  # noqa: F811
) -> None:
    sarvam, google = providers
    _verify_costs()
    _, token, matter_id = _setup(client, "OCR-TABLE-TR")
    attachment_id = _upload(client, token, matter_id, "scan.pdf", _pdf([None]))
    _table_archive(sarvam)
    google.transform = lambda text: f"HI[{text}]"

    assert _start(client, token, matter_id, attachment_id, "en", "hi").status_code == 202
    translation = _latest(_versions(client, token, matter_id, attachment_id), "translation")
    assert translation["status"] == "translation_completed", (
        translation["error_code"], translation["error_message"],
    )

    sent = [text for request in google.requests for text in request["contents"]]
    assert all(request["mimeType"] == "text/plain" for request in google.requests)
    assert not any(TAG.search(text) for text in sent), sent
    # Text cells go one by one; numeric cells (1,000 / 500) are not sent at all.
    assert sorted(sent) == sorted([
        HEADING, "Particulars", "Amount", "Court fee", "Process fee\n(paid)",
        "Total & payable: 1,500", CLOSING,
    ])

    paragraphs = _detail(
        client, token, matter_id, attachment_id, translation["id"],
    )["pages"][0]["paragraphs"]
    table = paragraphs[1]
    assert table["kind"] == "table"
    assert table["source_table"] == TABLE_ROWS
    assert table["translated_table"] == [
        ["HI[Particulars]", "HI[Amount]"],
        ["HI[Court fee]", "1,000"],
        ["HI[Process fee\n(paid)]", "500"],
        ["HI[Total & payable: 1,500]", ""],
    ]
    assert table["table_header"] is True
    assert table["flags"] == []
    assert paragraphs[2]["translated"] == f"HI[{CLOSING}]"
    assert not TAG.search(_all_text(paragraphs))

    # Spend and billed usage count exactly the plain text that was sent.
    sent_chars = sum(len(text) for text in sent)
    with get_session_factory()() as session:
        usage = session.scalars(select(BillingUsageEvent).where(
            BillingUsageEvent.provider_key == "google-translation",
        )).all()
        holds = session.scalars(select(ProviderSpendReservation).where(
            ProviderSpendReservation.provider_key == "google-translation",
        )).all()
    assert sum(row.quantity for row in usage) == sent_chars
    assert [row.amount_minor for row in holds] == [150]

    # The translated PDF draws the table: cell text present, no tag printed.
    pdf = client.get(
        f"{_base(matter_id, attachment_id)}/{translation['id']}/download",
        headers=auth_headers(token),
    )
    assert pdf.status_code == 200, pdf.text
    text = extracted(pdf.content)
    for value in ("HI[Particulars]", "HI[Court fee]", "1,000", "HI[Total & payable: 1,500]"):
        assert compact(value) in compact(text), value
    assert not TAG.search(text), text
    assert_legible(pdf.content)


def test_existing_html_renditions_display_as_tables_without_a_new_ocr_run(
    client: TestClient, providers,  # noqa: F811
) -> None:
    sarvam, google = providers
    _verify_costs()
    _, token, matter_id = _setup(client, "OCR-LEGACY")
    attachment_id = _upload(client, token, matter_id, "scan.pdf", _pdf([None]))
    assert _start(client, token, matter_id, attachment_id, "en", "hi").status_code == 202
    listing = _versions(client, token, matter_id, attachment_id)
    ocr, translation = _latest(listing, "ocr"), _latest(listing, "translation")
    calls = (len(sarvam.submissions), len(google.requests))

    # Rows exactly as production stored them before the fix.
    native = {"page": 2, "source": "native", "status": "ok", "reasons": [],
              "text": "Exhibit quotes the web page: <b>Terms</b> apply.", "char_count": 48,
              "blocks": []}
    _store_pages(ocr["id"], [
        {"page": 1, "source": "ocr", "status": "ok", "reasons": [],
         "text": f"<p>{HEADING}</p>\n\n{TABLE_HTML}", "char_count": 400,
         "blocks": [
             {"tag": "headline", "text": f"<p>{HEADING}</p>", "confidence": 0.9, "bbox": None},
             {"tag": "table", "text": TABLE_HTML, "confidence": 0.9, "bbox": None},
         ]},
        native,
    ])
    translated_html = TABLE_HTML.replace("Court fee", "न्यायालय शुल्क")
    _store_pages(translation["id"], [
        {"page": 1, "source": "ocr", "status": "review", "reasons": ["number_added"],
         "char_count": 400,
         "paragraphs": [{"index": 0, "kind": "table", "source": TABLE_HTML,
                         "translated": translated_html, "source_unavailable": False,
                         "flags": ["number_added"], "added_numbers": ["2"]}]},
    ])

    ocr_page, native_page = _detail(client, token, matter_id, attachment_id, ocr["id"])["pages"]
    assert not TAG.search(ocr_page["text"]), ocr_page["text"]
    assert HEADING in ocr_page["text"] and "Court fee\t1,000" in ocr_page["text"]
    assert ocr_page["blocks"][0]["text"] == HEADING
    assert ocr_page["blocks"][1]["table"] == TABLE_ROWS
    assert ocr_page["blocks"][1]["table_header"] is True
    # A native PDF's own text is the document itself and is never altered.
    assert native_page["text"] == native["text"]

    paragraph = _detail(
        client, token, matter_id, attachment_id, translation["id"],
    )["pages"][0]["paragraphs"][0]
    assert paragraph["source_table"] == TABLE_ROWS
    assert paragraph["translated_table"][1] == ["न्यायालय शुल्क", "1,000"]
    assert paragraph["table_header"] is True
    assert not TAG.search(paragraph["source"]) and not TAG.search(paragraph["translated"])
    # Reading is free: no provider was called again.
    assert (len(sarvam.submissions), len(google.requests)) == calls


def test_translating_an_existing_html_ocr_version_sends_no_markup(
    client: TestClient, providers,  # noqa: F811
) -> None:
    _, google = providers
    _verify_costs()
    _, token, matter_id = _setup(client, "OCR-LEGACY-TR")
    attachment_id = _upload(client, token, matter_id, "scan.pdf", _pdf([None]))
    assert _start(client, token, matter_id, attachment_id, "en").status_code == 202
    ocr = _latest(_versions(client, token, matter_id, attachment_id), "ocr")
    _store_pages(ocr["id"], [
        {"page": 1, "source": "ocr", "status": "ok", "reasons": [],
         "text": f"<p>{HEADING}</p>\n\n{TABLE_HTML}", "char_count": 400,
         "blocks": [
             {"tag": "headline", "text": f"<p>{HEADING}</p>", "confidence": 0.9, "bbox": None},
             {"tag": "table", "text": TABLE_HTML, "confidence": 0.9, "bbox": None},
         ]},
    ])
    google.transform = lambda text: f"HI[{text}]"

    created = client.post(
        f"{_base(matter_id, attachment_id)}/{ocr['id']}/translations",
        headers=auth_headers(token), json={"target_language": "hi"},
    )
    assert created.status_code == 202, created.text
    translation = _latest(_versions(client, token, matter_id, attachment_id), "translation")
    assert translation["status"] == "translation_completed", translation["error_code"]
    sent = [text for request in google.requests for text in request["contents"]]
    assert sent and not any(TAG.search(text) for text in sent), sent
    stored = _stored_pages(translation["id"])[0]["paragraphs"]
    assert stored[1]["source_table"] == TABLE_ROWS
    assert stored[1]["translated_table"][0] == ["HI[Particulars]", "HI[Amount]"]
    assert not TAG.search(_all_text(stored))


def test_translated_pdf_draws_indic_table_cells_and_never_prints_tags() -> None:
    from caseops_api.services.rendition_pdf import render_translation_pdf

    legacy = (
        "<table><tr><th>विवरण</th><th>राशि</th></tr>"
        "<tr><td>न्यायालय शुल्क</td><td>1,000</td></tr></table>"
    )
    body = render_translation_pdf(
        title="Order",
        source_language="English",
        target_language="Hindi",
        model="test-model",
        version=1,
        generated_at=datetime(2026, 12, 2, tzinfo=UTC),
        pages=[{"page": 1, "source": "ocr", "paragraphs": [
            # A row stored before the fix: translated provider HTML.
            {"kind": "table", "translated": legacy, "flags": []},
            # A row stored after the fix: rows plus plain text; ragged row padded.
            {"kind": "table", "translated": "प्रक्रिया शुल्क\t500\nकुल",
             "translated_table": [["प्रक्रिया शुल्क", "500"], ["कुल"]],
             "table_header": False, "flags": []},
            # Too many columns to fit legibly: printed row by row, never raising.
            {"kind": "table", "translated": "\t".join(f"c{n}" for n in range(20)),
             "translated_table": [[f"c{n}" for n in range(20)]], "table_header": False,
             "flags": []},
        ]}],
    )
    text = extracted(body)
    for value in ("विवरण", "राशि", "न्यायालय शुल्क", "1,000", "प्रक्रिया शुल्क", "500", "कुल",
                  "c0 | c1 | c2"):
        assert compact(value) in compact(text), value
    assert not TAG.search(text), text
    assert_legible(body)
