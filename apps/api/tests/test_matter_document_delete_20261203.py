"""Delete a matter document with a role-controlled documents:delete permission.

Aishwarya 2026-12-03 (tenant nova-legal), workbook "Caseops Bugs (5)" row 6:
there was no Delete option and no delete permission. US-075, FT-132..FT-136,
SEC-035. Every test here fails on origin/main ce718f420: the capability, the
deletion-preview route and the DELETE route do not exist there.
"""

from __future__ import annotations

import json
from datetime import UTC, date, datetime, timedelta
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select, update

from caseops_api.db.document_rendition_models import MatterAttachmentRendition
from caseops_api.db.models import (
    AffidavitIntelligenceRun,
    AuditEvent,
    Communication,
    CompanyMembership,
    CustomRole,
    DocumentProcessingJob,
    DraftingDataExtractionField,
    DriveFileCandidate,
    Matter,
    MatterActivity,
    MatterAttachment,
    MatterAttachmentAnnotation,
    MatterComplianceExtractionRun,
    MatterComplianceItem,
    MatterCourtOrder,
    MatterHearing,
    MockHearingQuestion,
    MockHearingSession,
    OutsideCounselFileReviewStatus,
    OutsideCounselFileStage,
    OutsideCounselTask,
    OutsideCounselTaskFile,
    OutsideCounselTaskReferenceDoc,
    PortalUser,
)
from caseops_api.db.session import get_session_factory
from caseops_api.services.capabilities import (
    custom_role_capabilities_allowed,
    resolve_membership_capabilities,
    static_capabilities_for_role,
)
from caseops_api.services.document_jobs import run_document_processing_job
from tests.test_auth_company import auth_headers, bootstrap_company
from tests.test_ethical_walls import _create_matter, _invite_member

TEXT = "text/plain"


def _upload(
    client: TestClient,
    headers: dict[str, str],
    matter_id: str,
    name: str,
    body: str | None = None,
    **form: str,
) -> str:
    if body is None:
        body = f"Wrongly uploaded vakalatnama text for {name}. " * 20
    response = client.post(
        f"/api/matters/{matter_id}/attachments",
        headers=headers,
        files={"file": (name, body.encode("utf-8"), TEXT)},
        data=form,
    )
    assert response.status_code == 200, response.text
    return str(response.json()["id"])


def _preview(client: TestClient, headers: dict[str, str], matter_id: str, attachment_id: str):
    return client.get(
        f"/api/matters/{matter_id}/attachments/{attachment_id}/deletion-preview",
        headers=headers,
    )


def _delete(
    client: TestClient,
    headers: dict[str, str],
    matter_id: str,
    attachment_id: str,
    *,
    reason: str = "Uploaded to the wrong matter",
    fingerprint: str | None = None,
):
    if fingerprint is None:
        preview = _preview(client, headers, matter_id, attachment_id)
        fingerprint = preview.json().get("dependency_fingerprint", "0" * 64)
    return client.request(
        "DELETE",
        f"/api/matters/{matter_id}/attachments/{attachment_id}",
        headers=headers,
        json={"reason": reason, "expected_dependency_fingerprint": fingerprint},
    )


def _listed_ids(client: TestClient, headers: dict[str, str], matter_id: str) -> set[str]:
    response = client.get(f"/api/matters/{matter_id}/workspace", headers=headers)
    assert response.status_code == 200, response.text
    return {row["id"] for row in response.json()["attachments"]}


@pytest.fixture
def tenant(client: TestClient) -> dict:
    boot = bootstrap_company(client)
    owner = auth_headers(str(boot["access_token"]))
    matter_id = _create_matter(client, str(boot["access_token"]), "DEL-1")
    return {"boot": boot, "owner": owner, "matter_id": matter_id}


# --------------------------------------------------------------- capability


def test_documents_delete_is_owner_and_admin_only_and_listed_under_documents(
    client: TestClient, tenant: dict
) -> None:
    assert "documents:delete" in static_capabilities_for_role("owner")
    assert "documents:delete" in static_capabilities_for_role("admin")
    for role in ("partner", "member", "paralegal", "viewer"):
        assert "documents:delete" not in static_capabilities_for_role(role), role
    # Delegable: an admin can put it in a custom role for an employee.
    assert "documents:delete" in custom_role_capabilities_allowed()

    response = client.get("/api/companies/current/capabilities", headers=tenant["owner"])
    assert response.status_code == 200, response.text
    rows = {row["capability"]: row for row in response.json()["capabilities"]}
    delete = rows["documents:delete"]
    assert delete["group"] == "Documents"
    assert delete["label"] == "Delete documents"
    assert delete["custom_role_delegable"] is True
    assert delete["owner_only"] is False
    assert "retained" in delete["description"] and "never destroyed" in delete["description"]
    documents = sorted(row["capability"] for row in rows.values() if row["group"] == "Documents")
    assert documents == ["documents:delete", "documents:manage", "documents:upload"]


