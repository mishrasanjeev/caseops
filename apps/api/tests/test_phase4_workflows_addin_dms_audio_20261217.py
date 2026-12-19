"""Phase 4 Parity Suite (2026-12-17): Temporal Agentic Workflows, No-Code Builder,
Microsoft Word & Outlook Office.js Add-in, Enterprise DMS/M365/eSign & Audio Transcripts.
"""

from __future__ import annotations

import hashlib
from datetime import UTC, datetime
from uuid import uuid4

from defusedxml import ElementTree as DefusedET
from fastapi.routing import APIRoute
from fastapi.testclient import TestClient

from caseops_api.api.routes import agentic_workflows as agentic_workflows_routes
from caseops_api.api.routes import office_and_dms as office_and_dms_routes
from caseops_api.core.security import create_access_token, hash_password
from caseops_api.db.models import (
    AuthorityCitation,
    AuthorityDocument,
    AuthorityDocumentChunk,
    AuthorityDocumentType,
    Communication,
    CompanyMembership,
    EthicalWall,
    Matter,
    MatterAccessGrant,
    MatterAccessLevel,
    MatterForumLevel,
    MatterNote,
    MembershipRole,
    User,
)
from caseops_api.db.session import get_session_factory
from caseops_api.services.agentic_workflows import CaseOpsLegalAgentDagWorkflow
from tests.test_auth_company import auth_headers, bootstrap_company
from tests.test_role_guards import MUTATING_METHODS, _is_guarded


def _ensure_phase4_routes_mounted(client: TestClient) -> None:
    app = client.app
    existing_paths = {getattr(r, "path", "") for r in app.routes}
    if "/api/agentic-workflows/catalog" not in existing_paths:
        app.include_router(
            agentic_workflows_routes.router,
            prefix="/api/agentic-workflows",
            tags=["agentic-workflows"],
        )
    if "/api/office-dms/addin/manifest.xml" not in existing_paths:
        app.include_router(
            office_and_dms_routes.router,
            prefix="/api/office-dms",
            tags=["office-dms"],
        )


def _create_member_token(
    *,
    company_id: str,
    role: MembershipRole,
    email: str,
) -> tuple[str, str]:
    """Create an active firm membership and return (membership_id, access_token)."""
    with get_session_factory()() as session:
        user = User(
            email=email,
            full_name=f"Test {role.value.title()}",
            password_hash=hash_password("MemberPass123!"),
            is_active=True,
        )
        session.add(user)
        session.flush()
        membership = CompanyMembership(
            company_id=company_id,
            user_id=user.id,
            role=role,
            is_active=True,
        )
        session.add(membership)
        session.commit()
        token = create_access_token(
            user_id=user.id,
            company_id=company_id,
            membership_id=membership.id,
            role=role.value,
        )
        return membership.id, token


def _create_matter(
    *,
    company_id: str,
    owner_membership_id: str,
    title: str = "Apex Infra v. Union of India",
    restricted_access: bool = False,
) -> str:
    with get_session_factory()() as session:
        matter = Matter(
            company_id=company_id,
            assignee_membership_id=owner_membership_id,
            responsible_lawyer_membership_id=owner_membership_id,
            title=title,
            matter_code=f"MAT-{str(uuid4())[:6].upper()}",
            client_name="Apex Infra Pvt Ltd",
            status="active",
            practice_area="Commercial Litigation",
            forum_level=MatterForumLevel.HIGH_COURT,
            court_name="High Court of Judicature at Bombay",
            restricted_access=restricted_access,
            is_active=True,
        )
        session.add(matter)
        session.commit()
        return matter.id


def test_phase4_mutating_routes_pass_role_guard_lint(client: TestClient) -> None:
    _ensure_phase4_routes_mounted(client)
    checked = 0
    for route in client.app.routes:
        if not isinstance(route, APIRoute):
            continue
        if not route.path.startswith(("/api/agentic-workflows", "/api/office-dms")):
            continue
        for method in route.methods or set():
            if method in MUTATING_METHODS:
                assert _is_guarded(route), f"Unguarded mutating route: {method} {route.path}"
                checked += 1
    assert checked >= 9


