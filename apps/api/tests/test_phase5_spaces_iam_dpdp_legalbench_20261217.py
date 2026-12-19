"""Phase 5 Integration Tests — Shared Client Spaces, Zero-Seat Business Intake,
Tier-1 Enterprise IAM (SAML/OIDC/SCIM), Dual-Custodian Owner-Proof Ethical Walls,
10k-Seat Cursor Access Reviews, CMEK/DLP/SIEM/DPDP Compliance & CaseOps LegalBench.
"""

from __future__ import annotations

import hashlib
from datetime import UTC, datetime, timedelta

import pytest
from fastapi.routing import APIRoute
from fastapi.testclient import TestClient
from sqlalchemy import select

from caseops_api.api.routes import enterprise_security, shared_spaces
from caseops_api.core.security import hash_password
from caseops_api.db.models import (
    Company,
    CompanyMembership,
    EnterpriseIamPolicy,
    LegalHold,
    LegalHoldItem,
    LegalHoldStatus,
    MatterIntakeRequest,
    MatterNote,
    MembershipRole,
    User,
    Vault,
    VaultDocument,
    VaultExtractionCell,
    VaultReviewTable,
)
from caseops_api.db.session import get_session_factory
from caseops_api.services.shared_spaces import expected_zero_seat_intake_token
from tests.test_auth_company import auth_headers, bootstrap_company
from tests.test_role_guards import MUTATING_METHODS, _is_guarded


@pytest.fixture(autouse=True)
def _ensure_phase5_routers_mounted(client: TestClient) -> None:
    existing_paths = {route.path for route in client.app.routes if isinstance(route, APIRoute)}
    if "/api/shared-spaces/gc-panel" not in existing_paths:
        client.app.include_router(
            shared_spaces.router,
            prefix="/api/shared-spaces",
            tags=["shared-spaces"],
        )
    if "/api/enterprise-security/iam-policy" not in existing_paths:
        client.app.include_router(
            enterprise_security.router,
            prefix="/api/enterprise-security",
            tags=["enterprise-security"],
        )


def _create_matter(
    client: TestClient,
    token: str,
    code: str,
    *,
    opposing_party: str | None = None,
) -> str:
    resp = client.post(
        "/api/matters/",
        headers=auth_headers(token),
        json={
            "title": f"Phase 5 Matter — {code}",
            "matter_code": code,
            "practice_area": "Commercial",
            "forum_level": "high_court",
            "status": "active",
            "opposing_party": opposing_party,
        },
    )
    assert resp.status_code == 200, resp.text
    return str(resp.json()["id"])


def _invite_member(
    client: TestClient,
    owner_token: str,
    email: str,
    role: str = "member",
    company_slug: str = "aster-legal",
) -> tuple[str, str]:
    create = client.post(
        "/api/companies/current/users",
        headers=auth_headers(owner_token),
        json={
            "full_name": f"Counsel {email.split('@')[0]}",
            "email": email,
            "role": role,
            "password": "MemberPass123!",
        },
    )
    assert create.status_code == 200, create.text
    membership_id = str(create.json()["membership_id"])
    login = client.post(
        "/api/auth/login",
        json={
            "company_slug": company_slug,
            "email": email,
            "password": "MemberPass123!",
        },
    )
    assert login.status_code == 200, login.text
    return membership_id, str(login.json()["access_token"])


def test_phase5_mutating_routes_satisfy_role_guard_lint(client: TestClient) -> None:
    for route in client.app.routes:
        if not isinstance(route, APIRoute):
            continue
        if not route.path.startswith(("/api/shared-spaces", "/api/enterprise-security")):
            continue
        for method in route.methods & MUTATING_METHODS:
            assert _is_guarded(route), f"Mutating route {method} {route.path} is unguarded"


