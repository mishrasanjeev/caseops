"""Comprehensive regression tests for BUG-097/098 + Team Management & Matter Access Control."""
from __future__ import annotations

from datetime import UTC, date, datetime

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from caseops_api.db.models import (
    Company,
    CompanyMembership,
    EthicalWall,
    InAppNotification,
    Matter,
    MatterInvoice,
    User,
)
from caseops_api.db.session import get_session_factory
from caseops_api.services import matter_access, private_retrieval
from caseops_api.services.session_context import SessionContext
from tests.test_teams import _bootstrap, _headers, _invite_member, _login


def _create_matter(
    client: TestClient,
    headers: dict[str, str],
    code: str,
    *,
    title: str | None = None,
    client_name: str = "Acme Corp",
    case_number: str | None = None,
    restricted: bool = False,
    team_id: str | None = None,
) -> dict:
    payload: dict[str, object] = {
        "title": title or f"Matter {code}",
        "matter_code": code,
        "practice_area": "litigation",
        "forum_level": "high_court",
        "status": "active",
        "client_name": client_name,
    }
    if case_number:
        payload["case_number"] = case_number
    resp = client.post("/api/matters/", headers=headers, json=payload)
    assert resp.status_code == 200, resp.text
    matter = resp.json()
    if team_id is not None:
        patched = client.patch(
            f"/api/matters/{matter['id']}",
            headers=headers,
            json={"team_id": team_id, "expected_updated_at": matter["updated_at"]},
        )
        assert patched.status_code == 200, patched.text
        matter = patched.json()
    if restricted:
        r_resp = client.post(
            f"/api/matters/{matter['id']}/access/restricted",
            headers=headers,
            json={"restricted": True},
        )
        assert r_resp.status_code == 200, r_resp.text
    return matter


def _session_context(company_id: str, membership_id: str) -> SessionContext:
    with get_session_factory()() as session:
        company = session.get(Company, company_id)
        membership = session.get(CompanyMembership, membership_id)
        assert company is not None and membership is not None
        user = session.get(User, membership.user_id)
        assert user is not None
        session.expunge_all()
        return SessionContext(company=company, membership=membership, user=user)


@pytest.mark.parametrize(
    "bad_name",
    ["12345", "@#$%", "   ", "A", "---", "123!@#"],
)
def test_bug098_rejects_invalid_team_names(client: TestClient, bad_name: str) -> None:
    boot = _bootstrap(client, "b6-bad-name")
    headers = _headers(boot["access_token"])
    resp = client.post(
        "/api/teams/",
        headers=headers,
        json={"name": bad_name, "slug": "valid-slug"},
    )
    assert resp.status_code == 422, resp.text


@pytest.mark.parametrize(
    "bad_slug",
    [
        "QA-Team",
        "qa_team",
        "qa team",
        "qa@team",
        "-qa-team",
        "qa-team-",
        "qa--team",
        "a",
        " qa-team",
    ],
)
def test_bug098_rejects_invalid_team_slugs(client: TestClient, bad_slug: str) -> None:
    boot = _bootstrap(client, "b6-bad-slug")
    headers = _headers(boot["access_token"])
    resp = client.post(
        "/api/teams/",
        headers=headers,
        json={"name": "QA Team", "slug": bad_slug},
    )
    assert resp.status_code == 422, resp.text


