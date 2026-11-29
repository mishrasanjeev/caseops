"""Matter import and bulk update accept the claim fields New/Edit Matter write.

PR #686 (Uday workbook, 2026-11-29) made claim amount, currency and notes
writable in the New Matter and Edit Matter forms. The bulk paths that create
or change matters must accept the same values with the same validation, in
both directions: every claim the interactive API stores is importable, and
every claim an import or bulk update stores is one the API would accept.
"""

from __future__ import annotations

import csv
import io
import json
from datetime import datetime
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from openpyxl import Workbook

from caseops_api.schemas.matters import (
    CLAIM_AMOUNT_NEGATIVE_ERROR,
    CLAIM_AMOUNT_TEXT_ERROR,
    CLAIM_AMOUNT_TOO_LARGE_ERROR,
    MAX_CLAIM_AMOUNT_MINOR,
    parse_claim_amount_text,
)
from caseops_api.services.matter_bulk_updates import HEADERS as BULK_HEADERS
from caseops_api.services.matter_bulk_updates import LEGACY_HEADERS as BULK_LEGACY_HEADERS
from tests.test_auth_company import auth_headers, bootstrap_company
from tests.test_matter_imports import _replace_xlsx_xml, _xlsx_bytes

XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
PARITY_FIXTURE = (
    Path(__file__).resolve().parents[3]
    / "tests"
    / "fixtures"
    / "matter_claim_amount_parity_cases.json"
)
PARITY_CASES = json.loads(PARITY_FIXTURE.read_text(encoding="utf-8"))["cases"]
PARSER_ERRORS = {
    "text": CLAIM_AMOUNT_TEXT_ERROR,
    "negative": CLAIM_AMOUNT_NEGATIVE_ERROR,
    "too_large": CLAIM_AMOUNT_TOO_LARGE_ERROR,
}
IMPORT_HEADERS = [
    "Matter Title",
    "Matter Code",
    "Practice Area",
    "Forum",
    "Claim Amount",
    "Claim Currency",
    "Claim Notes",
]


def _major(minor: int) -> str:
    """The Edit Matter form's text for a stored amount (claimAmountInputValue)."""

    return f"{minor // 100}.{minor % 100:02d}"


def _csv(headers: list[str], rows: list[list[str]]) -> bytes:
    buffer = io.StringIO(newline="")
    writer = csv.writer(buffer, lineterminator="\n")
    writer.writerow(headers)
    writer.writerows(rows)
    return buffer.getvalue().encode("utf-8")


def _import_row(code: str, amount: str, currency: str, notes: str) -> list[str]:
    return [f"Claim import {code}", code, "Commercial", "High Court", amount, currency, notes]


def _claim(record: dict[str, object]) -> tuple[object, object, object]:
    return (
        record["claim_amount_minor"],
        record["claim_currency"],
        record["claim_amount_notes"],
    )


def _preview_and_commit(
    client: TestClient, token: str, filename: str, content: bytes, content_type: str
) -> tuple[dict[str, dict[str, object]], dict[str, object]]:
    preview = client.post(
        "/api/matters/imports/preview",
        headers=auth_headers(token),
        files={"file": (filename, content, content_type)},
    )
    assert preview.status_code == 200, preview.text
    rows = {str(row["normalized"]["matter_code"]): row for row in preview.json()["rows"]}
    committed = client.post(
        f"/api/matters/imports/{preview.json()['id']}/commit",
        headers=auth_headers(token),
    )
    assert committed.status_code == 200, committed.text
    final_rows = {
        str(row["normalized"]["matter_code"]): row for row in committed.json()["job"]["rows"]
    }
    for code, row in rows.items():
        final_rows[code]["preview_errors"] = row["errors"]
    return final_rows, committed.json()


def _matter(client: TestClient, token: str, matter_id: str) -> dict[str, object]:
    response = client.get(f"/api/matters/{matter_id}", headers=auth_headers(token))
    assert response.status_code == 200, response.text
    return response.json()


def _matter_codes(client: TestClient, token: str) -> set[str]:
    response = client.get("/api/matters/?limit=200", headers=auth_headers(token))
    assert response.status_code == 200, response.text
    return {str(matter["matter_code"]) for matter in response.json()["matters"]}


def _case_id(case: dict) -> str:
    label = json.dumps(case["input"])
    return label if len(label) <= 40 else f"{label[:30]}...({len(case['input'])} chars)"