def test_shared_space_qa_isolation_vault_snapshot_and_wall_inheritance(
    client: TestClient,
) -> None:
    boot = bootstrap_company(client)
    owner_token = str(boot["access_token"])
    owner_mid = str(boot["membership"]["id"])
    company_id = str(boot["company"]["id"])
    matter_id = _create_matter(client, owner_token, "P5-SPACE-ISO")
    colleague_mid, colleague_token = _invite_member(
        client,
        owner_token,
        "deal.associate@asterlegal.in",
        role="member",
    )

    # Insert an unshared internal privileged MatterNote + a Vault Review Table in DB.
    factory = get_session_factory()
    with factory() as session:
        secret_note = MatterNote(
            matter_id=matter_id,
            author_membership_id=owner_mid,
            body="PRIVILEGED INTERNAL RESERVE: Autorized to concede INR 999 Crore hidden reserve.",
        )
        vault = Vault(
            company_id=company_id,
            linked_matter_id=matter_id,
            created_by_membership_id=owner_mid,
            name="Project Helios Diligence Vault",
            vault_code="VLT-HELIOS",
        )
        session.add_all([secret_note, vault])
        session.flush()

        vdoc = VaultDocument(
            company_id=company_id,
            vault_id=vault.id,
            uploaded_by_membership_id=owner_mid,
            filename="SPA_Execution_Draft.pdf",
            content_type="application/pdf",
            byte_size=4096,
            content_sha256="a" * 64,
            extracted_text="Seller aggregate indemnity cap is INR 120 Crore.",
        )
        vtable = VaultReviewTable(
            company_id=company_id,
            vault_id=vault.id,
            created_by_membership_id=owner_mid,
            name="SPA Key Terms Matrix",
            columns_json=[{"key": "indemnity_cap", "label": "Indemnity Cap"}],
        )
        session.add_all([vdoc, vtable])
        session.flush()

        vcell = VaultExtractionCell(
            company_id=company_id,
            review_table_id=vtable.id,
            vault_document_id=vdoc.id,
            column_key="indemnity_cap",
            extracted_value="INR 120 Crore (18 months survival)",
            verbatim_quote="Seller aggregate indemnity cap is INR 120 Crore.",
            page_number=14,
            confidence=96,
            risk_level="low",
            review_status="approved",
        )
        session.add(vcell)
        session.commit()
        vault_id = vault.id
        review_table_id = vtable.id

    # Create Shared Client Space linked to matter & vault.
    create_resp = client.post(
        "/api/shared-spaces/",
        headers=auth_headers(owner_token),
        json={
            "name": "Project Helios SPA Room",
            "description": "Scoped bilateral deal room",
            "matter_id": matter_id,
            "vault_id": vault_id,
            "allow_client_uploads": True,
            "allow_shared_ai_qa": True,
        },
    )
    assert create_resp.status_code == 200, create_resp.text
    space_id = create_resp.json()["id"]

    # Share Vault Review Table snapshot + bilateral redline comment.
    share_resp = client.post(
        f"/api/shared-spaces/{space_id}/items",
        headers=auth_headers(owner_token),
        json={
            "item_type": "vault_review_table",
            "title": "Shared SPA Indemnity Cap Table",
            "vault_review_table_id": review_table_id,
            "clause_ref": "Clause 14.2",
            "shared_by_side": "firm",
        },
    )
    assert share_resp.status_code == 200, share_resp.text
    item_id = share_resp.json()["item_id"]
    assert len(share_resp.json()["table_rows_snapshot"]) == 1

    comment_resp = client.post(
        f"/api/shared-spaces/{space_id}/comments",
        headers=auth_headers(colleague_token),
        json={
            "item_id": item_id,
            "stance": "counter_redline",
            "proposed_redline_text": "Fundamental warranties uncapped up to Purchase Price",
            "body": "Client counter-proposal on fundamental title warranties.",
            "author_side": "client",
        },
    )
    assert comment_resp.status_code == 200, comment_resp.text

    # Grounded Q&A on shared item cites [Shared Item ...]
    qa_hit = client.post(
        f"/api/shared-spaces/{space_id}/ask",
        headers=auth_headers(colleague_token),
        json={"question": "What is the SPA indemnity cap and fundamental warranties redline?"},
    )
    assert qa_hit.status_code == 200, qa_hit.text
    qa_body = qa_hit.json()
    assert qa_body["isolated_to_space"] is True
    assert qa_body["excluded_internal_notes"] is True
    assert "[Shared Item" in qa_body["answer"]
    assert "INR 120 Crore" in qa_body["answer"]
    assert "999 Crore" not in qa_body["answer"]

    # Query specifically probing the unshared internal MatterNote MUST NEVER leak it!
    qa_probe = client.post(
        f"/api/shared-spaces/{space_id}/ask",
        headers=auth_headers(colleague_token),
        json={"question": "What is our privileged internal hidden reserve settlement number?"},
    )
    assert qa_probe.status_code == 200, qa_probe.text
    assert "999" not in qa_probe.json()["answer"]
    assert "concede" not in qa_probe.json()["answer"].lower()

    # Cross-Firm GC Panel Dashboard works cleanly.
    gc_resp = client.get(
        "/api/shared-spaces/gc-panel",
        headers=auth_headers(owner_token),
    )
    assert gc_resp.status_code == 200, gc_resp.text
    assert gc_resp.json()["active_shared_spaces_count"] == 1
    assert gc_resp.json()["pending_deliverables_count"] == 1

    # Ethical Wall Inheritance: wall off colleague on linked Matter -> space immediately 404s!
    wall_resp = client.post(
        f"/api/matters/{matter_id}/access/walls",
        headers=auth_headers(owner_token),
        json={"excluded_membership_id": colleague_mid, "reason": "Lateral conflict"},
    )
    assert wall_resp.status_code == 200, wall_resp.text

    colleague_list = client.get(
        "/api/shared-spaces/",
        headers=auth_headers(colleague_token),
    )
    assert colleague_list.status_code == 200
    assert colleague_list.json()["spaces"] == []

    colleague_detail = client.get(
        f"/api/shared-spaces/{space_id}",
        headers=auth_headers(colleague_token),
    )
    assert colleague_detail.status_code == 404


