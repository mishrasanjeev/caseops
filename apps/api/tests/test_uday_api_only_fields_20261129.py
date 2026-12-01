"""Uday 29 Nov 2026: fields the UI displays must be writable, and the server
must refuse values the screens cannot store or render.

Client PAN / GSTIN: the profile shows "PAN / GSTIN" and the picker searches
them, so the create and edit forms now write them. The server validates the
Indian formats on write (create, and PATCH only for the fields sent), so a
legacy stored value survives an unrelated edit.

Contract value / status / currency: the contracts list renders them through
``Intl.NumberFormat``, which throws on a non-ISO currency, so the server
requires a 3-letter code. The value column is a BIGINT (it was a 32-bit
integer, which capped a contract at about Rs 2.1 crore); the server bounds it
at the largest integer a browser holds exactly, like Matter claim amounts.
Every write path is checked through the HTTP API with a tenant fence.
"""
from __future__ import annotations

import json

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from caseops_api.db.models import AuditEvent, Client, Contract
from caseops_api.db.session import get_session_factory
from tests.test_auth_company import auth_headers, bootstrap_company

INT32_MAX = 2_147_483_647
MAX_SAFE_INTEGER = 9_007_199_254_740_991
RS_5000_CRORE_MINOR = 5_000_000_000_000


@pytest.fixture(params=[
    "client",
    pytest.param("isolated_postgres_client", marks=pytest.mark.postgres),
])
def http(request: pytest.FixtureRequest) -> TestClient:
    client = request.getfixturevalue(request.param)
    client.headers.update({"X-CaseOps-Automated-Test": "no-paid-providers"})
    return client


def _second_tenant(client: TestClient, slug: str) -> str:
    client.cookies.clear()
    response = client.post("/api/bootstrap/company", json={
        "company_name": f"Other {slug} LLP", "company_slug": slug,
        "company_type": "law_firm", "owner_full_name": "Other Owner",
        "owner_email": f"owner@{slug}.example", "owner_password": "OtherTenantPw123!",
    })
    assert response.status_code == 200, response.text
    client.cookies.clear()
    return str(response.json()["access_token"])


def _create_client(client: TestClient, token: str, **fields: object):
    return client.post("/api/clients/", headers=auth_headers(token), json={
        "name": "Synthetic Traders Pvt Ltd", "client_type": "corporate", **fields,
    })


# ---------------------------------------------------------------- clients


def test_client_create_normalises_valid_pan_and_gstin(http: TestClient) -> None:
    token = str(bootstrap_company(http)["access_token"])
    created = _create_client(
        http, token, pan="  abcde1234f ", gstin=" 27abcde1234f1z5",
        internal_notes="Retainer on file",
    )
    assert created.status_code == 200, created.text
    body = created.json()
    assert (body["pan"], body["gstin"], body["internal_notes"]) == (
        "ABCDE1234F", "27ABCDE1234F1Z5", "Retainer on file",
    )
    profile = http.get(f"/api/clients/{body['id']}", headers=auth_headers(token)).json()
    assert (profile["pan"], profile["gstin"]) == ("ABCDE1234F", "27ABCDE1234F1Z5")


@pytest.mark.parametrize(("field", "value"), [
    ("pan", "ABCDE1234"),        # 9 characters
    ("pan", "ABCD12345F"),       # digit where a letter belongs
    ("pan", "ABCDE1234FG"),      # 11 characters
    ("pan", "ABCDE-1234F"),
    ("gstin", "27ABCDE1234F1Z"),  # 14 characters
    ("gstin", "AAABCDE1234F1Z5"),  # state code is not two digits
    ("gstin", "27ABCDE1234F1Z5X"),
    ("gstin", "27ABCDE 1234F1Z5"),
])
def test_client_create_rejects_malformed_tax_identifiers(
    http: TestClient, field: str, value: str,
) -> None:
    token = str(bootstrap_company(http)["access_token"])
    rejected = _create_client(http, token, **{field: value})
    assert rejected.status_code == 422, rejected.text
    assert field.upper() in rejected.text
    listing = http.get("/api/clients/", headers=auth_headers(token)).json()
    assert listing["clients"] == []