@pytest.mark.parametrize(
    ("role", "allowed"),
    [
        ("admin", True),
        ("partner", False),
        ("member", False),
        ("paralegal", False),
        ("viewer", False),
    ],
)
def test_fixed_role_authorization_matrix(
    client: TestClient, tenant: dict, role: str, allowed: bool
) -> None:
    matter_id = tenant["matter_id"]
    document_id = _upload(client, tenant["owner"], matter_id, f"{role}-target.txt")
    _, token = _invite_member(
        client, str(tenant["boot"]["access_token"]), f"{role}@asterlegal.in", role
    )
    headers = auth_headers(token)
    me = client.get("/api/auth/me", headers=headers)
    if me.status_code == 200 and "capabilities" in me.json():
        assert ("documents:delete" in me.json()["capabilities"]) is allowed

    preview = _preview(client, headers, matter_id, document_id)
    owner_preview = _preview(client, tenant["owner"], matter_id, document_id).json()
    deleted = _delete(
        client, headers, matter_id, document_id,
        fingerprint=owner_preview["dependency_fingerprint"],
    )
    if allowed:
        assert preview.status_code == 200, preview.text
        assert deleted.status_code == 200, deleted.text
        assert document_id not in _listed_ids(client, tenant["owner"], matter_id)
    else:
        assert preview.status_code == 403, preview.text
        assert deleted.status_code == 403, deleted.text
        assert "documents:delete" in deleted.text
        assert document_id in _listed_ids(client, tenant["owner"], matter_id)


def test_owner_may_delete(client: TestClient, tenant: dict) -> None:
    document_id = _upload(client, tenant["owner"], tenant["matter_id"], "owner-target.txt")
    response = _delete(client, tenant["owner"], tenant["matter_id"], document_id)
    assert response.status_code == 200, response.text
    assert response.json()["already_deleted"] is False


def _member_with_custom_role(
    client: TestClient, owner: dict[str, str], email: str, permissions: list[str]
) -> tuple[str, dict[str, str]]:
    role = client.post(
        "/api/companies/current/roles",
        headers=owner,
        json={"name": f"Role {email.split('@')[0]}", "permissions": permissions},
    )
    assert role.status_code == 200, role.text
    created = client.post(
        "/api/companies/current/users",
        headers=owner,
        json={"full_name": "Clerk", "email": email, "role": "member", "password": "ClerkPass123!"},
    )
    assert created.status_code == 200, created.text
    membership_id = created.json()["membership_id"]
    assigned = client.post(
        f"/api/companies/current/employees/{membership_id}/role",
        headers=owner,
        json={"custom_role_id": role.json()["id"]},
    )
    assert assigned.status_code == 200, assigned.text
    login = client.post(
        "/api/auth/login",
        json={"company_slug": "aster-legal", "email": email, "password": "ClerkPass123!"},
    )
    assert login.status_code == 200, login.text
    return role.json()["id"], auth_headers(str(login.json()["access_token"]))


def test_custom_role_deletes_only_when_it_explicitly_includes_documents_delete(
    client: TestClient, tenant: dict
) -> None:
    matter_id = tenant["matter_id"]
    first = _upload(client, tenant["owner"], matter_id, "custom-first.txt")
    second = _upload(client, tenant["owner"], matter_id, "custom-second.txt")
    # Every other delegable document capability, but not delete.
    _, without = _member_with_custom_role(
        client, tenant["owner"], "without@asterlegal.in",
        ["documents:upload", "documents:manage", "matters:edit"],
    )
    assert _delete(client, without, matter_id, first, fingerprint="0" * 64).status_code == 403
    assert _preview(client, without, matter_id, first).status_code == 403
    assert first in _listed_ids(client, tenant["owner"], matter_id)

    _, with_delete = _member_with_custom_role(
        client, tenant["owner"], "with@asterlegal.in", ["documents:delete"]
    )
    response = _delete(client, with_delete, matter_id, second)
    assert response.status_code == 200, response.text
    assert second not in _listed_ids(client, tenant["owner"], matter_id)
    assert first in _listed_ids(client, tenant["owner"], matter_id)


def test_existing_custom_roles_do_not_gain_documents_delete(
    client: TestClient, tenant: dict
) -> None:
    # A role saved before documents:delete existed holds every other
    # delegable capability; adding the capability must not widen it.
    legacy = sorted(custom_role_capabilities_allowed() - {"documents:delete"})
    role_id, _ = _member_with_custom_role(
        client, tenant["owner"], "legacy@asterlegal.in", legacy
    )
    with get_session_factory()() as session:
        role = session.get(CustomRole, role_id)
        assert role is not None and "documents:delete" not in role.permissions_json
        membership = session.scalar(
            select(CompanyMembership).where(CompanyMembership.custom_role_id == role_id)
        )
        assert membership is not None
        assert "documents:delete" not in resolve_membership_capabilities(session, membership)