def test_25_builtin_workflows_temporal_defn_and_dag_cycle_rejection(
    client: TestClient,
    monkeypatch,
) -> None:
    _ensure_phase4_routes_mounted(client)
    boot = bootstrap_company(client)
    headers = auth_headers(str(boot["access_token"]))

    # Verify @workflow.defn registration on CaseOpsLegalAgentDagWorkflow
    assert hasattr(CaseOpsLegalAgentDagWorkflow, "__temporal_workflow_definition")

    cat_res = client.get("/api/agentic-workflows/catalog", headers=headers)
    assert cat_res.status_code == 200, cat_res.text
    catalog = cat_res.json()
    assert catalog["total_builtin_agents"] == 25
    assert len(catalog["agents"]) == 25
    assert set(catalog["supported_node_types"]) == {
        "document_ingest",
        "classify",
        "vault_extract",
        "hybrid_research",
        "shepards_verify",
        "playbook_redline",
        "draft_section",
        "conditional_branch",
        "human_approval_checkpoint",
    }

    by_category: dict[str, int] = {}
    for agent in catalog["agents"]:
        by_category[agent["category"]] = by_category.get(agent["category"], 0) + 1
    assert by_category == {
        "litigation": 7,
        "corporate_ma": 5,
        "contracting": 5,
        "ip_prosecution": 4,
        "regulatory_gc": 4,
    }

    # Verify CASEOPS_DURABLE_WORKFLOW_BACKEND=temporal mode reporting
    monkeypatch.setenv("CASEOPS_DURABLE_WORKFLOW_BACKEND", "temporal")
    temporal_cat = client.get("/api/agentic-workflows/catalog?category=litigation", headers=headers)
    assert temporal_cat.status_code == 200
    assert temporal_cat.json()["durable_backend_mode"] == "temporal"
    assert len(temporal_cat.json()["agents"]) == 7

    # Reject cyclic custom DAG (step_a -> step_b -> step_c -> step_a)
    cycle_res = client.post(
        "/api/agentic-workflows/templates",
        headers=headers,
        json={
            "name": "Cyclic Invalid Workflow",
            "category": "litigation",
            "description": "Should fail Kahn cycle detection",
            "steps": [
                {
                    "step_id": "step_a",
                    "node_type": "document_ingest",
                    "title": "Step A",
                    "depends_on": ["step_c"],
                },
                {
                    "step_id": "step_b",
                    "node_type": "classify",
                    "title": "Step B",
                    "depends_on": ["step_a"],
                },
                {
                    "step_id": "step_c",
                    "node_type": "draft_section",
                    "title": "Step C",
                    "depends_on": ["step_b"],
                },
            ],
        },
    )
    assert cycle_res.status_code == 422
    assert "cycle" in cycle_res.text.lower()

    # Reject unknown depends_on step_id
    missing_dep_res = client.post(
        "/api/agentic-workflows/templates",
        headers=headers,
        json={
            "name": "Missing Dependency Workflow",
            "category": "contracting",
            "description": "References ghost node",
            "steps": [
                {
                    "step_id": "ingest",
                    "node_type": "document_ingest",
                    "title": "Ingest",
                    "depends_on": ["ghost_node"],
                }
            ],
        },
    )
    assert missing_dep_res.status_code == 422

    # Save valid custom 9-node DAG template
    valid_tpl_res = client.post(
        "/api/agentic-workflows/templates",
        headers=headers,
        json={
            "name": "Full 9-Node Enterprise Legal DAG",
            "category": "contracting",
            "description": "Exercises all 9 typed DAG node executors with HITL checkpoint.",
            "steps": [
                {
                    "step_id": "n1",
                    "node_type": "document_ingest",
                    "title": "Ingest",
                    "depends_on": [],
                },
                {
                    "step_id": "n2",
                    "node_type": "classify",
                    "title": "Classify",
                    "depends_on": ["n1"],
                },
                {
                    "step_id": "n3",
                    "node_type": "vault_extract",
                    "title": "Extract",
                    "depends_on": ["n2"],
                },
                {
                    "step_id": "n4",
                    "node_type": "hybrid_research",
                    "title": "Research",
                    "depends_on": ["n3"],
                },
                {
                    "step_id": "n5",
                    "node_type": "shepards_verify",
                    "title": "Verify",
                    "depends_on": ["n4"],
                },
                {
                    "step_id": "n6",
                    "node_type": "playbook_redline",
                    "title": "Redline",
                    "depends_on": ["n3"],
                },
                {
                    "step_id": "n7",
                    "node_type": "conditional_branch",
                    "title": "Branch",
                    "depends_on": ["n5", "n6"],
                },
                {
                    "step_id": "n8",
                    "node_type": "human_approval_checkpoint",
                    "title": "Partner Gate",
                    "depends_on": ["n7"],
                },
                {
                    "step_id": "n9",
                    "node_type": "draft_section",
                    "title": "Draft",
                    "depends_on": ["n8"],
                },
            ],
        },
    )
    assert valid_tpl_res.status_code == 201, valid_tpl_res.text
    tpl = valid_tpl_res.json()
    assert tpl["topological_order"] == ["n1", "n2", "n3", "n4", "n5", "n6", "n7", "n8", "n9"]


