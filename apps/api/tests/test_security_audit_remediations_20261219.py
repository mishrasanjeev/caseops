"""Comprehensive security regression tests for the 2026-12-19 security audit.

Covers:
- SSRF blocking in statute_source_governance (metadata IP, RFC1918, non-HTTPS, private DNS)
- Zero-seat intake fail-closed HMAC token, conflict-oracle removal, SQL LIKE wildcard escape
- SCIM 2.0 privilege-escalation, cross-tenant name isolation, verified-domain fail-closed
- Owner-Proof wall (team-wall check, active policy reset block, unilateral delete block)
- SAML 2.0 XML Signature Wrapping (multiple Assertions) & OIDC email_verified/exp enforcement
- Office Add-in manifest origin allow-list & XML attribute quote escaping
- DOCX zip-bomb, UTF-16 DTD/XXE validation across Phase 3 & preview validators
- brief_analysis ReDoS linear-time performance bounds
- Market Standards ethical-wall isolation for Vault extraction cells
- Vault XLSX Excel formula injection neutralization (CWE-1236)
- Verified global AuthorityDocument mutation guard
- Tesseract OCR subprocess timeout enforcement
"""

from __future__ import annotations

import io
import subprocess
import time
import zipfile
from datetime import UTC, datetime, timedelta
from pathlib import Path
from unittest.mock import patch

import openpyxl
import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient
from sqlalchemy import select

from caseops_api.core.security import hash_password
from caseops_api.db.models import (
    AuthorityDocument,
    Company,
    CompanyMembership,
    EthicalWall,
    EthicalWallCustodianPolicy,
    Matter,
    MatterForumLevel,
    MatterIntakeRequest,
    MembershipRole,
    Team,
    TeamMembership,
    User,
    Vault,
    VaultDocument,
    VaultExtractionCell,
    VaultReviewTable,
)
from caseops_api.db.session import get_session_factory
from caseops_api.services import brief_analysis, document_processing, office_addin_service
from caseops_api.services.indian_kanoon import SOURCE_KEY
from caseops_api.services.matters import _validate_docx_preview_archive
from caseops_api.services.ooxml_redline import validate_docx_archive_bytes
from caseops_api.services.shared_spaces import expected_zero_seat_intake_token
from caseops_api.services.statute_source_governance import _validate_licensed_source_url
from caseops_api.services.vaults_service import _safe_excel_val
from tests.test_auth_company import auth_headers, bootstrap_company


def _make_docx_zip_bomb() -> bytes:
    """Create a small compressed zip whose word/document.xml expands to >18 MiB."""
    buf = io.BytesIO()
    payload = b"<w:document>" + (b"A" * (18 * 1024 * 1024)) + b"</w:document>"
    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("word/document.xml", payload)
    return buf.getvalue()


def _make_docx_utf16_dtd() -> bytes:
    """Create a .docx zip whose word/document.xml encodes a DTD in UTF-16."""
    xml_text = (
        '<?xml version="1.0" encoding="utf-16"?>'
        '<!DOCTYPE foo [<!ENTITY x "boom">]>'
        "<w:document/>"
    )
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("word/document.xml", xml_text.encode("utf-16"))
    return buf.getvalue()


def _load_intake_token(company_id: str) -> str:
    factory = get_session_factory()
    with factory() as session:
        company = session.get(Company, company_id)
        assert company is not None
        return expected_zero_seat_intake_token(company)