# ------------------------------------------------------------ tenancy / walls


def test_other_tenant_and_walled_admin_cannot_preview_or_delete(
    client: TestClient, tenant: dict
) -> None:
    matter_id = tenant["matter_id"]
    document_id = _upload(client, tenant["owner"], matter_id, "walled.txt")
    fingerprint = _preview(client, tenant["owner"], matter_id, document_id).json()[
        "dependency_fingerprint"
    ]

    other = client.post(
        "/api/bootstrap/company",
        json={
            "company_name": "Other Chambers",
            "company_slug": "other-chambers",
            "company_type": "law_firm",
            "owner_full_name": "Other Owner",
            "owner_email": "owner@otherchambers.in",
            "owner_password": "FoundersPass123!",
        },
    )
    assert other.status_code == 200, other.text
    other_owner = auth_headers(str(other.json()["access_token"]))
    assert _preview(client, other_owner, matter_id, document_id).status_code == 404
    assert _delete(
        client, other_owner, matter_id, document_id, fingerprint=fingerprint
    ).status_code == 404

    admin_id, admin_token = _invite_member(
        client, str(tenant["boot"]["access_token"]), "walled-admin@asterlegal.in", "admin"
    )
    wall = client.post(
        f"/api/matters/{matter_id}/access/walls",
        headers=tenant["owner"],
        json={"excluded_membership_id": admin_id, "reason": "Acted for the counterparty."},
    )
    assert wall.status_code == 200, wall.text
    walled = auth_headers(admin_token)
    assert _preview(client, walled, matter_id, document_id).status_code in {403, 404}
    assert _delete(
        client, walled, matter_id, document_id, fingerprint=fingerprint
    ).status_code in {403, 404}
    assert document_id in _listed_ids(client, tenant["owner"], matter_id)


# ------------------------------------------------------------------ the flow


def test_delete_needs_a_reason_and_the_current_dependency_fingerprint(
    client: TestClient, tenant: dict
) -> None:
    matter_id = tenant["matter_id"]
    document_id = _upload(client, tenant["owner"], matter_id, "reason.txt")
    preview = _preview(client, tenant["owner"], matter_id, document_id).json()
    url = f"/api/matters/{matter_id}/attachments/{document_id}"
    for body in (
        {"expected_dependency_fingerprint": preview["dependency_fingerprint"]},
        {"reason": "  ", "expected_dependency_fingerprint": preview["dependency_fingerprint"]},
        {"reason": "Wrong file"},
    ):
        assert client.request("DELETE", url, headers=tenant["owner"], json=body).status_code == 422
    stale = _delete(client, tenant["owner"], matter_id, document_id, fingerprint="f" * 64)
    assert stale.status_code == 409, stale.text
    assert stale.json()["code"] == "matter_document_dependencies_changed"
    assert stale.json()["dependency_fingerprint"] == preview["dependency_fingerprint"]
    assert document_id in _listed_ids(client, tenant["owner"], matter_id)


def test_delete_hides_the_document_retains_it_is_audited_and_idempotent(
    client: TestClient, tenant: dict
) -> None:
    matter_id = tenant["matter_id"]
    kept = _upload(client, tenant["owner"], matter_id, "kept.txt")
    document_id = _upload(client, tenant["owner"], matter_id, "wrong-upload.txt")
    preview = _preview(client, tenant["owner"], matter_id, document_id)
    assert preview.status_code == 200, preview.text
    body = preview.json()
    assert body["deletable"] is True and body["blocking"] == []
    assert body["filename"] == "wrong-upload.txt"
    # Nothing else uses a plain upload: no linked records to list.
    assert body["informational"] == []
    assert "Nothing is destroyed" in body["retention_note"]

    response = _delete(
        client, tenant["owner"], matter_id, document_id,
        reason="  Uploaded   to the wrong matter ",
        fingerprint=body["dependency_fingerprint"],
    )
    assert response.status_code == 200, response.text
    result = response.json()
    assert result["reason"] == "Uploaded to the wrong matter"
    assert result["already_deleted"] is False

    assert _listed_ids(client, tenant["owner"], matter_id) == {kept}
    base = f"/api/matters/{matter_id}/attachments/{document_id}"
    assert client.get(f"{base}/download", headers=tenant["owner"]).status_code == 404
    assert client.get(f"{base}/renditions", headers=tenant["owner"]).status_code == 404
    patched = client.patch(
        f"{base}/metadata", headers=tenant["owner"], json={"document_type": "evidence"}
    )
    assert patched.status_code == 404

    again = _delete(client, tenant["owner"], matter_id, document_id, fingerprint="0" * 64)
    assert again.status_code == 200, again.text
    assert again.json()["already_deleted"] is True
    assert again.json()["reason"] == "Uploaded to the wrong matter"
    assert _preview(client, tenant["owner"], matter_id, document_id).json()["already_deleted"]

    with get_session_factory()() as session:
        row = session.scalar(
            select(MatterAttachment)
            .where(MatterAttachment.id == document_id)
            .execution_options(include_removed_matter_documents=True)
        )
        assert row is not None and row.removed_at is not None
        assert row.removed_by_membership_id == tenant["boot"]["membership"]["id"]
        assert row.storage_key  # the stored file is retained
        audits = session.scalars(
            select(AuditEvent).where(
                AuditEvent.action == "matter_attachment.deleted",
                AuditEvent.target_id == document_id,
            )
        ).all()
        assert len(audits) == 1
        metadata = json.loads(audits[0].metadata_json or "{}")
        assert metadata["reason"] == "Uploaded to the wrong matter"
        assert metadata["retained"] is True
        assert metadata["filename"] == "wrong-upload.txt"
        activity = session.scalars(
            select(MatterActivity).where(
                MatterActivity.matter_id == matter_id,
                MatterActivity.event_type == "attachment_deleted",
            )
        ).all()
        assert [row.title for row in activity] == ["Document deleted"]