def test_bug098_valid_names_slugs_and_case_insensitive_duplicates(
    client: TestClient,
) -> None:
    boot = _bootstrap(client, "b6-dup-team")
    headers = _headers(boot["access_token"])

    created = client.post(
        "/api/teams/",
        headers=headers,
        json={
            "name": "QA Team 1",
            "slug": "qa-team-1",
            "department": "Quality",
            "practice_area": "Disputes",
        },
    )
    assert created.status_code == 201, created.text
    team1 = created.json()
    assert team1["department"] == "Quality"
    assert team1["practice_area"] == "Disputes"

    # Case-insensitive duplicate name -> 409 with field="name"
    dup_name = client.post(
        "/api/teams/",
        headers=headers,
        json={"name": "qa team 1", "slug": "qa-team-other"},
    )
    assert dup_name.status_code == 409, dup_name.text
    assert dup_name.json()["code"] == "duplicate_team_name"
    assert dup_name.json()["field"] == "name"

    # Duplicate slug -> 409 with field="slug"
    dup_slug = client.post(
        "/api/teams/",
        headers=headers,
        json={"name": "Another QA Team", "slug": "qa-team-1"},
    )
    assert dup_slug.status_code == 409, dup_slug.text
    assert dup_slug.json()["code"] == "duplicate_team_slug"
    assert dup_slug.json()["field"] == "slug"

    # Create second team, then verify PATCH also enforces duplicate + validation rules
    team2 = client.post(
        "/api/teams/",
        headers=headers,
        json={"name": "Corporate Team", "slug": "corporate-team"},
    )
    assert team2.status_code == 201, team2.text
    team2_id = team2.json()["id"]

    bad_edit = client.patch(
        f"/api/teams/{team2_id}",
        headers=headers,
        json={"name": "12345"},
    )
    assert bad_edit.status_code == 422

    dup_edit = client.patch(
        f"/api/teams/{team2_id}",
        headers=headers,
        json={"name": "QA TEAM 1"},
    )
    assert dup_edit.status_code == 409
    assert dup_edit.json()["field"] == "name"