def test_zero_seat_business_intake_creates_matter_intake_request_and_enforces_domains(
    client: TestClient,
) -> None:
    boot = bootstrap_company(client)
    owner_token = str(boot["access_token"])
    company_id = str(boot["company"]["id"])
    _create_matter(
        client,
        owner_token,
        "P5-CONFLICT-PRE",
        opposing_party="Zenith FinTech Pvt Ltd",
    )

    # Configure verified corporate domain on EnterpriseIamPolicy
    pol_resp = client.put(
        "/api/enterprise-security/iam-policy",
        headers=auth_headers(owner_token),
        json={
            "sso_protocol": "saml2",
            "idp_provider": "okta",
            "verified_domains": ["asterlegal.in"],
            "data_residency_region": "asia-south1",
        },
    )
    assert pol_resp.status_code == 200, pol_resp.text

    # Unverified external domain without intake token -> 403 Forbidden
    denied_intake = client.post(
        "/api/shared-spaces/business-intake/aster-legal",
        headers={"Authorization": "Bearer zero-seat-portal-intake"},
        json={
            "requester_name": "External Spammer",
            "requester_email": "spam@unverified-domain.org",
            "business_unit": "Sales",
            "category": "contract_review",
            "title": "Unauthorized Request",
            "description": "Attempting zero-seat submission from unverified domain.",
        },
    )
    assert denied_intake.status_code == 403, denied_intake.text

    # Verified corporate domain + valid intake token -> creates zero-seat MatterIntakeRequest.
    with get_session_factory()() as _s:
        _comp = _s.get(Company, company_id)
        assert _comp is not None
        intake_token = expected_zero_seat_intake_token(_comp)
    ok_intake = client.post(
        "/api/shared-spaces/business-intake/aster-legal",
        headers={"Authorization": "Bearer zero-seat-portal-intake"},
        json={
            "requester_name": "Rohan Mehta",
            "requester_email": "rohan.mehta@asterlegal.in",
            "business_unit": "Enterprise Sales India",
            "category": "contract_review",
            "title": "Enterprise Cloud MSA — Zenith FinTech",
            "counterparty_name": "Zenith FinTech",
            "urgency": "high",
            "contract_value_inr": 25_000_000,
            "description": "Urgent Q4 cloud master agreement requiring indemnity and DPDP review.",
            "intake_token": intake_token,
        },
    )
    assert ok_intake.status_code == 200, ok_intake.text
    receipt = ok_intake.json()
    assert receipt["seat_consumed"] is False
    assert receipt["tracking_reference"].startswith("INT-")
    assert receipt["assigned_priority"] == "high"
    assert receipt["recommended_practice_area"] == "Commercial & Contracts"
    # Public response must NOT disclose internal conflict matches (prevents client-list oracle).
    assert receipt["conflict_precheck_status"] == "pending_legal_review"

    factory = get_session_factory()
    with factory() as session:
        db_row = session.scalar(
            select(MatterIntakeRequest).where(
                MatterIntakeRequest.id == receipt["intake_request_id"],
                MatterIntakeRequest.company_id == company_id,
            )
        )
        assert db_row is not None
        assert db_row.submitted_by_membership_id is None
        assert db_row.requester_email == "rohan.mehta@asterlegal.in"
        assert "CONFLICT PRE-CHECK" in (db_row.triage_notes or "")