@pytest.mark.parametrize("case", PARITY_CASES, ids=_case_id)
def test_import_amount_parser_matches_the_shared_form_parity_table(case: dict) -> None:
    if "error" in case:
        with pytest.raises(ValueError) as raised:
            parse_claim_amount_text(case["input"])
        assert str(raised.value) == PARSER_ERRORS[case["error"]]
    else:
        assert parse_claim_amount_text(case["input"]) == case["minor"]


def test_csv_import_stores_exact_claims_and_writes_nothing_for_invalid_rows(
    client: TestClient,
) -> None:
    token = str(bootstrap_company(client)["access_token"])
    rows = [
        _import_row("CLAIM-INDIAN", "12,50,000.50", "INR", "Principal with interest"),
        _import_row("CLAIM-PLAIN", "1250000.50", "usd", ""),
        _import_row("CLAIM-WHOLE", "750", "", ""),
        _import_row("CLAIM-CURRENCY", "", "EUR", "Amount to be quantified"),
        _import_row("CLAIM-NONE", "", "", ""),
        _import_row("CLAIM-DECIMALS", "1.555", "INR", ""),
        _import_row("CLAIM-NEGATIVE", "-100", "INR", ""),
        _import_row("CLAIM-HUGE", _major(MAX_CLAIM_AMOUNT_MINOR + 1), "INR", ""),
        _import_row("CLAIM-WORD", "100", "RUPEES", ""),
        _import_row("CLAIM-LONG-NOTE", "100", "INR", "n" * 2001),
    ]
    final_rows, committed = _preview_and_commit(
        client, token, "claims.csv", _csv(IMPORT_HEADERS, rows), "text/csv"
    )
    assert committed["job"]["created_count"] == 5

    expected = {
        "CLAIM-INDIAN": (125000050, "INR", "Principal with interest"),
        "CLAIM-PLAIN": (125000050, "USD", None),
        "CLAIM-WHOLE": (75000, "INR", None),
        "CLAIM-CURRENCY": (None, "EUR", "Amount to be quantified"),
        "CLAIM-NONE": (None, "INR", None),
    }
    for code, claim in expected.items():
        row = final_rows[code]
        assert row["status"] == "created", row
        assert _claim(_matter(client, token, str(row["created_matter_id"]))) == claim
    # The preview shows what will be stored.
    assert final_rows["CLAIM-INDIAN"]["normalized"]["claim_amount_minor"] == 125000050
    assert final_rows["CLAIM-PLAIN"]["normalized"]["claim_currency"] == "USD"

    invalid_errors = {
        "CLAIM-DECIMALS": f"Claim amount: {CLAIM_AMOUNT_TEXT_ERROR}",
        "CLAIM-NEGATIVE": "Unsafe formula-like cell values are not allowed.",
        "CLAIM-HUGE": f"Claim amount: {CLAIM_AMOUNT_TOO_LARGE_ERROR}",
        "CLAIM-WORD": "claim_currency",
        "CLAIM-LONG-NOTE": "claim_amount_notes",
    }
    for code, error in invalid_errors.items():
        row = final_rows[code]
        assert row["status"] == "invalid", row
        assert row["created_matter_id"] is None
        assert any(error in message for message in row["preview_errors"]), row
    assert _matter_codes(client, token) == set(expected)


def test_xlsx_import_reads_text_and_numeric_claim_cells(client: TestClient) -> None:
    token = str(bootstrap_company(client)["access_token"])
    content = _xlsx_bytes(
        IMPORT_HEADERS,
        [
            _import_row("XLSX-TEXT", "12,50,000.50", "INR", "Typed as text"),
            _import_row("XLSX-NUMBER", "NUMERIC-CELL", "inr", ""),
            _import_row("XLSX-BAD", "12.345", "INR", ""),
        ],
    )
    # Excel stores a typed number as a numeric <v> cell, not a string.
    content = _replace_xlsx_xml(
        content,
        "xl/worksheets/sheet1.xml",
        '<c r="E3" t="inlineStr"><is><t>NUMERIC-CELL</t></is></c>',
        '<c r="E3"><v>1250000.5</v></c>',
    )
    final_rows, committed = _preview_and_commit(client, token, "claims.xlsx", content, XLSX_TYPE)
    assert committed["job"]["created_count"] == 2
    assert _claim(_matter(client, token, str(final_rows["XLSX-TEXT"]["created_matter_id"]))) == (
        125000050,
        "INR",
        "Typed as text",
    )
    assert _claim(_matter(client, token, str(final_rows["XLSX-NUMBER"]["created_matter_id"]))) == (
        125000050,
        "INR",
        None,
    )
    assert final_rows["XLSX-BAD"]["status"] == "invalid"
    assert final_rows["XLSX-BAD"]["preview_errors"] == [f"Claim amount: {CLAIM_AMOUNT_TEXT_ERROR}"]
    assert _matter_codes(client, token) == {"XLSX-TEXT", "XLSX-NUMBER"}