def test_delegated_team_leader_authority_boundaries_and_replacement(
    client: TestClient,
) -> None:
    slug = "b6-leader-auth"
    boot = _bootstrap(client, slug)
    owner_token = boot["access_token"]
    owner_headers = _headers(owner_token)

    lead_a = _invite_member(client, owner_token, slug, f"leada-{slug}@example.com")
    lead_b = _invite_member(client, owner_token, slug, f"leadb-{slug}@example.com")
    colleague = _invite_member(client, owner_token, slug, f"col-{slug}@example.com")
    outsider = _invite_member(client, owner_token, slug, f"out-{slug}@example.com")

    lead_a_headers = _headers(_login(client, f"leada-{slug}@example.com", "MemberPass123!", slug))
    lead_b_headers = _headers(_login(client, f"leadb-{slug}@example.com", "MemberPass123!", slug))
    outsider_headers = _headers(_login(client, f"out-{slug}@example.com", "MemberPass123!", slug))

    # Create two teams; appoint Leader A on team_one at creation time
    team_one = client.post(
        "/api/teams/",
        headers=owner_headers,
        json={
            "name": "Research Team",
            "slug": "research-team",
            "department": "Research",
            "practice_area": "Advisory",
            "leader_membership_id": lead_a["membership_id"],
            "member_membership_ids": [lead_b["membership_id"]],
        },
    ).json()
    team_two = client.post(
        "/api/teams/",
        headers=owner_headers,
        json={"name": "Litigation Team", "slug": "litigation-team"},
    ).json()
    matter = _create_matter(client, owner_headers, "LDR-001", restricted=True)

    assert team_one["leader_membership_id"] == lead_a["membership_id"]
    assert team_one["member_count"] == 2

    # Team Leader A can search active workspace employees for their own team
    eligible = client.get(
        f"/api/teams/{team_one['id']}/eligible-members",
        headers=lead_a_headers,
        params={"q": "col-"},
    )
    assert eligible.status_code == 200, eligible.text
    assert [m["membership_id"] for m in eligible.json()["members"]] == [
        colleague["membership_id"]
    ]

    # Team Leader A can add colleague to team_one (is_lead=False)
    added = client.post(
        f"/api/teams/{team_one['id']}/members",
        headers=lead_a_headers,
        json={"membership_id": colleague["membership_id"], "is_lead": False},
    )
    assert added.status_code == 200, added.text
    assert added.json()["member_count"] == 3

    # Team Leader A CANNOT appoint a leader (is_lead=True -> 403)
    bad_promote = client.post(
        f"/api/teams/{team_one['id']}/members",
        headers=lead_a_headers,
        json={"membership_id": outsider["membership_id"], "is_lead": True},
    )
    assert bad_promote.status_code == 403

    # Team Leader A CANNOT edit/delete team, appoint leader, assign matters, or touch team_two
    rename_denied = client.patch(
        f"/api/teams/{team_one['id']}",
        headers=lead_a_headers,
        json={"name": "Renamed By Lead"},
    )
    assert rename_denied.status_code == 403
    delete_denied = client.delete(f"/api/teams/{team_one['id']}", headers=lead_a_headers)
    assert delete_denied.status_code == 403
    leader_denied = client.put(
        f"/api/teams/{team_one['id']}/leader",
        headers=lead_a_headers,
        json={"membership_id": colleague["membership_id"]},
    )
    assert leader_denied.status_code == 403
    assert (
        client.post(
            f"/api/teams/{team_one['id']}/matters/bulk",
            headers=lead_a_headers,
            json={"matter_ids": [matter["id"]], "access_level": "view"},
        ).status_code
        == 403
    )
    assert (
        client.post(
            f"/api/teams/{team_two['id']}/members",
            headers=lead_a_headers,
            json={"membership_id": colleague["membership_id"], "is_lead": False},
        ).status_code
        == 403
    )
    assert (
        client.get(
            f"/api/teams/{team_two['id']}/eligible-members",
            headers=lead_a_headers,
        ).status_code
        == 403
    )
    # Outsider cannot view detail or eligible members
    assert (
        client.get(
            f"/api/teams/{team_one['id']}/detail", headers=outsider_headers
        ).status_code
        == 403
    )

    # Team Leader A can remove non-lead colleague from team_one
    removed = client.delete(
        f"/api/teams/{team_one['id']}/members/{colleague['membership_id']}",
        headers=lead_a_headers,
    )
    assert removed.status_code == 200, removed.text
    assert removed.json()["member_count"] == 2

    # §7.5: Owner atomically replaces Leader A with Leader B
    replaced = client.put(
        f"/api/teams/{team_one['id']}/leader",
        headers=owner_headers,
        json={"membership_id": lead_b["membership_id"]},
    )
    assert replaced.status_code == 200, replaced.text
    assert replaced.json()["leader_membership_id"] == lead_b["membership_id"]
    # Leader A remains a regular member (is_lead=False)
    members_by_id = {m["membership_id"]: m for m in replaced.json()["members"]}
    assert members_by_id[lead_a["membership_id"]]["is_lead"] is False
    assert members_by_id[lead_b["membership_id"]]["is_lead"] is True

    # Previous Leader A IMMEDIATELY loses delegated rights
    assert (
        client.post(
            f"/api/teams/{team_one['id']}/members",
            headers=lead_a_headers,
            json={"membership_id": colleague["membership_id"], "is_lead": False},
        ).status_code
        == 403
    )
    assert (
        client.get(
            f"/api/teams/{team_one['id']}/eligible-members",
            headers=lead_a_headers,
        ).status_code
        == 403
    )

    # New Leader B IMMEDIATELY gains delegated rights
    b_add = client.post(
        f"/api/teams/{team_one['id']}/members",
        headers=lead_b_headers,
        json={"membership_id": colleague["membership_id"], "is_lead": False},
    )
    assert b_add.status_code == 200, b_add.text