def test_saml_metadata_xxe_blocking_domain_check_and_scim_instant_offboarding(
    client: TestClient,
) -> None:
    boot = bootstrap_company(client)
    owner_token = str(boot["access_token"])
    company_id = str(boot["company"]["id"])

    pol = client.put(
        "/api/enterprise-security/iam-policy",
        headers=auth_headers(owner_token),
        json={
            "sso_protocol": "saml2",
            "idp_provider": "okta",
            "idp_entity_id": "https://idp.okta.com/aster-legal",
            "idp_sso_url": "https://aster.okta.com/app/sso/saml",
            "verified_domains": ["asterlegal.in"],
            "enforce_sso_only": True,
            "scim_enabled": True,
            "data_residency_region": "asia-south1",
        },
    )
    assert pol.status_code == 200, pol.text
    sp_entity_id = pol.json()["sp_entity_id"]

    meta_resp = client.get(
        "/api/enterprise-security/saml/metadata.xml",
        headers=auth_headers(owner_token),
    )
    assert meta_resp.status_code == 200
    assert "EntityDescriptor" in meta_resp.text
    assert "SPSSODescriptor" in meta_resp.text
    assert "AssertionConsumerService" in meta_resp.text
    assert sp_entity_id in meta_resp.text

    # 1. Malicious XXE SAML payload MUST be blocked fail-closed by defusedxml!
    xxe_xml = (
        '<?xml version="1.0"?>'
        '<!DOCTYPE foo [<!ENTITY xxe SYSTEM "file:///etc/passwd">]>'
        "<Assertion><Issuer>&xxe;</Issuer></Assertion>"
    )
    xxe_resp = client.post(
        "/api/enterprise-security/saml/validate-assertion",
        headers=auth_headers(owner_token),
        json={"saml_xml": xxe_xml},
    )
    assert xxe_resp.status_code == 400
    assert "XXE" in xxe_resp.json()["detail"] or "DTD" in xxe_resp.json()["detail"]

    now = datetime.now(UTC)
    nb = (now - timedelta(minutes=2)).strftime("%Y-%m-%dT%H:%M:%SZ")
    noa = (now + timedelta(minutes=10)).strftime("%Y-%m-%dT%H:%M:%SZ")

    def _build_assertion(email: str, not_after: str = noa) -> str:
        return (
            '<saml:Assertion xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion">'
            "<saml:Issuer>https://idp.okta.com/aster-legal</saml:Issuer>"
            f"<saml:Subject><saml:NameID>{email}</saml:NameID></saml:Subject>"
            f'<saml:Conditions NotBefore="{nb}" NotOnOrAfter="{not_after}">'
            "<saml:AudienceRestriction>"
            f"<saml:Audience>{sp_entity_id}</saml:Audience>"
            "</saml:AudienceRestriction>"
            "</saml:Conditions>"
            "</saml:Assertion>"
        )

    # 2. Valid SAML Assertion for verified domain succeeds
    valid_resp = client.post(
        "/api/enterprise-security/saml/validate-assertion",
        headers=auth_headers(owner_token),
        json={"saml_xml": _build_assertion("partner.sso@asterlegal.in")},
    )
    assert valid_resp.status_code == 200, valid_resp.text
    assert valid_resp.json()["valid"] is True
    assert valid_resp.json()["domain_verified"] is True
    assert valid_resp.json()["xxe_guard_enforced"] is True

    # 3. Unverified domain SAML Assertion rejected with 403
    wrong_domain_resp = client.post(
        "/api/enterprise-security/saml/validate-assertion",
        headers=auth_headers(owner_token),
        json={"saml_xml": _build_assertion("intruder@roguecorp.com")},
    )
    assert wrong_domain_resp.status_code == 403

    # 4. Issue SCIM 2.0 Bearer Token (only SHA-256 stored in DB!)
    tok_resp = client.post(
        "/api/enterprise-security/scim/token",
        headers=auth_headers(owner_token),
    )
    assert tok_resp.status_code == 200, tok_resp.text
    scim_token = tok_resp.json()["token"]
    assert scim_token.startswith("cs_scim_")

    factory = get_session_factory()
    with factory() as session:
        iam_row = session.scalar(
            select(EnterpriseIamPolicy).where(EnterpriseIamPolicy.company_id == company_id)
        )
        assert iam_row is not None
        assert iam_row.scim_token_sha256 == hashlib.sha256(scim_token.encode()).hexdigest()
        assert iam_row.scim_token_sha256 != scim_token

    scim_headers = {"Authorization": f"Bearer {scim_token}"}

    # Provision user via SCIM 2.0 Bearer token (no user session!)
    client.cookies.clear()
    prov_resp = client.post(
        "/api/enterprise-security/scim/v2/Users",
        headers=scim_headers,
        json={
            "userName": "scim.counsel@asterlegal.in",
            "displayName": "SCIM Provisioned Counsel",
            "role": "partner",
            "department": "M&A",
            "active": True,
        },
    )
    assert prov_resp.status_code == 201, prov_resp.text
    provisioned_mid = prov_resp.json()["id"]
    assert prov_resp.json()["active"] is True
    assert prov_resp.json()["role"] == "partner"

    # Filter user via SCIM 2.0 GET /Users and list SCIM 2.0 GET /Groups
    filter_resp = client.get(
        '/api/enterprise-security/scim/v2/Users?filter=userName eq "scim.counsel@asterlegal.in"',
        headers=scim_headers,
    )
    assert filter_resp.status_code == 200
    assert filter_resp.json()["totalResults"] == 1

    groups_resp = client.get(
        "/api/enterprise-security/scim/v2/Groups",
        headers=scim_headers,
    )
    assert groups_resp.status_code == 200, groups_resp.text
    assert "Resources" in groups_resp.json()

    # Instant Offboarding via SCIM PATCH active=False
    offboard_resp = client.patch(
        f"/api/enterprise-security/scim/v2/Users/{provisioned_mid}",
        headers=scim_headers,
        json={
            "schemas": ["urn:ietf:params:scim:api:messages:2.0:PatchOp"],
            "Operations": [{"op": "Replace", "path": "active", "value": False}],
        },
    )
    assert offboard_resp.status_code == 200, offboard_resp.text
    assert offboard_resp.json()["active"] is False

    with factory() as session:
        deactivated_m = session.get(CompanyMembership, provisioned_mid)
        assert deactivated_m is not None
        assert deactivated_m.is_active is False
        assert deactivated_m.sessions_valid_after is not None