def test_metadata_and_notice_writers_cannot_delete_or_hide_a_document(
    client: TestClient, tenant: dict
) -> None:
    # No alternative path: generic writers ignore or reject removal fields.
    matter_id = tenant["matter_id"]
    document_id = _upload(client, tenant["owner"], matter_id, "alt-path.txt")
    base = f"/api/matters/{matter_id}/attachments/{document_id}"
    patched = client.patch(
        f"{base}/metadata",
        headers=tenant["owner"],
        json={"removed_at": datetime.now(UTC).isoformat(), "removal_reason": "sneaky"},
    )
    assert patched.status_code in {200, 422}
    assert document_id in _listed_ids(client, tenant["owner"], matter_id)
    with get_session_factory()() as session:
        assert session.get(MatterAttachment, document_id).removed_at is None


# ------------------------------------------------------------ dependencies


def test_blocking_dependencies_refuse_deletion_with_the_current_list(
    client: TestClient, tenant: dict
) -> None:
    matter_id = tenant["matter_id"]
    today = date.today().isoformat()
    due = (date.today() + timedelta(days=20)).isoformat()
    # A received notice awaiting a reply owns an open reply deadline.
    awaiting = _upload(
        client, tenant["owner"], matter_id, "show-cause-notice.txt",
        "Show cause notice under section 138. " * 20,
        document_type="notice", notice_type="Show cause notice",
        notice_direction="received", notice_received_on=today,
        notice_subject="Show cause notice", notice_reply_required="true",
        notice_reply_due_on=due,
    )
    preview = _preview(client, tenant["owner"], matter_id, awaiting).json()
    assert preview["deletable"] is False
    assert [row["kind"] for row in preview["blocking"]] == ["notice_reply_deadline"]
    assert "Mark the reply as sent" in preview["blocking"][0]["detail"]
    assert any(row["kind"] == "notice_register" for row in preview["informational"])
    refused = _delete(
        client, tenant["owner"], matter_id, awaiting,
        fingerprint=preview["dependency_fingerprint"],
    )
    assert refused.status_code == 409, refused.text
    body = refused.json()
    assert body["code"] == "matter_document_deletion_blocked"
    assert [row["kind"] for row in body["blocking"]] == ["notice_reply_deadline"]
    assert awaiting in _listed_ids(client, tenant["owner"], matter_id)

    # A notice with a reply filed under it cannot go before the reply.
    answered = _upload(
        client, tenant["owner"], matter_id, "legal-notice.txt",
        "Legal notice demanding recovery of dues. " * 20,
        document_type="notice", notice_type="Legal notice",
        notice_direction="received", notice_received_on=today,
        notice_subject="Recovery notice",
    )
    reply_id = _upload(
        client, tenant["owner"], matter_id, "reply-letter.txt",
        "Reply denying the alleged dues in full. " * 20,
        document_type="notice", notice_type="Reply", notice_direction="sent",
        notice_sent_on=today, notice_document_role="reply",
        notice_parent_attachment_id=answered,
    )
    preview = _preview(client, tenant["owner"], matter_id, answered).json()
    assert [row["kind"] for row in preview["blocking"]] == ["notice_reply"]
    assert preview["blocking"][0]["record_id"] == reply_id
    assert "reply-letter.txt" in preview["blocking"][0]["label"]
    assert _delete(
        client, tenant["owner"], matter_id, answered,
        fingerprint=preview["dependency_fingerprint"],
    ).status_code == 409

    # The reply itself can go; it reports the chain it leaves.
    reply_preview = _preview(client, tenant["owner"], matter_id, reply_id).json()
    assert reply_preview["deletable"] is True
    assert any(row["kind"] == "notice_chain" for row in reply_preview["informational"])
    assert _delete(client, tenant["owner"], matter_id, reply_id).status_code == 200
    after = _preview(client, tenant["owner"], matter_id, answered).json()
    assert after["blocking"] == [] and after["deletable"] is True
    assert _delete(client, tenant["owner"], matter_id, answered).status_code == 200