@pytest.mark.parametrize("template_format", ["csv", "xlsx"])
def test_downloaded_template_round_trips_its_claim_sample(
    client: TestClient, template_format: str
) -> None:
    token = str(bootstrap_company(client)["access_token"])
    template = client.get(
        f"/api/matters/imports/template?format={template_format}",
        headers=auth_headers(token),
    )
    assert template.status_code == 200, template.text
    content_type = "text/csv" if template_format == "csv" else XLSX_TYPE
    final_rows, committed = _preview_and_commit(
        client, token, f"template.{template_format}", template.content, content_type
    )
    assert committed["job"]["created_count"] == 1, committed
    (row,) = final_rows.values()
    assert _claim(_matter(client, token, str(row["created_matter_id"]))) == (
        125000050,
        "INR",
        "Principal with interest to the date of filing.",
    )


# (label, interactive API fields, import cells (amount, currency, notes), accepted).
# A blank import cell is an omitted API field: the form never sends a blank
# currency, and the API default (INR) applies to both.
CREATE_PARITY_CASES = [
    ("zero", {"claim_amount_minor": 0}, ("0", "", ""), True),
    ("paise", {"claim_amount_minor": 125000050}, ("12,50,000.50", "INR", ""), True),
    ("lower-case", {"claim_amount_minor": 100, "claim_currency": "usd"}, ("1", "usd", ""), True),
    ("padded", {"claim_amount_minor": 100, "claim_currency": " gbp "}, ("1", " gbp ", ""), True),
    ("off-picker", {"claim_amount_minor": 100, "claim_currency": "KES"}, ("1", "KES", ""), True),
    ("currency-only", {"claim_currency": "EUR"}, ("", "EUR", ""), True),
    ("notes-only", {"claim_amount_notes": "Disputed"}, ("", "", "Disputed"), True),
    (
        "largest",
        {"claim_amount_minor": MAX_CLAIM_AMOUNT_MINOR},
        (_major(MAX_CLAIM_AMOUNT_MINOR), "", ""),
        True,
    ),
    (
        "notes-at-limit",
        {"claim_amount_minor": 1, "claim_amount_notes": "n" * 2000},
        ("0.01", "", "n" * 2000),
        True,
    ),
    (
        "above-largest",
        {"claim_amount_minor": MAX_CLAIM_AMOUNT_MINOR + 1},
        (_major(MAX_CLAIM_AMOUNT_MINOR + 1), "", ""),
        False,
    ),
    ("negative", {"claim_amount_minor": -1}, ("-0.01", "", ""), False),
    ("two-letter", {"claim_amount_minor": 100, "claim_currency": "RS"}, ("1", "RS", ""), False),
    ("word", {"claim_amount_minor": 100, "claim_currency": "RUPEES"}, ("1", "RUPEES", ""), False),
    ("digit", {"claim_amount_minor": 100, "claim_currency": "US1"}, ("1", "US1", ""), False),
    ("notes-over-limit", {"claim_amount_notes": "n" * 2001}, ("", "", "n" * 2001), False),
]