def test_statute_source_governance_blocks_ssrf_targets() -> None:
    blocked_urls = [
        "http://example.com/statute.pdf",
        "https://169.254.169.254/computeMetadata/v1/",
        "https://127.0.0.1/admin",
        "https://10.0.0.5/internal",
        "https://192.168.1.10/router",
        "https://[::1]/loopback",
        "https://localhost/secret",
        "https://metadata.google.internal/computeMetadata/v1/",
        "https://service.internal/api",
        "https://user:pass@public.example.org/doc",
    ]
    for url in blocked_urls:
        with pytest.raises(HTTPException) as exc_info:
            _validate_licensed_source_url(url, resolve_dns=False)
        assert exc_info.value.status_code == 422, f"Expected 422 for {url}"

    # DNS resolution returning a private IP must also be blocked.
    fake_addrinfo = [(2, 1, 6, "", ("169.254.169.254", 443))]
    with patch("socket.getaddrinfo", return_value=fake_addrinfo):
        with pytest.raises(HTTPException) as dns_exc:
            _validate_licensed_source_url("https://rebind.example.org/doc", resolve_dns=True)
        assert dns_exc.value.status_code == 422

    # Public HTTPS IP passes when DNS returns a globally routable address.
    public_addrinfo = [(2, 1, 6, "", ("93.184.216.34", 443))]
    with patch("socket.getaddrinfo", return_value=public_addrinfo):
        _validate_licensed_source_url("https://legislative.gov.in/act.pdf", resolve_dns=True)


def test_office_addin_manifest_origin_allowlist_and_xml_escaping() -> None:
    for bad in (
        "https://evil.attacker.example",
        "http://app.caseops.ai",
        'https://app.caseops.ai" onload="alert(1)',
        "https://app.caseops.ai/injected/path",
        "javascript:alert(1)",
    ):
        with pytest.raises(HTTPException) as exc_info:
            office_addin_service.generate_office_addin_manifest_xml(app_base_url=bad)
        assert exc_info.value.status_code == 400, f"Expected 400 for {bad}"

    ok_xml = office_addin_service.generate_office_addin_manifest_xml(
        app_base_url="https://app.caseops.ai",
    )
    assert "https://app.caseops.ai/office-addin/word" in ok_xml

    para_xml = office_addin_service._build_ooxml_tracked_change_paragraph(
        revision_id=1,
        author='Attacker" w:injected="1',
        timestamp_iso="2026-12-19T00:00:00Z",
        deleted_text='Clause "A"',
        inserted_text="Clause 'B'",
    )
    assert 'w:injected="1"' not in para_xml
    assert "&quot;" in para_xml


def test_zero_seat_intake_requires_hmac_token_hides_conflict_oracle_and_escapes_wildcards(
    client: TestClient,
) -> None:
    boot = bootstrap_company(client)
    owner_token = str(boot["access_token"])
    company_id = str(boot["company"]["id"])

    # Configure verified domain and a client matter for conflict testing.
    iam_resp = client.put(
        "/api/enterprise-security/iam-policy",
        headers=auth_headers(owner_token),
        json={"verified_domains": ["asterlegal.in"], "sso_protocol": "saml2"},
    )
    assert iam_resp.status_code == 200, iam_resp.text

    matter_resp = client.post(
        "/api/matters",
        headers=auth_headers(owner_token),
        json={
            "title": "Confidential M&A Advisory — AcmeSecretCorp",
            "matter_code": "SEC-INT-001",
            "matter_type": "Corporate & Commercial",
            "practice_area": "M&A",
            "forum_level": "high_court",
            "client_name": "AcmeSecretCorp",
        },
    )
    assert matter_resp.status_code in (200, 201), matter_resp.text

    # 1. Verified corporate domain WITHOUT intake_token -> MUST fail closed (403).
    no_tok = client.post(
        "/api/shared-spaces/business-intake/aster-legal",
        headers={"Authorization": "Bearer zero-seat-portal-intake"},
        json={
            "requester_name": "Spoofed Insider",
            "requester_email": "spoof@asterlegal.in",
            "business_unit": "Sales",
            "category": "contract_review",
            "title": "Spoofed Request",
            "counterparty_name": "AcmeSecretCorp",
            "description": "Missing workspace intake token must be rejected.",
        },
    )
    assert no_tok.status_code == 403

    # 2. Matching and non-matching counterparties both return pending_legal_review publicly.
    valid_token = _load_intake_token(company_id)
    matching = client.post(
        "/api/shared-spaces/business-intake/aster-legal",
        headers={"Authorization": "Bearer zero-seat-portal-intake"},
        json={
            "requester_name": "Rohan",
            "requester_email": "rohan@asterlegal.in",
            "business_unit": "Sales",
            "category": "contract_review",
            "title": "Match Check",
            "counterparty_name": "AcmeSecretCorp",
            "description": "Valid request matching an existing client.",
            "intake_token": valid_token,
        },
    )
    assert matching.status_code == 200, matching.text
    assert matching.json()["conflict_precheck_status"] == "pending_legal_review"

    # 3. SQL LIKE wildcard '%' must NOT falsely trigger internal conflict precheck!
    wildcard_req = client.post(
        "/api/shared-spaces/business-intake/aster-legal",
        headers={"Authorization": "Bearer zero-seat-portal-intake"},
        json={
            "requester_name": "Rohan",
            "requester_email": "rohan@asterlegal.in",
            "business_unit": "Sales",
            "category": "contract_review",
            "title": "Wildcard Check",
            "counterparty_name": "%%%",
            "description": "Testing SQL LIKE wildcard escaping.",
            "intake_token": valid_token,
        },
    )
    assert wildcard_req.status_code == 200, wildcard_req.text
    assert wildcard_req.json()["conflict_precheck_status"] == "pending_legal_review"

    factory = get_session_factory()
    with factory() as session:
        match_row = session.scalar(
            select(MatterIntakeRequest).where(
                MatterIntakeRequest.id == matching.json()["intake_request_id"]
            )
        )
        wildcard_row = session.scalar(
            select(MatterIntakeRequest).where(
                MatterIntakeRequest.id == wildcard_req.json()["intake_request_id"]
            )
        )
        assert (
            match_row is not None
            and "CONFLICT PRE-CHECK" in (match_row.triage_notes or "")
            and "had 0 matches" not in (match_row.triage_notes or "")
        )
        assert (
            wildcard_row is not None
            and "CONFLICT PRE-CHECK CLEAR" in (wildcard_row.triage_notes or "")
            and "had 0 matches" in (wildcard_row.triage_notes or "")
        )


