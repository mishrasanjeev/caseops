from __future__ import annotations

import json
import uuid
from datetime import UTC, datetime
from io import BytesIO

from fastapi.testclient import TestClient
from sqlalchemy import select

from caseops_api.db.models import (
    AuditEvent,
    Company,
    CompanyMembership,
    ContractAttachment,
    ContractObligation,
    DocumentProcessingStatus,
)
from caseops_api.db.session import get_session_factory
from caseops_api.services.contract_intelligence import extract_obligations
from caseops_api.services.document_storage import resolve_storage_path
from caseops_api.services.llm import LLMCompletion, LLMMessage
from caseops_api.services.session_context import SessionContext
from tests.test_auth_company import auth_headers


def _bootstrap(client: TestClient, slug: str = "bugs6-contracts") -> dict:
    response = client.post(
        "/api/bootstrap/company",
        json={
            "company_name": f"Contracts QA {slug}",
            "company_slug": slug,
            "company_type": "law_firm",
            "owner_full_name": "Sanjay Mishra",
            "owner_email": f"owner@{slug}.in",
            "owner_password": "FoundersPass123!",
        },
    )
    assert response.status_code == 200, response.text
    return response.json()


def _create_contract(
    client: TestClient,
    token: str,
    *,
    code: str = "CTR-B6-001",
    title: str = "Master services agreement",
    owner_membership_id: str | None = None,
    effective_on: str | None = "2026-05-01",
    expires_on: str | None = "2027-05-01",
) -> dict:
    payload: dict[str, object] = {
        "title": title,
        "contract_code": code,
        "contract_type": "Master services agreement",
        "contract_type_key": "master_services_agreement",
        "counterparty_name": "Acme India Pvt Ltd",
        "jurisdiction": "New Delhi, India",
        "status": "under_review",
        "currency": "INR",
        "total_value_minor": 500_000,
        "summary": "Commercial services agreement with SLA commitments.",
    }
    if owner_membership_id is not None:
        payload["owner_membership_id"] = owner_membership_id
    if effective_on is not None:
        payload["effective_on"] = effective_on
    if expires_on is not None:
        payload["expires_on"] = expires_on
    response = client.post("/api/contracts/", headers=auth_headers(token), json=payload)
    assert response.status_code == 200, response.text
    return response.json()


def _create_user_and_login(
    client: TestClient,
    owner_token: str,
    *,
    company_slug: str,
    email: str,
    full_name: str,
    role: str = "member",
) -> tuple[str, str]:
    created = client.post(
        "/api/companies/current/users",
        headers=auth_headers(owner_token),
        json={
            "full_name": full_name,
            "email": email,
            "password": "UserPass123!",
            "role": role,
        },
    )
    assert created.status_code == 200, created.text
    membership_id = str(created.json()["membership_id"])
    login = client.post(
        "/api/auth/login",
        json={"company_slug": company_slug, "email": email, "password": "UserPass123!"},
    )
    assert login.status_code == 200, login.text
    return membership_id, str(login.json()["access_token"])


# ---------------------------------------------------------------------------
# BUG-051: Contract Create & Edit Field-Level Validation + Jurisdiction Edit
# ---------------------------------------------------------------------------