def test_import_accepts_exactly_the_claims_the_interactive_api_accepts(
    client: TestClient,
) -> None:
    token = str(bootstrap_company(client)["access_token"])
    api_results: dict[str, tuple[object, object, object] | None] = {}
    for index, (label, fields, _cells, _accepted) in enumerate(CREATE_PARITY_CASES):
        response = client.post(
            "/api/matters/",
            headers=auth_headers(token),
            json={
                "title": f"Claim API {label}",
                "matter_code": f"API-{index}",
                "practice_area": "Commercial",
                "forum_level": "high_court",
                **fields,
            },
        )
        assert response.status_code in {200, 422}, response.text
        api_results[label] = _claim(response.json()) if response.status_code == 200 else None

    # Every amount the shared parity table accepts is a value the API stores.
    text_cases = [case for case in PARITY_CASES if case.get("minor") is not None]
    rows = [
        _import_row(f"IMPORT-{index}", *cells)
        for index, (_label, _fields, cells, _accepted) in enumerate(CREATE_PARITY_CASES)
    ] + [
        _import_row(f"TEXT-{index}", case["input"], "", "") for index, case in enumerate(text_cases)
    ]
    final_rows, _ = _preview_and_commit(
        client, token, "parity.csv", _csv(IMPORT_HEADERS, rows), "text/csv"
    )

    for index, (label, _fields, _cells, accepted) in enumerate(CREATE_PARITY_CASES):
        row = final_rows[f"IMPORT-{index}"]
        imported = (
            _claim(_matter(client, token, str(row["created_matter_id"])))
            if row["status"] == "created"
            else None
        )
        assert (api_results[label] is not None) is accepted, label
        assert (imported is not None) is accepted, (label, row)
        assert imported == api_results[label], label

    for index, case in enumerate(text_cases):
        row = final_rows[f"TEXT-{index}"]
        assert row["status"] == "created", (case, row)
        stored = _matter(client, token, str(row["created_matter_id"]))["claim_amount_minor"]
        assert stored == case["minor"], case
        response = client.post(
            "/api/matters/",
            headers=auth_headers(token),
            json={
                "title": f"Claim API text {index}",
                "matter_code": f"API-TEXT-{index}",
                "practice_area": "Commercial",
                "forum_level": "high_court",
                "claim_amount_minor": case["minor"],
            },
        )
        assert response.status_code == 200, (case, response.text)
        assert response.json()["claim_amount_minor"] == stored


def _bulk_workbook(headers: list[str], rows: list[list[object]]) -> bytes:
    workbook = Workbook()
    sheet = workbook.active
    sheet.append(headers)
    for row in rows:
        sheet.append(row)
    output = io.BytesIO()
    workbook.save(output)
    return output.getvalue()


def _bulk_row(code: str, amount: object = "", currency: str = "", notes: str = "") -> list[object]:
    values: list[object] = [""] * len(BULK_HEADERS)
    values[BULK_HEADERS.index("Matter Code")] = code
    values[BULK_HEADERS.index("Claim Amount")] = amount
    values[BULK_HEADERS.index("Claim Currency")] = currency
    values[BULK_HEADERS.index("Claim Notes")] = notes
    return values


def _create(client: TestClient, token: str, code: str) -> dict[str, object]:
    response = client.post(
        "/api/matters/",
        headers=auth_headers(token),
        json={
            "title": f"Claim bulk {code}",
            "matter_code": code,
            "practice_area": "Commercial",
            "forum_level": "high_court",
            "claim_amount_minor": 500,
            "claim_currency": "INR",
            "claim_amount_notes": "Before",
        },
    )
    assert response.status_code == 200, response.text
    return response.json()


def _preview_and_apply_bulk(
    client: TestClient, token: str, content: bytes
) -> tuple[dict[str, object], dict[str, object]]:
    preview = client.post(
        "/api/matters/bulk-update/preview",
        headers=auth_headers(token),
        files={"file": ("claims.xlsx", content, XLSX_TYPE)},
    )
    assert preview.status_code == 200, preview.text
    applied = client.post(
        "/api/matters/bulk-update/apply",
        headers=auth_headers(token),
        data={"preview_token": preview.json()["preview_token"]},
        files={"file": ("claims.xlsx", content, XLSX_TYPE)},
    )
    assert applied.status_code == 200, applied.text
    return preview.json(), applied.json()