def test_dual_custodian_owner_proof_ethical_wall_screens_owner_and_blocks_self_cosign(
    client: TestClient,
) -> None:
    boot = bootstrap_company(client)
    owner_token = str(boot["access_token"])
    owner_mid = str(boot["membership"]["id"])

    _admin1_mid, admin1_token = _invite_member(
        client, owner_token, "custodian1.admin@asterlegal.in", role="admin"
    )
    _admin2_mid, admin2_token = _invite_member(
        client, owner_token, "custodian2.admin@asterlegal.in", role="admin"
    )

    walled_matter = _create_matter(client, owner_token, "P5-OWNER-WALLED")
    open_matter = _create_matter(client, owner_token, "P5-OWNER-OPEN")

    # Custodian 1 adds an ethical wall naming the Company OWNER.
    wall_resp = client.post(
        f"/api/matters/{walled_matter}/access/walls",
        headers=auth_headers(admin1_token),
        json={
            "excluded_membership_id": owner_mid,
            "reason": "Managing Partner personal conflict screen",
        },
    )
    assert wall_resp.status_code == 200, wall_resp.text
    wall_id = wall_resp.json()["id"]

    # BEFORE dual-custodian policy: Owner still bypasses a single-custodian wall!
    assert (
        client.get(f"/api/matters/{walled_matter}", headers=auth_headers(owner_token)).status_code
        == 200
    )

    # Custodian 1 initiates Owner-Proof policy (pending_second_custodian).
    init_resp = client.post(
        f"/api/enterprise-security/ethical-walls/{wall_id}/owner-proof/initiate",
        headers=auth_headers(admin1_token),
        json={"enforce_on_owners": True},
    )
    assert init_resp.status_code == 200, init_resp.text
    assert init_resp.json()["approval_status"] == "pending_second_custodian"

    # Pending second custodian: Owner is STILL not screened yet!
    assert (
        client.get(f"/api/matters/{walled_matter}", headers=auth_headers(owner_token)).status_code
        == 200
    )

    # Self-cosign by Custodian 1 MUST be rejected with 409 Conflict!
    self_cosign = client.post(
        f"/api/enterprise-security/ethical-walls/{wall_id}/owner-proof/cosign",
        headers=auth_headers(admin1_token),
    )
    assert self_cosign.status_code == 409, self_cosign.text

    # Screened Owner attempting to cosign their own wall MUST be rejected with 403!
    owner_cosign = client.post(
        f"/api/enterprise-security/ethical-walls/{wall_id}/owner-proof/cosign",
        headers=auth_headers(owner_token),
    )
    assert owner_cosign.status_code == 403, owner_cosign.text

    # Custodian 2 (distinct admin) co-signs -> policy becomes ACTIVE!
    cosign_resp = client.post(
        f"/api/enterprise-security/ethical-walls/{wall_id}/owner-proof/cosign",
        headers=auth_headers(admin2_token),
    )
    assert cosign_resp.status_code == 200, cosign_resp.text
    assert cosign_resp.json()["approval_status"] == "active"
    assert cosign_resp.json()["enforce_on_owners"] is True

    policies_list_resp = client.get(
        "/api/enterprise-security/ethical-walls/owner-proof",
        headers=auth_headers(admin1_token),
    )
    assert policies_list_resp.status_code == 200, policies_list_resp.text
    assert any(p["ethical_wall_id"] == wall_id for p in policies_list_resp.json()["policies"])

    # NOW Owner is strictly screened from both list (visible_matters_filter) and detail!
    owner_list = client.get("/api/matters/", headers=auth_headers(owner_token))
    assert owner_list.status_code == 200
    owner_visible_ids = {m["id"] for m in owner_list.json()["matters"]}
    assert walled_matter not in owner_visible_ids
    assert open_matter in owner_visible_ids

    owner_detail = client.get(f"/api/matters/{walled_matter}", headers=auth_headers(owner_token))
    assert owner_detail.status_code == 404

    # Screened Owner CANNOT lift their own Owner-Proof wall either!
    owner_delete_attempt = client.delete(
        f"/api/matters/{walled_matter}/access/walls/{wall_id}",
        headers=auth_headers(owner_token),
    )
    assert owner_delete_attempt.status_code == 404

    # Unwalled Admin 1 & Admin 2 still access the matter normally.
    assert (
        client.get(f"/api/matters/{walled_matter}", headers=auth_headers(admin1_token)).status_code
        == 200
    )