def test_bug_051_contract_create_and_edit_field_validation_and_jurisdiction(
    client: TestClient,
) -> None:
    auth = _bootstrap(client, "b6-051")
    token = str(auth["access_token"])
    headers = auth_headers(token)

    base = {
        "title": "Valid services agreement",
        "contract_code": "CTR-VALID-001",
        "contract_type": "Agreement",
        "contract_type_key": "agreement",
        "status": "draft",
        "currency": "INR",
    }

    # Invalid create payloads rejected with 422
    invalid_cases = [
        {**base, "title": "123456789"},
        {**base, "title": "@@@@####"},
        {**base, "title": "   "},
        {**base, "contract_code": "123456"},
        {**base, "contract_code": "---___///"},
        {**base, "contract_code": "BAD CODE!"},
        {**base, "contract_type": "99999"},
        {**base, "counterparty_name": "123456789"},
        {**base, "counterparty_name": "####"},
        {**base, "jurisdiction": "12345"},
        {**base, "jurisdiction": "@@@@"},
        {**base, "summary": "987654321"},
        {**base, "summary": "$$$$$"},
        {**base, "total_value_minor": -100},
        {**base, "currency": "INVALID"},
        {**base, "status": "unknown_status"},
        {**base, "effective_on": "2027-01-10", "expires_on": "2026-12-31"},
    ]
    for bad_payload in invalid_cases:
        res = client.post("/api/contracts/", headers=headers, json=bad_payload)
        assert res.status_code == 422, (bad_payload, res.status_code, res.text)

    # Valid contract creates cleanly
    created = client.post("/api/contracts/", headers=headers, json=base)
    assert created.status_code == 200, created.text
    contract = created.json()

    # Case-insensitive duplicate code rejected with 409
    dup = client.post(
        "/api/contracts/",
        headers=headers,
        json={**base, "contract_code": "ctr-valid-001", "title": "Duplicate code agreement"},
    )
    assert dup.status_code == 409, dup.text

    # Edit (/metadata) rejects invalid field values
    for bad_edit in (
        {"title": "123456789"},
        {"title": "@@@###"},
        {"counterparty_name": "999999"},
        {"jurisdiction": "123456"},
        {"jurisdiction": "!!!!"},
        {"summary": "111222333"},
        {"effective_on": "2027-06-01", "expires_on": "2027-05-01"},
    ):
        res = client.patch(
            f"/api/contracts/{contract['id']}/metadata",
            headers=headers,
            json={**bad_edit, "expected_updated_at": contract["updated_at"]},
        )
        assert res.status_code == 422, (bad_edit, res.status_code, res.text)

    # Valid jurisdiction edit persists via /metadata and is audited
    updated = client.patch(
        f"/api/contracts/{contract['id']}/metadata",
        headers=headers,
        json={
            "jurisdiction": "Mumbai, Maharashtra",
            "expected_updated_at": contract["updated_at"],
        },
    )
    assert updated.status_code == 200, updated.text
    assert updated.json()["jurisdiction"] == "Mumbai, Maharashtra"

    with get_session_factory()() as session:
        audit = session.scalar(
            select(AuditEvent).where(
                AuditEvent.target_id == contract["id"],
                AuditEvent.action == "contract.metadata.updated",
            )
        )
        assert audit is not None
        meta = json.loads(audit.metadata_json)
        assert meta["after"]["jurisdiction"] == "Mumbai, Maharashtra"


# ---------------------------------------------------------------------------
# BUG-052, BUG-056, BUG-061: Playbook & Rule Validation, Edit, Severity Sort
# ---------------------------------------------------------------------------