def test_scim_blocks_owner_escalation_empty_domains_and_cross_tenant_name_overwrite(
    client: TestClient,
) -> None:
    boot = bootstrap_company(client)
    owner_token = str(boot["access_token"])
    owner_mid = str(boot["membership"]["id"])
    owner_email = str(boot["user"]["email"])

    # Enable SCIM with EMPTY verified_domains first.
    pol_empty = client.put(
        "/api/enterprise-security/iam-policy",
        headers=auth_headers(owner_token),
        json={"scim_enabled": True, "verified_domains": []},
    )
    assert pol_empty.status_code == 200
    scim_tok_resp = client.post(
        "/api/enterprise-security/scim/token",
        headers=auth_headers(owner_token),
    )
    assert scim_tok_resp.status_code == 200
    scim_headers = {"Authorization": f"Bearer {scim_tok_resp.json()['token']}"}

    # Empty verified_domains -> fail closed 403.
    empty_dom_resp = client.post(
        "/api/enterprise-security/scim/v2/Users",
        headers=scim_headers,
        json={"userName": "anyone@example.org", "displayName": "No Domain", "role": "member"},
    )
    assert empty_dom_resp.status_code == 403

    # Configure verified domain including owner's domain and shared.org.
    owner_domain = owner_email.split("@", 1)[1]
    pol_ok = client.put(
        "/api/enterprise-security/iam-policy",
        headers=auth_headers(owner_token),
        json={"scim_enabled": True, "verified_domains": [owner_domain, "shared.org"]},
    )
    assert pol_ok.status_code == 200

    # 1. Attempting to assign role="owner" via SCIM POST -> 403.
    owner_role_resp = client.post(
        "/api/enterprise-security/scim/v2/Users",
        headers=scim_headers,
        json={"userName": "escalate@shared.org", "displayName": "Escalate", "role": "owner"},
    )
    assert owner_role_resp.status_code == 403

    # 2. Attempting to overwrite/deactivate existing OWNER via SCIM POST -> 403.
    overwrite_owner = client.post(
        "/api/enterprise-security/scim/v2/Users",
        headers=scim_headers,
        json={
            "userName": owner_email,
            "displayName": "Pwned Owner",
            "role": "member",
            "active": False,
        },
    )
    assert overwrite_owner.status_code == 403

    # 3. Attempting to PATCH/deactivate existing OWNER via SCIM PATCH -> 403.
    patch_owner = client.patch(
        f"/api/enterprise-security/scim/v2/Users/{owner_mid}",
        headers=scim_headers,
        json={"active": False, "role": "viewer"},
    )
    assert patch_owner.status_code == 403

    # 4. Cross-tenant global User.full_name protection.
    factory = get_session_factory()
    with factory() as session:
        other_company = Company(
            name="Other Corp",
            slug="other-corp-scim",
            tenant_key="other-corp-scim",
            company_type="law_firm",
            is_active=True,
        )
        session.add(other_company)
        session.flush()
        shared_user = User(
            email="cross@shared.org",
            full_name="Original Cross Tenant Name",
            password_hash=hash_password("StrongPass123!"),
            is_active=True,
        )
        session.add(shared_user)
        session.flush()
        session.add(
            CompanyMembership(
                company_id=other_company.id,
                user_id=shared_user.id,
                role=MembershipRole.MEMBER.value,
                is_active=True,
            )
        )
        session.commit()
        shared_user_id = shared_user.id

    scim_cross = client.post(
        "/api/enterprise-security/scim/v2/Users",
        headers=scim_headers,
        json={"userName": "cross@shared.org", "displayName": "Hijacked Name", "role": "member"},
    )
    assert scim_cross.status_code == 201, scim_cross.text
    with factory() as session:
        u = session.get(User, shared_user_id)
        assert u is not None
        assert u.full_name == "Original Cross Tenant Name"