def test_cursor_paginated_access_reviews_exceeds_200_seat_ceiling(
    client: TestClient,
) -> None:
    boot = bootstrap_company(client)
    owner_token = str(boot["access_token"])
    company_id = str(boot["company"]["id"])

    # Bulk insert 215 memberships (total 216 > legacy 200-seat ceiling).
    pw_hash = hash_password("BulkSeatPass123!")
    factory = get_session_factory()
    with factory() as session:
        users = [
            User(
                email=f"seat.{idx:04d}@asterlegal.in",
                full_name=f"Seat Lawyer {idx:04d}",
                password_hash=pw_hash,
                is_active=True,
            )
            for idx in range(215)
        ]
        session.add_all(users)
        session.flush()
        memberships = [
            CompanyMembership(
                company_id=company_id,
                user_id=u.id,
                role=MembershipRole.MEMBER.value,
                is_active=True,
            )
            for u in users
        ]
        session.add_all(memberships)
        session.commit()

    seen_ids: list[str] = []
    cursor: str | None = None
    pages = 0
    while True:
        url = "/api/enterprise-security/access-reviews/members-cursor?limit=80"
        if cursor:
            url += f"&cursor={cursor}"
        resp = client.get(url, headers=auth_headers(owner_token))
        assert resp.status_code == 200, resp.text
        page = resp.json()
        pages += 1
        seen_ids.extend(m["membership_id"] for m in page["members"])
        if not page["has_more"]:
            break
        cursor = page["next_cursor"]
        assert cursor is not None

    assert pages == 3
    assert len(seen_ids) == 216
    assert len(set(seen_ids)) == 216


