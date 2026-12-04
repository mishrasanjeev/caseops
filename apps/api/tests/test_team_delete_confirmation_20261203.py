"""Aishwarya 2026-12-03 row 3: deleting a team is confirmed and never widens access.

The web dialog shows the consequences this module's impact read reports, and the
DELETE refuses exactly the cases that read marks as blocked. Before this change
a team delete silently made every matter scoped to the team firm-wide (with team
scoping on) and cascade-deleted live ethical walls that excluded the team.
"""
from __future__ import annotations

import json
from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select

from caseops_api.db.models import AuditEvent, EthicalWall, Matter, MatterAccessGrant, Team
from caseops_api.db.session import get_session_factory
from tests.test_teams import _bootstrap, _headers, _invite_member, _login

_WIDENING = "team_delete_would_widen_access"


def _team(client: TestClient, headers: dict[str, str], slug: str) -> dict:
    created = client.post(
        "/api/teams/", headers=headers, json={"name": f"Team {slug}", "slug": slug}
    )
    assert created.status_code == 201, created.text
    return created.json()


def _membership_id(client: TestClient, headers: dict[str, str], email: str) -> str:
    users = client.get("/api/companies/current/users", headers=headers).json()
    for user in users.get("users", users):
        if user.get("email") == email:
            return user["membership_id"]
    raise AssertionError(f"membership for {email} not found")


def _matter(client: TestClient, headers: dict[str, str], code: str, team_id: str | None) -> dict:
    created = client.post(
        "/api/matters/",
        headers=headers,
        json={
            "title": f"Matter {code}",
            "matter_code": code,
            "practice_area": "criminal",
            "forum_level": "high_court",
            "status": "intake",
        },
    )
    assert created.status_code == 200, created.text
    matter = created.json()
    if team_id is None:
        return matter
    patched = client.patch(
        f"/api/matters/{matter['id']}",
        headers=headers,
        json={"team_id": team_id, "expected_updated_at": matter["updated_at"]},
    )
    assert patched.status_code == 200, patched.text
    return patched.json()


def _set_scoping(client: TestClient, headers: dict[str, str], enabled: bool) -> None:
    response = client.put("/api/teams/scoping", headers=headers, json={"enabled": enabled})
    assert response.status_code == 200, response.text


def _visible_codes(client: TestClient, headers: dict[str, str]) -> set[str]:
    response = client.get("/api/matters/", headers=headers)
    assert response.status_code == 200, response.text
    return {matter["matter_code"] for matter in response.json()["matters"]}


def _team_ids(client: TestClient, headers: dict[str, str]) -> set[str]:
    return {team["id"] for team in client.get("/api/teams/", headers=headers).json()["teams"]}


def _deleted_audits(team_id: str) -> int:
    with get_session_factory()() as session:
        return session.scalar(
            select(func.count())
            .select_from(AuditEvent)
            .where(AuditEvent.action == "team.deleted", AuditEvent.target_id == team_id)
        )


def _seed_team_wall(
    company_id: str, matter_id: str, team_id: str, actor_id: str, state: str
) -> str:
    now = datetime.now(UTC)
    fields: dict[str, object] = {"effective_from": now - timedelta(days=2)}
    if state == "scheduled":
        fields["effective_from"] = now + timedelta(days=2)
    elif state == "expired":
        fields["expires_at"] = now - timedelta(days=1)
    elif state == "revoked":
        fields["revoked_at"] = now - timedelta(days=1)
        fields["revoked_by_membership_id"] = actor_id
    with get_session_factory()() as session:
        wall = EthicalWall(
            company_id=company_id,
            matter_id=matter_id,
            excluded_team_id=team_id,
            reason="Conflict screen for the team",
            created_by_membership_id=actor_id,
            **fields,
        )
        session.add(wall)
        session.commit()
        return wall.id


def _seed_team_grant(company_id: str, matter_id: str, team_id: str, actor_id: str) -> str:
    with get_session_factory()() as session:
        grant = MatterAccessGrant(
            company_id=company_id,
            matter_id=matter_id,
            team_id=team_id,
            access_level="member",
            reason="Team access to a restricted matter",
            granted_by_membership_id=actor_id,
        )
        session.add(grant)
        session.commit()
        return grant.id