def test_saml_xsw_and_oidc_fail_closed_and_owner_proof_wall_protections(
    client: TestClient,
) -> None:
    boot = bootstrap_company(client)
    owner_token = str(boot["access_token"])
    company_id = str(boot["company"]["id"])
    owner_mid = str(boot["membership"]["id"])

    pol = client.put(
        "/api/enterprise-security/iam-policy",
        headers=auth_headers(owner_token),
        json={
            "sso_protocol": "saml2",
            "idp_entity_id": "https://idp.okta.com/xsw",
            "oidc_issuer_url": "https://accounts.google.com",
            "oidc_client_id": "caseops-client-1",
            "verified_domains": ["asterlegal.in"],
        },
    )
    assert pol.status_code == 200
    sp_entity_id = pol.json()["sp_entity_id"]

    now = datetime.now(UTC)
    nb = (now - timedelta(minutes=2)).strftime("%Y-%m-%dT%H:%M:%SZ")
    noa = (now + timedelta(minutes=10)).strftime("%Y-%m-%dT%H:%M:%SZ")

    # SAML XML Signature Wrapping (2 assertions in one Response) -> 400.
    xsw_xml = (
        '<samlp:Response xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol" '
        'xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion">'
        "<saml:Assertion>"
        "<saml:Issuer>https://idp.okta.com/xsw</saml:Issuer>"
        "<saml:Subject><saml:NameID>victim@asterlegal.in</saml:NameID></saml:Subject>"
        f'<saml:Conditions NotBefore="{nb}" NotOnOrAfter="{noa}">'
        "<saml:AudienceRestriction>"
        f"<saml:Audience>{sp_entity_id}</saml:Audience>"
        "</saml:AudienceRestriction>"
        "</saml:Conditions>"
        "</saml:Assertion>"
        "<saml:Assertion>"
        "<saml:Issuer>https://idp.okta.com/xsw</saml:Issuer>"
        "<saml:Subject><saml:NameID>attacker@asterlegal.in</saml:NameID></saml:Subject>"
        "</saml:Assertion>"
        "</samlp:Response>"
    )
    xsw_resp = client.post(
        "/api/enterprise-security/saml/validate-assertion",
        headers=auth_headers(owner_token),
        json={"saml_xml": xsw_xml},
    )
    assert xsw_resp.status_code == 400

    # OIDC missing exp or email_verified=False -> 400 on /saml/validate-assertion.
    bad_oidc_claims = (
        {
            "iss": "https://accounts.google.com",
            "aud": "caseops-client-1",
            "email": "a@asterlegal.in",
            "email_verified": True,
        },
        {
            "iss": "https://accounts.google.com",
            "aud": "caseops-client-1",
            "email": "a@asterlegal.in",
            "email_verified": False,
            "exp": int(time.time()) + 300,
        },
    )
    for bad_claims in bad_oidc_claims:
        oidc_resp = client.post(
            "/api/enterprise-security/saml/validate-assertion",
            headers=auth_headers(owner_token),
            json={"oidc_id_token_claims": bad_claims},
        )
        assert oidc_resp.status_code == 400, oidc_resp.text

    # Owner-Proof active wall cannot be reset by a single actor or unilaterally deleted!
    matter_resp = client.post(
        "/api/matters",
        headers=auth_headers(owner_token),
        json={
            "title": "Walled M&A Deal",
            "matter_code": "SEC-WALL-001",
            "matter_type": "Corporate",
            "practice_area": "M&A",
            "forum_level": "high_court",
        },
    )
    assert matter_resp.status_code in (200, 201), matter_resp.text
    matter_id = matter_resp.json()["id"]

    factory = get_session_factory()
    with factory() as session:
        other_user = User(
            email="walled.team@asterlegal.in",
            full_name="Walled Team Member",
            password_hash=hash_password("StrongPass123!"),
            is_active=True,
        )
        session.add(other_user)
        session.flush()
        walled_mid_row = CompanyMembership(
            company_id=company_id,
            user_id=other_user.id,
            role=MembershipRole.ADMIN.value,
            is_active=True,
        )
        session.add(walled_mid_row)
        session.flush()
        team = Team(
            company_id=company_id,
            name="Conflicted Team",
            slug="conflicted-team",
            is_active=True,
        )
        session.add(team)
        session.flush()
        session.add(
            TeamMembership(
                team_id=team.id,
                membership_id=walled_mid_row.id,
            )
        )
        wall = EthicalWall(
            company_id=company_id,
            matter_id=matter_id,
            excluded_team_id=team.id,
            reason="Team conflict",
            created_by_membership_id=owner_mid,
        )
        session.add(wall)
        session.flush()
        from caseops_api.services.enterprise_iam_governance import _is_excluded_by_wall

        assert _is_excluded_by_wall(
            session,
            company_id=company_id,
            wall=wall,
            membership_id=walled_mid_row.id,
        )
        policy = EthicalWallCustodianPolicy(
            company_id=company_id,
            ethical_wall_id=wall.id,
            primary_custodian_membership_id=owner_mid,
            secondary_custodian_membership_id=walled_mid_row.id,
            enforce_on_owners=True,
            approval_status="active",
            second_approved_at=now,
        )
        session.add(policy)
        session.commit()
        wall_id = wall.id

    # Single-actor re-initiation on an active Owner-Proof wall -> 409.
    reset_resp = client.post(
        f"/api/enterprise-security/ethical-walls/{wall_id}/owner-proof/initiate",
        headers=auth_headers(owner_token),
        json={"reason": "Attempt unilateral reset"},
    )
    assert reset_resp.status_code == 409

    # Unilateral DELETE of an Owner-Proof ethical wall -> 409.
    del_resp = client.delete(
        f"/api/matters/{matter_id}/access/walls/{wall_id}",
        headers=auth_headers(owner_token),
    )
    assert del_resp.status_code == 409