# (label, Edit Matter PATCH fields, bulk cells (amount, currency, notes), accepted).
# A blank bulk cell leaves the field unchanged, exactly like a PATCH that
# omits it.
UPDATE_PARITY_CASES = [
    ("indian", {"claim_amount_minor": 125000050}, ("12,50,000.50", "", ""), True),
    ("numeric-cell", {"claim_amount_minor": 125000050}, (1250000.5, "", ""), True),
    ("zero", {"claim_amount_minor": 0}, ("0", "", ""), True),
    ("currency", {"claim_currency": "usd"}, ("", "usd", ""), True),
    ("notes", {"claim_amount_notes": "Revised"}, ("", "", "Revised"), True),
    (
        "all",
        {"claim_amount_minor": 1, "claim_currency": "KES", "claim_amount_notes": "All"},
        ("0.01", "KES", "All"),
        True,
    ),
    (
        "largest",
        {"claim_amount_minor": MAX_CLAIM_AMOUNT_MINOR},
        (_major(MAX_CLAIM_AMOUNT_MINOR), "", ""),
        True,
    ),
    (
        "above-largest",
        {"claim_amount_minor": MAX_CLAIM_AMOUNT_MINOR + 1},
        (_major(MAX_CLAIM_AMOUNT_MINOR + 1), "", ""),
        False,
    ),
    ("decimals", None, ("1.555", "", ""), False),
    ("two-letter", {"claim_currency": "RS"}, ("", "RS", ""), False),
    ("notes-over-limit", {"claim_amount_notes": "n" * 2001}, ("", "", "n" * 2001), False),
]


def test_bulk_update_accepts_exactly_the_claims_edit_matter_accepts(
    client: TestClient,
) -> None:
    token = str(bootstrap_company(client)["access_token"])
    api_results: dict[str, tuple[object, object, object] | None] = {}
    bulk_ids: dict[str, str] = {}
    rows: list[list[object]] = []
    for index, (label, fields, cells, _accepted) in enumerate(UPDATE_PARITY_CASES):
        twin = _create(client, token, f"PATCH-{index}")
        if fields is None:
            # The form refuses this text before any request (shared parity table).
            api_results[label] = None
        else:
            response = client.patch(
                f"/api/matters/{twin['id']}",
                headers=auth_headers(token),
                json={**fields, "expected_updated_at": twin["updated_at"]},
            )
            assert response.status_code in {200, 422}, response.text
            api_results[label] = _claim(response.json()) if response.status_code == 200 else None
        bulk_ids[label] = str(_create(client, token, f"BULK-{index}")["id"])
        rows.append(_bulk_row(f"BULK-{index}", *cells))

    preview, applied = _preview_and_apply_bulk(client, token, _bulk_workbook(BULK_HEADERS, rows))
    statuses = {row["matter_code"]: row for row in applied["rows"]}
    before = (500, "INR", "Before")
    for index, (label, _fields, _cells, accepted) in enumerate(UPDATE_PARITY_CASES):
        row = statuses[f"BULK-{index}"]
        stored = _claim(_matter(client, token, bulk_ids[label]))
        assert (api_results[label] is not None) is accepted, label
        assert (row["status"] == "applied") is accepted, (label, row)
        if accepted:
            assert stored == api_results[label], label
        else:
            assert row["errors"], (label, row)
            assert stored == before, label
    preview_rows = {row["matter_code"]: row for row in preview["rows"]}
    assert preview_rows["BULK-0"]["changes"]["claim_amount_minor"] == {
        "old": 500,
        "new": 125000050,
    }
    decimals = next(
        index for index, case in enumerate(UPDATE_PARITY_CASES) if case[0] == "decimals"
    )
    assert preview_rows[f"BULK-{decimals}"]["errors"] == [
        f"Claim Amount: {CLAIM_AMOUNT_TEXT_ERROR}"
    ]


def test_bulk_update_refuses_a_negative_claim_like_edit_matter(client: TestClient) -> None:
    token = str(bootstrap_company(client)["access_token"])
    matter = _create(client, token, "NEG-1")
    patched = client.patch(
        f"/api/matters/{matter['id']}",
        headers=auth_headers(token),
        json={"claim_amount_minor": -1, "expected_updated_at": matter["updated_at"]},
    )
    assert patched.status_code == 422, patched.text
    preview = client.post(
        "/api/matters/bulk-update/preview",
        headers=auth_headers(token),
        files={
            "file": (
                "claims.xlsx",
                _bulk_workbook(BULK_HEADERS, [_bulk_row("NEG-1", "-1")]),
                XLSX_TYPE,
            )
        },
    )
    assert preview.status_code == 400, preview.text
    # Refused for the value, not because the claim column is unknown.
    assert "Formula-like cell content is not accepted (row 2)" in preview.text
    assert _claim(_matter(client, token, str(matter["id"]))) == (500, "INR", "Before")