def test_a_closed_matter_refuses_deletion(client: TestClient, tenant: dict) -> None:
    matter_id = tenant["matter_id"]
    document_id = _upload(client, tenant["owner"], matter_id, "closed.txt")
    with get_session_factory()() as session:
        session.execute(
            update(Matter)
            .where(Matter.id == matter_id)
            .values(status="closed", is_active=False)
        )
        session.commit()
    preview = _preview(client, tenant["owner"], matter_id, document_id).json()
    assert [row["kind"] for row in preview["blocking"]] == ["matter_closed"]
    refused = _delete(
        client, tenant["owner"], matter_id, document_id,
        fingerprint=preview["dependency_fingerprint"],
    )
    assert refused.status_code == 409


def _seed_every_dependent(session, *, boot: dict, matter_id: str, document_id: str) -> dict:
    company_id = str(boot["company"]["id"])
    membership_id = str(boot["membership"]["id"])
    now = datetime.now(UTC)
    hearing = MatterHearing(
        matter_id=matter_id, hearing_on=date.today() + timedelta(days=5),
        forum_name="Delhi High Court", purpose="Arguments",
    )
    order_cited = MatterCourtOrder(
        matter_id=matter_id, order_date=date.today(), title="Order on interim relief",
        summary="Interim relief granted.", source="manual", order_attachment_id=document_id,
    )
    order_linked = MatterCourtOrder(
        matter_id=matter_id, order_date=date.today() - timedelta(days=3),
        title="Order directing filing", summary="Directions.", source="manual",
    )
    session.add_all([hearing, order_cited, order_linked])
    session.flush()
    session.execute(
        update(MatterAttachment)
        .where(MatterAttachment.id == document_id)
        .values(hearing_id=hearing.id, linked_court_order_id=order_linked.id)
    )
    run = MatterComplianceExtractionRun(
        company_id=company_id, matter_id=matter_id, attachment_id=document_id,
        source_type="attachment", trigger="manual_retry", parser_version="test-1",
    )
    session.add(run)
    session.flush()
    session.add(
        MatterComplianceItem(
            company_id=company_id, matter_id=matter_id, extraction_run_id=run.id,
            attachment_id=document_id, description="File reply within two weeks",
            source_snippet="file a reply within two weeks", dedupe_key=uuid4().hex,
        )
    )
    mock = MockHearingSession(company_id=company_id, matter_id=matter_id, disclaimer="Practice.")
    session.add(mock)
    session.flush()
    session.add(
        MockHearingQuestion(
            company_id=company_id, matter_id=matter_id, session_id=mock.id,
            source_attachment_id=document_id, turn_index=0, category="consistency",
            question_text="Why does paragraph 4 differ?", reason="Inconsistency",
            source_quote="paragraph 4",
        )
    )
    session.add(
        DraftingDataExtractionField(
            company_id=company_id, matter_id=matter_id, source_attachment_id=document_id,
            field_key="petitioner_name", label="Petitioner", proposed_value="Aster Ltd",
            value_hash=uuid4().hex,
        )
    )
    session.add(
        DriveFileCandidate(
            company_id=company_id, provider_file_id=f"drive-{uuid4().hex}",
            name="wrong-upload.txt", imported_attachment_id=document_id,
        )
    )
    session.add(
        Communication(
            company_id=company_id, matter_id=matter_id, channel="email",
            body="Please find attached.", subject="Documents from client",
            metadata_json={"attachment_ids": [document_id], "source": "inbound_email"},
        )
    )
    session.add(
        MatterAttachmentRendition(
            company_id=company_id, matter_id=matter_id, attachment_id=document_id,
            kind="ocr", version=1, source_language="hi", source_sha256="0" * 64,
            status="ocr_processing",
        )
    )
    session.add(
        AffidavitIntelligenceRun(
            company_id=company_id, matter_id=matter_id, attachment_id=document_id,
            parser_version="test-1", source_hash="0" * 64, disclaimer="Review.",
        )
    )
    session.add(
        MatterAttachmentAnnotation(
            company_id=company_id, matter_id=matter_id, matter_attachment_id=document_id,
            created_by_membership_id=membership_id, kind="note", page=1, body="Check this",
        )
    )
    portal_user = PortalUser(
        company_id=company_id, email=f"oc-{uuid4().hex[:6]}@counsel.in",
        full_name="Outside Counsel", role="outside_counsel",
    )
    session.add(portal_user)
    session.flush()
    session.execute(
        update(MatterAttachment)
        .where(MatterAttachment.id == document_id)
        .values(submitted_by_portal_user_id=portal_user.id)
    )
    session.add(
        DocumentProcessingJob(
            company_id=company_id, requested_by_membership_id=membership_id,
            target_type="matter_attachment", attachment_id=document_id, action="reindex",
            status="queued", queued_at=now,
        )
    )
    session.commit()
    return {
        "hearing_id": hearing.id,
        "order_cited": order_cited.id,
        "order_linked": order_linked.id,
    }