def test_docx_zip_bomb_and_utf16_dtd_blocked(tmp_path: Path) -> None:
    bomb = _make_docx_zip_bomb()
    with pytest.raises(HTTPException) as bomb_exc:
        validate_docx_archive_bytes(bomb, filename="bomb.docx", scan_malware=False)
    assert bomb_exc.value.status_code == 422

    utf16_dtd = _make_docx_utf16_dtd()
    with pytest.raises(HTTPException) as dtd_exc:
        validate_docx_archive_bytes(utf16_dtd, filename="dtd.docx", scan_malware=False)
    assert dtd_exc.value.status_code == 422

    # Matters preview archive validator must also block UTF-16 DTDs via defusedxml.
    dtd_path = tmp_path / "utf16_dtd.docx"
    dtd_path.write_bytes(utf16_dtd)
    with pytest.raises(ValueError, match="DOCX XML|unsafe XML|Malformed"):
        _validate_docx_preview_archive(dtd_path)


def test_brief_analysis_redos_runs_in_linear_time() -> None:
    adversarial = ("A " * 4000) + "v. " + ("B " * 4000) + "supra, " + (" " * 4000) + "!"
    t0 = time.perf_counter()
    brief_analysis._PARTY_CITATION_RE.findall(adversarial)
    brief_analysis._TRAILING_PROSE_FROM_PARTY_B_RE.search(adversarial)
    brief_analysis._SUPRA_RE.findall(adversarial)
    elapsed = time.perf_counter() - t0
    assert elapsed < 0.25, f"Brief analysis regex took {elapsed:.3f}s (ReDoS regression)"