def test_bug_052_056_061_playbook_validation_rule_edit_and_severity_sorting(
    client: TestClient,
) -> None:
    auth = _bootstrap(client, "b6-playbooks")
    token = str(auth["access_token"])
    headers = auth_headers(token)

    # BUG-052: Reject numeric-only and symbol-only playbook names/descriptions
    for bad_pb in (
        {"name": "13232323231132"},
        {"name": "@@@@@####"},
        {"name": "Valid Playbook", "description": "987654321"},
        {"name": "Valid Playbook", "description": "####@@@@"},
    ):
        res = client.post("/api/contracts/tenant-playbooks", headers=headers, json=bad_pb)
        assert res.status_code == 422, (bad_pb, res.text)

    pb_res = client.post(
        "/api/contracts/tenant-playbooks",
        headers=headers,
        json={
            "name": "Standard MSA Playbook 2026",
            "description": "Preferred positions with 30 days' written notice.",
        },
    )
    assert pb_res.status_code == 200, pb_res.text
    pb_id = pb_res.json()["id"]

    # BUG-052: Reject invalid rule fields & invalid clause_type
    for bad_rule in (
        {
            "rule_name": "123456789",
            "clause_type": "indemnity",
            "expected_position": "Capped at 12 months fees.",
        },
        {
            "rule_name": "@@@@####",
            "clause_type": "indemnity",
            "expected_position": "Capped at 12 months fees.",
        },
        {
            "rule_name": "Valid rule",
            "clause_type": "not_a_valid_clause_type",
            "expected_position": "Capped at 12 months fees.",
        },
        {
            "rule_name": "Valid rule",
            "clause_type": "indemnity",
            "expected_position": "123456789",
        },
        {
            "rule_name": "Valid rule",
            "clause_type": "indemnity",
            "expected_position": "Capped at 12 months fees.",
            "keyword_pattern": "999999",
        },
        {
            "rule_name": "Valid rule",
            "clause_type": "indemnity",
            "expected_position": "Capped at 12 months fees.",
            "fallback_text": "@@@@####",
        },
    ):
        res = client.post(
            f"/api/contracts/tenant-playbooks/{pb_id}/rules",
            headers=headers,
            json=bad_rule,
        )
        assert res.status_code == 422, (bad_rule, res.text)

    # Create rules out of severity order (low, medium, high, low, high, medium)
    specs = [
        ("Low notice rule", "notices", "low"),
        ("Medium payment rule", "payment", "medium"),
        ("High liability rule", "limitation_of_liability", "high"),
        ("Low force majeure rule", "force_majeure", "low"),
        ("High indemnity rule", "indemnity", "high"),
        ("Medium termination rule", "termination", "medium"),
    ]
    created_rules: list[dict] = []
    for name, ctype, sev in specs:
        res = client.post(
            f"/api/contracts/tenant-playbooks/{pb_id}/rules",
            headers=headers,
            json={
                "rule_name": name,
                "clause_type": ctype,
                "expected_position": f"Expected position for {name} (30 days' written notice).",
                "keyword_pattern": "written notice",
                "fallback_text": "Fallback wording for negotiation.",
                "severity": sev,
            },
        )
        assert res.status_code == 200, res.text
        created_rules.append(res.json())

    # BUG-061: Detail and rules list are sorted high -> medium -> low deterministically
    detail = client.get(f"/api/contracts/tenant-playbooks/{pb_id}", headers=headers)
    assert detail.status_code == 200
    severities = [r["severity"] for r in detail.json()["rules"]]
    assert severities == ["high", "high", "medium", "medium", "low", "low"]

    listed = client.get(f"/api/contracts/tenant-playbooks/{pb_id}/rules", headers=headers)
    assert listed.status_code == 200
    assert [r["severity"] for r in listed.json()] == [
        "high",
        "high",
        "medium",
        "medium",
        "low",
        "low",
    ]

    # BUG-056: Edit an existing active rule cleanly, verify invalid edits rejected
    target = created_rules[0]  # Low notice rule
    bad_patch = client.patch(
        f"/api/contracts/tenant-playbooks/{pb_id}/rules/{target['id']}",
        headers=headers,
        json={"rule_name": "999999", "clause_type": "invalid_type"},
    )
    assert bad_patch.status_code == 422

    edited = client.patch(
        f"/api/contracts/tenant-playbooks/{pb_id}/rules/{target['id']}",
        headers=headers,
        json={
            "rule_name": "Updated priority notice rule",
            "clause_type": "confidentiality",
            "expected_position": "Confidentiality survives for 3 years after termination.",
            "keyword_pattern": "three years",
            "fallback_text": None,
            "severity": "high",
        },
    )
    assert edited.status_code == 200, edited.text
    edited_body = edited.json()
    assert edited_body["rule_name"] == "Updated priority notice rule"
    assert edited_body["clause_type"] == "confidentiality"
    assert edited_body["keyword_pattern"] == "three years"
    assert edited_body["fallback_text"] is None
    assert edited_body["severity"] == "high"

    # Re-check sort order after upgrading severity to high
    refreshed = client.get(f"/api/contracts/tenant-playbooks/{pb_id}", headers=headers).json()
    assert [r["severity"] for r in refreshed["rules"]] == [
        "high",
        "high",
        "high",
        "medium",
        "medium",
        "low",
    ]

    # Per-contract playbook rules also sort high -> medium -> low in workspace
    contract = _create_contract(client, token, code="CTR-PB-SORT")
    for name, ctype, sev in (
        ("Contract Low Rule", "notices", "low"),
        ("Contract High Rule", "indemnity", "high"),
        ("Contract Medium Rule", "termination", "medium"),
    ):
        r = client.post(
            f"/api/contracts/{contract['id']}/playbook-rules",
            headers=headers,
            json={
                "rule_name": name,
                "clause_type": ctype,
                "expected_position": "Requires standard commercial protection.",
                "severity": sev,
            },
        )
        assert r.status_code == 200, r.text
    ws = client.get(f"/api/contracts/{contract['id']}/workspace", headers=headers).json()
    assert [r["severity"] for r in ws["playbook_rules"]] == ["high", "medium", "low"]
    assert [h["severity"] for h in ws["playbook_hits"]] == ["high", "medium", "low"]