def test_preview_lists_every_dependent_and_delete_changes_none_of_them(
    client: TestClient, tenant: dict
) -> None:
    matter_id = tenant["matter_id"]
    document_id = _upload(client, tenant["owner"], matter_id, "wrong-upload.txt")
    with get_session_factory()() as session:
        seeded = _seed_every_dependent(
            session, boot=tenant["boot"], matter_id=matter_id, document_id=document_id
        )
    preview = _preview(client, tenant["owner"], matter_id, document_id)
    assert preview.status_code == 200, preview.text
    body = preview.json()
    assert body["blocking"] == [] and body["deletable"] is True
    kinds = {row["kind"] for row in body["informational"]}
    assert kinds >= {
        "ocr_translation", "annotation", "affidavit_analysis", "processing",
        "hearing_evidence", "linked_court_order", "court_order_source", "compliance_item",
        "compliance_run", "mock_hearing_question", "drafting_field", "imported_email",
        "drive_import", "portal_submission",
    }, kinds
    for row in body["informational"]:
        assert row["label"] and row["detail"], row
    ocr = next(row for row in body["informational"] if row["kind"] == "ocr_translation")
    assert "stopped" in ocr["detail"]

    response = _delete(
        client, tenant["owner"], matter_id, document_id,
        fingerprint=body["dependency_fingerprint"],
    )
    assert response.status_code == 200, response.text
    with get_session_factory()() as session:
        # Citing records are untouched and still point at the document.
        order = session.get(MatterCourtOrder, seeded["order_cited"])
        assert order is not None and order.order_attachment_id == document_id
        item = session.scalar(select(MatterComplianceItem))
        assert item is not None and item.attachment_id == document_id
        assert session.scalar(select(MockHearingQuestion)).source_attachment_id == document_id
        assert session.scalar(select(DraftingDataExtractionField)).source_attachment_id == (
            document_id
        )
        assert session.get(MatterHearing, seeded["hearing_id"]) is not None
        # Queued processing stays with the document execution protocol (a
        # PostgreSQL trigger rejects status writes outside a claimed attempt):
        # the worker claims it, finds the document hidden and fails it.
        job = session.scalar(
            select(DocumentProcessingJob).where(
                DocumentProcessingJob.attachment_id == document_id,
                DocumentProcessingJob.action == "reindex",
            )
        )
        assert job.status == "queued"
        job_id = job.id
    assert run_document_processing_job(job_id) is True
    with get_session_factory()() as session:
        job = session.get(DocumentProcessingJob, job_id)
        assert job.status == "failed"
        assert job.error_message == "The document was deleted before processing started."
        # In-flight OCR was stopped.
        rendition = session.scalar(
            select(MatterAttachmentRendition).execution_options(
                include_removed_matter_documents=True
            )
        )
        assert rendition.status == "failed" and rendition.error_code == "document_deleted"


def test_records_citing_a_deleted_document_say_the_source_was_removed(
    client: TestClient, tenant: dict
) -> None:
    matter_id = tenant["matter_id"]
    document_id = _upload(client, tenant["owner"], matter_id, "cited.txt")
    with get_session_factory()() as session:
        _seed_every_dependent(
            session, boot=tenant["boot"], matter_id=matter_id, document_id=document_id
        )
    workspace = client.get(f"/api/matters/{matter_id}/workspace", headers=tenant["owner"]).json()
    cited = next(o for o in workspace["court_orders"] if o["order_attachment_id"])
    assert cited["order_attachment_removed"] is False

    assert _delete(client, tenant["owner"], matter_id, document_id).status_code == 200

    workspace = client.get(f"/api/matters/{matter_id}/workspace", headers=tenant["owner"]).json()
    cited = next(o for o in workspace["court_orders"] if o["order_attachment_id"])
    assert cited["order_attachment_id"] == document_id
    assert cited["order_attachment_removed"] is True
    compliance = client.get(f"/api/matters/{matter_id}/compliance", headers=tenant["owner"])
    assert compliance.status_code == 200, compliance.text
    payload = compliance.json()
    cited_runs = [run for run in payload["runs"] if run["attachment_id"] == document_id]
    cited_items = [item for item in payload["items"] if item["attachment_id"] == document_id]
    assert cited_runs and all(run["attachment_removed"] for run in cited_runs)
    assert cited_items and all(item["attachment_removed"] for item in cited_items)
    drafting = client.get(f"/api/matters/{matter_id}/drafting-data", headers=tenant["owner"])
    assert drafting.status_code == 200, drafting.text
    fields = drafting.json()["fields"]
    assert fields and all(field["source_attachment_removed"] for field in fields)