def test_deleting_a_scoped_team_never_widens_who_can_see_its_matters(client: TestClient) -> None:
    slug = "aish-team-scope"
    boot = _bootstrap(client, slug)
    owner = _headers(boot["access_token"])
    outsider_email = f"outsider-{slug}@example.com"
    _invite_member(client, boot["access_token"], slug, outsider_email)
    outsider = _headers(_login(client, outsider_email, "MemberPass123!", slug))

    team = _team(client, owner, "litigation")
    joined = client.post(
        f"/api/teams/{team['id']}/members",
        headers=owner,
        json={"membership_id": boot["membership"]["id"]},
    )
    assert joined.status_code == 200, joined.text
    scoped = _matter(client, owner, "LIT-SCOPED-1", team["id"])
    _set_scoping(client, owner, True)
    assert "LIT-SCOPED-1" not in _visible_codes(client, outsider)

    impact = client.get(f"/api/teams/{team['id']}/deletion-impact", headers=owner)
    assert impact.status_code == 200, impact.text
    assert impact.json() | {"team_id": None} == {
        "team_id": None,
        "team_name": "Team litigation",
        "member_count": 1,
        "team_scoping_enabled": True,
        "scoped_matter_count": 1,
        "live_ethical_wall_count": 0,
        "live_access_grant_count": 0,
        "shared_ip_queue_count": 0,
        "shared_ip_view_count": 0,
        "can_delete": False,
        "blocked_by": ["scoped_matters"],
    }

    refused = client.delete(f"/api/teams/{team['id']}", headers=owner)
    assert refused.status_code == 409, refused.text
    detail = refused.json()  # RFC 7807: message in "detail", metadata top-level
    assert detail["code"] == _WIDENING
    assert detail["scoped_matter_count"] == 1
    assert detail["ethical_wall_count"] == 0
    assert "1 matter" in detail["detail"]
    # Nothing changed: the team, its matter scope and the outsider's view.
    assert team["id"] in _team_ids(client, owner)
    with get_session_factory()() as session:
        assert session.get(Matter, scoped["id"]).team_id == team["id"]
    assert "LIT-SCOPED-1" not in _visible_codes(client, outsider)
    assert _deleted_audits(team["id"]) == 0

    # The user's way out: move the matter deliberately, then delete.
    current = client.get(f"/api/matters/{scoped['id']}", headers=owner).json()
    moved = client.patch(
        f"/api/matters/{scoped['id']}",
        headers=owner,
        json={"team_id": None, "expected_updated_at": current["updated_at"]},
    )
    assert moved.status_code == 200, moved.text
    after_move = client.get(f"/api/teams/{team['id']}/deletion-impact", headers=owner).json()
    assert after_move["can_delete"] is True and after_move["blocked_by"] == []
    deleted = client.delete(f"/api/teams/{team['id']}", headers=owner)
    assert deleted.status_code == 204, deleted.text
    assert team["id"] not in _team_ids(client, owner)
    assert _deleted_audits(team["id"]) == 1


@pytest.mark.parametrize("state", ["active", "scheduled", "expired", "revoked"])
@pytest.mark.parametrize("scoping", [False, True], ids=["unscoped", "scoped"])
def test_deleting_a_team_never_lifts_a_live_ethical_wall(
    client: TestClient, state: str, scoping: bool
) -> None:
    slug = f"aish-team-wall-{state}-{int(scoping)}"
    boot = _bootstrap(client, slug)
    owner = _headers(boot["access_token"])
    company_id = boot["company"]["id"]
    actor_id = boot["membership"]["id"]
    team = _team(client, owner, "conflicted")
    walled = _matter(client, owner, f"WALL-{state}-{int(scoping)}", None)
    wall_id = _seed_team_wall(company_id, walled["id"], team["id"], actor_id, state)
    _set_scoping(client, owner, scoping)
    live = state in {"active", "scheduled"}

    impact = client.get(f"/api/teams/{team['id']}/deletion-impact", headers=owner).json()
    assert impact["live_ethical_wall_count"] == (1 if live else 0)
    assert impact["can_delete"] is (not live)
    assert impact["blocked_by"] == (["ethical_walls"] if live else [])

    response = client.delete(f"/api/teams/{team['id']}", headers=owner)
    with get_session_factory()() as session:
        wall = session.get(EthicalWall, wall_id)
        team_row = session.get(Team, team["id"])
    if live:
        assert response.status_code == 409, response.text
        detail = response.json()
        assert detail["code"] == _WIDENING
        assert detail["ethical_wall_count"] == 1
        assert "ethical wall" in detail["detail"]
        assert wall is not None and wall.excluded_team_id == team["id"]
        assert team_row is not None
        assert _deleted_audits(team["id"]) == 0
    else:
        assert response.status_code == 204, response.text
        assert team_row is None
        assert _deleted_audits(team["id"]) == 1