# ---------------------------------------------------------------------------
# BUG-057: Replace / Re-upload Contract Attachment In Place
# ---------------------------------------------------------------------------


def test_bug_057_replace_contract_attachment_in_place_and_failure_safety(
    client: TestClient,
    monkeypatch,
) -> None:
    auth = _bootstrap(client, "b6-replace")
    token = str(auth["access_token"])
    headers = auth_headers(token)
    contract = _create_contract(client, token, code="CTR-B6-REPL")

    parent_upload = client.post(
        f"/api/contracts/{contract['id']}/attachments",
        headers=headers,
        data={"attachment_role": "primary_contract"},
        files={"file": ("master.txt", b"Master contract text.", "text/plain")},
    )
    assert parent_upload.status_code == 200, parent_upload.text
    parent_id = parent_upload.json()["id"]

    upload = client.post(
        f"/api/contracts/{contract['id']}/attachments",
        headers=headers,
        data={
            "attachment_role": "amendment",
            "parent_attachment_id": parent_id,
            "document_date": "2026-06-01",
            "notes": "Original wrong file note",
        },
        files={"file": ("wrong.txt", b"Wrong version text before replacement.", "text/plain")},
    )
    assert upload.status_code == 200, upload.text
    original = upload.json()
    att_id = original["id"]

    with get_session_factory()() as session:
        old_row = session.get(ContractAttachment, att_id)
        assert old_row is not None
        old_storage_key = old_row.storage_key
        old_path = resolve_storage_path(old_storage_key)
        assert old_path.exists()

    # Failure 1: unsupported extension leaves existing attachment untouched
    bad_ext = client.post(
        f"/api/contracts/{contract['id']}/attachments/{att_id}/replace",
        headers=headers,
        files={"file": ("malware.exe", b"MZ\x90\x00bad", "application/octet-stream")},
    )
    assert bad_ext.status_code in {400, 415, 422}
    assert old_path.exists()

    # Failure 2: virus scan rejection leaves existing attachment untouched
    def _reject_infected(_path, *, filename: str):
        from fastapi import HTTPException

        raise HTTPException(status_code=422, detail=f"Infected file {filename}")

    with monkeypatch.context() as mp:
        mp.setattr("caseops_api.services.virus_scan.reject_if_infected", _reject_infected)
        infected = client.post(
            f"/api/contracts/{contract['id']}/attachments/{att_id}/replace",
            headers=headers,
            files={"file": ("infected.txt", b"EICAR test text", "text/plain")},
        )
    assert infected.status_code == 422
    still_old = client.get(
        f"/api/contracts/{contract['id']}/attachments/{att_id}/download",
        headers=headers,
    )
    assert still_old.status_code == 200
    assert still_old.content == b"Wrong version text before replacement."

    # Failure 3: viewer without documents:upload is rejected with 403
    _, viewer_token = _create_user_and_login(
        client,
        token,
        company_slug="b6-replace",
        email="viewer@b6replace.in",
        full_name="Read Only Viewer",
        role="viewer",
    )
    denied = client.post(
        f"/api/contracts/{contract['id']}/attachments/{att_id}/replace",
        headers=auth_headers(viewer_token),
        files={"file": ("corrected.txt", b"Corrected content", "text/plain")},
    )
    assert denied.status_code == 403

    # Happy path: replace with corrected document in place
    new_bytes = b"Corrected amendment text with 45 days written notice."
    replaced = client.post(
        f"/api/contracts/{contract['id']}/attachments/{att_id}/replace",
        headers=headers,
        files={"file": ("corrected.txt", new_bytes, "text/plain")},
    )
    assert replaced.status_code == 200, replaced.text
    body = replaced.json()
    assert body["id"] == att_id
    assert body["original_filename"] == "corrected.txt"
    assert body["size_bytes"] == len(new_bytes)
    assert body["sha256_hex"] != original["sha256_hex"]
    assert body["processing_status"] == "pending"
    assert body["attachment_role"] == "amendment"
    assert body["parent_attachment_id"] == parent_id
    assert body["document_date"] == "2026-06-01"
    assert body["notes"] == "Original wrong file note"
    assert body["latest_job"]["action"] == "reindex"

    # Superseded blob was deleted after commit
    assert not old_path.exists()

    # Workspace still has exact 2 attachments (no duplicate) and new text is indexed
    ws = client.get(f"/api/contracts/{contract['id']}/workspace", headers=headers).json()
    assert len(ws["attachments"]) == 2
    by_id = {a["id"]: a for a in ws["attachments"]}
    assert by_id[att_id]["original_filename"] == "corrected.txt"
    assert by_id[att_id]["processing_status"] == "indexed"
    assert by_id[att_id]["extracted_char_count"] == len(new_bytes)

    # Download serves the new bytes
    dl = client.get(
        f"/api/contracts/{contract['id']}/attachments/{att_id}/download",
        headers=headers,
    )
    assert dl.status_code == 200
    assert dl.content == new_bytes

    # Audit event recorded
    with get_session_factory()() as session:
        audit = session.scalar(
            select(AuditEvent).where(
                AuditEvent.target_id == att_id,
                AuditEvent.action == "contract_attachment.replaced",
            )
        )
        assert audit is not None
        meta = json.loads(audit.metadata_json)
        assert meta["previous_sha256_hex"] == original["sha256_hex"]
        assert meta["new_sha256_hex"] == body["sha256_hex"]