def test_market_standards_respects_ethical_wall_and_xlsx_neutralizes_formulas(
    client: TestClient,
) -> None:
    boot = bootstrap_company(client)
    owner_token = str(boot["access_token"])
    company_id = str(boot["company"]["id"])
    owner_mid = str(boot["membership"]["id"])

    # Create a second user (partner) who will be walled off from a sensitive matter.
    factory = get_session_factory()
    with factory() as session:
        partner_user = User(
            email="walled.partner@asterlegal.in",
            full_name="Walled Partner",
            password_hash=hash_password("StrongPass123!"),
            is_active=True,
        )
        session.add(partner_user)
        session.flush()
        partner_mem = CompanyMembership(
            company_id=company_id,
            user_id=partner_user.id,
            role=MembershipRole.PARTNER.value,
            is_active=True,
        )
        session.add(partner_mem)
        session.flush()
        partner_mid = partner_mem.id

        walled_matter = Matter(
            company_id=company_id,
            title="Top Secret Acquisition",
            matter_code="WALL-MKT-1",
            matter_type="Corporate",
            practice_area="M&A",
            forum_level=MatterForumLevel.HIGH_COURT,
            status="active",
            is_active=True,
        )
        session.add(walled_matter)
        session.flush()
        session.add(
            EthicalWall(
                company_id=company_id,
                matter_id=walled_matter.id,
                excluded_membership_id=partner_mid,
                reason="Confidential deal wall",
                created_by_membership_id=owner_mid,
            )
        )
        vault = Vault(
            company_id=company_id,
            linked_matter_id=walled_matter.id,
            created_by_membership_id=owner_mid,
            name="Secret Vault",
            vault_code="VLT-WALL-1",
            practice_type="ma_diligence",
        )
        session.add(vault)
        session.flush()
        doc = VaultDocument(
            company_id=company_id,
            vault_id=vault.id,
            uploaded_by_membership_id=owner_mid,
            folder_path="/",
            filename='=HYPERLINK("https://evil.test","Click").txt',
            content_type="text/plain",
            byte_size=12,
            content_sha256="a" * 64,
            storage_object_key="vaults/test/doc",
            page_count=1,
            char_count=12,
            extracted_text="Indemnity cap 99%",
            pages_json=[{"page": 1, "text": "Indemnity cap 99%"}],
            doc_classification="contract",
            processing_status="ready",
        )
        session.add(doc)
        session.flush()
        table = VaultReviewTable(
            company_id=company_id,
            vault_id=vault.id,
            created_by_membership_id=owner_mid,
            name="=CMD|' /C calc'!A0",
            template_key="custom",
            columns_json=[
                {
                    "key": "indemnity_cap",
                    "label": "Indemnity Cap",
                    "extraction_instructions": "Cap",
                }
            ],
        )
        session.add(table)
        session.flush()
        session.add(
            VaultExtractionCell(
                company_id=company_id,
                review_table_id=table.id,
                vault_document_id=doc.id,
                column_key="indemnity_cap",
                extracted_value="=99%",
                verbatim_quote="+SUM(1,2)",
                page_number=1,
                confidence=95,
                risk_level="high",
            )
        )
        session.commit()
        vault_id = vault.id
        table_id = table.id

    # 1. Login as walled partner -> Market Standards MUST NOT include the walled 99% cap.
    login_resp = client.post(
        "/api/auth/login",
        json={"email": "walled.partner@asterlegal.in", "password": "StrongPass123!"},
    )
    assert login_resp.status_code == 200
    partner_token = str(login_resp.json()["access_token"])

    walled_mkt = client.get(
        "/api/knowledge/market-standards?contract_type_key=spa",
        headers=auth_headers(partner_token),
    )
    assert walled_mkt.status_code == 200
    owner_mkt = client.get(
        "/api/knowledge/market-standards?contract_type_key=spa",
        headers=auth_headers(owner_token),
    )
    assert owner_mkt.status_code == 200

    assert owner_mkt.json()["vault_cell_sample_count"] == (
        walled_mkt.json()["vault_cell_sample_count"] + 1
    )
    walled_cap = next(
        m
        for m in walled_mkt.json()["numeric_benchmarks"]
        if m["metric_key"] == "indemnity_cap_pct"
    )
    owner_cap = next(
        m
        for m in owner_mkt.json()["numeric_benchmarks"]
        if m["metric_key"] == "indemnity_cap_pct"
    )
    assert owner_cap["sample_size"] == walled_cap["sample_size"] + 1

    # 2. Excel formula injection neutralization in Vault XLSX export.
    assert _safe_excel_val("=SUM(A1:A2)") == "'=SUM(A1:A2)"
    assert _safe_excel_val("+cmd") == "'+cmd"
    assert _safe_excel_val("-1+1") == "'-1+1"
    assert _safe_excel_val("@SUM(1)") == "'@SUM(1)"
    assert _safe_excel_val("\t=1") == "'\t=1"

    xlsx_resp = client.get(
        f"/api/vaults/{vault_id}/review-tables/{table_id}/export.xlsx",
        headers=auth_headers(owner_token),
    )
    assert xlsx_resp.status_code == 200
    wb = openpyxl.load_workbook(io.BytesIO(xlsx_resp.content))
    for ws in wb.worksheets:
        for row in ws.iter_rows():
            for cell in row:
                if isinstance(cell.value, str):
                    assert not cell.value.startswith(("=", "+", "-", "@")), (
                        f"Unescaped formula cell in {ws.title}: {cell.value!r}"
                    )


