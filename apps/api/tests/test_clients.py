"""MOD-TS-009 — Clients CRUD + per-matter assignment.

Covers:

- create / list / get / update / archive lifecycle
- tenant isolation (Tenant B cannot see / edit / archive Tenant A's client)
- `(company_id, name, client_type)` uniqueness constraint
- per-matter assign + unassign
- capability guard — viewer role cannot create/edit/archive
"""
from __future__ import annotations

import json

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from caseops_api.db.models import Client, Matter, MatterClientAssignment
from caseops_api.db.session import get_session_factory
from tests.kyc_test_support import (
    open_kyc_documents,
    upload_complete_kyc_pack,
    verify_kyc,
)
from tests.test_auth_company import auth_headers, bootstrap_company


def _mk_matter(client: TestClient, token: str, code: str = "CL-001") -> dict:
    resp = client.post(
        "/api/matters/",
        headers=auth_headers(token),
        json={
            "title": f"Clients regression — {code}",
            "matter_code": code,
            "practice_area": "civil",
            "forum_level": "high_court",
            "status": "intake",
        },
    )
    assert resp.status_code == 200, resp.text
    matter = resp.json()
    conflict = client.post(
        f"/api/matters/{matter['id']}/conflict-checks",
        headers=auth_headers(token),
        json={"opposing_party_name": "Unrelated Co", "related_party_names": []},
    )
    assert conflict.status_code == 200, conflict.text
    activate = client.patch(
        f"/api/matters/{matter['id']}",
        headers=auth_headers(token),
        json={"status": "active", "expected_updated_at": matter["updated_at"]},
    )
    assert activate.status_code == 200, activate.text
    return activate.json()


def _mk_client(client: TestClient, token: str, **overrides):
    requested_kyc = overrides.pop("kyc_status", None)
    body = {
        "name": "Acme Industries Pvt Ltd",
        "client_type": "corporate",
        "primary_contact_name": "Hari",
        "primary_contact_email": "hari@acme.example",
        "primary_contact_phone": "+91 98765 43210",
        "city": "Bengaluru",
    } | overrides
    if requested_kyc is not None and requested_kyc != "verified":
        body["kyc_status"] = requested_kyc
    resp = client.post(
        "/api/clients/", headers=auth_headers(token), json=body,
    )
    if requested_kyc == "verified" and resp.status_code == 200:
        cid = resp.json()["id"]
        with get_session_factory()() as session:
            row = session.get(Client, cid)
            assert row is not None
            row.kyc_status = "verified"
            session.commit()
        return client.get(f"/api/clients/{cid}", headers=auth_headers(token))
    return resp


# ---------------------------------------------------------------
# Happy-path CRUD
# ---------------------------------------------------------------


def test_client_create_then_list_contains_it(client: TestClient) -> None:
    token = str(bootstrap_company(client)["access_token"])
    create = _mk_client(client, token)
    assert create.status_code == 200, create.text
    created = create.json()
    assert created["name"] == "Acme Industries Pvt Ltd"
    assert created["client_type"] == "corporate"
    assert created["is_active"] is True
    assert created["kyc_status"] == "required"

    lst = client.get("/api/clients/", headers=auth_headers(token))
    assert lst.status_code == 200
    ids = {c["id"] for c in lst.json()["clients"]}
    assert created["id"] in ids


def test_client_get_returns_profile(client: TestClient) -> None:
    token = str(bootstrap_company(client)["access_token"])
    cid = _mk_client(client, token).json()["id"]
    resp = client.get(f"/api/clients/{cid}", headers=auth_headers(token))
    assert resp.status_code == 200
    assert resp.json()["id"] == cid
    assert resp.json()["matters"] == []
    assert resp.json()["total_matters_count"] == 0


def test_client_full_address_round_trips(client: TestClient) -> None:
    """Strict Ledger #4 (BUG-022, 2026-04-22): the prior schema only
    persisted city/state/country, so a typed door-no + street was
    silently discarded. Migration 20260422_0002 added
    address_line_1, address_line_2, postal_code; this regression
    proves all three fields round-trip cleanly through create →
    fetch → update → re-fetch.
    """
    token = str(bootstrap_company(client)["access_token"])
    create = _mk_client(
        client,
        token,
        address_line_1="Door no. 12, MG Road",
        address_line_2="Brigade Towers, 4th floor",
        city="Bengaluru",
        state="Karnataka",
        postal_code="560001",
        country="India",
    )
    assert create.status_code == 200, create.text
    created = create.json()
    assert created["address_line_1"] == "Door no. 12, MG Road"
    assert created["address_line_2"] == "Brigade Towers, 4th floor"
    assert created["postal_code"] == "560001"
    assert created["city"] == "Bengaluru"
    assert created["state"] == "Karnataka"
    assert created["country"] == "India"

    # Fetch — same shape comes back.
    fetched = client.get(
        f"/api/clients/{created['id']}", headers=auth_headers(token),
    )
    assert fetched.status_code == 200
    body = fetched.json()
    for field in (
        "address_line_1", "address_line_2", "postal_code",
        "city", "state", "country",
    ):
        assert body[field] == created[field], (field, body[field])

    # Update — patch all four address-tier fields and re-read.
    patch = client.patch(
        f"/api/clients/{created['id']}",
        headers=auth_headers(token),
        json={
            "address_line_1": "1 Embassy Park Drive",
            "address_line_2": None,  # explicit clear
            "postal_code": "560034",
        },
    )
    assert patch.status_code == 200, patch.text
    updated = patch.json()
    assert updated["address_line_1"] == "1 Embassy Park Drive"
    assert updated["address_line_2"] is None
    assert updated["postal_code"] == "560034"