# ---------------------------------------------------------------------------
# BUG-058, BUG-059, BUG-060: Obligations Owner Inheritance, Priority Sort,
# Validation, and Edit PATCH Endpoint
# ---------------------------------------------------------------------------


def test_bug_058_extracted_obligations_inherit_owner_and_sort_by_priority(
    client: TestClient,
    monkeypatch,
) -> None:
    auth = _bootstrap(client, "b6-ob-extract")
    token = str(auth["access_token"])
    headers = auth_headers(token)
    colleague_id, _ = _create_user_and_login(
        client,
        token,
        company_slug="b6-ob-extract",
        email="colleague@b6ob.in",
        full_name="Meera Counsel",
        role="member",
    )
    contract = _create_contract(
        client,
        token,
        code="CTR-B6-OB-1",
        owner_membership_id=colleague_id,
    )
    contract_id = contract["id"]

    factory = get_session_factory()
    with factory() as session:
        session.add(
            ContractAttachment(
                id=str(uuid.uuid4()),
                contract_id=contract_id,
                original_filename="msa.pdf",
                storage_key=f"contracts/{contract_id}/{uuid.uuid4()}.pdf",
                content_type="application/pdf",
                size_bytes=512,
                sha256_hex="1" * 64,
                processing_status=DocumentProcessingStatus.INDEXED,
                extracted_char_count=120,
                extracted_text=(
                    "Deliver quarterly report, pay milestone invoice, "
                    "send renewal notice."
                ),
                processed_at=datetime.now(UTC),
            )
        )
        session.commit()

    class _MockProvider:
        name = "mock"
        model = "mock-obligations"

        def generate(self, messages: list[LLMMessage], **_kw):
            payload = {
                "obligations": [
                    {
                        "title": "Low priority quarterly report",
                        "description": "Deliver quarterly report.",
                        "due_on_iso": "2026-08-01",
                        "priority": "low",
                    },
                    {
                        "title": "High priority milestone payment",
                        "description": "Pay milestone invoice.",
                        "due_on_iso": "2026-09-01",
                        "priority": "high",
                    },
                    {
                        "title": "Medium priority renewal notice",
                        "description": "Send renewal notice.",
                        "due_on_iso": "2026-07-01",
                        "priority": "medium",
                    },
                ]
            }
            return LLMCompletion(
                text=json.dumps(payload),
                provider=self.name,
                model=self.model,
                prompt_tokens=10,
                completion_tokens=20,
                latency_ms=5,
            )

    monkeypatch.setattr(
        "caseops_api.services.contract_intelligence.build_provider",
        lambda *a, **kw: _MockProvider(),
    )

    with factory() as session:
        company = session.get(Company, auth["company"]["id"])
        membership = session.get(CompanyMembership, auth["membership"]["id"])
        assert company is not None and membership is not None
        ctx = SessionContext(user=membership.user, company=company, membership=membership)
        summary = extract_obligations(session, context=ctx, contract_id=contract_id)
        session.commit()

    assert summary.inserted == 3

    ws = client.get(f"/api/contracts/{contract_id}/workspace", headers=headers).json()
    obligations = ws["obligations"]
    # Inherited contract owner (colleague_id / Meera Counsel)
    assert all(o["owner_membership_id"] == colleague_id for o in obligations)
    assert all(o["owner_name"] == "Meera Counsel" for o in obligations)
    # Sorted High -> Medium -> Low
    assert [o["priority"] for o in obligations] == ["high", "medium", "low"]

    # Re-extraction replaces pending rows owned by contract.owner_membership_id,
    # while preserving one reassigned to a different owner.
    reassigned_id = obligations[2]["id"]
    reassign = client.patch(
        f"/api/contracts/{contract_id}/obligations/{reassigned_id}",
        headers=headers,
        json={"owner_membership_id": auth["membership"]["id"]},
    )
    assert reassign.status_code == 200, reassign.text

    with factory() as session:
        company = session.get(Company, auth["company"]["id"])
        membership = session.get(CompanyMembership, auth["membership"]["id"])
        assert company is not None and membership is not None
        ctx = SessionContext(user=membership.user, company=company, membership=membership)
        rerun = extract_obligations(session, context=ctx, contract_id=contract_id)
        session.commit()

    assert rerun.removed == 2
    assert rerun.inserted == 2
    with factory() as session:
        kept = session.get(ContractObligation, reassigned_id)
        assert kept is not None
        assert kept.owner_membership_id == auth["membership"]["id"]