def test_compliance_extraction_running_across_a_deletion_writes_nothing(
    client: TestClient, tenant: dict, monkeypatch: pytest.MonkeyPatch
) -> None:
    # Forced interleaving: a worker loads the document, the deletion commits
    # while the worker waits for the participant lock, then the worker
    # rechecks its source. It must refuse instead of recording a run (and, with
    # text, items, tasks and deadlines) against the deleted document.
    from caseops_api.services import compliance_extraction
    from caseops_api.services.compliance_participants import ComplianceParticipantFenceError

    matter_id = tenant["matter_id"]
    with get_session_factory()() as session:
        pending = MatterAttachment(
            matter_id=matter_id,
            uploaded_by_membership_id=str(tenant["boot"]["membership"]["id"]),
            original_filename="order-awaiting-text.pdf",
            storage_key=f"qa/{uuid4().hex}",
            content_type="application/pdf",
            size_bytes=10,
            sha256_hex=uuid4().hex + uuid4().hex,
            processing_status="pending",
            document_type="order_judgment",
        )
        session.add(pending)
        session.commit()
        document_id = pending.id

    original_lock = compliance_extraction.lock_compliance_participants

    def delete_then_lock(*args, **kwargs):
        response = _delete(client, tenant["owner"], matter_id, document_id)
        assert response.status_code == 200, response.text
        return original_lock(*args, **kwargs)

    monkeypatch.setattr(compliance_extraction, "lock_compliance_participants", delete_then_lock)
    with get_session_factory()() as session:
        matter = session.get(Matter, matter_id)
        attachment = session.get(MatterAttachment, document_id)
        assert matter is not None and attachment is not None
        with pytest.raises(ComplianceParticipantFenceError) as refused:
            compliance_extraction.run_compliance_extraction_for_attachment(
                session, matter=matter, attachment=attachment
            )
        session.rollback()
    assert refused.value.status_code == 409
    with get_session_factory()() as session:
        runs = session.scalars(
            select(MatterComplianceExtractionRun).where(
                MatterComplianceExtractionRun.attachment_id == document_id
            )
        ).all()
        assert runs == []


def test_preview_shows_an_email_subject_only_to_readers_of_communications(
    client: TestClient, tenant: dict
) -> None:
    """Independent review 2026-12-03: the deletion preview named the email a
    document came from to anyone allowed to delete documents, including a custom
    role that may not read the matter's communications."""
    matter_id = tenant["matter_id"]
    document_id = _upload(client, tenant["owner"], matter_id, "from-client-email.txt")
    with get_session_factory()() as session:
        company_id = str(tenant["boot"]["company"]["id"])
        session.add(
            Communication(
                company_id=company_id, matter_id=matter_id, channel="email",
                body="Please find attached.", subject="Settlement figures from client",
                metadata_json={"attachment_ids": [document_id], "source": "inbound_email"},
            )
        )
        session.commit()

    def email_label(headers: dict[str, str]) -> str:
        preview = _preview(client, headers, matter_id, document_id)
        assert preview.status_code == 200, preview.text
        rows = [row for row in preview.json()["informational"] if row["kind"] == "imported_email"]
        assert len(rows) == 1, preview.json()
        return rows[0]["label"]

    _, deleter_only = _member_with_custom_role(
        client, tenant["owner"], "deleter@asterlegal.in", ["documents:delete"]
    )
    _, deleter_reader = _member_with_custom_role(
        client, tenant["owner"], "reader@asterlegal.in", ["documents:delete", "communications:view"]
    )
    assert "Settlement figures" not in email_label(deleter_only)
    assert email_label(deleter_only) == "Attachment of an imported email"
    assert "Settlement figures from client" in email_label(deleter_reader)
    assert "Settlement figures from client" in email_label(tenant["owner"])