def test_workflow_hitl_pause_partner_approve_reject_and_ethical_walls(
    client: TestClient,
) -> None:
    _ensure_phase4_routes_mounted(client)
    boot = bootstrap_company(client)
    company_id = str(boot["company"]["id"])  # type: ignore[index]
    owner_membership_id = str(boot["membership"]["id"])  # type: ignore[index]
    owner_headers = auth_headers(str(boot["access_token"]))

    associate_id, associate_token = _create_member_token(
        company_id=company_id,
        role=MembershipRole.MEMBER,
        email="associate@asterlegal.in",
    )
    associate_headers = auth_headers(associate_token)

    walled_admin_id, walled_admin_token = _create_member_token(
        company_id=company_id,
        role=MembershipRole.ADMIN,
        email="walled.admin@asterlegal.in",
    )
    walled_headers = auth_headers(walled_admin_token)

    matter_id = _create_matter(
        company_id=company_id,
        owner_membership_id=owner_membership_id,
    )
    with get_session_factory()() as session:
        session.add(
            EthicalWall(
                company_id=company_id,
                matter_id=matter_id,
                excluded_membership_id=walled_admin_id,
                reason="Conflict wall from prior firm",
                created_by_membership_id=owner_membership_id,
            )
        )
        session.commit()

    # Walled admin cannot launch workflow on walled Matter
    walled_attempt = client.post(
        "/api/agentic-workflows/runs",
        headers=walled_headers,
        json={
            "builtin_template_key": "anticipatory-bail-bnss-s482-pack",
            "matter_id": matter_id,
            "inputs": {"document_text": "FIR citing IPC Section 420 and CrPC Section 438."},
        },
    )
    assert walled_attempt.status_code == 404

    # Associate cannot pass auto_approve=True
    unauth_auto = client.post(
        "/api/agentic-workflows/runs",
        headers=associate_headers,
        json={
            "builtin_template_key": "anticipatory-bail-bnss-s482-pack",
            "matter_id": matter_id,
            "auto_approve": True,
            "inputs": {"document_text": "FIR citing IPC Section 420."},
        },
    )
    assert unauth_auto.status_code == 403

    # Associate launches workflow -> pauses at human_approval_checkpoint
    run_res = client.post(
        "/api/agentic-workflows/runs",
        headers=associate_headers,
        json={
            "builtin_template_key": "anticipatory-bail-bnss-s482-pack",
            "matter_id": matter_id,
            "inputs": {"document_text": "FIR citing IPC Section 420 and CrPC Section 438."},
        },
    )
    assert run_res.status_code == 201, run_res.text
    run_data = run_res.json()
    run_id = run_data["id"]
    assert run_data["status"] == "awaiting_approval"
    assert run_data["current_step_id"] == "partner_gate"
    assert run_data["temporal_workflow_id"].startswith("caseops-wf-")
    assert run_data["final_output_markdown"] is None

    # Associate cannot approve Partner HITL checkpoint
    assoc_approve = client.post(
        f"/api/agentic-workflows/runs/{run_id}/decision",
        headers=associate_headers,
        json={"approved": True, "note": "Trying self-approval"},
    )
    assert assoc_approve.status_code == 403

    # Walled admin cannot view or decide walled run
    assert (
        client.get(f"/api/agentic-workflows/runs/{run_id}", headers=walled_headers).status_code
        == 404
    )
    walled_list = client.get("/api/agentic-workflows/runs", headers=walled_headers)
    assert walled_list.status_code == 200
    assert walled_list.json()["runs"] == []

    # Partner/Owner approves -> downstream draft_section completes!
    approve_res = client.post(
        f"/api/agentic-workflows/runs/{run_id}/decision",
        headers=owner_headers,
        json={"approved": True, "note": "Verified BNSS s.482 grounds"},
    )
    assert approve_res.status_code == 200, approve_res.text
    completed = approve_res.json()
    assert completed["status"] == "completed"
    assert completed["current_step_id"] is None
    assert completed["approved_by_membership_id"] == owner_membership_id
    assert (
        "Anticipatory Bail Application under Section 482 BNSS" in completed["final_output_markdown"]
    )
    assert any(
        s["step_id"] == "draft_pack" and s["status"] == "completed"
        for s in completed["step_results"]
    )

    # Second run: test Partner rejection halts workflow without executing downstream draft_pack
    run2_res = client.post(
        "/api/agentic-workflows/runs",
        headers=owner_headers,
        json={
            "builtin_template_key": "vendor-msa-triage-auto-redline",
            "inputs": {
                "contract_text": "Vendor shall have unlimited liability in sole discretion."
            },
        },
    )
    assert run2_res.status_code == 201
    run2_id = run2_res.json()["id"]
    assert run2_res.json()["status"] == "awaiting_approval"

    reject_res = client.post(
        f"/api/agentic-workflows/runs/{run2_id}/decision",
        headers=owner_headers,
        json={"approved": False, "note": "Escalate liability cap to GC first"},
    )
    assert reject_res.status_code == 200
    rejected = reject_res.json()
    assert rejected["status"] == "rejected"
    assert not any(s["step_id"] == "draft_pack" for s in rejected["step_results"])
    assert "Halted at Partner Checkpoint" in rejected["final_output_markdown"]
    _ = associate_id