def test_bug_059_060_obligation_validation_and_patch_edit(client: TestClient) -> None:
    auth = _bootstrap(client, "b6-ob-edit")
    token = str(auth["access_token"])
    headers = auth_headers(token)
    contract = _create_contract(client, token, code="CTR-B6-OB-2")
    colleague_id, _ = _create_user_and_login(
        client,
        token,
        company_slug="b6-ob-edit",
        email="lawyer@b6obedit.in",
        full_name="Devika Lawyer",
        role="member",
    )
    _, viewer_token = _create_user_and_login(
        client,
        token,
        company_slug="b6-ob-edit",
        email="viewer@b6obedit.in",
        full_name="Viewer User",
        role="viewer",
    )

    ob_url = f"/api/contracts/{contract['id']}/obligations"

    # BUG-059: Invalid creates rejected
    for bad in (
        {"title": "123456789"},
        {"title": "@@@@@####"},
        {"title": "Valid obligation", "description": "999999"},
        {"title": "Valid obligation", "description": "$$$$####"},
        {"title": "Valid obligation", "status": "bogus"},
        {"title": "Valid obligation", "priority": "urgent"},
    ):
        res = client.post(ob_url, headers=headers, json=bad)
        assert res.status_code == 422, (bad, res.text)

    # Create two valid obligations (sibling must stay untouched when editing the first)
    first = client.post(
        ob_url,
        headers=headers,
        json={
            "title": "Submit 30-day renewal notice",
            "description": "Send written notice via registered post.",
            "due_on": "2026-11-15",
            "status": "pending",
            "priority": "low",
        },
    ).json()
    second = client.post(
        ob_url,
        headers=headers,
        json={"title": "Keep SLA logs", "priority": "medium"},
    ).json()

    # BUG-060: Invalid edits rejected
    for bad_patch in (
        {"title": "123456789"},
        {"title": "@@@@####"},
        {"title": None},
        {"status": None},
        {"priority": None},
        {"description": "123456"},
        {"status": "not_valid"},
    ):
        res = client.patch(f"{ob_url}/{first['id']}", headers=headers, json=bad_patch)
        assert res.status_code == 422, (bad_patch, res.text)

    # Viewer cannot edit obligations
    assert (
        client.patch(
            f"{ob_url}/{first['id']}",
            headers=auth_headers(viewer_token),
            json={"title": "Unauthorized update"},
        ).status_code
        == 403
    )

    # Valid PATCH updates all fields and sets completed_at when status=completed
    edited = client.patch(
        f"{ob_url}/{first['id']}",
        headers=headers,
        json={
            "title": "Updated 60-day renewal notice",
            "description": "Updated instruction with courier confirmation.",
            "owner_membership_id": colleague_id,
            "due_on": "2026-12-01",
            "status": "completed",
            "priority": "high",
        },
    )
    assert edited.status_code == 200, edited.text
    updated = edited.json()
    assert updated["title"] == "Updated 60-day renewal notice"
    assert updated["description"] == "Updated instruction with courier confirmation."
    assert updated["owner_membership_id"] == colleague_id
    assert updated["owner_name"] == "Devika Lawyer"
    assert updated["due_on"] == "2026-12-01"
    assert updated["status"] == "completed"
    assert updated["priority"] == "high"
    assert updated["completed_at"] is not None

    # Moving status away from completed clears completed_at; owner_membership_id=None unassigns
    reopened = client.patch(
        f"{ob_url}/{first['id']}",
        headers=headers,
        json={"status": "in_progress", "owner_membership_id": None},
    )
    assert reopened.status_code == 200, reopened.text
    assert reopened.json()["status"] == "in_progress"
    assert reopened.json()["completed_at"] is None
    assert reopened.json()["owner_membership_id"] is None

    # Sibling obligation untouched & workspace sorted High -> Medium
    ws = client.get(f"/api/contracts/{contract['id']}/workspace", headers=headers).json()
    assert [o["id"] for o in ws["obligations"]] == [first["id"], second["id"]]
    assert ws["obligations"][1]["title"] == "Keep SLA logs"

    # Audit trail recorded
    with get_session_factory()() as session:
        audit = session.scalar(
            select(AuditEvent).where(
                AuditEvent.target_id == first["id"],
                AuditEvent.action == "contract.obligation.updated",
            )
        )
        assert audit is not None