def test_team_with_members_deletes_and_impact_states_every_consequence(
    client: TestClient,
) -> None:
    """The tester's case: a team that has members, scoping off."""
    slug = "aish-team-members"
    boot = _bootstrap(client, slug)
    owner = _headers(boot["access_token"])
    actor_id = boot["membership"]["id"]
    member_email = f"member-{slug}@example.com"
    _invite_member(client, boot["access_token"], slug, member_email)
    member_id = _membership_id(client, owner, member_email)
    team = _team(client, owner, "corporate")
    for membership_id in (actor_id, member_id):
        added = client.post(
            f"/api/teams/{team['id']}/members",
            headers=owner,
            json={"membership_id": membership_id},
        )
        assert added.status_code == 200, added.text
    labelled = _matter(client, owner, "CORP-1", team["id"])
    granted = _matter(client, owner, "CORP-2", None)
    _seed_team_grant(boot["company"]["id"], granted["id"], team["id"], actor_id)

    impact = client.get(f"/api/teams/{team['id']}/deletion-impact", headers=owner)
    assert impact.status_code == 200, impact.text
    body = impact.json()
    assert body["team_id"] == team["id"]
    assert body["member_count"] == 2
    assert body["team_scoping_enabled"] is False
    assert body["scoped_matter_count"] == 1
    assert body["live_access_grant_count"] == 1
    assert body["live_ethical_wall_count"] == 0
    assert body["can_delete"] is True and body["blocked_by"] == []

    deleted = client.delete(f"/api/teams/{team['id']}", headers=owner)
    assert deleted.status_code == 204, deleted.text
    assert team["id"] not in _team_ids(client, owner)
    with get_session_factory()() as session:
        assert session.get(Matter, labelled["id"]).team_id is None
        assert session.scalar(
            select(func.count()).select_from(MatterAccessGrant).where(
                MatterAccessGrant.team_id == team["id"]
            )
        ) == 0
    gone = client.get(f"/api/teams/{team['id']}/deletion-impact", headers=owner)
    assert gone.status_code == 404
    # The audit trail records what the delete changed, as the dialog stated it.
    with get_session_factory()() as session:
        event = session.scalar(
            select(AuditEvent).where(
                AuditEvent.action == "team.deleted", AuditEvent.target_id == team["id"]
            )
        )
        assert json.loads(event.metadata_json) == {
            "name": "Team corporate",
            "slug": "corporate",
            "member_count": 2,
            "team_scoping_enabled": False,
            "matters_left_without_team": 1,
            "access_grants_removed": 1,
            "shared_ip_queues_deleted": 0,
            "shared_ip_views_deleted": 0,
        }


def test_deletion_impact_requires_team_manager_and_stays_in_tenant(client: TestClient) -> None:
    slug = "aish-team-impact-authz"
    boot = _bootstrap(client, slug)
    owner = _headers(boot["access_token"])
    team = _team(client, owner, "private-client")
    member_email = f"member-{slug}@example.com"
    _invite_member(client, boot["access_token"], slug, member_email)
    member = _headers(_login(client, member_email, "MemberPass123!", slug))

    assert client.get(f"/api/teams/{team['id']}/deletion-impact").status_code == 401
    denied = client.get(f"/api/teams/{team['id']}/deletion-impact", headers=member)
    assert denied.status_code == 403
    member_delete = client.delete(f"/api/teams/{team['id']}", headers=member)
    assert member_delete.status_code == 403

    other = _bootstrap(client, f"{slug}-other")
    other_headers = _headers(other["access_token"])
    foreign = client.get(f"/api/teams/{team['id']}/deletion-impact", headers=other_headers)
    assert foreign.status_code == 404
    foreign_delete = client.delete(f"/api/teams/{team['id']}", headers=other_headers)
    assert foreign_delete.status_code == 404
    assert team["id"] in _team_ids(client, owner)