def test_office_addin_manifest_word_ooxml_citations_proofreader_and_outlook_filing(
    client: TestClient,
) -> None:
    _ensure_phase4_routes_mounted(client)
    boot = bootstrap_company(client)
    company_id = str(boot["company"]["id"])  # type: ignore[index]
    owner_membership_id = str(boot["membership"]["id"])  # type: ignore[index]
    headers = auth_headers(str(boot["access_token"]))

    # 1. Unified Word & Outlook Add-in XML Manifest validity via defusedxml
    manifest_res = client.get(
        "/api/office-dms/addin/manifest.xml?app_base_url=https://workspace.caseops.ai"
    )
    assert manifest_res.status_code == 200
    assert "application/xml" in manifest_res.headers["content-type"]
    xml_root = DefusedET.fromstring(manifest_res.text)
    assert xml_root.tag.endswith("OfficeApp")
    assert 'Host Name="Document"' in manifest_res.text
    assert 'Host Name="Mailbox"' in manifest_res.text
    assert "https://workspace.caseops.ai/office-addin/word" in manifest_res.text
    assert "https://workspace.caseops.ai/office-addin/outlook" in manifest_res.text
    assert "ReadWriteDocument" in manifest_res.text
    assert "ReadWriteMailbox" in manifest_res.text

    # 2. Word Playbook Review & valid OOXML tracked-change generation
    review_res = client.post(
        "/api/office-dms/addin/word/review",
        headers=headers,
        json={
            "document_text": (
                "1. Vendor shall have unlimited liability for consequential damages.\n"
                "2. Customer may in its sole discretion terminate at any time without notice.\n"
                "3. Employee agrees to a 5-year post-termination non-compete restraint of trade."
            ),
            "party_stance": "vendor",
            "contract_type": "msa",
        },
    )
    assert review_res.status_code == 200, review_res.text
    review_body = review_res.json()
    assert review_body["total_findings"] >= 3
    ooxml_pkg = review_body["combined_package_ooxml"]
    parsed_ooxml = DefusedET.fromstring(ooxml_pkg)
    assert parsed_ooxml.tag.endswith("package")
    assert "<w:del " in ooxml_pkg
    assert "<w:ins " in ooxml_pkg

    # 3. Word Citation, Quote & IPC->BNS Crosswalk Verifier
    good_quote = (
        "arbitral tribunal has jurisdiction to grant interim measures preserving subject matter"
    )
    with get_session_factory()() as session:
        good_auth = AuthorityDocument(
            id=str(uuid4()),
            source="ecourts-sc",
            adapter_name="phase4-test",
            court_name="Supreme Court of India",
            forum_level="supreme_court",
            document_type=AuthorityDocumentType.JUDGMENT.value,
            title="Sundaram Finance Ltd v. NEPC India Ltd",
            case_reference="(1999) 2 SCC 479",
            neutral_citation="1999 INSC 42",
            canonical_key=f"sc-good-{uuid4()}",
            content_hash=hashlib.sha256(b"good").hexdigest(),
            summary="Interim measures under Section 9 Arbitration Act.",
            document_text=f"It is settled that the {good_quote} under the Act.",
        )
        bad_auth = AuthorityDocument(
            id=str(uuid4()),
            source="ecourts-sc",
            adapter_name="phase4-test",
            court_name="Supreme Court of India",
            forum_level="supreme_court",
            document_type=AuthorityDocumentType.JUDGMENT.value,
            title="Bhatia International v. Bulk Trading SA",
            case_reference="(2002) 4 SCC 105",
            canonical_key=f"sc-overruled-{uuid4()}",
            content_hash=hashlib.sha256(b"bad").hexdigest(),
            summary="Part I applicability to foreign seated arbitration.",
            document_text="Part I applies to foreign seated arbitrations unless excluded.",
        )
        overruling_auth = AuthorityDocument(
            id=str(uuid4()),
            source="ecourts-sc",
            adapter_name="phase4-test",
            court_name="Supreme Court of India",
            forum_level="supreme_court",
            document_type=AuthorityDocumentType.JUDGMENT.value,
            title="Bharat Aluminium Co v. Kaiser Aluminium",
            case_reference="(2012) 9 SCC 552",
            canonical_key=f"sc-balco-{uuid4()}",
            content_hash=hashlib.sha256(b"balco").hexdigest(),
            summary="Constitutional Bench overruling Bhatia International.",
            document_text="Bhatia International is prospectively overruled.",
        )
        session.add_all([good_auth, bad_auth, overruling_auth])
        session.flush()
        session.add(
            AuthorityDocumentChunk(
                authority_document_id=good_auth.id,
                chunk_index=0,
                content=f"It is settled that the {good_quote} under the Act.",
                token_count=18,
            )
        )
        session.add(
            AuthorityCitation(
                id=str(uuid4()),
                source_authority_document_id=overruling_auth.id,
                cited_authority_document_id=bad_auth.id,
                citation_text="(2002) 4 SCC 105",
                normalized_reference="(2002) 4 SCC 105",
                treatment="overruled",
                treatment_confidence=0.98,
                treatment_evidence_text="Bhatia International is hereby overruled.",
                treatment_classified_at=datetime.now(UTC),
            )
        )
        session.commit()

    verify_res = client.post(
        "/api/office-dms/addin/word/verify-citations",
        headers=headers,
        json={
            "document_text": (
                f'In (1999) 2 SCC 479, the Court held "{good_quote}". '
                "Opponent cites (2002) 4 SCC 105 and (2099) 99 SCC 999 along with Section 420 IPC "
                'and claims "completely invented fabricated judicial '
                'quotation never written anywhere".'
            )
        },
    )
    assert verify_res.status_code == 200, verify_res.text
    v_data = verify_res.json()
    badges = {item["raw_reference"]: item["badge"] for item in v_data["items"]}
    assert badges["(1999) 2 SCC 479"] == "valid_good_law"
    assert badges["(2002) 4 SCC 105"] == "adverse_treatment"
    assert badges["(2099) 99 SCC 999"] == "unresolved_citation"
    assert badges["Section 420 IPC"] == "repealed_code_caution"
    assert v_data["badge_counts"]["unverified_quote"] >= 1
    assert v_data["badge_counts"]["valid_good_law"] >= 2

    # 4. Word Legal Proofreader (Undefined/Unused Defined Terms, Broken Cross-Refs, MM/DD/YYYY)
    proof_res = client.post(
        "/api/office-dms/addin/word/proofread",
        headers=headers,
        json={
            "document_text": (
                '1. Definitions. "Confidential Information" means technical data. '
                '"Orphaned Term" means Schedule X.\n'
                "1.1 Duties. Recipient shall protect Confidential Information "
                "and pay the Service Credits "
                "starting 12/25/2026 in accordance with Clause 14.3.\n"
                "14.1 Governing Law. Laws of India apply."
            )
        },
    )
    assert proof_res.status_code == 200, proof_res.text
    p_data = proof_res.json()
    categories = {iss["category"] for iss in p_data["issues"]}
    assert "unused_defined_term" in categories
    assert "undefined_defined_term" in categories
    assert "broken_cross_reference" in categories
    assert "ambiguous_date_format" in categories
    assert "25-12-2026" in p_data["auto_corrected_preview"]
    assert "Clause 14.1" in p_data["auto_corrected_preview"]

    # 5. Outlook Email-to-Matter Filing + Deadline Extraction + Ethical Wall Enforcement
    matter_id = _create_matter(
        company_id=company_id,
        owner_membership_id=owner_membership_id,
    )
    outlook_res = client.post(
        "/api/office-dms/addin/outlook/file-email",
        headers=headers,
        json={
            "matter_id": matter_id,
            "subject": "High Court Listing Notice — Hearing on 24-12-2026",
            "sender": "registrar@bombayhc.example.in",
            "received_at_iso": "2026-12-17T09:30:00Z",
            "body_text": (
                "Matter is listed for hearing on 24-12-2026.\n"
                "Statutory limitation deadline for rejoinder expires on 30-12-2026.\n"
                "Please file convenience compilation before Bench II."
            ),
            "attachment_names": ["Order_17_12_2026.pdf", "Legacy_Macro.docm"],
        },
    )
    assert outlook_res.status_code == 201, outlook_res.text
    filed = outlook_res.json()
    assert filed["matter_id"] == matter_id
    kinds = {d["kind"]: d["display_date_dmy"] for d in filed["extracted_deadlines"]}
    assert kinds["hearing_date"] == "24-12-2026"
    assert kinds["statutory_limitation"] == "30-12-2026"
    att_flags = {a["filename"]: a["risk_flag"] for a in filed["attachment_summaries"]}
    assert att_flags["Order_17_12_2026.pdf"] == "clean_legal_format"
    assert att_flags["Legacy_Macro.docm"] == "macro_or_archive_caution"

    with get_session_factory()() as session:
        assert session.get(Communication, filed["communication_id"]) is not None
        assert session.get(MatterNote, filed["matter_note_id"]) is not None


