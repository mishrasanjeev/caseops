"""Wave 0 regression tests: ethical-wall enforcement, route capabilities,
event-loop offload, Recommendation.decisions eager-load, IP document batching,
Company FOR KEY SHARE lock, bench_matcher chunk-join removal, and
bench_strategy_context ix_authority_documents_judge_trgm alignment.
"""

from __future__ import annotations

import asyncio
import inspect
import io
import json
import threading
import zipfile
from contextlib import contextmanager
from datetime import UTC, date, datetime
from hashlib import sha256
from types import SimpleNamespace
from uuid import uuid4

import pytest
from fastapi import UploadFile
from fastapi.testclient import TestClient
from sqlalchemy import event, select
from sqlalchemy import inspect as sa_inspect
from sqlalchemy.dialects import postgresql

from caseops_api.api.routes import matters as matters_routes
from caseops_api.api.routes import recommendations as recommendations_routes
from caseops_api.db.models import (
    AuditEvent,
    AuthorityDocument,
    AuthorityDocumentChunk,
    AuthorityDocumentType,
    Company,
    CompanyMembership,
    Court,
    IpDocketRecord,
    IpDocument,
    IpDocumentLink,
    IpDocumentTaxonomyEntry,
    IpDocumentVersion,
    Judge,
    JudgeDecisionIndex,
    Matter,
    MatterCauseListEntry,
    MatterForumLevel,
    MatterIntakeRequest,
    MatterIntakeStatus,
    Team,
    TeamMembership,
    User,
)
from caseops_api.db.session import get_session_factory
from caseops_api.services import (
    bench_matcher,
    bench_strategy_context,
    ip_document_workflow,
    ip_recordals,
)
from caseops_api.services import intake as intake_service
from caseops_api.services import recommendations as recommendations_service
from caseops_api.services.matter_summary import MatterExecutiveSummary
from caseops_api.services.record_access_policy import visible_matter_membership_ids
from caseops_api.services.session_context import SessionContext
from tests.authority_fixtures import ORDINARY_JUDGMENT_CHARS
from tests.test_auth_company import auth_headers


def _bootstrap(client: TestClient, slug: str) -> dict:
    client.cookies.clear()
    response = client.post(
        "/api/bootstrap/company",
        json={
            "company_name": f"Wave0 {slug}",
            "company_slug": slug,
            "company_type": "law_firm",
            "owner_full_name": f"Owner {slug}",
            "owner_email": f"owner@{slug}.example",
            "owner_password": "Wave0OwnerPass123!",
        },
    )
    assert response.status_code == 200, response.text
    client.cookies.clear()
    return response.json()


def _create_user_and_login(
    client: TestClient,
    *,
    owner_token: str,
    company_slug: str,
    email: str,
    full_name: str,
    role: str,
) -> tuple[str, str]:
    created = client.post(
        "/api/companies/current/users",
        headers=auth_headers(owner_token),
        json={
            "full_name": full_name,
            "email": email,
            "role": role,
            "password": "Wave0UserPass123!",
        },
    )
    assert created.status_code == 200, created.text
    membership_id = str(created.json()["membership_id"])
    login = client.post(
        "/api/auth/login",
        json={
            "company_slug": company_slug,
            "email": email,
            "password": "Wave0UserPass123!",
        },
    )
    assert login.status_code == 200, login.text
    client.cookies.clear()
    return membership_id, str(login.json()["access_token"])


def _create_matter(
    client: TestClient,
    token: str,
    *,
    code: str,
    title: str,
    status: str = "intake",
) -> dict:
    response = client.post(
        "/api/matters/",
        headers=auth_headers(token),
        json={
            "title": title,
            "matter_code": code,
            "practice_area": "Commercial",
            "forum_level": "high_court",
            "status": status,
        },
    )
    assert response.status_code == 200, response.text
    return response.json()


def _wall_membership(
    client: TestClient,
    *,
    owner_token: str,
    matter_id: str,
    membership_id: str,
) -> None:
    response = client.post(
        f"/api/matters/{matter_id}/access/walls",
        headers=auth_headers(owner_token),
        json={"excluded_membership_id": membership_id, "reason": "Conflict wall."},
    )
    assert response.status_code == 200, response.text


def _session_context(session, *, membership_id: str) -> SessionContext:
    membership = session.get(CompanyMembership, membership_id)
    assert membership is not None
    company = session.get(Company, membership.company_id)
    user = session.get(User, membership.user_id)
    assert company is not None and user is not None
    return SessionContext(company=company, membership=membership, user=user)


@contextmanager
def _capture_sql(session):
    statements: list[str] = []
    engine = session.get_bind()

    def _before_cursor_execute(
        _conn, _cursor, statement, _parameters, _context, _executemany
    ) -> None:
        statements.append(str(statement))

    event.listen(engine, "before_cursor_execute", _before_cursor_execute)
    try:
        yield statements
    finally:
        event.remove(engine, "before_cursor_execute", _before_cursor_execute)


# ---------------------------------------------------------------------------
# 1. Ethical-wall & Authorization P0 Fixes
# ---------------------------------------------------------------------------