def test_client_edit_sets_clears_and_audits_identity_fields_inside_the_tenant(
    http: TestClient,
) -> None:
    token = str(bootstrap_company(http)["access_token"])
    created = _create_client(http, token)
    assert created.status_code == 200, created.text
    cid = created.json()["id"]

    bad = http.patch(f"/api/clients/{cid}", headers=auth_headers(token), json={"pan": "12345ABCDE"})
    assert bad.status_code == 422, bad.text
    assert http.get(f"/api/clients/{cid}", headers=auth_headers(token)).json()["pan"] is None

    saved = http.patch(f"/api/clients/{cid}", headers=auth_headers(token), json={
        "name": "Synthetic Traders LLP", "client_type": "individual",
        "pan": "pqrst6789z", "gstin": "07pqrst6789z1zq", "internal_notes": "Bills quarterly",
    })
    assert saved.status_code == 200, saved.text
    after = http.get(f"/api/clients/{cid}", headers=auth_headers(token)).json()
    fields = ("name", "client_type", "pan", "gstin", "internal_notes")
    assert tuple(after[f] for f in fields) == (
        "Synthetic Traders LLP", "individual", "PQRST6789Z", "07PQRST6789Z1ZQ", "Bills quarterly",
    )
    with get_session_factory()() as session:
        events = list(session.scalars(
            select(AuditEvent).where(
                AuditEvent.action == "client.updated", AuditEvent.target_id == cid,
            ),
        ))
    assert events, "client.updated audit row missing"
    assert any(
        {"name", "client_type", "pan", "gstin", "internal_notes"}
        <= set(json.loads(e.metadata_json or "{}").get("fields", []))
        for e in events
    )

    # A blank value clears the identifier instead of storing an empty string.
    cleared = http.patch(
        f"/api/clients/{cid}", headers=auth_headers(token), json={"pan": "  ", "gstin": None},
    )
    assert cleared.status_code == 200, cleared.text
    assert (cleared.json()["pan"], cleared.json()["gstin"]) == (None, None)

    other = _second_tenant(http, "uday-clients-other")
    foreign = http.patch(
        f"/api/clients/{cid}", headers=auth_headers(other), json={"pan": "ZZZZZ9999Z"},
    )
    assert foreign.status_code == 404, foreign.text
    with get_session_factory()() as session:
        row = session.get(Client, cid)
        assert row is not None and row.pan is None


def test_client_legacy_identifier_survives_unrelated_edit(http: TestClient) -> None:
    """Values stored before validation existed stay readable and editable around."""
    token = str(bootstrap_company(http)["access_token"])
    cid = _create_client(http, token).json()["id"]
    with get_session_factory()() as session:
        row = session.get(Client, cid)
        assert row is not None
        row.pan, row.gstin = "LEGACY-PAN", "GST-OLD"
        session.commit()
    read = http.get(f"/api/clients/{cid}", headers=auth_headers(token))
    assert read.status_code == 200, read.text
    assert (read.json()["pan"], read.json()["gstin"]) == ("LEGACY-PAN", "GST-OLD")
    edited = http.patch(f"/api/clients/{cid}", headers=auth_headers(token), json={"city": "Pune"})
    assert edited.status_code == 200, edited.text
    assert (edited.json()["pan"], edited.json()["gstin"], edited.json()["city"]) == (
        "LEGACY-PAN", "GST-OLD", "Pune",
    )


# -------------------------------------------------------------- contracts


def _create_contract(client: TestClient, token: str, code: str, **fields: object):
    return client.post("/api/contracts/", headers=auth_headers(token), json={
        "title": "Synthetic supply agreement", "contract_code": code,
        "contract_type": "Agreement", **fields,
    })


def test_contract_create_records_value_and_currency(http: TestClient) -> None:
    token = str(bootstrap_company(http)["access_token"])
    created = _create_contract(http, token, "UDAY-C1", currency="usd", total_value_minor=1_250_050)
    assert created.status_code == 200, created.text
    assert (created.json()["currency"], created.json()["total_value_minor"]) == ("USD", 1_250_050)