def test_uday10_outside_counsel_dependencies_display_dates_and_file_masking(
    client: TestClient, tenant: dict
) -> None:
    """UDAY-10: deletion preview surfaces Outside Counsel reference/submission links,
    formats dependency dates as DD-MM-YYYY, and hides removed matter_attachment_id
    on serialized Outside Counsel task files."""
    from caseops_api.services.outside_counsel_tasks import serialize_oc_tasks

    matter_id = tenant["matter_id"]
    company_id = str(tenant["boot"]["company"]["id"])
    ref_doc_id = _upload(client, tenant["owner"], matter_id, "oc-ref-brief.txt")
    sub_doc_id = _upload(client, tenant["owner"], matter_id, "oc-submitted-draft.txt")

    with get_session_factory()() as session:
        portal_user = PortalUser(
            company_id=company_id,
            email=f"oc-{uuid4().hex[:6]}@counsel.example",
            full_name="External Counsel",
            role="outside_counsel",
            is_active=True,
        )
        session.add(portal_user)
        session.flush()
        oc_task = OutsideCounselTask(
            company_id=company_id,
            matter_id=matter_id,
            portal_user_id=portal_user.id,
            title="Draft written submissions",
            assigned_on=date(2026, 12, 10),
            due_on=date(2026, 12, 20),
        )
        session.add(oc_task)
        session.flush()
        session.add(
            OutsideCounselTaskReferenceDoc(
                company_id=company_id,
                task_id=oc_task.id,
                matter_attachment_id=ref_doc_id,
            )
        )
        oc_file = OutsideCounselTaskFile(
            company_id=company_id,
            task_id=oc_task.id,
            portal_user_id=portal_user.id,
            submission_version=1,
            original_filename="oc-submitted-draft.txt",
            content_type="text/plain",
            size_bytes=128,
            sha256_hex="a" * 64,
            storage_key=f"oc/{uuid4().hex}",
            stage_status=OutsideCounselFileStage.SUBMITTED,
            review_status=OutsideCounselFileReviewStatus.APPROVED,
            matter_attachment_id=sub_doc_id,
        )
        session.add(oc_file)

        # Also seed a hearing & court order citing ref_doc_id to verify DD-MM-YYYY date formatting
        hearing = MatterHearing(
            company_id=company_id,
            matter_id=matter_id,
            hearing_on=date(2026, 12, 18),
            forum_name="Delhi High Court",
            purpose="Final arguments",
        )
        session.add(hearing)
        session.flush()
        order = MatterCourtOrder(
            matter_id=matter_id,
            order_date=date(2026, 12, 15),
            title="Interim direction order",
            summary="Directions issued",
            source="manual",
            order_attachment_id=ref_doc_id,
        )
        session.add(order)
        session.flush()
        ref_att = session.get(MatterAttachment, ref_doc_id)
        assert ref_att is not None
        ref_att.hearing_id = hearing.id
        ref_att.linked_court_order_id = order.id
        session.add(ref_att)
        session.commit()
        oc_task_id = oc_task.id

    ref_preview = _preview(client, tenant["owner"], matter_id, ref_doc_id)
    assert ref_preview.status_code == 200, ref_preview.text
    ref_info = {row["kind"]: row for row in ref_preview.json()["informational"]}
    assert "outside_counsel_reference" in ref_info
    assert ref_info["outside_counsel_reference"]["blocking"] is False
    assert "18-12-2026" in ref_info["hearing_evidence"]["label"]
    assert "2026-12-18" not in ref_info["hearing_evidence"]["label"]
    assert "15-12-2026" in ref_info["linked_court_order"]["label"]
    assert "15-12-2026" in ref_info["court_order_source"]["label"]

    sub_preview = _preview(client, tenant["owner"], matter_id, sub_doc_id)
    assert sub_preview.status_code == 200, sub_preview.text
    sub_info = {row["kind"]: row for row in sub_preview.json()["informational"]}
    assert "outside_counsel_submission" in sub_info
    assert sub_info["outside_counsel_submission"]["blocking"] is False

    # Before deletion, serialized task file exposes matter_attachment_id
    with get_session_factory()() as session:
        task_row = session.get(OutsideCounselTask, oc_task_id)
        assert task_row is not None
        before_records = serialize_oc_tasks(
            session,
            tasks=[task_row],
            today=date(2026, 12, 14),
            include_staged_files=True,
        )
        assert before_records[0].files[0].matter_attachment_id == sub_doc_id

    # Delete the submitted document -> serialized task file masks matter_attachment_id to None
    deleted = _delete(client, tenant["owner"], matter_id, sub_doc_id)
    assert deleted.status_code == 200, deleted.text
    with get_session_factory()() as session:
        task_row = session.get(OutsideCounselTask, oc_task_id)
        assert task_row is not None
        after_records = serialize_oc_tasks(
            session,
            tasks=[task_row],
            today=date(2026, 12, 14),
            include_staged_files=True,
        )
        assert after_records[0].files[0].matter_attachment_id is None