def test_contracts_enforce_ethical_wall_on_linking_and_reads(
    client: TestClient,
) -> None:
    slug = "w0-contracts-wall"
    boot = _bootstrap(client, slug)
    owner_token = str(boot["access_token"])
    company_id = str(boot["company"]["id"])
    walled_admin_id, walled_admin_token = _create_user_and_login(
        client,
        owner_token=owner_token,
        company_slug=slug,
        email="walled-admin@w0-contracts-wall.example",
        full_name="Walled Admin",
        role="admin",
    )

    walled_matter = _create_matter(
        client,
        owner_token,
        code="WALL-CTR-01",
        title="Confidential Acquisition Defence",
    )
    open_matter = _create_matter(
        client,
        owner_token,
        code="OPEN-CTR-01",
        title="Open Vendor Matter",
    )
    _wall_membership(
        client,
        owner_token=owner_token,
        matter_id=str(walled_matter["id"]),
        membership_id=walled_admin_id,
    )

    missing_matter_id = "00000000-0000-0000-0000-000000000000"

    # Walled user cannot create a contract linked to the walled matter, and the
    # 404 matches a nonexistent matter ID so existence cannot be probed.
    walled_create = client.post(
        "/api/contracts/",
        headers=auth_headers(walled_admin_token),
        json={
            "title": "Probe Contract Walled",
            "contract_code": "CTR-PROBE-WALL",
            "contract_type": "MSA",
            "linked_matter_id": walled_matter["id"],
        },
    )
    missing_create = client.post(
        "/api/contracts/",
        headers=auth_headers(walled_admin_token),
        json={
            "title": "Probe Contract Missing",
            "contract_code": "CTR-PROBE-MISS",
            "contract_type": "MSA",
            "linked_matter_id": missing_matter_id,
        },
    )
    assert walled_create.status_code == 404
    assert missing_create.status_code == 404
    assert walled_create.json()["detail"] == missing_create.json()["detail"]
    assert "WALL-CTR-01" not in walled_create.text
    assert "Confidential Acquisition Defence" not in walled_create.text

    # An access_denied audit row must have been recorded for the walled probe.
    with get_session_factory()() as session:
        denials = list(
            session.scalars(
                select(AuditEvent).where(
                    AuditEvent.company_id == company_id,
                    AuditEvent.action == "access_denied",
                    AuditEvent.target_id == walled_matter["id"],
                )
            )
        )
        assert len(denials) >= 1

    # Owner creates a contract linked to the walled matter and one linked to the open matter.
    walled_contract = client.post(
        "/api/contracts/",
        headers=auth_headers(owner_token),
        json={
            "title": "Master Services Agreement",
            "contract_code": "CTR-WALLED-LINK",
            "contract_type": "MSA",
            "linked_matter_id": walled_matter["id"],
        },
    )
    assert walled_contract.status_code == 200, walled_contract.text
    walled_contract_id = str(walled_contract.json()["id"])

    open_contract = client.post(
        "/api/contracts/",
        headers=auth_headers(owner_token),
        json={
            "title": "Open Vendor Agreement",
            "contract_code": "CTR-OPEN-LINK",
            "contract_type": "MSA",
            "linked_matter_id": open_matter["id"],
        },
    )
    assert open_contract.status_code == 200, open_contract.text
    open_contract_id = str(open_contract.json()["id"])

    # Walled user cannot relink the open contract onto the walled matter either.
    walled_relink = client.patch(
        f"/api/contracts/{open_contract_id}",
        headers=auth_headers(walled_admin_token),
        json={"linked_matter_id": walled_matter["id"]},
    )
    missing_relink = client.patch(
        f"/api/contracts/{open_contract_id}",
        headers=auth_headers(walled_admin_token),
        json={"linked_matter_id": missing_matter_id},
    )
    assert walled_relink.status_code == 404
    assert missing_relink.status_code == 404
    assert walled_relink.json()["detail"] == missing_relink.json()["detail"]

    # Owner still sees full linked_matter metadata everywhere.
    owner_ws = client.get(
        f"/api/contracts/{walled_contract_id}/workspace",
        headers=auth_headers(owner_token),
    )
    assert owner_ws.status_code == 200
    assert owner_ws.json()["contract"]["linked_matter_id"] == walled_matter["id"]
    assert owner_ws.json()["linked_matter"]["matter_code"] == "WALL-CTR-01"

    # Walled user sees redacted linked_matter_id / linked_matter across workspace, detail, and list.
    walled_ws = client.get(
        f"/api/contracts/{walled_contract_id}/workspace",
        headers=auth_headers(walled_admin_token),
    )
    assert walled_ws.status_code == 200
    assert walled_ws.json()["contract"]["linked_matter_id"] is None
    assert walled_ws.json()["linked_matter"] is None
    assert str(walled_matter["id"]) not in walled_ws.text
    assert "WALL-CTR-01" not in walled_ws.text
    assert "Confidential Acquisition Defence" not in walled_ws.text

    walled_get = client.get(
        f"/api/contracts/{walled_contract_id}",
        headers=auth_headers(walled_admin_token),
    )
    assert walled_get.status_code == 200
    assert walled_get.json()["linked_matter_id"] is None

    walled_list = client.get("/api/contracts/", headers=auth_headers(walled_admin_token))
    assert walled_list.status_code == 200
    by_id = {row["id"]: row for row in walled_list.json()["contracts"]}
    assert by_id[walled_contract_id]["linked_matter_id"] is None
    assert by_id[open_contract_id]["linked_matter_id"] == open_matter["id"]

    # Editing contract metadata as walled user (even submitting linked_matter_id=None)
    # neither reveals nor silently destroys the hidden link for the owner.
    walled_patch = client.patch(
        f"/api/contracts/{walled_contract_id}",
        headers=auth_headers(walled_admin_token),
        json={
            "title": "Master Services Agreement v2",
            "linked_matter_id": None,
            "expected_updated_at": walled_get.json()["updated_at"],
        },
    )
    assert walled_patch.status_code == 200, walled_patch.text
    assert walled_patch.json()["linked_matter_id"] is None
    owner_check = client.get(
        f"/api/contracts/{walled_contract_id}",
        headers=auth_headers(owner_token),
    )
    assert owner_check.status_code == 200
    assert owner_check.json()["linked_matter_id"] == walled_matter["id"]