@pytest.mark.parametrize("fields", [
    {"total_value_minor": MAX_SAFE_INTEGER + 1},
    {"total_value_minor": -1},
    {"currency": "RUPEES"},
    {"currency": "IN1"},
])
def test_contract_create_rejects_values_the_list_cannot_store_or_render(
    http: TestClient, fields: dict[str, object],
) -> None:
    token = str(bootstrap_company(http)["access_token"])
    rejected = _create_contract(http, token, "UDAY-BAD", **fields)
    assert rejected.status_code == 422, rejected.text
    listing = http.get("/api/contracts/", headers=auth_headers(token)).json()
    assert listing["contracts"] == []


def test_contract_patch_writes_commercial_fields_with_version_and_tenant_fences(
    http: TestClient,
) -> None:
    token = str(bootstrap_company(http)["access_token"])
    created = _create_contract(http, token, "UDAY-C2")
    assert created.status_code == 200, created.text
    contract = created.json()
    cid = contract["id"]

    saved = http.patch(f"/api/contracts/{cid}", headers=auth_headers(token), json={
        "expected_updated_at": contract["updated_at"], "status": "executed",
        "currency": "eur", "total_value_minor": INT32_MAX,
    })
    assert saved.status_code == 200, saved.text
    commercial = ("status", "currency", "total_value_minor")
    assert tuple(saved.json()[f] for f in commercial) == (
        "executed", "EUR", INT32_MAX,
    )
    listed = http.get("/api/contracts/", headers=auth_headers(token)).json()["contracts"]
    assert [(c["status"], c["currency"], c["total_value_minor"]) for c in listed] == [
        ("executed", "EUR", INT32_MAX),
    ]

    stale = http.patch(f"/api/contracts/{cid}", headers=auth_headers(token), json={
        "expected_updated_at": contract["updated_at"], "status": "terminated",
    })
    assert stale.status_code == 409, stale.text

    current = saved.json()["updated_at"]
    for bad in (
        {"total_value_minor": MAX_SAFE_INTEGER + 1}, {"currency": "RUPEES"},
        {"status": None}, {"currency": None},
    ):
        refused = http.patch(f"/api/contracts/{cid}", headers=auth_headers(token),
                             json={"expected_updated_at": current, **bad})
        assert refused.status_code == 422, (bad, refused.text)

    cleared = http.patch(f"/api/contracts/{cid}", headers=auth_headers(token), json={
        "expected_updated_at": current, "total_value_minor": None,
    })
    assert cleared.status_code == 200, cleared.text
    assert cleared.json()["total_value_minor"] is None

    other = _second_tenant(http, "uday-contracts-other")
    foreign = http.patch(f"/api/contracts/{cid}", headers=auth_headers(other), json={
        "status": "terminated", "total_value_minor": 1,
    })
    assert foreign.status_code == 404, foreign.text
    with get_session_factory()() as session:
        row = session.get(Contract, cid)
        assert row is not None
        assert (row.status, row.currency, row.total_value_minor) == ("executed", "EUR", None)


@pytest.mark.parametrize("value", [INT32_MAX + 1, RS_5000_CRORE_MINOR + 99, MAX_SAFE_INTEGER])
def test_contract_value_above_32_bits_round_trips_on_create_patch_list_and_row(
    http: TestClient, value: int,
) -> None:
    token = str(bootstrap_company(http)["access_token"])
    created = _create_contract(http, token, "UDAY-BIG1", total_value_minor=value)
    assert created.status_code == 200, created.text
    contract = created.json()
    assert contract["total_value_minor"] == value
    cid = contract["id"]
    detail = http.get(f"/api/contracts/{cid}", headers=auth_headers(token))
    assert detail.status_code == 200, detail.text
    assert detail.json()["total_value_minor"] == value

    patched_value = RS_5000_CRORE_MINOR if value != RS_5000_CRORE_MINOR else value - 1
    saved = http.patch(f"/api/contracts/{cid}", headers=auth_headers(token), json={
        "expected_updated_at": contract["updated_at"], "total_value_minor": patched_value,
    })
    assert saved.status_code == 200, saved.text
    assert saved.json()["total_value_minor"] == patched_value
    listed = http.get("/api/contracts/", headers=auth_headers(token)).json()["contracts"]
    assert [c["total_value_minor"] for c in listed] == [patched_value]
    with get_session_factory()() as session:
        row = session.get(Contract, cid)
        assert row is not None
        assert row.total_value_minor == patched_value