def test_bulk_matter_assignment_levels_propagation_multi_team_and_notifications(
    client: TestClient,
) -> None:
    slug = "b6-matters-flow"
    boot = _bootstrap(client, slug)
    company_id = boot["company"]["id"]
    owner_token = boot["access_token"]
    owner_headers = _headers(owner_token)

    lead = _invite_member(client, owner_token, slug, f"lead-{slug}@example.com")
    emp = _invite_member(client, owner_token, slug, f"emp-{slug}@example.com")
    lead_headers = _headers(_login(client, f"lead-{slug}@example.com", "MemberPass123!", slug))
    emp_headers = _headers(_login(client, f"emp-{slug}@example.com", "MemberPass123!", slug))

    research = client.post(
        "/api/teams/",
        headers=owner_headers,
        json={
            "name": "Research Team",
            "slug": "research",
            "leader_membership_id": lead["membership_id"],
        },
    ).json()
    litigation = client.post(
        "/api/teams/",
        headers=owner_headers,
        json={
            "name": "Litigation Team",
            "slug": "litigation",
            "member_membership_ids": [emp["membership_id"]],
        },
    ).json()

    # Create 3 restricted matters A, B, C
    m_a = _create_matter(client, owner_headers, "MAT-A", case_number="CS/101/2026", restricted=True)
    m_b = _create_matter(client, owner_headers, "MAT-B", case_number="CS/102/2026", restricted=True)
    m_c = _create_matter(client, owner_headers, "MAT-C", case_number="CS/103/2026", restricted=True)

    # Search assignable matters by case number
    search = client.get(
        f"/api/teams/{research['id']}/assignable-matters",
        headers=owner_headers,
        params={"q": "CS/102"},
    )
    assert search.status_code == 200, search.text
    assert [m["matter_code"] for m in search.json()["matters"]] == ["MAT-B"]

    # §7.1: Bulk assign Matters A, B, C to Research Team with View access
    bulk = client.post(
        f"/api/teams/{research['id']}/matters/bulk",
        headers=owner_headers,
        json={
            "matter_ids": [m_c["id"], m_a["id"], m_b["id"]],
            "access_level": "view",
            "reason": "Research coverage",
        },
    )
    assert bulk.status_code == 200, bulk.text
    assert bulk.json()["assigned_count"] == 3
    assert bulk.json()["access_level"] == "view"

    # §10.2: Bulk assign creates EXACTLY ONE summary notification for the team member (not 3!)
    with get_session_factory()() as session:
        bulk_notes = list(
            session.scalars(
                select(InAppNotification).where(
                    InAppNotification.company_id == company_id,
                    InAppNotification.recipient_membership_id == lead["membership_id"],
                    InAppNotification.event_type == "team.matters_assigned",
                )
            )
        )
        assert len(bulk_notes) == 1
        assert "3 matters" in bulk_notes[0].title

    # §7.2: Team Leader adds emp to Research Team -> emp immediately gets View access to A, B, C
    assert client.get(f"/api/matters/{m_b['id']}", headers=emp_headers).status_code == 404
    add_emp = client.post(
        f"/api/teams/{research['id']}/members",
        headers=lead_headers,
        json={"membership_id": emp["membership_id"], "is_lead": False},
    )
    assert add_emp.status_code == 200, add_emp.text
    assert client.get(f"/api/matters/{m_a['id']}", headers=emp_headers).status_code == 200
    assert client.get(f"/api/matters/{m_b['id']}", headers=emp_headers).status_code == 200
    assert client.get(f"/api/matters/{m_c['id']}", headers=emp_headers).status_code == 200

    emp_ctx = _session_context(company_id, emp["membership_id"])
    with get_session_factory()() as session:
        assert matter_access.effective_matter_access_level(session, emp_ctx, m_a["id"]) == "view"
        with pytest.raises(Exception) as exc_info:
            matter_access.assert_matter_edit_access(session, context=emp_ctx, matter_id=m_a["id"])
        assert getattr(exc_info.value, "status_code", None) == 403

    # §7.1 upgrade: Owner upgrades Research Team on Matter A to Edit
    upgraded = client.patch(
        f"/api/teams/{research['id']}/matters/{m_a['id']}",
        headers=owner_headers,
        json={"access_level": "edit"},
    )
    assert upgraded.status_code == 200, upgraded.text
    assert upgraded.json()["access_level"] == "edit"
    with get_session_factory()() as session:
        assert matter_access.effective_matter_access_level(session, emp_ctx, m_a["id"]) == "edit"
        matter_access.assert_matter_edit_access(session, context=emp_ctx, matter_id=m_a["id"])

    # §7.4: Share Matter C with Litigation (Manage) + Research (View) -> union = Manage!
    share_c = client.post(
        f"/api/teams/{litigation['id']}/matters/bulk",
        headers=owner_headers,
        json={"matter_ids": [m_c["id"]], "access_level": "manage"},
    )
    assert share_c.status_code == 200, share_c.text
    shared_panel = client.get(f"/api/teams/matters/{m_c['id']}/grants", headers=owner_headers)
    assert shared_panel.status_code == 200, shared_panel.text
    assert {g["team_name"]: g["access_level"] for g in shared_panel.json()["grants"]} == {
        "Litigation Team": "manage",
        "Research Team": "view",
    }
    with get_session_factory()() as session:
        assert matter_access.effective_matter_access_level(session, emp_ctx, m_c["id"]) == "manage"

    # Give emp a direct grant on Matter A, then remove emp from Research Team (§7.3)
    direct = client.post(
        f"/api/matters/{m_a['id']}/access/grants",
        headers=owner_headers,
        json={"membership_id": emp["membership_id"], "access_level": "edit"},
    )
    assert direct.status_code == 200, direct.text

    rm_emp = client.delete(
        f"/api/teams/{research['id']}/members/{emp['membership_id']}",
        headers=lead_headers,
    )
    assert rm_emp.status_code == 200, rm_emp.text

    # §7.3 verification:
    # - Matter A: STILL accessible (direct grant = edit)
    # - Matter B: REVOKED (was only via Research Team)
    # - Matter C: STILL accessible (via Litigation Team = manage)
    assert client.get(f"/api/matters/{m_a['id']}", headers=emp_headers).status_code == 200
    assert client.get(f"/api/matters/{m_b['id']}", headers=emp_headers).status_code == 404
    assert client.get(f"/api/matters/{m_c['id']}", headers=emp_headers).status_code == 200
    with get_session_factory()() as session:
        assert matter_access.effective_matter_access_level(session, emp_ctx, m_a["id"]) == "edit"
        assert matter_access.effective_matter_access_level(session, emp_ctx, m_b["id"]) is None
        assert matter_access.effective_matter_access_level(session, emp_ctx, m_c["id"]) == "manage"

    # §10.1: Team detail activity log captures full history
    detail = client.get(f"/api/teams/{research['id']}/detail", headers=owner_headers)
    assert detail.status_code == 200, detail.text
    actions = {item["action"] for item in detail.json()["activity"]}
    assert {
        "team.created",
        "team.matters_assigned",
        "team.matter_access_updated",
        "team_membership.added",
        "team_membership.removed",
    }.issubset(actions)