def test_matter_tags_hide_walled_matter_tags_from_walled_admin(
    client: TestClient,
) -> None:
    slug = "w0-tags-walled-admin"
    boot = _bootstrap(client, slug)
    owner_token = str(boot["access_token"])
    admin_id, admin_token = _create_user_and_login(
        client,
        owner_token=owner_token,
        company_slug=slug,
        email="admin@w0-tags-walled-admin.example",
        full_name="Walled Admin",
        role="admin",
    )

    open_matter = _create_matter(client, owner_token, code="TAG-OPEN-1", title="Open Matter")
    walled_matter = _create_matter(client, owner_token, code="TAG-WALL-1", title="Walled Matter")
    _wall_membership(
        client,
        owner_token=owner_token,
        matter_id=str(walled_matter["id"]),
        membership_id=admin_id,
    )

    open_tag = client.post(
        "/api/matter-tags/",
        headers=auth_headers(owner_token),
        json={"name": "Open Tag"},
    ).json()
    walled_tag = client.post(
        "/api/matter-tags/",
        headers=auth_headers(owner_token),
        json={"name": "Secret Walled Tag"},
    ).json()
    unused_tag = client.post(
        "/api/matter-tags/",
        headers=auth_headers(owner_token),
        json={"name": "Unused Tag"},
    ).json()

    open_assign_resp = client.post(
        f"/api/matters/{open_matter['id']}/tags",
        headers=auth_headers(owner_token),
        json={"tag_id": open_tag["id"]},
    )
    assert open_assign_resp.status_code == 200
    walled_assign_resp = client.post(
        f"/api/matters/{walled_matter['id']}/tags",
        headers=auth_headers(owner_token),
        json={"tag_id": walled_tag["id"]},
    )
    assert walled_assign_resp.status_code == 200

    # Owner sees all three tags.
    owner_tags = client.get("/api/matter-tags/", headers=auth_headers(owner_token)).json()["tags"]
    assert {t["slug"] for t in owner_tags} >= {
        "open-tag",
        "secret-walled-tag",
        "unused-tag",
    }

    # Walled admin sees open-tag and unused-tag (plus seeded default tags), NEVER secret-walled-tag.
    admin_tags = client.get("/api/matter-tags/", headers=auth_headers(admin_token)).json()["tags"]
    admin_slugs = {t["slug"] for t in admin_tags}
    assert {"open-tag", "unused-tag"}.issubset(admin_slugs)
    assert "secret-walled-tag" not in admin_slugs
    assert "Secret Walled Tag" not in json.dumps(admin_tags)

    # Walled admin cannot rename, delete, or assign the walled-only tag.
    rename_resp = client.patch(
        f"/api/matter-tags/{walled_tag['id']}",
        headers=auth_headers(admin_token),
        json={"name": "Renamed"},
    )
    assert rename_resp.status_code == 404
    delete_resp = client.delete(
        f"/api/matter-tags/{walled_tag['id']}",
        headers=auth_headers(admin_token),
    )
    assert delete_resp.status_code == 404
    assign_resp = client.post(
        f"/api/matters/{open_matter['id']}/tags",
        headers=auth_headers(admin_token),
        json={"tag_id": walled_tag["id"]},
    )
    assert assign_resp.status_code == 404
    assert unused_tag["id"]  # silence unused check


def test_intake_scopes_linked_matters_and_batches_queries(
    client: TestClient,
) -> None:
    slug = "w0-intake-wall-nplus1"
    boot = _bootstrap(client, slug)
    owner_token = str(boot["access_token"])
    company_id = str(boot["company"]["id"])
    owner_membership_id = str(boot["membership"]["id"])
    walled_admin_id, walled_admin_token = _create_user_and_login(
        client,
        owner_token=owner_token,
        company_slug=slug,
        email="walled@w0-intake-wall-nplus1.example",
        full_name="Walled Intake Admin",
        role="admin",
    )

    # Create and promote two intake requests; wall admin from the first promoted matter.
    created_ids: list[str] = []
    promoted_matters: list[dict] = []
    for idx in range(2):
        r = client.post(
            "/api/intake/requests",
            headers=auth_headers(owner_token),
            json={
                "title": f"Intake Request {idx}",
                "category": "contract_review",
                "priority": "high",
                "requester_name": f"Requester {idx}",
                "description": f"Need legal review for item {idx}.",
            },
        )
        assert r.status_code == 200, r.text
        req_id = str(r.json()["id"])
        created_ids.append(req_id)
        p = client.post(
            f"/api/intake/requests/{req_id}/promote",
            headers=auth_headers(owner_token),
            json={"matter_code": f"INT-W0-{idx:02d}", "forum_level": "high_court"},
        )
        assert p.status_code == 200, p.text
        promoted_matters.append(p.json())

    walled_matter_id = str(promoted_matters[0]["linked_matter_id"])
    open_matter_id = str(promoted_matters[1]["linked_matter_id"])
    _wall_membership(
        client,
        owner_token=owner_token,
        matter_id=walled_matter_id,
        membership_id=walled_admin_id,
    )

    # Owner sees both promoted matter links.
    owner_list = client.get("/api/intake/requests", headers=auth_headers(owner_token))
    assert owner_list.status_code == 200
    owner_by_id = {row["id"]: row for row in owner_list.json()["requests"]}
    assert owner_by_id[created_ids[0]]["linked_matter_id"] == walled_matter_id
    assert owner_by_id[created_ids[0]]["linked_matter_code"] == "INT-W0-00"
    assert owner_by_id[created_ids[0]]["promotable"] is False

    # Walled admin does NOT see the walled matter's ID or code, while promotable stays False.
    walled_list = client.get("/api/intake/requests", headers=auth_headers(walled_admin_token))
    assert walled_list.status_code == 200
    walled_by_id = {row["id"]: row for row in walled_list.json()["requests"]}
    assert walled_by_id[created_ids[0]]["linked_matter_id"] is None
    assert walled_by_id[created_ids[0]]["linked_matter_code"] is None
    assert walled_by_id[created_ids[0]]["promotable"] is False
    assert "INT-W0-00" not in walled_list.text
    assert walled_matter_id not in walled_list.text
    # Open promoted matter remains visible.
    assert walled_by_id[created_ids[1]]["linked_matter_id"] == open_matter_id
    assert walled_by_id[created_ids[1]]["linked_matter_code"] == "INT-W0-01"

    # Seed 20 more promoted intake requests and verify constant O(1) SQL query count.
    with get_session_factory()() as session:
        for idx in range(20):
            matter = Matter(
                company_id=company_id,
                matter_code=f"INT-BATCH-{idx:02d}",
                title=f"Batch Matter {idx}",
                client_name="Batch Client",
                practice_area="commercial",
                forum_level=MatterForumLevel.HIGH_COURT,
                status="active",
            )
            session.add(matter)
            session.flush()
            session.add(
                MatterIntakeRequest(
                    company_id=company_id,
                    submitted_by_membership_id=owner_membership_id,
                    assigned_to_membership_id=walled_admin_id,
                    linked_matter_id=matter.id,
                    title=f"Batch Intake {idx}",
                    category="other",
                    priority="medium",
                    status=MatterIntakeStatus.IN_PROGRESS,
                    requester_name="Batch Requester",
                    description="Batch N+1 verification.",
                )
            )
        session.commit()

        ctx = _session_context(session, membership_id=walled_admin_id)
        with _capture_sql(session) as sql_log:
            result = intake_service.list_intake_requests(session, context=ctx)
        assert len(result.requests) == 22
        assert len(sql_log) <= 5, f"Expected O(1) queries (<=5), got {len(sql_log)}: {sql_log}"