def test_contract_value_one_above_the_exact_integer_bound_is_refused_on_both_writers(
    http: TestClient,
) -> None:
    token = str(bootstrap_company(http)["access_token"])
    refused = _create_contract(http, token, "UDAY-BIG2", total_value_minor=MAX_SAFE_INTEGER + 1)
    assert refused.status_code == 422, refused.text
    assert http.get("/api/contracts/", headers=auth_headers(token)).json()["contracts"] == []

    contract = _create_contract(
        http, token, "UDAY-BIG3", total_value_minor=RS_5000_CRORE_MINOR,
    ).json()
    patch = http.patch(f"/api/contracts/{contract['id']}", headers=auth_headers(token), json={
        "expected_updated_at": contract["updated_at"], "total_value_minor": MAX_SAFE_INTEGER + 1,
    })
    assert patch.status_code == 422, patch.text
    with get_session_factory()() as session:
        row = session.get(Contract, contract["id"])
        assert row is not None
        assert row.total_value_minor == RS_5000_CRORE_MINOR


def test_contract_legacy_currency_survives_unrelated_edit(http: TestClient) -> None:
    token = str(bootstrap_company(http)["access_token"])
    contract = _create_contract(http, token, "UDAY-C3").json()
    with get_session_factory()() as session:
        row = session.get(Contract, contract["id"])
        assert row is not None
        row.currency = "RUPEES"
        session.commit()
    read = http.get(f"/api/contracts/{contract['id']}", headers=auth_headers(token)).json()
    assert read["currency"] == "RUPEES"
    edited = http.patch(f"/api/contracts/{contract['id']}", headers=auth_headers(token), json={
        "expected_updated_at": read["updated_at"], "status": "negotiation",
    })
    assert edited.status_code == 200, edited.text
    assert (edited.json()["status"], edited.json()["currency"]) == ("negotiation", "RUPEES")


def test_client_pan_change_is_audited_masked_with_verification_state(http: TestClient) -> None:
    """Review finding 9: a changed PAN left only the field name in the audit."""

    token = str(bootstrap_company(http)["access_token"])
    created = _create_client(http, token, pan="ABCDE1234F")
    assert created.status_code in (200, 201), created.text
    cid = created.json()["id"]
    changed = http.patch(
        f"/api/clients/{cid}", headers=auth_headers(token), json={"pan": "PQRSX5678K"},
    )
    assert changed.status_code == 200, changed.text
    unrelated = http.patch(
        f"/api/clients/{cid}", headers=auth_headers(token), json={"city": "Pune"},
    )
    assert unrelated.status_code == 200, unrelated.text
    with get_session_factory()() as session:
        events = list(session.scalars(
            select(AuditEvent)
            .where(AuditEvent.action == "client.updated", AuditEvent.target_id == cid)
            .order_by(AuditEvent.created_at)
        ))
    metadata = [
        json.loads(e.metadata_json or "{}")
        for e in events
    ]
    pan_events = [m for m in metadata if "identifier_changes" in m]
    assert len(pan_events) == 1
    assert pan_events[0]["identifier_changes"] == {
        "pan": {"before": "******234F", "after": "******678K"},
    }
    assert pan_events[0]["kyc_status_at_change"]
    # The full identifiers never reach the audit trail.
    assert "ABCDE1234F" not in json.dumps(metadata)
    assert "PQRSX5678K" not in json.dumps(metadata)