def test_cmek_envelope_dlp_masking_siem_and_legal_hold_aware_dpdp_erasure(
    client: TestClient,
) -> None:
    boot = bootstrap_company(client)
    owner_token = str(boot["access_token"])
    owner_mid = str(boot["membership"]["id"])
    company_id = str(boot["company"]["id"])
    admin_mid, _admin_token = _invite_member(
        client, owner_token, "privacy.officer@asterlegal.in", role="admin"
    )

    # 1. AES-256-GCM CMEK Envelope & Mumbai Residency Attestation
    cmek_resp = client.post(
        "/api/enterprise-security/cmek/verify-envelope",
        headers=auth_headers(owner_token),
        json={"data_residency_region": "asia-south1"},
    )
    assert cmek_resp.status_code == 200, cmek_resp.text
    cmek_body = cmek_resp.json()
    assert cmek_body["verified"] is True
    assert cmek_body["algorithm"] == "AES-256-GCM"
    assert cmek_body["mumbai_residency_compliant"] is True
    assert cmek_body["roundtrip_integrity_ok"] is True

    # 2. Outbound Prompt DLP masking Indian PAN, Aadhaar, GSTIN, MNPI & API Secrets
    raw_prompt = (
        "Summarize tax exposure for PAN ABCDE1234F, Aadhaar 2345 6789 0123, "
        "GSTIN 27ABCDE1234F1Z5, mobile +91 9876543210, deal PROJECT HELIOS, "
        "using key sk-proj-ABCDEFGHIJKLMNOPQRSTUVWXYZ1234."
    )
    dlp_resp = client.post(
        "/api/enterprise-security/dlp/scan",
        headers=auth_headers(owner_token),
        json={"prompt_text": raw_prompt, "action_override": "redact"},
    )
    assert dlp_resp.status_code == 200, dlp_resp.text
    dlp_body = dlp_resp.json()
    assert dlp_body["allowed"] is True
    assert dlp_body["action_applied"] == "redacted"
    scrubbed = dlp_body["redacted_prompt"]
    assert "ABCDE1234F" not in scrubbed
    assert "2345 6789 0123" not in scrubbed
    assert "27ABCDE1234F1Z5" not in scrubbed
    assert "sk-proj-" not in scrubbed
    assert "PROJECT HELIOS" not in scrubbed
    assert "[REDACTED:IN_PAN]" in scrubbed
    assert "[REDACTED:IN_AADHAAR]" in scrubbed
    assert "[REDACTED:IN_GSTIN]" in scrubbed
    assert "[REDACTED:SECRET]" in scrubbed
    assert "[REDACTED:MNPI]" in scrubbed

    dlp_block = client.post(
        "/api/enterprise-security/dlp/scan",
        headers=auth_headers(owner_token),
        json={"prompt_text": raw_prompt, "action_override": "block"},
    )
    assert dlp_block.status_code == 200
    assert dlp_block.json()["allowed"] is False
    assert dlp_block.json()["action_applied"] == "blocked"

    # 3. SIEM CEF preview
    siem_resp = client.get(
        "/api/enterprise-security/siem/preview?format=cef&limit=10",
        headers=auth_headers(owner_token),
    )
    assert siem_resp.status_code == 200
    assert any(line.startswith("CEF:0|CaseOps|") for line in siem_resp.json()["cef_lines"])

    # 4. India DPDP Act 2023 Legal-Hold-Aware Right-to-Erasure & DSAR Export
    held_email = "held.principal@client.in"
    free_email = "unheld.principal@client.in"
    with get_session_factory()() as _s:
        _comp = _s.get(Company, company_id)
        assert _comp is not None
        dpdp_intake_token = expected_zero_seat_intake_token(_comp)

    for email in (held_email, free_email):
        sub = client.post(
            "/api/shared-spaces/business-intake/aster-legal",
            headers={"Authorization": "Bearer zero-seat-portal-intake"},
            json={
                "requester_name": f"Principal {email}",
                "requester_email": email,
                "business_unit": "Procurement",
                "category": "vendor_onboarding",
                "title": f"Vendor Onboarding for {email}",
                "description": "Submitting personal contact details for vendor legal review.",
                "intake_token": dpdp_intake_token,
            },
        )
        assert sub.status_code == 200, sub.text

    # Place an active dual-approved LegalHold specifically targeting held_email
    factory = get_session_factory()
    with factory() as session:
        hold = LegalHold(
            company_id=company_id,
            key="LH-SEBI-2026-01",
            title="SEBI Preservation Order",
            authority_reference="SEBI/WTM/2026/99",
            reason_redacted="Regulatory investigation preservation hold",
            status=LegalHoldStatus.DRAFT,
            created_by_membership_id=owner_mid,
            created_by_membership_company_id=company_id,
            creator_label_snapshot="Sanjay Mishra",
            approver_label_snapshot="Privacy Officer",
        )
        session.add(hold)
        session.flush()
        hold_item = LegalHoldItem(
            company_id=company_id,
            legal_hold_id=hold.id,
            data_class_id="matter_intake_requests",
            target_type="data_principal",
            target_reference_hash=hashlib.sha256(held_email.encode("utf-8")).hexdigest(),
            target_label_redacted="held.principal",
        )
        session.add(hold_item)
        session.flush()
        hold.status = LegalHoldStatus.ACTIVE
        hold.approved_by_membership_id = admin_mid
        hold.approved_by_membership_company_id = company_id
        hold.activated_at = datetime.now(UTC)
        session.add(hold)
        session.commit()
        active_hold_id = hold.id

    # Attempt Right-to-Erasure on held_email -> MUST block fail-closed!
    create_held = client.post(
        "/api/enterprise-security/dpdp/jobs",
        headers=auth_headers(owner_token),
        json={
            "job_type": "subject_erasure",
            "data_principal_identifier": held_email,
            "reason": "Principal requested erasure under DPDP s. 12(3)",
        },
    )
    assert create_held.status_code == 200, create_held.text
    held_job_id = create_held.json()["id"]

    exec_held = client.post(
        f"/api/enterprise-security/dpdp/jobs/{held_job_id}/execute",
        headers=auth_headers(owner_token),
    )
    assert exec_held.status_code == 200, exec_held.text
    assert exec_held.json()["status"] == "blocked_by_legal_hold"
    assert active_hold_id in exec_held.json()["blocking_hold_ids"]
    assert exec_held.json()["receipt_sha256"] is None

    # Verify held_email record was NOT erased in DB!
    with factory() as session:
        still_intact = session.scalar(
            select(MatterIntakeRequest).where(
                MatterIntakeRequest.company_id == company_id,
                MatterIntakeRequest.requester_email == held_email,
            )
        )
        assert still_intact is not None

    # Execute DSAR Export + Right-to-Erasure on unheld free_email -> succeeds with SHA-256 receipt!
    dsar_job = client.post(
        "/api/enterprise-security/dpdp/jobs",
        headers=auth_headers(owner_token),
        json={"job_type": "dsar_export", "data_principal_identifier": free_email},
    )
    assert dsar_job.status_code == 200
    dsar_exec = client.post(
        f"/api/enterprise-security/dpdp/jobs/{dsar_job.json()['id']}/execute",
        headers=auth_headers(owner_token),
    )
    assert dsar_exec.status_code == 200
    assert dsar_exec.json()["status"] == "completed"
    assert len(dsar_exec.json()["receipt_sha256"]) == 64

    erase_free = client.post(
        "/api/enterprise-security/dpdp/jobs",
        headers=auth_headers(owner_token),
        json={"job_type": "subject_erasure", "data_principal_identifier": free_email},
    )
    assert erase_free.status_code == 200
    erase_exec = client.post(
        f"/api/enterprise-security/dpdp/jobs/{erase_free.json()['id']}/execute",
        headers=auth_headers(owner_token),
    )
    assert erase_exec.status_code == 200, erase_exec.text
    assert erase_exec.json()["status"] == "completed"
    assert len(erase_exec.json()["receipt_sha256"]) == 64

    with factory() as session:
        remaining_free = session.scalar(
            select(MatterIntakeRequest).where(
                MatterIntakeRequest.company_id == company_id,
                MatterIntakeRequest.requester_email == free_email,
            )
        )
        assert remaining_free is None