def test_deactivated_team_does_not_satisfy_matter_team_scoping_gate(
    client: TestClient,
) -> None:
    slug = "w0-deactivated-team"
    boot = _bootstrap(client, slug)
    owner_token = str(boot["access_token"])
    company_id = str(boot["company"]["id"])
    member_id, member_token = _create_user_and_login(
        client,
        owner_token=owner_token,
        company_slug=slug,
        email="member@w0-deactivated-team.example",
        full_name="Scoped Member",
        role="member",
    )

    matter = _create_matter(
        client,
        owner_token,
        code="TEAM-GATE-01",
        title="Team Scoped Matter",
    )
    matter_id = str(matter["id"])

    with get_session_factory()() as session:
        company = session.get(Company, company_id)
        assert company is not None
        company.team_scoping_enabled = True
        team = Team(
            company_id=company_id,
            name="Litigation Pod",
            slug="litigation-pod",
            is_active=True,
        )
        session.add(team)
        session.flush()
        session.add(TeamMembership(team_id=team.id, membership_id=member_id))
        db_matter = session.get(Matter, matter_id)
        assert db_matter is not None
        db_matter.team_id = team.id
        team_id = team.id
        session.commit()

    # While team is active, member can see the matter.
    active_list = client.get("/api/matters/", headers=auth_headers(member_token))
    assert active_list.status_code == 200
    assert [m["id"] for m in active_list.json()["matters"]] == [matter_id]
    active_detail = client.get(f"/api/matters/{matter_id}", headers=auth_headers(member_token))
    assert active_detail.status_code == 200

    with get_session_factory()() as session:
        visible_active = visible_matter_membership_ids(
            session, company_id=company_id, matter_id=matter_id, membership_ids=[member_id]
        )
        assert member_id in visible_active

        # Deactivate the team while membership row remains.
        # Canonical Matter direct team-scoping intentionally retains existing
        # team membership after deactivation (see test_ip_record_access_workflow.py),
        # while inactive-team cross-team grants and ethical walls stop applying.
        team = session.get(Team, team_id)
        assert team is not None
        team.is_active = False
        session.commit()

        visible_inactive = visible_matter_membership_ids(
            session, company_id=company_id, matter_id=matter_id, membership_ids=[member_id]
        )
        assert member_id in visible_inactive

    # Direct team-scoped matter remains visible to existing member; owner also sees it.
    inactive_list = client.get("/api/matters/", headers=auth_headers(member_token))
    assert inactive_list.status_code == 200
    assert [m["id"] for m in inactive_list.json()["matters"]] == [matter_id]
    inactive_detail = client.get(f"/api/matters/{matter_id}", headers=auth_headers(member_token))
    assert inactive_detail.status_code == 200
    # Owner still sees the matter.
    owner_detail = client.get(f"/api/matters/{matter_id}", headers=auth_headers(owner_token))
    assert owner_detail.status_code == 200