def test_enterprise_dms_ethical_wall_acl_mirroring_esign_gdrive_and_audio_transcripts(
    client: TestClient,
) -> None:
    _ensure_phase4_routes_mounted(client)
    boot = bootstrap_company(client)
    company_id = str(boot["company"]["id"])  # type: ignore[index]
    owner_membership_id = str(boot["membership"]["id"])  # type: ignore[index]
    headers = auth_headers(str(boot["access_token"]))

    granted_member_id, _ = _create_member_token(
        company_id=company_id,
        role=MembershipRole.MEMBER,
        email="granted.counsel@asterlegal.in",
    )
    walled_member_id, walled_token = _create_member_token(
        company_id=company_id,
        role=MembershipRole.MEMBER,
        email="walled.counsel@asterlegal.in",
    )
    walled_headers = auth_headers(walled_token)

    matter_id = _create_matter(
        company_id=company_id,
        owner_membership_id=owner_membership_id,
        restricted_access=True,
    )
    with get_session_factory()() as session:
        session.add(
            MatterAccessGrant(
                company_id=company_id,
                matter_id=matter_id,
                membership_id=granted_member_id,
                access_level=MatterAccessLevel.EDIT,
                granted_by_membership_id=owner_membership_id,
            )
        )
        session.add(
            EthicalWall(
                company_id=company_id,
                matter_id=matter_id,
                excluded_membership_id=walled_member_id,
                reason="Lateral hire conflict screen",
                created_by_membership_id=owner_membership_id,
            )
        )
        session.commit()

    # 1. Configure iManage, NetDocuments & SharePoint connectors with Ethical-Wall ACL Mirroring
    for provider, name in (
        ("imanage_work", "iManage Work 10 Cloud"),
        ("netdocuments", "NetDocuments Enterprise"),
        ("m365_sharepoint", "M365 SharePoint Matter Sites"),
    ):
        put_res = client.put(
            f"/api/office-dms/connectors/{provider}",
            headers=headers,
            json={
                "display_name": name,
                "status": "active",
                "endpoint_url": f"https://{provider}.example.com/api",
                "tenant_external_id": "TENANT-IN-99",
                "mirror_ethical_walls": True,
                "settings_json": {"client_secret": "super-secret-value"},
            },
        )
        assert put_res.status_code == 200, put_res.text
        # Secret values in settings_json must be redacted before persistence!
        assert put_res.json()["settings_json"]["client_secret"] == "[redacted-secret]"

    list_conn = client.get("/api/office-dms/connectors", headers=headers)
    assert list_conn.status_code == 200
    assert len(list_conn.json()["connectors"]) == 3

    # Sync preview mirrors EthicalWall exclusions + MatterAccessGrant inclusions
    sync_res = client.post(
        "/api/office-dms/connectors/imanage_work/sync",
        headers=headers,
        json={"matter_id": matter_id},
    )
    assert sync_res.status_code == 200, sync_res.text
    acl = sync_res.json()["ethical_wall_acl"]
    assert acl["restricted_access"] is True
    assert walled_member_id in acl["excluded_membership_ids"]
    assert granted_member_id in acl["granted_membership_ids"]
    assert walled_member_id not in acl["granted_membership_ids"]
    assert len(acl["policy_digest_sha256"]) == 64

    # Check-in v1 and v2 to NetDocuments + verify walled user blocked
    v1_res = client.post(
        "/api/office-dms/connectors/netdocuments/dms-checkin",
        headers=headers,
        json={
            "matter_id": matter_id,
            "document_title": "SPA Redline",
            "filename": "SPA_Redline.docx",
            "content_text_or_ooxml": "Version 1 body",
        },
    )
    assert v1_res.status_code == 201, v1_res.text
    assert v1_res.json()["version_number"] == 1
    assert v1_res.json()["ethical_wall_acl_mirrored"] is True

    v2_res = client.post(
        "/api/office-dms/connectors/netdocuments/dms-checkin",
        headers=headers,
        json={
            "matter_id": matter_id,
            "document_title": "SPA Redline",
            "filename": "SPA_Redline.docx",
            "content_text_or_ooxml": "Version 2 body",
        },
    )
    assert v2_res.status_code == 201
    assert v2_res.json()["version_number"] == 2

    walled_checkin = client.post(
        "/api/office-dms/connectors/netdocuments/dms-checkin",
        headers=walled_headers,
        json={
            "matter_id": matter_id,
            "document_title": "SPA Redline",
            "filename": "SPA_Redline.docx",
            "content_text_or_ooxml": "Blocked attempt",
        },
    )
    assert walled_checkin.status_code == 404

    # 2. Google Workspace Native Export Mapping (DOCX, XLSX, PDF)
    gmap_res = client.get("/api/office-dms/gdrive/export-map", headers=headers)
    assert gmap_res.status_code == 200
    gmap = {item["source_mime_type"]: item["target_format"] for item in gmap_res.json()["exports"]}
    assert gmap["application/vnd.google-apps.document"] == "DOCX"
    assert gmap["application/vnd.google-apps.spreadsheet"] == "XLSX"
    assert gmap["application/vnd.google-apps.presentation"] == "PDF"

    # 3. DocuSign & Aadhaar eSign Envelope Handoff (+ UIDAI 12-digit rejection)
    bad_aadhaar = client.post(
        "/api/office-dms/esign/handoff",
        headers=headers,
        json={
            "provider_key": "aadhaar_esign",
            "document_title": "Loan Facility Agreement",
            "signers": [
                {
                    "name": "Rohan Kulkarni",
                    "email": "rohan@borrower.example.in",
                    "aadhaar_virtual_id_last4": "123456789012",
                }
            ],
        },
    )
    assert bad_aadhaar.status_code == 422

    aadhaar_res = client.post(
        "/api/office-dms/esign/handoff",
        headers=headers,
        json={
            "provider_key": "aadhaar_esign",
            "matter_id": matter_id,
            "document_title": "Loan Facility Agreement",
            "document_text": "Executed at Mumbai with Maharashtra e-Stamp.",
            "estamp_state_code": "MH",
            "signers": [
                {
                    "name": "Rohan Kulkarni",
                    "email": "rohan@borrower.example.in",
                    "aadhaar_virtual_id_last4": "7741",
                }
            ],
        },
    )
    assert aadhaar_res.status_code == 201, aadhaar_res.text
    assert aadhaar_res.json()["signers"][0]["masked_vid"] == "XXXX-XXXX-7741"
    assert aadhaar_res.json()["compliance_profile"]["uidai_redaction_enforced"] is True

    docusign_res = client.post(
        "/api/office-dms/esign/handoff",
        headers=headers,
        json={
            "provider_key": "docusign",
            "document_title": "Cross-Border SaaS Order Form",
            "signers": [{"name": "Priya Nair", "email": "priya@customer.example.in"}],
        },
    )
    assert docusign_res.status_code == 201
    assert docusign_res.json()["provider_key"] == "docusign"

    # 4. Audio & Deposition Transcript Intelligence ([MM:SS] diarization + Indic + contradiction)
    vtt_payload = (
        "WEBVTT\n\n"
        "00:00:45.000 --> 00:01:02.000\n"
        "<v Senior Counsel>Did your company inspect the defective turbine batch on 14-08-2026?\n\n"
        "00:01:25.000 --> 00:01:42.000\n"
        "<v Witness DW-1>We never inspected the defective turbine batch at the Pune warehouse.\n"
    )
    pleading_text = (
        "Para 9 of Counter-Claim: Witness DW-1 personally inspected the defective turbine batch "
        "at the Pune warehouse on 14-08-2026."
    )
    tr_res = client.post(
        "/api/agentic-workflows/audio-transcripts",
        headers=headers,
        json={
            "title": "Arbitration Sitting #4 — DW-1 Cross-Examination",
            "recording_kind": "arbitration_sitting",
            "language_code": "hi-IN",
            "matter_id": matter_id,
            "media_filename": "sitting4_dw1.vtt",
            "transcript_or_caption_text": vtt_payload,
            "pleading_reference_text": pleading_text,
        },
    )
    assert tr_res.status_code == 201, tr_res.text
    tr = tr_res.json()
    assert len(tr["segments"]) == 2
    assert tr["segments"][0]["timestamp_label"] == "[00:45]"
    assert tr["segments"][0]["speaker"] == "Senior Counsel"
    assert tr["segments"][1]["timestamp_label"] == "[01:25]"
    assert tr["segments"][1]["speaker"] == "Witness DW-1"
    assert len(tr["contradictions"]) >= 1
    assert tr["contradictions"][0]["timestamp_label"] == "[01:25]"
    assert tr["contradictions"][0]["conflict_type"] == "polarity_reversal"

    # Search returns exact [01:25] speaker hit for authorized user, 0 hits / 404 for walled user
    search_ok = client.get(
        "/api/agentic-workflows/audio-transcripts/search?q=Pune+warehouse",
        headers=headers,
    )
    assert search_ok.status_code == 200
    assert search_ok.json()["total_hits"] == 1
    assert search_ok.json()["hits"][0]["timestamp_label"] == "[01:25]"

    search_walled = client.get(
        "/api/agentic-workflows/audio-transcripts/search?q=Pune+warehouse",
        headers=walled_headers,
    )
    assert search_walled.status_code == 200
    assert search_walled.json()["total_hits"] == 0