def test_latent_bugs_access_panel_500_inactive_team_leak_and_payments_guard(
    client: TestClient,
) -> None:
    slug = "b6-latent-bugs"
    boot = _bootstrap(client, slug)
    company_id = boot["company"]["id"]
    owner_token = boot["access_token"]
    owner_headers = _headers(owner_token)

    partner = _invite_member(
        client, owner_token, slug, f"partner-{slug}@example.com", role="partner"
    )
    partner_headers = _headers(
        _login(client, f"partner-{slug}@example.com", "MemberPass123!", slug)
    )

    team = client.post(
        "/api/teams/",
        headers=owner_headers,
        json={
            "name": "Alpha Team",
            "slug": "alpha-team",
            "member_membership_ids": [partner["membership_id"]],
        },
    ).json()
    matter = _create_matter(
        client, owner_headers, "LAT-001", restricted=True, team_id=team["id"]
    )
    # Assign team grant with "view" level
    assigned = client.post(
        f"/api/teams/{team['id']}/matters/bulk",
        headers=owner_headers,
        json={"matter_ids": [matter["id"]], "access_level": "view"},
    )
    assert assigned.status_code == 200, assigned.text

    # Also seed a team-level ethical wall on another matter to confirm EthicalWallRecord too
    wall_matter = _create_matter(client, owner_headers, "LAT-WALL")
    with get_session_factory()() as session:
        session.add(
            EthicalWall(
                company_id=company_id,
                matter_id=wall_matter["id"],
                excluded_team_id=team["id"],
                reason="Conflict screen",
                created_by_membership_id=boot["membership"]["id"],
            )
        )
        session.commit()

    # Latent Bug 1: GET /api/matters/{id}/access must NOT crash with HTTP 500 on team grants/walls
    panel = client.get(f"/api/matters/{matter['id']}/access", headers=owner_headers)
    assert panel.status_code == 200, panel.text
    grants = panel.json()["grants"]
    assert len(grants) == 1
    assert grants[0]["team_id"] == team["id"]
    assert grants[0]["team_name"] == "Alpha Team"
    assert grants[0]["membership_id"] is None
    assert grants[0]["access_level"] == "view"

    wall_panel = client.get(
        f"/api/matters/{wall_matter['id']}/access", headers=owner_headers
    )
    assert wall_panel.status_code == 200, wall_panel.text
    assert wall_panel.json()["walls"][0]["excluded_team_id"] == team["id"]
    assert wall_panel.json()["walls"][0]["excluded_team_name"] == "Alpha Team"

    # Latent Bug 3: payments.py enforces assert_access (403 view-only, 404 hidden)
    with get_session_factory()() as session:
        inv = MatterInvoice(
            company_id=company_id,
            matter_id=matter["id"],
            invoice_number="INV-LAT-001",
            status="issued",
            currency="INR",
            subtotal_amount_minor=10_000,
            tax_amount_minor=0,
            total_amount_minor=10_000,
            balance_due_minor=10_000,
            issued_on=date(2026, 12, 10),
            issued_by_membership_id=boot["membership"]["id"],
        )
        session.add(inv)
        session.commit()
        invoice_id = inv.id

    # Partner has invoices:send_payment_link capability, but only VIEW access on this matter -> 403!
    pay_view_only = client.post(
        f"/api/payments/matters/{matter['id']}/invoices/{invoice_id}/pine-labs/link",
        headers=partner_headers,
        json={},
    )
    assert pay_view_only.status_code == 403, pay_view_only.text

    sync_view_only = client.post(
        f"/api/payments/matters/{matter['id']}/invoices/{invoice_id}/pine-labs/sync",
        headers=partner_headers,
    )
    assert sync_view_only.status_code == 403, sync_view_only.text

    # Latent Bug 2: Deactivating a team revokes cross-team MatterAccessGrant visibility
    # immediately (while canonical direct Matter.team_id scoping retains historical
    # membership per test_ip_record_access_workflow.py).
    grant_only_matter = _create_matter(
        client, owner_headers, "LAT-GRANT-ONLY", restricted=True, team_id=None
    )
    assert (
        client.post(
            f"/api/teams/{team['id']}/matters/bulk",
            headers=owner_headers,
            json={"matter_ids": [grant_only_matter["id"]], "access_level": "view"},
        ).status_code
        == 200
    )
    assert (
        client.get(f"/api/matters/{grant_only_matter['id']}", headers=partner_headers).status_code
        == 200
    )
    deactivated = client.patch(
        f"/api/teams/{team['id']}",
        headers=owner_headers,
        json={"is_active": False},
    )
    assert deactivated.status_code == 200, deactivated.text
    # Partner immediately loses cross-team grant access to grant_only_matter AND restricted matter!
    assert (
        client.get(f"/api/matters/{grant_only_matter['id']}", headers=partner_headers).status_code
        == 404
    )
    assert (
        client.get(f"/api/matters/{matter['id']}", headers=partner_headers).status_code
        == 404
    )
    # Payment link on hidden restricted matter now returns 404 (not leaking existence!)
    pay_hidden = client.post(
        f"/api/payments/matters/{matter['id']}/invoices/{invoice_id}/pine-labs/link",
        headers=partner_headers,
        json={},
    )
    assert pay_hidden.status_code == 404, pay_hidden.text
    assert pay_hidden.json()["detail"] == "Matter not found."