def test_client_update_changes_fields(client: TestClient) -> None:
    token = str(bootstrap_company(client)["access_token"])
    cid = _mk_client(client, token).json()["id"]
    resp = client.patch(
        f"/api/clients/{cid}",
        headers=auth_headers(token),
        json={"primary_contact_name": "Hari Gupta", "kyc_status": "requested"},
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["primary_contact_name"] == "Hari Gupta"
    assert resp.json()["kyc_status"] == "requested"


@pytest.fixture(params=[
    "client",
    pytest.param("isolated_postgres_client", marks=pytest.mark.postgres),
])
def contact_client(request: pytest.FixtureRequest) -> TestClient:
    http = request.getfixturevalue(request.param)
    http.headers.update({"X-CaseOps-Automated-Test": "no-paid-providers"})
    return http


@pytest.mark.parametrize("editor_role", ["owner", "paralegal"])
def test_contact_edit_preserves_verified_kyc_identity_audit_and_matter_links(
    contact_client: TestClient,
    editor_role: str,
) -> None:
    client = contact_client
    from caseops_api.db.models import (
        AuditEvent,
        CompanyMembership,
        MatterAttachment,
        MembershipRole,
    )

    bootstrap = bootstrap_company(client)
    token = str(bootstrap["access_token"])
    created = _mk_client(
        client, token, pan="ABCDE1234F", gstin="27ABCDE1234F1Z5",
        address_line_1="12 Office Road", address_line_2="Fourth floor",
        state="Karnataka", postal_code="560001", internal_notes="Retained note",
    )
    assert created.status_code == 200, created.text
    cid = created.json()["id"]
    matter = _mk_matter(client, token, code="CONTACT-KYC")
    # Seed a grandfathered client-matter link before completing KYC review.
    with get_session_factory()() as session:
        seeded = MatterClientAssignment(
            matter_id=matter["id"],
            client_id=cid,
            role="petitioner",
            is_primary=True,
        )
        session.add(seeded)
        session.commit()
        assignment_id = seeded.id
    attachment_id = _seed_verification_attachment(matter["id"])
    pack_ids = upload_complete_kyc_pack(client, token, cid)
    submitted = client.patch(
        f"/api/matters/{matter['id']}/client-verification/{cid}",
        headers=auth_headers(token),
        json={"status": "submitted", "documents": [{
            "name": "Reviewed address proof", "status": "received",
            "document_type": "address_proof", "attachment_id": attachment_id,
            "note": "Retained review evidence", "expires_on": "2030-01-01",
        }]},
    )
    assert submitted.status_code == 200, submitted.text
    open_kyc_documents(client, token, cid, pack_ids)
    verified = client.patch(
        f"/api/matters/{matter['id']}/client-verification/{cid}",
        headers=auth_headers(token),
        json={"status": "verified", "reviewed_document_ids": pack_ids},
    )
    assert verified.status_code == 200, verified.text
    if editor_role != "owner":
        with get_session_factory()() as session:
            membership = session.get(CompanyMembership, bootstrap["membership"]["id"])
            assert membership is not None
            membership.role = MembershipRole(editor_role)
            session.commit()
    before_response = client.get(f"/api/clients/{cid}", headers=auth_headers(token))
    assert before_response.status_code == 200, before_response.text
    before = before_response.json()
    assert before["kyc_status"] == "verified"
    assert before["kyc_verified_at"] and before["kyc_verified_by_membership_id"]
    assert before["kyc_documents"][0]["attachment_id"] == attachment_id
    assert before["matters"][0]["matter_id"] == matter["id"]

    audit_query = select(
        AuditEvent.id, AuditEvent.action, AuditEvent.actor_membership_id,
        AuditEvent.metadata_json, AuditEvent.created_at,
    ).where(AuditEvent.target_id == cid).order_by(AuditEvent.id)
    attachment_query = select(MatterAttachment.__table__).where(
        MatterAttachment.id == attachment_id,
    )
    with get_session_factory()() as session:
        original_audits = session.execute(audit_query).all()
        original_attachment = session.execute(attachment_query).one()
    assert len(original_audits) >= 3

    changes = {
        "primary_contact_name": "Updated contact",
        "primary_contact_email": "updated-contact@example.in",
        "primary_contact_phone": "+91 12345 67890",
        "address_line_1": "25 New Road", "address_line_2": None,
        "city": "Pune", "state": "Maharashtra", "postal_code": "411001",
        "country": "India",
    }
    patched = client.patch(
        f"/api/clients/{cid}", headers=auth_headers(token),
        json={**changes, "primary_contact_name": "  Updated contact  "},
    )
    assert patched.status_code == 200, patched.text
    profile_response = client.get(f"/api/clients/{cid}", headers=auth_headers(token))
    assert profile_response.status_code == 200, profile_response.text
    after = profile_response.json()
    assert after == before | changes | {"updated_at": after["updated_at"]}
    listing = client.get("/api/clients/", headers=auth_headers(token))
    assert listing.status_code == 200, listing.text
    assert next(row for row in listing.json()["clients"] if row["id"] == cid) == after
    with get_session_factory()() as session:
        retained = session.execute(audit_query).all()
        updated_audits = list(session.scalars(select(AuditEvent).where(
            AuditEvent.target_id == cid, AuditEvent.action == "client.updated",
        )))
        stored_assignment = session.get(MatterClientAssignment, assignment_id)
        assert session.execute(attachment_query).one() == original_attachment
        assert stored_assignment is not None
        assert stored_assignment.client_id == cid
        assert stored_assignment.role == "petitioner" and stored_assignment.is_primary
    original_ids = {event.id for event in original_audits}
    assert [row for row in retained if row.id in original_ids] == original_audits
    assert len(retained) == len(original_audits) + 1
    assert len(updated_audits) == 1
    assert json.loads(updated_audits[0].metadata_json) == {"fields": sorted(changes)}


def test_contact_edit_explicit_null_clears_and_omitted_fields_survive(
    contact_client: TestClient,
) -> None:
    client = contact_client
    token = str(bootstrap_company(client)["access_token"])
    values = {
        "primary_contact_name": "Contact person", "primary_contact_email": "contact@example.in",
        "primary_contact_phone": "+91 12345 67890", "address_line_1": "12 Office Road",
        "address_line_2": "Fourth floor", "city": "Mumbai", "state": "Maharashtra",
        "postal_code": "400001", "country": "India",
    }
    created = _mk_client(client, token, **values)
    assert created.status_code == 200, created.text
    cid = created.json()["id"]
    partial = client.patch(
        f"/api/clients/{cid}", headers=auth_headers(token), json={"city": "Pune"},
    )
    assert partial.status_code == 200, partial.text
    for key, value in values.items():
        assert partial.json()[key] == ("Pune" if key == "city" else value)
    clears = dict.fromkeys(values)
    cleared = client.patch(
        f"/api/clients/{cid}", headers=auth_headers(token), json=clears,
    )
    assert cleared.status_code == 200, cleared.text
    fetched = client.get(f"/api/clients/{cid}", headers=auth_headers(token))
    assert fetched.status_code == 200, fetched.text
    assert all(fetched.json()[key] is None for key in values)
    assert fetched.json()["name"] == created.json()["name"]
    assert fetched.json()["is_active"] is True


@pytest.mark.parametrize("patch", [
    {"primary_contact_email": "not-an-email"},
    {"primary_contact_email": ""},
    {"primary_contact_phone": "1" * 41},
    {"postal_code": "1" * 21},
])
def test_contact_edit_invalid_input_does_not_write(contact_client: TestClient, patch: dict) -> None:
    client = contact_client
    token = str(bootstrap_company(client)["access_token"])
    created = _mk_client(client, token)
    assert created.status_code == 200, created.text
    cid = created.json()["id"]
    before = client.get(f"/api/clients/{cid}", headers=auth_headers(token))
    assert before.status_code == 200, before.text
    rejected = client.patch(f"/api/clients/{cid}", headers=auth_headers(token), json=patch)
    assert rejected.status_code == 422, rejected.text
    after = client.get(f"/api/clients/{cid}", headers=auth_headers(token))
    assert after.status_code == 200, after.text
    assert after.json() == before.json()


def test_contact_edit_current_role_and_tenant_fences(contact_client: TestClient) -> None:
    client = contact_client
    from caseops_api.db.models import CompanyMembership, MembershipRole

    bootstrap = bootstrap_company(client)
    token = str(bootstrap["access_token"])
    created = _mk_client(client, token)
    assert created.status_code == 200, created.text
    cid = created.json()["id"]
    before = client.get(f"/api/clients/{cid}", headers=auth_headers(token))
    assert before.status_code == 200, before.text
    with get_session_factory()() as session:
        membership = session.get(CompanyMembership, bootstrap["membership"]["id"])
        assert membership is not None
        membership.role = MembershipRole.VIEWER
        session.commit()
    denied = client.patch(
        f"/api/clients/{cid}", headers=auth_headers(token), json={"city": "Denied city"},
    )
    assert denied.status_code == 403, denied.text
    other_token = _bootstrap_with_role(client, "contact-foreign", "owner")
    foreign = client.patch(
        f"/api/clients/{cid}", headers=auth_headers(other_token), json={"city": "Foreign city"},
    )
    assert foreign.status_code == 404, foreign.text
    client.cookies.clear()
    client.cookies.set("caseops_csrf", "contact-edit-csrf")
    anonymous = client.patch(
        f"/api/clients/{cid}", json={"city": "Anonymous city"},
        headers={"X-CSRF-Token": "contact-edit-csrf"},
    )
    assert anonymous.status_code == 401, anonymous.text
    after = client.get(f"/api/clients/{cid}", headers=auth_headers(token))
    assert after.status_code == 200, after.text
    assert after.json() == before.json()


def test_contact_edit_does_not_restore_an_archived_client(contact_client: TestClient) -> None:
    client = contact_client
    token = str(bootstrap_company(client)["access_token"])
    created = _mk_client(client, token)
    assert created.status_code == 200, created.text
    cid = created.json()["id"]
    archived = client.delete(f"/api/clients/{cid}", headers=auth_headers(token))
    assert archived.status_code == 200, archived.text
    # Retained API semantics allow metadata edits; a contact patch must not restore it.
    patched = client.patch(
        f"/api/clients/{cid}", headers=auth_headers(token), json={"city": "Pune"},
    )
    assert patched.status_code == 200, patched.text
    reloaded = client.get(f"/api/clients/{cid}", headers=auth_headers(token))
    assert reloaded.status_code == 200, reloaded.text
    assert reloaded.json()["city"] == "Pune"
    assert reloaded.json()["is_active"] is False


def test_client_generic_update_rejects_review_decision_status(
    client: TestClient,
) -> None:
    token = str(bootstrap_company(client)["access_token"])
    cid = _mk_client(client, token).json()["id"]
    upload_complete_kyc_pack(client, token, cid)
    submit = client.post(
        f"/api/clients/{cid}/kyc/submit",
        headers=auth_headers(token),
        json={"documents": [{"name": "Address proof"}]},
    )
    assert submit.status_code == 200, submit.text

    resp = client.patch(
        f"/api/clients/{cid}",
        headers=auth_headers(token),
        json={"kyc_status": "verified"},
    )
    assert resp.status_code == 400
    assert "verification workflow endpoint" in resp.json()["detail"]


def test_client_archive_flips_is_active(client: TestClient) -> None:
    token = str(bootstrap_company(client)["access_token"])
    cid = _mk_client(client, token).json()["id"]
    resp = client.delete(f"/api/clients/{cid}", headers=auth_headers(token))
    assert resp.status_code == 200
    assert resp.json()["is_active"] is False
    # Get still works — archive is a soft-delete.
    check = client.get(f"/api/clients/{cid}", headers=auth_headers(token))
    assert check.status_code == 200
    assert check.json()["is_active"] is False


def test_client_unarchive_restores_active_flag(client: TestClient) -> None:
    """Phase B / BUG-025 (Hari 2026-04-23) — archive must be
    reversible. Without this every archive is permanent and the user
    has to bug an admin to manually flip the flag in the DB."""
    token = str(bootstrap_company(client)["access_token"])
    cid = _mk_client(client, token).json()["id"]

    # Archive then unarchive.
    archived = client.delete(f"/api/clients/{cid}", headers=auth_headers(token))
    assert archived.status_code == 200
    assert archived.json()["is_active"] is False

    restored = client.post(
        f"/api/clients/{cid}/unarchive", headers=auth_headers(token),
    )
    assert restored.status_code == 200, restored.text
    assert restored.json()["is_active"] is True

    # The list reflects the restoration too.
    listing = client.get("/api/clients/", headers=auth_headers(token))
    assert listing.status_code == 200
    found = next(c for c in listing.json()["clients"] if c["id"] == cid)
    assert found["is_active"] is True


def test_client_unarchive_is_idempotent_on_active_client(
    client: TestClient,
) -> None:
    """Calling /unarchive on an already-active client must succeed
    and return the client. The web UI optimistically refreshes the
    list after the click, and a duplicate request from a double-click
    or a stale cache should not 4xx the user."""
    token = str(bootstrap_company(client)["access_token"])
    cid = _mk_client(client, token).json()["id"]
    resp = client.post(
        f"/api/clients/{cid}/unarchive", headers=auth_headers(token),
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["is_active"] is True


def test_client_unarchive_404s_cross_tenant(client: TestClient) -> None:
    """Tenant isolation — restoring company B's archived client from
    company A's session must 404, not silently flip the wrong row."""
    token_a = str(bootstrap_company(client)["access_token"])
    cid_a = _mk_client(client, token_a).json()["id"]
    client.delete(f"/api/clients/{cid_a}", headers=auth_headers(token_a))

    # Bootstrap a second tenant (clear cookies first — EG-001 cookie
    # wins over bearer in get_current_context, so the multi-tenant
    # test must drop the prior session cookie before bootstrapping).
    client.cookies.clear()
    resp_b = client.post(
        "/api/bootstrap/company",
        json={
            "company_name": "Other LLP",
            "company_slug": "other-unarchive",
            "company_type": "law_firm",
            "owner_full_name": "Other Owner",
            "owner_email": "owner@other-unarchive.example",
            "owner_password": "OtherStrong!234",
        },
    )
    assert resp_b.status_code == 200
    token_b = str(resp_b.json()["access_token"])
    client.cookies.clear()

    cross = client.post(
        f"/api/clients/{cid_a}/unarchive", headers=auth_headers(token_b),
    )
    assert cross.status_code == 404


# ---------------------------------------------------------------
# Validation + uniqueness
# ---------------------------------------------------------------


def test_client_create_rejects_unknown_type(client: TestClient) -> None:
    token = str(bootstrap_company(client)["access_token"])
    resp = _mk_client(client, token, client_type="alien")
    assert resp.status_code == 422  # Pydantic literal rejects at schema layer


def test_client_create_dedup_conflicts_on_same_name_and_type(
    client: TestClient,
) -> None:
    token = str(bootstrap_company(client)["access_token"])
    a = _mk_client(client, token, name="Acme Corp", client_type="corporate")
    assert a.status_code == 200
    b = _mk_client(client, token, name="Acme Corp", client_type="corporate")
    assert b.status_code == 409
    assert "already exists" in b.json()["detail"].lower()


def test_client_same_name_different_type_is_allowed(client: TestClient) -> None:
    """Uniqueness is on ``(company_id, name, client_type)`` — so the
    same name CAN be used across two types (e.g., an individual and
    their corporation can share a surname)."""
    token = str(bootstrap_company(client)["access_token"])
    a = _mk_client(client, token, name="Sharma", client_type="individual")
    assert a.status_code == 200
    b = _mk_client(client, token, name="Sharma", client_type="corporate")
    assert b.status_code == 200


# ---------------------------------------------------------------
# Tenant isolation
# ---------------------------------------------------------------


def test_client_cross_tenant_404s(client: TestClient) -> None:
    token_a = str(bootstrap_company(client)["access_token"])
    a_id = _mk_client(client, token_a).json()["id"]

    token_b_resp = client.post(
        "/api/bootstrap/company",
        json={
            "company_name": "Tenant B LLP",
            "company_slug": "tenant-b-clients",
            "company_type": "law_firm",
            "owner_full_name": "Owner B",
            "owner_email": "b@tenant-b.example",
            "owner_password": "TenantB-Strong!234",
        },
    )
    token_b = str(token_b_resp.json()["access_token"])

    # Tenant B tries to GET / PATCH / DELETE Tenant A's client.
    get_response = client.get(f"/api/clients/{a_id}", headers=auth_headers(token_b))
    patch_response = client.patch(
        f"/api/clients/{a_id}", headers=auth_headers(token_b), json={"name": "hacked"},
    )
    delete_response = client.delete(
        f"/api/clients/{a_id}", headers=auth_headers(token_b),
    )
    assert get_response.status_code == 404
    assert patch_response.status_code == 404
    assert delete_response.status_code == 404


# ---------------------------------------------------------------
# Per-matter assignment
# ---------------------------------------------------------------


def test_assign_client_to_matter_then_see_on_client_profile(
    client: TestClient,
) -> None:
    token = str(bootstrap_company(client)["access_token"])
    matter = _mk_matter(client, token, code="CL-ASSIGN-1")
    client_profile = _mk_client(client, token, kyc_status="verified").json()

    assign = client.post(
        f"/api/matters/{matter['id']}/clients",
        headers=auth_headers(token),
        json={"client_id": client_profile["id"], "role": "petitioner"},
    )
    assert assign.status_code == 200, assign.text
    assert assign.json()["role"] == "petitioner"
    assert assign.json()["is_primary"] is True

    # Client profile now shows the matter link.
    profile = client.get(
        f"/api/clients/{client_profile['id']}", headers=auth_headers(token),
    ).json()
    assert profile["total_matters_count"] == 1
    assert profile["active_matters_count"] == 1
    assert profile["matters"][0]["matter_id"] == matter["id"]
    assert profile["matters"][0]["role"] == "petitioner"


def test_assign_client_is_idempotent_on_repost(client: TestClient) -> None:
    """A second POST with the same (matter, client) pair updates role/
    is_primary rather than erroring. Keeps the UX simple (one button)."""
    token = str(bootstrap_company(client)["access_token"])
    matter = _mk_matter(client, token, code="CL-ASSIGN-2")
    cid = _mk_client(client, token, kyc_status="verified").json()["id"]

    one = client.post(
        f"/api/matters/{matter['id']}/clients",
        headers=auth_headers(token),
        json={"client_id": cid, "role": "petitioner"},
    )
    two = client.post(
        f"/api/matters/{matter['id']}/clients",
        headers=auth_headers(token),
        json={"client_id": cid, "role": "respondent", "is_primary": False},
    )
    assert one.status_code == 200
    assert two.status_code == 200
    assert two.json()["id"] == one.json()["id"]
    assert two.json()["role"] == "respondent"
    assert two.json()["is_primary"] is False


def test_unassign_client_from_matter(client: TestClient) -> None:
    token = str(bootstrap_company(client)["access_token"])
    matter = _mk_matter(client, token, code="CL-ASSIGN-3")
    cid = _mk_client(client, token, kyc_status="verified").json()["id"]

    client.post(
        f"/api/matters/{matter['id']}/clients",
        headers=auth_headers(token),
        json={"client_id": cid},
    )
    rm = client.delete(
        f"/api/matters/{matter['id']}/clients/{cid}",
        headers=auth_headers(token),
    )
    assert rm.status_code == 204

    # Client profile matters list goes back to empty.
    profile = client.get(
        f"/api/clients/{cid}", headers=auth_headers(token),
    ).json()
    assert profile["total_matters_count"] == 0


def test_disposed_matter_rejects_client_link_and_verification_mutations(
    client: TestClient,
) -> None:
    token = str(bootstrap_company(client)["access_token"])
    matter = _mk_matter(client, token, code="CL-DISPOSED")
    linked_client = _mk_client(client, token, kyc_status="verified").json()
    other_client = _mk_client(
        client,
        token,
        name="Other Disposed Matter Client",
        primary_contact_email="other-disposed@example.in",
        kyc_status="verified",
    ).json()
    assigned = client.post(
        f"/api/matters/{matter['id']}/clients",
        headers=auth_headers(token),
        json={"client_id": linked_client["id"], "role": "petitioner"},
    )
    assert assigned.status_code == 200, assigned.text

    factory = get_session_factory()
    with factory() as session:
        matter_row = session.get(Matter, matter["id"])
        assert matter_row is not None
        matter_row.status = "disposed"
        matter_row.is_active = False
        session.commit()

    responses = [
        client.post(
            f"/api/matters/{matter['id']}/clients",
            headers=auth_headers(token),
            json={"client_id": linked_client["id"], "role": "respondent"},
        ),
        client.post(
            f"/api/matters/{matter['id']}/clients",
            headers=auth_headers(token),
            json={"client_id": other_client["id"], "role": "petitioner"},
        ),
        client.delete(
            f"/api/matters/{matter['id']}/clients/{linked_client['id']}",
            headers=auth_headers(token),
        ),
        client.patch(
            f"/api/matters/{matter['id']}/client-verification/"
            f"{linked_client['id']}",
            headers=auth_headers(token),
            json={"status": "submitted", "documents": []},
        ),
    ]
    assert [response.status_code for response in responses] == [409, 409, 409, 409]
    assert all("disposed" in response.text.lower() for response in responses)

    listing = client.get(
        f"/api/matters/{matter['id']}/client-verification",
        headers=auth_headers(token),
    )
    assert listing.status_code == 200, listing.text
    with factory() as session:
        assignments = list(
            session.scalars(
                select(MatterClientAssignment).where(
                    MatterClientAssignment.matter_id == matter["id"]
                )
            )
        )
        linked = session.get(Client, linked_client["id"])
        assert len(assignments) == 1
        assert assignments[0].client_id == linked_client["id"]
        assert assignments[0].role == "petitioner"
        assert linked is not None and linked.kyc_status == "verified"


def test_assign_nonexistent_client_404s(client: TestClient) -> None:
    token = str(bootstrap_company(client)["access_token"])
    matter = _mk_matter(client, token, code="CL-ASSIGN-4")
    resp = client.post(
        f"/api/matters/{matter['id']}/clients",
        headers=auth_headers(token),
        json={"client_id": "00000000-0000-0000-0000-000000000000"},
    )
    assert resp.status_code == 404


def test_unassign_unknown_pair_404s(client: TestClient) -> None:
    token = str(bootstrap_company(client)["access_token"])
    matter = _mk_matter(client, token, code="CL-ASSIGN-5")
    cid = _mk_client(client, token).json()["id"]
    resp = client.delete(
        f"/api/matters/{matter['id']}/clients/{cid}",
        headers=auth_headers(token),
    )
    assert resp.status_code == 404


# ---------------------------------------------------------------
# Audit trail
# ---------------------------------------------------------------


def test_client_crud_emits_audit_events(client: TestClient) -> None:
    """Create / update / archive must each emit an audit_events row so
    governance can trace who touched a client record."""
    from caseops_api.db.models import AuditEvent
    from caseops_api.db.session import get_session_factory

    token = str(bootstrap_company(client)["access_token"])
    cid = _mk_client(client, token).json()["id"]
    client.patch(
        f"/api/clients/{cid}",
        headers=auth_headers(token),
        json={"kyc_status": "requested"},
    )
    client.delete(f"/api/clients/{cid}", headers=auth_headers(token))

    factory = get_session_factory()
    with factory() as session:
        from sqlalchemy import select
        events = list(
            session.scalars(
                select(AuditEvent)
                .where(AuditEvent.target_id == cid)
                .order_by(AuditEvent.created_at)
            )
        )
    actions = [e.action for e in events]
    assert "client.created" in actions
    assert "client.updated" in actions
    assert "client.archived" in actions


# ---------------------------------------------------------------
# Phase B M11 slice 3 — KYC lifecycle
# ---------------------------------------------------------------


def _bootstrap_with_role(client, slug: str, role: str) -> str:
    """Bootstrap an owner then downgrade the membership row to
    ``role`` so we can test the staff-only KYC review gate without
    needing a full invite-flow fixture."""
    from sqlalchemy import update

    from caseops_api.db.models import CompanyMembership, MembershipRole
    from caseops_api.db.session import get_session_factory

    resp = client.post(
        "/api/bootstrap/company",
        json={
            "company_name": f"KYC {slug} LLP",
            "company_slug": f"kyc-{slug}",
            "company_type": "law_firm",
            "owner_full_name": f"KYC {slug} Owner",
            "owner_email": f"owner@kyc-{slug}.example",
            "owner_password": f"KycPw-{slug}!234",
        },
    )
    assert resp.status_code == 200, resp.text
    body = resp.json()
    factory = get_session_factory()
    with factory() as session:
        session.execute(
            update(CompanyMembership)
            .where(CompanyMembership.id == body["membership"]["id"])
            .values(role=MembershipRole(role))
        )
        session.commit()
    client.cookies.clear()
    return str(body["access_token"])


def test_kyc_submit_then_verify_round_trip(client: TestClient) -> None:
    """The headline lifecycle: not_required -> submitted -> verified.
    Status, audit columns, and document list all populate."""
    token = str(bootstrap_company(client)["access_token"])
    cid = _mk_client(client, token).json()["id"]
    upload_complete_kyc_pack(client, token, cid)

    submitted = client.post(
        f"/api/clients/{cid}/kyc/submit",
        headers=auth_headers(token),
        json={"documents": [
            {"name": "PAN", "status": "received"},
            {"name": "Aadhaar", "status": "received"},
        ]},
    )
    assert submitted.status_code == 200, submitted.text
    body = submitted.json()
    assert body["kyc_status"] == "submitted"
    assert body["kyc_submitted_at"] is not None
    assert len(body["kyc_documents"]) == 2

    verified = verify_kyc(client, token, cid)
    assert verified.status_code == 200
    body = verified.json()
    assert body["kyc_status"] == "verified"
    assert body["kyc_verified_at"] is not None
    assert body["kyc_verified_by_membership_id"] is not None
    assert body["kyc_rejection_reason"] is None


def test_kyc_reject_records_reason_then_resubmit_clears_it(
    client: TestClient,
) -> None:
    """Reject path: reviewer rejects with reason; lawyer re-submits
    a fresh pack; the rejection reason clears so the next reviewer
    is not biased by the previous rejection."""
    token = str(bootstrap_company(client)["access_token"])
    cid = _mk_client(client, token).json()["id"]
    upload_complete_kyc_pack(client, token, cid)

    first = client.post(
        f"/api/clients/{cid}/kyc/submit",
        headers=auth_headers(token),
        json={"documents": [{"name": "PAN"}]},
    )
    assert first.status_code == 200, first.text
    rejected = client.post(
        f"/api/clients/{cid}/kyc/reject",
        headers=auth_headers(token),
        json={"reason": "Address proof missing"},
    )
    assert rejected.status_code == 200, rejected.text
    body = rejected.json()
    assert body["kyc_status"] == "rejected"
    assert body["kyc_rejection_reason"] == "Address proof missing"

    resubmitted = client.post(
        f"/api/clients/{cid}/kyc/submit",
        headers=auth_headers(token),
        json={"documents": [{"name": "PAN"}, {"name": "Address proof"}]},
    )
    assert resubmitted.status_code == 200
    body = resubmitted.json()
    assert body["kyc_status"] == "submitted"
    assert body["kyc_rejection_reason"] is None
    assert len(body["kyc_documents"]) == 2


def test_kyc_verify_refuses_when_not_pending_409(client: TestClient) -> None:
    """Verifying without a submission would invent an audit row with
    no documents on file. Refuse with 409 so the lawyer must submit
    first."""
    token = str(bootstrap_company(client)["access_token"])
    cid = _mk_client(client, token).json()["id"]
    resp = client.post(
        f"/api/clients/{cid}/kyc/verify", headers=auth_headers(token),
        json={"reviewed_document_ids": upload_complete_kyc_pack(client, token, cid)},
    )
    assert resp.status_code == 409
    assert "submit" in resp.json()["detail"].lower()


def test_kyc_review_requires_staff_capability_403(client: TestClient) -> None:
    """A paralegal can SUBMIT KYC but not VERIFY — the staff-only
    review gate enforces the four-eyes pattern between the lawyer
    who collected docs and the partner who approves them."""
    token = _bootstrap_with_role(client, "para", "paralegal")
    cid = _mk_client(client, token).json()["id"]
    pack_ids = upload_complete_kyc_pack(client, token, cid)

    submitted = client.post(
        f"/api/clients/{cid}/kyc/submit",
        headers=auth_headers(token),
        json={"documents": [{"name": "PAN"}]},
    )
    assert submitted.status_code == 200, submitted.text

    verify = client.post(
        f"/api/clients/{cid}/kyc/verify", headers=auth_headers(token),
        json={"reviewed_document_ids": pack_ids},
    )
    assert verify.status_code == 403
    reject = client.post(
        f"/api/clients/{cid}/kyc/reject",
        headers=auth_headers(token),
        json={"reason": "irrelevant — should never reach service layer"},
    )
    assert reject.status_code == 403


def test_kyc_does_not_leak_across_tenants(client: TestClient) -> None:
    """Tenant isolation. Tenant B POST /kyc/submit on tenant A's
    client must 404 — never confirm existence."""
    token_a = str(bootstrap_company(client)["access_token"])
    cid_a = _mk_client(client, token_a).json()["id"]
    client.cookies.clear()

    token_b = _bootstrap_with_role(client, "tenantb", "owner")
    leak = client.post(
        f"/api/clients/{cid_a}/kyc/submit",
        headers=auth_headers(token_b),
        json={"documents": []},
    )
    assert leak.status_code == 404


def _invite_admin_for_verification(
    client: TestClient, owner_token: str,
) -> tuple[str, str]:
    create_user = client.post(
        "/api/companies/current/users",
        headers=auth_headers(owner_token),
        json={
            "full_name": "Verification Admin",
            "email": "verification-admin@asterlegal.in",
            "password": "VerifyAdmin123!",
            "role": "admin",
        },
    )
    assert create_user.status_code == 200, create_user.text
    login_response = client.post(
        "/api/auth/login",
        json={
            "email": "verification-admin@asterlegal.in",
            "password": "VerifyAdmin123!",
            "company_slug": "aster-legal",
        },
    )
    assert login_response.status_code == 200, login_response.text
    client.cookies.clear()
    return str(create_user.json()["membership_id"]), str(
        login_response.json()["access_token"]
    )


def _seed_verification_attachment(matter_id: str) -> str:
    from uuid import uuid4

    from caseops_api.db.models import MatterAttachment
    from caseops_api.db.session import get_session_factory

    attachment = MatterAttachment(
        matter_id=matter_id,
        original_filename="client-verification-reference.pdf",
        storage_key=f"test/client-verification/{uuid4()}.pdf",
        content_type="application/pdf",
        size_bytes=1024,
        sha256_hex="a" * 64,
        document_type="kyc",
    )
    factory = get_session_factory()
    with factory() as session:
        session.add(attachment)
        session.commit()
        return str(attachment.id)


def test_matter_client_verification_workflow_links_attachment_and_audits_redacted(
    client: TestClient,
) -> None:
    from sqlalchemy import select

    from caseops_api.db.models import AuditEvent
    from caseops_api.db.session import get_session_factory

    token = str(bootstrap_company(client)["access_token"])
    matter = _mk_matter(client, token, code="CL-VERIFY-1")
    cid = _mk_client(client, token).json()["id"]
    # Seed a grandfathered client-matter link to exercise matter-scoped KYC verification.
    with get_session_factory()() as session:
        session.add(
            MatterClientAssignment(
                matter_id=matter["id"],
                client_id=cid,
                role="petitioner",
                is_primary=True,
            )
        )
        session.commit()
    attachment_id = _seed_verification_attachment(matter["id"])

    listing = client.get(
        f"/api/matters/{matter['id']}/client-verification",
        headers=auth_headers(token),
    )
    assert listing.status_code == 200, listing.text
    assert listing.json()["clients"][0]["status"] == "required"
    pack_ids = upload_complete_kyc_pack(client, token, cid)

    submitted = client.patch(
        f"/api/matters/{matter['id']}/client-verification/{cid}",
        headers=auth_headers(token),
        json={
            "status": "submitted",
            "documents": [
                {
                    "name": "Client identity reference",
                    "document_type": "identity_proof",
                    "status": "submitted",
                    "attachment_id": attachment_id,
                }
            ],
        },
    )
    assert submitted.status_code == 200, submitted.text
    body = submitted.json()
    assert body["status"] == "submitted"
    assert body["documents"][0]["attachment_id"] == attachment_id
    assert "storage_key" not in json.dumps(body).lower()

    open_kyc_documents(client, token, cid, pack_ids)
    reviewed = client.patch(
        f"/api/matters/{matter['id']}/client-verification/{cid}",
        headers=auth_headers(token),
        json={"status": "verified", "reviewed_document_ids": pack_ids},
    )
    assert reviewed.status_code == 200, reviewed.text
    body = reviewed.json()
    assert body["status"] == "verified"
    assert body["reviewed_at"] is not None
    assert body["reviewer_membership_id"] is not None

    factory = get_session_factory()
    with factory() as session:
        events = list(
            session.scalars(
                select(AuditEvent)
                .where(
                    AuditEvent.action == "client.verification_updated",
                    AuditEvent.target_id == cid,
                )
                .order_by(AuditEvent.created_at)
            )
        )
    assert events
    audit_payload = json.dumps([e.metadata_json for e in events]).lower()
    assert "client identity reference" not in audit_payload
    assert "storage_key" not in audit_payload
    assert "client-verification-reference.pdf" not in audit_payload


def test_client_verification_reject_records_reviewer_and_redacts_reason_audit(
    client: TestClient,
) -> None:
    from sqlalchemy import select

    from caseops_api.db.models import AuditEvent
    from caseops_api.db.session import get_session_factory

    token = str(bootstrap_company(client)["access_token"])
    cid = _mk_client(client, token).json()["id"]
    upload_complete_kyc_pack(client, token, cid)
    submit = client.post(
        f"/api/clients/{cid}/kyc/submit",
        headers=auth_headers(token),
        json={"documents": [{"name": "Address proof"}]},
    )
    assert submit.status_code == 200, submit.text
    rejected = client.post(
        f"/api/clients/{cid}/kyc/reject",
        headers=auth_headers(token),
        json={"reason": "Address proof is expired"},
    )
    assert rejected.status_code == 200, rejected.text
    body = rejected.json()
    assert body["kyc_status"] == "rejected"
    assert body["kyc_verified_at"] is not None
    assert body["kyc_verified_by_membership_id"] is not None
    assert body["kyc_rejection_reason"] == "Address proof is expired"

    factory = get_session_factory()
    with factory() as session:
        event = session.scalar(
            select(AuditEvent).where(
                AuditEvent.action == "client.kyc_rejected",
                AuditEvent.target_id == cid,
            )
        )
    assert event is not None
    metadata = (
        json.loads(event.metadata_json)
        if isinstance(event.metadata_json, str)
        else event.metadata_json
    )
    payload = json.dumps(metadata).lower()
    assert "expired" not in payload
    assert metadata["reason_present"] is True
    assert metadata["reason_length"] == len("Address proof is expired")


def test_matter_client_verification_respects_restricted_wall_and_team_access(
    client: TestClient,
) -> None:
    bootstrap = bootstrap_company(client)
    owner_token = str(bootstrap["access_token"])
    admin_membership_id, admin_token = _invite_admin_for_verification(
        client, owner_token,
    )
    matter = _mk_matter(client, owner_token, code="CL-VERIFY-ACCESS")
    team_matter = _mk_matter(client, owner_token, code="CL-VERIFY-TEAM")
    cid = _mk_client(client, owner_token, kyc_status="verified").json()["id"]
    client.post(
        f"/api/matters/{matter['id']}/clients",
        headers=auth_headers(owner_token),
        json={"client_id": cid},
    )

    restricted = client.post(
        f"/api/matters/{matter['id']}/access/restricted",
        headers=auth_headers(owner_token),
        json={"restricted": True},
    )
    assert restricted.status_code == 200, restricted.text
    denied_restricted = client.get(
        f"/api/matters/{matter['id']}/client-verification",
        headers=auth_headers(admin_token),
    )
    assert denied_restricted.status_code == 404

    grant = client.post(
        f"/api/matters/{matter['id']}/access/grants",
        headers=auth_headers(owner_token),
        json={"membership_id": admin_membership_id, "reason": "Review KYC"},
    )
    assert grant.status_code == 200, grant.text
    wall = client.post(
        f"/api/matters/{matter['id']}/access/walls",
        headers=auth_headers(owner_token),
        json={"excluded_membership_id": admin_membership_id, "reason": "Conflict"},
    )
    assert wall.status_code == 200, wall.text
    denied_wall = client.get(
        f"/api/matters/{matter['id']}/client-verification",
        headers=auth_headers(admin_token),
    )
    assert denied_wall.status_code == 404

    team_client = _mk_client(
        client, owner_token, name="Team Scoped Client", kyc_status="verified"
    ).json()
    client.post(
        f"/api/matters/{team_matter['id']}/clients",
        headers=auth_headers(owner_token),
        json={"client_id": team_client["id"]},
    )
    team = client.post(
        "/api/teams/",
        headers=auth_headers(owner_token),
        json={"name": "Verification Team", "slug": "verification-team"},
    )
    assert team.status_code == 201, team.text
    # Linking the primary client wrote its name to the Matter, so the edit
    # must carry the Matter's current concurrency token.
    current_team_matter = client.get(
        f"/api/matters/{team_matter['id']}", headers=auth_headers(owner_token),
    )
    assert current_team_matter.status_code == 200, current_team_matter.text
    assign_team = client.patch(
        f"/api/matters/{team_matter['id']}",
        headers=auth_headers(owner_token),
        json={
            "team_id": team.json()["id"],
            "expected_updated_at": current_team_matter.json()["updated_at"],
        },
    )
    assert assign_team.status_code == 200, assign_team.text
    scope = client.put(
        "/api/teams/scoping",
        headers=auth_headers(owner_token),
        json={"enabled": True},
    )
    assert scope.status_code == 200, scope.text
    denied_team = client.get(
        f"/api/matters/{team_matter['id']}/client-verification",
        headers=auth_headers(admin_token),
    )
    assert denied_team.status_code == 404


def test_client_verification_surface_has_no_biometric_or_score_fields(
    client: TestClient,
) -> None:
    schema = client.get("/openapi.json").json()
    paths = schema["paths"]
    payload = str(
        {
            path: body
            for path, body in paths.items()
            if "client" in path and "verification" in path
        }
    ).lower()
    assert "biometric" not in payload
    assert "identity_score" not in payload
    assert "verification_score" not in payload