def test_bulk_update_keeps_accepting_the_template_without_claim_columns(
    client: TestClient,
) -> None:
    token = str(bootstrap_company(client)["access_token"])
    matter = _create(client, token, "LEGACY-1")
    assert BULK_HEADERS[: len(BULK_LEGACY_HEADERS)] == BULK_LEGACY_HEADERS
    legacy = [""] * len(BULK_LEGACY_HEADERS)
    legacy[BULK_LEGACY_HEADERS.index("Matter Code")] = "LEGACY-1"
    legacy[BULK_LEGACY_HEADERS.index("Matter Description")] = "Legacy template edit"
    _, applied = _preview_and_apply_bulk(
        client, token, _bulk_workbook(BULK_LEGACY_HEADERS, [legacy])
    )
    assert applied["applied_rows"] == 1
    record = _matter(client, token, str(matter["id"]))
    assert record["description"] == "Legacy template edit"
    assert _claim(record) == (500, "INR", "Before")

    # A value under an unnamed column after the legacy headers is not a claim.
    smuggled = [*legacy, "999"]
    preview = client.post(
        "/api/matters/bulk-update/preview",
        headers=auth_headers(token),
        files={
            "file": (
                "claims.xlsx",
                _bulk_workbook(BULK_LEGACY_HEADERS, [smuggled]),
                XLSX_TYPE,
            )
        },
    )
    assert preview.status_code == 400, preview.text
    assert "outside the bulk update template" in preview.text


# Cell-level parity: the same cell, read by CSV import, XLSX import and bulk
# update, must reach the shared parser as the form would see it. A spreadsheet
# cell has a type the form does not: numbers must be exact, and booleans, dates
# and error values are not amounts. XML cannot carry \x1c, so that case is CSV
# only; typed cells are XLSX only. (label, kind, value, minor or error key)
CELL_CASES = [
    ("unit-separator", "text", "\x1c9", "text"),
    ("trailing-nel", "text", "5\x85", "text"),
    ("leading-nel", "text", "\x859", "text"),
    ("5000-nines", "text", "9" * 5000, "too_large"),
    ("5000-zeros-then-one", "text", "0" * 5000 + "1", 100),
    ("grouped-text", "text", "12,50,000.50", 125000050),
    ("plain-number", "number", 1250000.5, 125000050),
    ("e-notation-number", "e-notation", "1.5E+3", 150000),
    ("boolean-true", "boolean", True, "text"),
    ("date-styled", "date", datetime(2023, 3, 15), "text"),
    ("error-value", "error", "#N/A", "text"),
]
CSV_CELL_CASES = [case for case in CELL_CASES if case[1] == "text"]
XLSX_CELL_CASES = [case for case in CELL_CASES if "\x1c" not in str(case[2])]
E_NOTATION_PLACEHOLDER = 987654.25


def _cell_value(kind: str, value: object) -> object:
    return E_NOTATION_PLACEHOLDER if kind == "e-notation" else value


def _with_e_notation(content: bytes) -> bytes:
    # openpyxl writes floats in plain digits; Excel may write <v>1.5E+3</v>.
    return _replace_xlsx_xml(
        content,
        "xl/worksheets/sheet1.xml",
        f"<v>{E_NOTATION_PLACEHOLDER}</v>",
        "<v>1.5E+3</v>",
    )


def _expected_error(key: str, label: str) -> str:
    return f"{label}: {PARSER_ERRORS[key]}"


def _expected_outcomes(
    cases: list[tuple[str, str, object, object]], error_label: str
) -> dict[str, tuple[str, object]]:
    return {
        label: ("stored", expected)
        if isinstance(expected, int)
        else ("refused", _expected_error(str(expected), error_label))
        for label, _kind, _value, expected in cases
    }


def _assert_import_cell_outcomes(
    client: TestClient,
    token: str,
    cases: list[tuple[str, str, object, object]],
    final_rows: dict[str, dict[str, object]],
) -> None:
    # Compared as one table so a failure lists every cell that disagrees.
    actual: dict[str, tuple[str, object]] = {}
    created: set[str] = set()
    for index, (label, _kind, _value, _expected) in enumerate(cases):
        row = final_rows[f"CELL-{index}"]
        if row["status"] == "created":
            stored = _matter(client, token, str(row["created_matter_id"]))
            actual[label] = ("stored", stored["claim_amount_minor"])
            created.add(f"CELL-{index}")
        else:
            errors = row["preview_errors"]
            actual[label] = ("refused", errors[0] if len(errors) == 1 else errors)
    assert actual == _expected_outcomes(cases, "Claim amount")
    assert _matter_codes(client, token) == created