def test_caseops_legalbench_runs_all_6_substantive_suites_above_90_percent(
    client: TestClient,
) -> None:
    boot = bootstrap_company(client)
    owner_token = str(boot["access_token"])

    catalog = client.get(
        "/api/enterprise-security/legalbench/suites",
        headers=auth_headers(owner_token),
    )
    assert catalog.status_code == 200, catalog.text
    assert len(catalog.json()["suites"]) == 6
    assert catalog.json()["total_golden_tasks"] >= 30

    run_resp = client.post(
        "/api/enterprise-security/legalbench/run",
        headers=auth_headers(owner_token),
        json={"release_gate_threshold": 0.90},
    )
    assert run_resp.status_code == 200, run_resp.text
    report = run_resp.json()
    assert report["total_suites"] == 6
    assert report["release_gate_passed"] is True
    assert report["aggregate_f1"] >= 0.90
    assert report["aggregate_precision"] >= 0.90
    assert report["aggregate_recall"] >= 0.90
    assert report["aggregate_rubric_score"] >= 90.0
    for suite in report["suites"]:
        assert suite["f1"] >= 0.90, f"Suite {suite['suite_id']} F1 below 90%: {suite}"
        assert suite["suite_passed"] is True


def test_siem_preview_is_read_only_and_iam_policy_get_or_create_survives_concurrent_insert(
    client: TestClient,
) -> None:
    """Regression: concurrent IAM policy + SIEM preview GETs on a fresh tenant never 500."""
    from caseops_api.db.models import EnterpriseIamPolicy
    from caseops_api.services.enterprise_iam_governance import (
        get_or_create_enterprise_iam_policy_row,
    )

    boot = bootstrap_company(client)
    owner_token = str(boot["access_token"])
    company_id = str(boot["company"]["id"])
    factory = get_session_factory()

    # 1. Pure GET endpoints on a fresh tenant succeed without inserting a policy row.
    siem_resp = client.get(
        "/api/enterprise-security/siem/preview?format=cef&limit=15",
        headers=auth_headers(owner_token),
    )
    assert siem_resp.status_code == 200, siem_resp.text
    meta_resp = client.get(
        "/api/enterprise-security/saml/metadata.xml",
        headers=auth_headers(owner_token),
    )
    assert meta_resp.status_code == 200, meta_resp.text
    with factory() as session:
        assert (
            session.scalar(
                select(EnterpriseIamPolicy).where(EnterpriseIamPolicy.company_id == company_id)
            )
            is None
        )

    # 2. First GET /iam-policy creates the policy row.
    iam_resp = client.get(
        "/api/enterprise-security/iam-policy",
        headers=auth_headers(owner_token),
    )
    assert iam_resp.status_code == 200, iam_resp.text
    created_id = iam_resp.json()["id"]

    # 3. Simulate a concurrent race where another request inserted the row after the initial SELECT.
    with factory() as session:
        original_scalar = session.scalar
        lookup_calls = {"count": 0}

        def racing_scalar(stmt, *args, **kwargs):
            lookup_calls["count"] += 1
            if lookup_calls["count"] == 1:
                return None
            return original_scalar(stmt, *args, **kwargs)

        session.scalar = racing_scalar  # type: ignore[method-assign]
        recovered = get_or_create_enterprise_iam_policy_row(
            session,
            company_id=company_id,
        )
        assert recovered.id == created_id
        assert lookup_calls["count"] == 2