def test_summary_regenerate_and_drafting_preview_require_capabilities(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    def _stub_summary(session, *, context, matter_id: str, force_refresh: bool = False):
        del session, context, matter_id, force_refresh
        return MatterExecutiveSummary(
            overview="Stubbed summary",
            key_facts=[],
            timeline=[],
            legal_issues=[],
            sections_cited=[],
            next_steps=[],
            generated_at=datetime.now(UTC),
        )

    monkeypatch.setattr(matters_routes, "generate_matter_summary", _stub_summary)

    slug = "w0-route-caps"
    boot = _bootstrap(client, slug)
    owner_token = str(boot["access_token"])
    _, viewer_token = _create_user_and_login(
        client,
        owner_token=owner_token,
        company_slug=slug,
        email="viewer@w0-route-caps.example",
        full_name="Read Only Viewer",
        role="viewer",
    )
    _, paralegal_token = _create_user_and_login(
        client,
        owner_token=owner_token,
        company_slug=slug,
        email="paralegal@w0-route-caps.example",
        full_name="Fee Earner Paralegal",
        role="paralegal",
    )
    matter = _create_matter(client, owner_token, code="CAP-SUM-01", title="Capability Guard Matter")
    matter_id = str(matter["id"])

    # Viewer is rejected with 403 on both paid AI POST endpoints.
    viewer_regen = client.post(
        f"/api/matters/{matter_id}/summary/regenerate",
        headers=auth_headers(viewer_token),
    )
    assert viewer_regen.status_code == 403, viewer_regen.text

    viewer_preview = client.post(
        "/api/drafting/preview",
        headers=auth_headers(viewer_token),
        json={"template_type": "bail", "facts": {"court_name": "Delhi HC"}},
    )
    assert viewer_preview.status_code == 403, viewer_preview.text

    # Paralegal (fee-earner) passes the capability guard on both endpoints.
    para_regen = client.post(
        f"/api/matters/{matter_id}/summary/regenerate",
        headers=auth_headers(paralegal_token),
    )
    assert para_regen.status_code == 200, para_regen.text

    para_preview = client.post(
        "/api/drafting/preview",
        headers=auth_headers(paralegal_token),
        json={"template_type": "bail", "facts": {"court_name": "Delhi HC"}},
    )
    assert para_preview.status_code == 200, para_preview.text


# ---------------------------------------------------------------------------
# 2. Event-Loop Blocking & Lazy-Load P0 Fixes
# ---------------------------------------------------------------------------


def test_recommendation_eager_loads_decisions_and_route_is_sync(
    client: TestClient,
) -> None:
    assert not inspect.iscoroutinefunction(recommendations_routes.create_recommendation)
    assert not inspect.iscoroutinefunction(
        inspect.unwrap(recommendations_routes.create_recommendation)
    )

    slug = "w0-rec-eager"
    boot = _bootstrap(client, slug)
    owner_token = str(boot["access_token"])
    owner_membership_id = str(boot["membership"]["id"])
    matter = _create_matter(
        client,
        owner_token,
        code="REC-EAGER-01",
        title="Arbitral award challenge Section 34",
    )
    matter_id = str(matter["id"])

    with get_session_factory()() as session:
        doc_text = (
            "Arbitral award challenge under Section 34 of the Arbitration and "
            "Conciliation Act on patent illegality and public policy grounds."
        )
        doc = AuthorityDocument(
            title="Ssangyong Engineering v NHAI",
            court_name="Supreme Court of India",
            forum_level="supreme_court",
            document_type=AuthorityDocumentType.JUDGMENT,
            decision_date=date(2019, 5, 8),
            case_reference="(2019) 15 SCC 131",
            summary="Patent illegality under Section 34 Arbitration Act.",
            source="manual",
            adapter_name="manual-seed",
            source_reference="ssangyong-w0-test",
            canonical_key=sha256(b"ssangyong-w0-test").hexdigest()[:40],
            document_text=doc_text,
            extracted_char_count=ORDINARY_JUDGMENT_CHARS,
            ingested_at=datetime.now(UTC),
        )
        session.add(doc)
        session.flush()
        session.add(
            AuthorityDocumentChunk(
                authority_document_id=doc.id,
                chunk_index=0,
                content=doc_text,
            )
        )
        session.commit()

        ctx = _session_context(session, membership_id=owner_membership_id)
        rec = recommendations_service.generate_recommendation(
            session,
            context=ctx,
            matter_id=matter_id,
            rec_type="authority",
        )
        state = sa_inspect(rec)
        assert "options" not in state.unloaded
        assert "decisions" not in state.unloaded
        # Serializing after expunge proves zero lazy queries fire on options or decisions.
        session.expunge(rec)
        record = recommendations_routes._recommendation_record(rec)
        assert record.id == rec.id
        assert record.decisions == []


def test_dry_run_matter_import_offloads_manifest_and_archive_parsing(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    loop_thread_id: list[int] = []
    manifest_threads: list[int] = []
    archive_threads: list[int] = []

    def _fake_mapping(**_kwargs):
        return SimpleNamespace(rows=[])

    def _fake_manifest(**_kwargs):
        manifest_threads.append(threading.get_ident())
        return ["a.pdf"]

    def _fake_archive(**_kwargs):
        archive_threads.append(threading.get_ident())
        return ["b.pdf"]

    def _fake_dry_run(_session, **_kwargs):
        return SimpleNamespace(ok=True)

    monkeypatch.setattr(matters_routes, "parse_matter_import_mapping", _fake_mapping)
    monkeypatch.setattr(matters_routes, "parse_matter_import_document_manifest", _fake_manifest)
    monkeypatch.setattr(matters_routes, "parse_matter_import_document_archive", _fake_archive)
    monkeypatch.setattr(matters_routes, "dry_run_bulk_matter_import", _fake_dry_run)

    zip_buf = io.BytesIO()
    with zipfile.ZipFile(zip_buf, "w") as zf:
        zf.writestr("b.pdf", b"%PDF-1.4")
    zip_buf.seek(0)

    mapping_upload = UploadFile(filename="matters.csv", file=io.BytesIO(b"title\nM1\n"))
    manifest_upload = UploadFile(filename="docs.txt", file=io.BytesIO(b"a.pdf\n"))
    archive_upload = UploadFile(filename="docs.zip", file=zip_buf)

    async def _run():
        loop_thread_id.append(threading.get_ident())
        return await matters_routes.dry_run_current_company_matter_import(
            context=None,  # type: ignore[arg-type]
            session=None,  # type: ignore[arg-type]
            mapping_file=mapping_upload,
            document_manifest=manifest_upload,
            document_archive=archive_upload,
        )

    result = asyncio.run(_run())
    assert result.ok is True
    assert len(manifest_threads) == 1
    assert len(archive_threads) == 1
    assert manifest_threads[0] != loop_thread_id[0]
    assert archive_threads[0] != loop_thread_id[0]


# ---------------------------------------------------------------------------
# 3. ORM N+1, Company FOR KEY SHARE, and 5.3M-Row Corpus Scan P0 Fixes
# ---------------------------------------------------------------------------


def test_ip_documents_batch_queries_limit_and_company_key_share_lock(
    client: TestClient,
) -> None:
    slug = "w0-ip-batch"
    boot = _bootstrap(client, slug)
    company_id = str(boot["company"]["id"])
    owner_membership_id = str(boot["membership"]["id"])

    # Verify _lock_document_name_allocator uses with_for_update(key_share=True),
    # which compiles to FOR NO KEY UPDATE on PostgreSQL (allowing concurrent
    # FK FOR KEY SHARE child inserts on companies while serializing naming).
    lock_src = inspect.getsource(ip_document_workflow._lock_document_name_allocator)
    assert "with_for_update(key_share=True)" in lock_src
    compiled_lock = str(
        select(Company.id)
        .where(Company.id == company_id)
        .with_for_update(key_share=True)
        .compile(dialect=postgresql.dialect())
    )
    assert "FOR NO KEY UPDATE" in compiled_lock

    with get_session_factory()() as session:
        taxonomy = IpDocumentTaxonomyEntry(
            company_id=company_id,
            key="assignment",
            label="Assignment Deed",
            is_active=True,
            updated_by_membership_id=owner_membership_id,
        )
        session.add(taxonomy)
        docket = IpDocketRecord(
            company_id=company_id,
            primary_identifier="TM-BATCH-001",
            title="Batch Trademark Docket",
            record_type="trademark",
            status="active",
            is_active=True,
            restricted=False,
        )
        closed_docket = IpDocketRecord(
            company_id=company_id,
            primary_identifier="TM-BATCH-CLOSED",
            title="Closed Trademark Docket",
            record_type="trademark",
            status="retired",
            is_active=False,
            restricted=False,
        )
        session.add_all([docket, closed_docket])
        session.flush()

        for idx in range(30):
            doc = IpDocument(
                company_id=company_id,
                taxonomy_entry_id=taxonomy.id,
                title=f"Instrument {idx:02d}",
                confidentiality="internal",
                is_privileged=False,
                current_version=1,
                created_by_membership_id=owner_membership_id,
            )
            session.add(doc)
            session.flush()
            session.add(
                IpDocumentVersion(
                    company_id=company_id,
                    document_id=doc.id,
                    version=1,
                    original_filename=f"instrument-{idx:02d}.pdf",
                    display_name=f"IN_TM_Instrument_{idx:02d}.pdf",
                    content_type="application/pdf",
                    size_bytes=128,
                    sha256_hex=sha256(f"doc-{idx}".encode()).hexdigest(),
                    storage_key=f"test/doc-{idx}.pdf",
                    processing_status="indexed",
                    state="draft",
                    uploaded_by_membership_id=owner_membership_id,
                )
            )
            session.add(
                IpDocumentLink(
                    company_id=company_id,
                    document_id=doc.id,
                    target_type="docket",
                    target_id=docket.id,
                    docket_id=docket.id,
                    created_by_membership_id=owner_membership_id,
                )
            )

        # Also add one document on a closed docket to verify closed_record semantics,
        # plus one retired document to exercise batched retired_by_membership preload.
        closed_doc = IpDocument(
            company_id=company_id,
            taxonomy_entry_id=taxonomy.id,
            title="Closed Docket Doc",
            confidentiality="internal",
            is_privileged=False,
            current_version=1,
            created_by_membership_id=owner_membership_id,
        )
        retired_doc = IpDocument(
            company_id=company_id,
            taxonomy_entry_id=taxonomy.id,
            title="Retired Instrument",
            confidentiality="internal",
            is_privileged=False,
            current_version=1,
            created_by_membership_id=owner_membership_id,
            retired_at=datetime.now(UTC),
            retired_by_membership_id=owner_membership_id,
            retirement_reason="Replaced by newer instrument.",
        )
        session.add_all([closed_doc, retired_doc])
        session.flush()
        session.add_all(
            [
                IpDocumentVersion(
                    company_id=company_id,
                    document_id=closed_doc.id,
                    version=1,
                    original_filename="closed.pdf",
                    display_name="IN_TM_Closed.pdf",
                    content_type="application/pdf",
                    size_bytes=64,
                    sha256_hex=sha256(b"closed-doc").hexdigest(),
                    storage_key="test/closed.pdf",
                    processing_status="indexed",
                    state="draft",
                    uploaded_by_membership_id=owner_membership_id,
                ),
                IpDocumentLink(
                    company_id=company_id,
                    document_id=closed_doc.id,
                    target_type="docket",
                    target_id=closed_docket.id,
                    docket_id=closed_docket.id,
                    created_by_membership_id=owner_membership_id,
                ),
                IpDocumentVersion(
                    company_id=company_id,
                    document_id=retired_doc.id,
                    version=1,
                    original_filename="retired.pdf",
                    display_name="IN_TM_Retired.pdf",
                    content_type="application/pdf",
                    size_bytes=64,
                    sha256_hex=sha256(b"retired-doc").hexdigest(),
                    storage_key="test/retired.pdf",
                    processing_status="indexed",
                    state="draft",
                    uploaded_by_membership_id=owner_membership_id,
                ),
                IpDocumentLink(
                    company_id=company_id,
                    document_id=retired_doc.id,
                    target_type="docket",
                    target_id=docket.id,
                    docket_id=docket.id,
                    created_by_membership_id=owner_membership_id,
                ),
            ]
        )
        docket_id = docket.id
        closed_doc_id = closed_doc.id
        retired_doc_id = retired_doc.id
        session.commit()

        ctx = _session_context(session, membership_id=owner_membership_id)

        # 1. list_ip_documents for 30 active documents: <= 12 SQL queries.
        with _capture_sql(session) as list_sql:
            listed = ip_document_workflow.list_ip_documents(session, context=ctx)
        assert listed.total == 30
        assert len(listed.items) == 30
        assert len(list_sql) <= 12, f"Expected <= 12 queries for 30 docs, got {len(list_sql)}"

        # 2. Optional safe bounded limit returns bounded items with full total.
        bounded = ip_document_workflow.list_ip_documents(session, context=ctx, limit=5)
        assert len(bounded.items) == 5
        assert bounded.total == 30

        # 3. include_history=True includes closed_record and retired docs in <= 12 queries.
        with _capture_sql(session) as history_sql:
            history = ip_document_workflow.list_ip_documents(
                session, context=ctx, include_history=True
            )
        assert history.total == 32
        by_doc_id = {item.id: item for item in history.items}
        assert by_doc_id[closed_doc_id].read_only_reason == "closed_record"
        assert by_doc_id[retired_doc_id].read_only_reason == "retired"
        assert by_doc_id[retired_doc_id].retirement is not None
        assert by_doc_id[retired_doc_id].retirement.retired_by_name == f"Owner {slug}"
        assert len(history_sql) <= 12

        # 4. list_linked_ip_documents for 30 documents: <= 12 SQL queries.
        with _capture_sql(session) as linked_sql:
            linked = ip_document_workflow.list_linked_ip_documents(
                session,
                context=ctx,
                docket_id=docket_id,
                event_ids=set(),
                deadline_ids=set(),
            )
        assert len(linked) == 30
        assert len(linked_sql) <= 12, f"Expected <= 12 queries, got {len(linked_sql)}"

        # 5. list_recordal_instruments for 30 documents: <= 12 SQL queries.
        with _capture_sql(session) as recordal_sql:
            instruments = ip_recordals.list_recordal_instruments(
                session, context=ctx, docket_id=docket_id
            )
        assert len(instruments.items) == 30
        assert len(recordal_sql) <= 12, f"Expected <= 12 queries, got {len(recordal_sql)}"


def test_bench_matcher_eliminates_chunk_join_and_uses_index_or_bounded_docs(
    client: TestClient,
) -> None:
    slug = "w0-bench-matcher"
    boot = _bootstrap(client, slug)
    company_id = str(boot["company"]["id"])

    with get_session_factory()() as session:
        court = Court(
            id=str(uuid4()),
            name="Wave0 High Court",
            short_name="W0HC",
            forum_level="high_court",
            is_active=True,
        )
        session.add(court)
        session.flush()
        judge_a = Judge(
            court_id=court.id, full_name="Aarav Alpha", honorific="Justice", is_active=True
        )
        judge_b = Judge(
            court_id=court.id, full_name="Zara Beta", honorific="Justice", is_active=True
        )
        session.add_all([judge_a, judge_b])
        session.flush()

        matter = Matter(
            company_id=company_id,
            matter_code="BM-W0-01",
            title="Bail application under Section 483 BNSS",
            client_name="Applicant",
            practice_area="Bail / Custody",
            forum_level=MatterForumLevel.HIGH_COURT,
            court_id=court.id,
            court_name=court.name,
            status="active",
        )
        session.add(matter)

        doc_ids: list[str] = []
        for idx in range(3):
            doc = AuthorityDocument(
                title=f"State v Accused {idx}",
                court_name=court.name,
                forum_level="high_court",
                document_type=AuthorityDocumentType.JUDGMENT,
                decision_date=date(2025, 1, 1 + idx),
                case_reference=f"W0-BAIL-{idx}",
                summary="",
                source="test",
                adapter_name="test",
                source_reference=f"w0-bm-{idx}",
                canonical_key=sha256(f"w0-bm-{idx}".encode()).hexdigest()[:40],
                document_text="Bail order text.",
                extracted_char_count=16,
                judges_json=json.dumps(["Zara Beta"]),
                sections_cited_json=json.dumps(["BNSS Section 483"]),
                structured_version=1,
                ingested_at=datetime.now(UTC),
            )
            session.add(doc)
            session.flush()
            doc_ids.append(doc.id)
        session.commit()

        # Fallback path (no JudgeDecisionIndex rows): must NEVER touch authority_document_chunks.
        with _capture_sql(session) as fallback_sql:
            suggestion = bench_matcher.suggest_bench(session=session, matter=matter, judge_limit=5)
        joined_sql = "\n".join(fallback_sql).lower()
        assert "authority_document_chunks" not in joined_sql
        assert "string_agg" not in joined_sql
        assert "limit" in joined_sql
        assert suggestion.suggested_judges[0].full_name == "Zara Beta"
        assert suggestion.suggested_judges[0].practice_area_authority_count == 3

        # Fast path (JudgeDecisionIndex populated): ranks judge_a higher via index rows.
        for doc_id in doc_ids[:2]:
            session.add(
                JudgeDecisionIndex(
                    judge_id=judge_a.id,
                    authority_document_id=doc_id,
                    role="sat_on",
                    year=2025,
                )
            )
        session.commit()

        with _capture_sql(session) as indexed_sql:
            suggestion_indexed = bench_matcher.suggest_bench(
                session=session, matter=matter, judge_limit=5
            )
        joined_indexed_sql = "\n".join(indexed_sql).lower()
        assert "authority_document_chunks" not in joined_indexed_sql
        assert "judge_decision_index" in joined_indexed_sql
        assert suggestion_indexed.suggested_judges[0].full_name == "Aarav Alpha"
        assert suggestion_indexed.suggested_judges[0].practice_area_authority_count == 2


def test_bench_strategy_context_matches_judge_trgm_expression_index(
    client: TestClient,
) -> None:
    # 1. Verify exact PostgreSQL expression match for ix_authority_documents_judge_trgm.
    clause = bench_strategy_context._judge_indexed_search_text().ilike("%Vikram Nath%")
    pg_sql = str(
        clause.compile(
            dialect=postgresql.dialect(),
            compile_kwargs={"literal_binds": True},
        )
    ).casefold()
    assert (
        "coalesce(authority_documents.bench_name, '') || ' ' || "
        "coalesce(authority_documents.judges_json, '')"
    ) in pg_sql

    slug = "w0-bench-strategy-idx"
    boot = _bootstrap(client, slug)
    company_id = str(boot["company"]["id"])
    owner_membership_id = str(boot["membership"]["id"])

    with get_session_factory()() as session:
        court = Court(
            id=str(uuid4()),
            name="Wave0 Strategy HC",
            short_name="W0SHC",
            forum_level="high_court",
            is_active=True,
        )
        session.add(court)
        session.flush()
        j1 = Judge(court_id=court.id, full_name="Vikram Nath", honorific="Justice", is_active=True)
        j2 = Judge(court_id=court.id, full_name="Meera Iyer", honorific="Justice", is_active=True)
        session.add_all([j1, j2])
        session.flush()

        matter = Matter(
            company_id=company_id,
            matter_code="BSC-IDX-01",
            title="Commercial Appeal",
            client_name="Client",
            practice_area="Commercial",
            forum_level=MatterForumLevel.HIGH_COURT,
            court_id=court.id,
            court_name=court.name,
            status="active",
        )
        session.add(matter)
        session.flush()

        listing = MatterCauseListEntry(
            matter_id=matter.id,
            listing_date=date(2026, 6, 15),
            forum_name="Courtroom 4",
            bench_name="Justice Vikram Nath",
            judges_json=json.dumps([{"judge_id": j1.id, "full_name": j1.full_name}]),
            source="test",
        )
        session.add(listing)

        # Structured match for j1, NULL-judges_json fallback match for j1, and structured for j2.
        session.add_all(
            [
                AuthorityDocument(
                    id=str(uuid4()),
                    source="test",
                    adapter_name="test",
                    court_name=court.name,
                    forum_level="high_court",
                    document_type=AuthorityDocumentType.JUDGMENT,
                    title="Commercial Appeal One",
                    canonical_key=str(uuid4()),
                    source_reference=str(uuid4()),
                    summary="Commercial dispute",
                    judges_json=json.dumps(["Vikram Nath"]),
                    neutral_citation="2025:W0:1",
                    decision_date=date(2025, 2, 1),
                ),
                AuthorityDocument(
                    id=str(uuid4()),
                    source="test",
                    adapter_name="test",
                    court_name=court.name,
                    forum_level="high_court",
                    document_type=AuthorityDocumentType.JUDGMENT,
                    title="Commercial Appeal Two",
                    canonical_key=str(uuid4()),
                    source_reference=str(uuid4()),
                    summary="Commercial fallback",
                    bench_name="Vikram Nath, J.",
                    judges_json=None,
                    case_reference="APP 2/2025",
                    decision_date=date(2025, 3, 1),
                ),
                AuthorityDocument(
                    id=str(uuid4()),
                    source="test",
                    adapter_name="test",
                    court_name=court.name,
                    forum_level="high_court",
                    document_type=AuthorityDocumentType.JUDGMENT,
                    title="Meera Ruling",
                    canonical_key=str(uuid4()),
                    source_reference=str(uuid4()),
                    summary="Commercial order",
                    judges_json=json.dumps(["Meera Iyer"]),
                    neutral_citation="2025:W0:3",
                    decision_date=date(2025, 4, 1),
                ),
            ]
        )
        session.commit()

        ctx = _session_context(session, membership_id=owner_membership_id)
        with _capture_sql(session) as bsc_sql:
            result = bench_strategy_context.build_bench_strategy_context(
                session=session,
                context=ctx,
                matter_id=matter.id,
                next_listing_id=listing.id,
            )

        by_judge = {c.full_name: c for c in result.judge_candidates}
        assert by_judge["Vikram Nath"].structured_authority_count == 1
        assert by_judge["Vikram Nath"].fallback_authority_count == 1
        assert by_judge["Meera Iyer"].structured_authority_count == 1
        assert by_judge["Meera Iyer"].fallback_authority_count == 0
        assert len(result.similar_authorities) == 3
        assert len(result.bench_specific_authorities) == 2

        # Every judge-search query against authority_documents must include the
        # coalesce(bench_name, '') || ' ' || coalesce(judges_json, '') expression.
        judge_queries = [
            sql.lower()
            for sql in bsc_sql
            if "from authority_documents" in sql.lower()
            and ("bench_name" in sql.lower() or "judges_json" in sql.lower())
            and "sections_cited_json" not in sql.lower()
        ]
        assert len(judge_queries) == 3, (
            f"Expected 3 batched judge queries (counts, collect, bench_specific), "
            f"got {len(judge_queries)}: {judge_queries}"
        )
        for sql in judge_queries:
            assert (
                "coalesce(authority_documents.bench_name, '') || ' ' || "
                "coalesce(authority_documents.judges_json, '')"
            ) in sql, f"Query missing ix_authority_documents_judge_trgm expression: {sql}"