# ---------------------------------------------------------------------------
# BUG-062 & BUG-063: Term Suggestion Validation & Full 6-Field Edit
# ---------------------------------------------------------------------------


def test_bug_062_063_term_suggestion_validation_and_full_six_field_edit(
    client: TestClient,
) -> None:
    auth = _bootstrap(client, "b6-terms")
    token = str(auth["access_token"])
    headers = auth_headers(token)
    contract = _create_contract(client, token, code="CTR-B6-TERM-1")
    other_contract = _create_contract(client, token, code="CTR-B6-TERM-2")

    att1 = client.post(
        f"/api/contracts/{contract['id']}/attachments",
        headers=headers,
        files={"file": ("primary.txt", b"Primary text.", "text/plain")},
    ).json()
    att2 = client.post(
        f"/api/contracts/{contract['id']}/attachments",
        headers=headers,
        files={"file": ("amendment.txt", b"Amendment text.", "text/plain")},
    ).json()
    other_att = client.post(
        f"/api/contracts/{other_contract['id']}/attachments",
        headers=headers,
        files={"file": ("other.txt", b"Other contract text.", "text/plain")},
    ).json()

    url = f"/api/contracts/{contract['id']}/term-suggestions"

    # BUG-062: Reject blank, duration-only, zero/negative duration, reversed dates, bad evidence
    for bad in (
        {},
        {"suggested_duration_months": 12},
        {"suggested_effective_on": "2026-06-01", "suggested_duration_months": 0},
        {"suggested_effective_on": "2026-06-01", "suggested_duration_months": -6},
        {"suggested_effective_on": "2026-06-01", "suggested_duration_months": 1201},
        {
            "suggested_effective_on": "2027-06-01",
            "suggested_expires_on": "2026-06-01",
        },
        {
            "suggested_effective_on": "2027-06-01",
            "suggested_renewal_on": "2026-05-01",
        },
        {
            "suggested_effective_on": "2026-06-01",
            "evidence_json": {"quote": "123456789"},
        },
    ):
        res = client.post(url, headers=headers, json=bad)
        assert res.status_code == 422, (bad, res.text)

    # Cross-contract attachment rejected with 404
    bad_source = client.post(
        url,
        headers=headers,
        json={
            "source_attachment_id": other_att["id"],
            "suggested_effective_on": "2026-06-01",
        },
    )
    assert bad_source.status_code == 404

    # Create valid suggestion with all 6 fields
    created = client.post(
        url,
        headers=headers,
        json={
            "suggested_effective_on": "2026-06-01",
            "suggested_expires_on": "2027-05-31",
            "suggested_renewal_on": "2027-04-01",
            "suggested_duration_months": 12,
            "source_attachment_id": att1["id"],
            "evidence_json": {"quote": "Initial term of 12 months from June 2026."},
        },
    )
    assert created.status_code == 200, created.text
    suggestion = created.json()
    assert suggestion["source_attachment_id"] == att1["id"]
    assert suggestion["source_attachment_name"] == "primary.txt"

    # BUG-062 on Edit: reject invalid merged date range, zero duration, clearing all dates
    edit_url = f"{url}/{suggestion['id']}"
    for bad_edit in (
        {"suggested_expires_on": "2026-05-01"},  # before existing effective_on
        {"suggested_duration_months": 0},
        {
            "suggested_effective_on": None,
            "suggested_expires_on": None,
            "suggested_renewal_on": None,
        },
        {"evidence_json": {"quote": "@@@@####"}},
    ):
        res = client.patch(
            edit_url,
            headers=headers,
            json={"expected_updated_at": suggestion["updated_at"], **bad_edit},
        )
        assert res.status_code == 422, (bad_edit, res.text)

    # Reject cross-contract attachment on Edit
    assert (
        client.patch(
            edit_url,
            headers=headers,
            json={
                "expected_updated_at": suggestion["updated_at"],
                "source_attachment_id": other_att["id"],
            },
        ).status_code
        == 404
    )

    # BUG-063: Edit ALL 6 fields including source_attachment_id and evidence_json
    edited = client.patch(
        edit_url,
        headers=headers,
        json={
            "expected_updated_at": suggestion["updated_at"],
            "suggested_effective_on": "2026-07-01",
            "suggested_expires_on": "2028-06-30",
            "suggested_renewal_on": "2028-05-01",
            "suggested_duration_months": 24,
            "source_attachment_id": att2["id"],
            "evidence_json": {"quote": "Extended by Amendment 1 for 24 months."},
        },
    )
    assert edited.status_code == 200, edited.text
    updated = edited.json()
    assert updated["suggested_effective_on"] == "2026-07-01"
    assert updated["suggested_expires_on"] == "2028-06-30"
    assert updated["suggested_renewal_on"] == "2028-05-01"
    assert updated["suggested_duration_months"] == 24
    assert updated["source_attachment_id"] == att2["id"]
    assert updated["source_attachment_name"] == "amendment.txt"
    assert updated["evidence_json"] == {
        "quote": "Extended by Amendment 1 for 24 months."
    }

    # Verify persistence across workspace reload
    ws = client.get(f"/api/contracts/{contract['id']}/workspace", headers=headers).json()
    assert ws["term_suggestions"][0]["source_attachment_id"] == att2["id"]
    assert ws["term_suggestions"][0]["source_attachment_name"] == "amendment.txt"
    assert (
        ws["term_suggestions"][0]["evidence_json"]["quote"]
        == "Extended by Amendment 1 for 24 months."
    )
    _ = BytesIO  # keep import clean if extended later