def test_csv_import_reads_claim_cells_as_the_form_does(client: TestClient) -> None:
    token = str(bootstrap_company(client)["access_token"])
    rows = [
        _import_row(f"CELL-{index}", str(value), "", "")
        for index, (_label, _kind, value, _expected) in enumerate(CSV_CELL_CASES)
    ]
    final_rows, _ = _preview_and_commit(
        client, token, "cells.csv", _csv(IMPORT_HEADERS, rows), "text/csv"
    )
    _assert_import_cell_outcomes(client, token, CSV_CELL_CASES, final_rows)


def test_xlsx_import_reads_typed_claim_cells_as_bulk_update_does(client: TestClient) -> None:
    token = str(bootstrap_company(client)["access_token"])
    workbook = Workbook()
    sheet = workbook.active
    sheet.append(IMPORT_HEADERS)
    for index, (_label, kind, value, _expected) in enumerate(XLSX_CELL_CASES):
        sheet.append(
            [
                f"Claim import CELL-{index}",
                f"CELL-{index}",
                "Commercial",
                "High Court",
                _cell_value(kind, value),
                "",
                "",
            ]
        )
    output = io.BytesIO()
    workbook.save(output)
    final_rows, _ = _preview_and_commit(
        client, token, "cells.xlsx", _with_e_notation(output.getvalue()), XLSX_TYPE
    )
    _assert_import_cell_outcomes(client, token, XLSX_CELL_CASES, final_rows)


def _assert_bulk_cell_outcomes(
    client: TestClient,
    token: str,
    cases: list[tuple[str, str, object, object]],
    filename: str,
    content: bytes,
    content_type: str,
) -> None:
    preview = client.post(
        "/api/matters/bulk-update/preview",
        headers=auth_headers(token),
        files={"file": (filename, content, content_type)},
    )
    assert preview.status_code == 200, preview.text
    applied = client.post(
        "/api/matters/bulk-update/apply",
        headers=auth_headers(token),
        data={"preview_token": preview.json()["preview_token"]},
        files={"file": (filename, content, content_type)},
    )
    assert applied.status_code == 200, applied.text
    rows = {row["matter_code"]: row for row in applied.json()["rows"]}
    actual: dict[str, tuple[str, object]] = {}
    for index, (label, _kind, _value, _expected) in enumerate(cases):
        row = rows[f"CELL-{index}"]
        stored = _matter(client, token, str(row["matter_id"]))["claim_amount_minor"]
        if row["status"] == "applied":
            actual[label] = ("stored", stored)
        elif row["status"] == "invalid":
            assert stored == 500, label
            errors = row["errors"]
            actual[label] = ("refused", errors[0] if len(errors) == 1 else errors)
        else:
            actual[label] = (str(row["status"]), stored)
    assert actual == _expected_outcomes(cases, "Claim Amount")


def test_bulk_update_csv_reads_claim_cells_as_the_form_does(client: TestClient) -> None:
    token = str(bootstrap_company(client)["access_token"])
    for index in range(len(CSV_CELL_CASES)):
        _create(client, token, f"CELL-{index}")
    buffer = io.StringIO(newline="")
    writer = csv.writer(buffer, lineterminator="\n")
    writer.writerow(BULK_HEADERS)
    for index, (_label, _kind, value, _expected) in enumerate(CSV_CELL_CASES):
        writer.writerow(_bulk_row(f"CELL-{index}", str(value)))
    _assert_bulk_cell_outcomes(
        client,
        token,
        CSV_CELL_CASES,
        "cells.csv",
        buffer.getvalue().encode("utf-8"),
        "text/csv",
    )


def test_bulk_update_xlsx_reads_typed_claim_cells_as_import_does(client: TestClient) -> None:
    token = str(bootstrap_company(client)["access_token"])
    for index in range(len(XLSX_CELL_CASES)):
        _create(client, token, f"CELL-{index}")
    content = _bulk_workbook(
        BULK_HEADERS,
        [
            _bulk_row(f"CELL-{index}", _cell_value(kind, value))
            for index, (_label, kind, value, _expected) in enumerate(XLSX_CELL_CASES)
        ],
    )
    _assert_bulk_cell_outcomes(
        client, token, XLSX_CELL_CASES, "cells.xlsx", _with_e_notation(content), XLSX_TYPE
    )