def test_private_retrieval_cache_invalidation_reassign_and_employee_directory(
    client: TestClient,
) -> None:
    slug = "b6-cache-emp"
    boot = _bootstrap(client, slug)
    company_id = boot["company"]["id"]
    owner_token = boot["access_token"]
    owner_headers = _headers(owner_token)

    member = _invite_member(client, owner_token, slug, f"emp-{slug}@example.com")

    team_a = client.post(
        "/api/teams/",
        headers=owner_headers,
        json={
            "name": "Team Alpha",
            "slug": "team-alpha",
            "leader_membership_id": member["membership_id"],
        },
    ).json()
    team_b = client.post(
        "/api/teams/",
        headers=owner_headers,
        json={"name": "Team Beta", "slug": "team-beta"},
    ).json()
    matter = _create_matter(
        client, owner_headers, "EMP-001", restricted=True, team_id=team_a["id"]
    )
    assert (
        client.post(
            f"/api/teams/{team_a['id']}/matters/bulk",
            headers=owner_headers,
            json={"matter_ids": [matter["id"]], "access_level": "edit"},
        ).status_code
        == 200
    )

    # §3.1: Employee directory lists employee's teams & leader badge
    emp_list = client.get("/api/companies/current/employees", headers=owner_headers)
    assert emp_list.status_code == 200, emp_list.text
    emp_row = next(
        row
        for row in emp_list.json()["employees"]
        if row["membership_id"] == member["membership_id"]
    )
    assert len(emp_row["teams"]) == 1
    assert emp_row["teams"][0]["team_name"] == "Team Alpha"
    assert emp_row["teams"][0]["is_lead"] is True

    # §3.1: Employee matter-access reflects team-derived access & effective level
    emp_access = client.get(
        f"/api/companies/current/employees/{member['membership_id']}/matter-access",
        headers=owner_headers,
    )
    assert emp_access.status_code == 200, emp_access.text
    assert emp_access.json()["teams"][0]["team_name"] == "Team Alpha"
    m_row = next(
        row for row in emp_access.json()["matters"] if row["matter_id"] == matter["id"]
    )
    assert m_row["has_effective_access"] is True
    assert m_row["effective_access_level"] == "edit"
    assert any(
        s["source_type"] == "team" and s["team_name"] == "Team Alpha"
        for s in m_row["team_sources"]
    )

    # Private retrieval cache invalidation on team mutation
    cache_key = f"private:{company_id}:test-entry"
    with private_retrieval._CACHE_LOCK:
        private_retrieval._CANDIDATE_CACHE[cache_key] = (datetime.now(UTC), ("proj-1",))

    # Enable team scoping -> deleting team_a is blocked until matters are reassigned
    enable_scoping = client.put("/api/teams/scoping", headers=owner_headers, json={"enabled": True})
    assert enable_scoping.status_code == 200
    with private_retrieval._CACHE_LOCK:
        assert cache_key not in private_retrieval._CANDIDATE_CACHE

    delete_blocked = client.delete(f"/api/teams/{team_a['id']}", headers=owner_headers)
    assert delete_blocked.status_code == 409

    # Reassign team_a's matters to team_b -> then delete succeeds!
    reassigned = client.post(
        f"/api/teams/{team_a['id']}/reassign-matters",
        headers=owner_headers,
        json={"target_team_id": team_b["id"]},
    )
    assert reassigned.status_code == 200, reassigned.text
    assert reassigned.json()["reassigned_primary_matter_count"] == 1
    assert reassigned.json()["migrated_grant_count"] == 1

    with get_session_factory()() as session:
        assert session.get(Matter, matter["id"]).team_id == team_b["id"]

    deleted = client.delete(f"/api/teams/{team_a['id']}", headers=owner_headers)
    assert deleted.status_code == 204, deleted.text