def test_verified_authority_cannot_be_rejected_and_tesseract_enforces_timeout(
    client: TestClient,
    tmp_path: Path,
) -> None:
    boot = bootstrap_company(client)
    owner_token = str(boot["access_token"])
    factory = get_session_factory()
    with factory() as session:
        doc = AuthorityDocument(
            canonical_key=f"{SOURCE_KEY}:sec-audit-1",
            title="Verified Landmark Judgment",
            source=SOURCE_KEY,
            adapter_name="indian_kanoon",
            court_name="Supreme Court of India",
            forum_level="supreme_court",
            document_type="judgment",
            summary="Verified landmark Supreme Court precedent.",
            content_hash="b" * 64,
            legal_review_status="verified",
        )
        session.add(doc)
        session.commit()
        doc_id = doc.id

    rej_resp = client.post(
        f"/api/authorities/documents/{doc_id}/legal-source-review",
        headers=auth_headers(owner_token),
        json={
            "decision": "reject",
            "expected_content_hash": "b" * 64,
            "note": "Tamper attempt against verified global record",
        },
    )
    assert rej_resp.status_code == 409, rej_resp.text

    # Tesseract subprocess timeout must pass timeout=60 and raise RuntimeError on TimeoutExpired.
    img = tmp_path / "page.png"
    img.write_bytes(b"\x89PNG\r\n\x1a\n")
    with patch.object(
        document_processing.subprocess,
        "run",
        side_effect=subprocess.TimeoutExpired(cmd=["tesseract"], timeout=60),
    ) as mock_run:
        with pytest.raises(RuntimeError, match="Tesseract OCR timed out"):
            document_processing._run_tesseract("/usr/bin/tesseract", img)
        assert mock_run.call_args.kwargs.get("timeout") == 60
