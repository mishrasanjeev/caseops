from __future__ import annotations

import json
from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import event

from caseops_api.db.models import (
    AuditEvent,
    CompanyMembership,
    EthicalWall,
    IpDocketRecord,
    MatterAccessGrant,
    MembershipRole,
    Team,
    TeamMembership,
)
from caseops_api.db.session import get_engine, get_session_factory
from tests.test_auth_company import auth_headers, bootstrap_company


def _particulars(mark: str) -> dict[str, object]:
    return {
        "form_key": "TM-A",
        "form_version": "2026.1",
        "mark_kind": "word",
        "representation": {"text": mark},
        "classes": [{"class_number": 9, "specification": "Downloadable software"}],
        "parties": [{"role": "applicant", "name": "Access Fixture LLP"}],
        "filing_manifest": [
            {
                "key": "representation",
                "label": "Mark representation",
                "required": True,
                "evidence_reference": "fixture:record-access",
            }
        ],
    }


def _invite_member(
    client: TestClient,
    owner_token: str,
) -> tuple[str, dict[str, str]]:
    created = client.post(
        "/api/companies/current/users",
        headers=auth_headers(owner_token),
        json={
            "full_name": "Restricted IP Member",
            "email": "restricted-ip-member@asterlegal.in",
            "role": "admin",
            "password": "MemberPass123!",
        },
    )
    assert created.status_code == 200, created.text
    membership_id = str(created.json()["membership_id"])
    with get_session_factory()() as session:
        membership = session.get(CompanyMembership, membership_id)
        assert membership is not None
        membership.role = MembershipRole.OWNER
        session.commit()
    login = client.post(
        "/api/auth/login",
        json={
            "company_slug": "aster-legal",
            "email": "restricted-ip-member@asterlegal.in",
            "password": "MemberPass123!",
        },
    )
    assert login.status_code == 200, login.text
    return membership_id, auth_headers(
        str(login.json()["access_token"])
    )


def _create_restricted_docket(
    client: TestClient,
    headers: dict[str, str],
) -> dict:
    response = client.post(
        "/api/ip/dockets",
        headers=headers,
        json={
            "title": "Restricted ASTER",
            "restricted": True,
            "particulars": _particulars("ASTER"),
        },
    )
    assert response.status_code == 201, response.text
    return response.json()


def _upload_document(
    client: TestClient,
    headers: dict[str, str],
    docket_id: str,
) -> tuple[str, str]:
    seeded = client.post("/api/ip/document-taxonomy/seed", headers=headers)
    assert seeded.status_code == 200, seeded.text
    response = client.post(
        "/api/ip/documents/upload",
        headers=headers,
        data={
            "metadata_json": json.dumps(
                {
                    "taxonomy_key": "evidence",
                    "title": "Restricted evidence",
                    "confidentiality": "restricted",
                    "is_privileged": True,
                    "client_code": "ASTER",
                    "asset_type": "Trademark",
                    "mark": "ASTER",
                    "jurisdiction": "IN",
                    "application_no": "ACL-1",
                    "document_date": "2026-08-11",
                    "links": [{"target_type": "docket", "target_id": docket_id}],
                }
            )
        },
        files={
            "upload": (
                "restricted-source.txt",
                b"Restricted source evidence for access-policy verification.",
                "text/plain",
            )
        },
    )
    assert response.status_code == 200, response.text
    document = response.json()["document"]
    return str(document["id"]), str(document["versions"][0]["id"])


def _assert_hidden_everywhere(
    client: TestClient,
    *,
    headers: dict[str, str],
    docket_id: str,
    document_id: str,
    version_id: str,
) -> None:
    listed = client.get("/api/ip/dockets", headers=headers)
    assert listed.status_code == 200, listed.text
    assert listed.json()["count"] == 0
    assert listed.json()["dockets"] == []
    assert client.get(f"/api/ip/dockets/{docket_id}", headers=headers).status_code == 404
    assert (
        client.get(f"/api/ip/dockets/{docket_id}/audit", headers=headers).status_code
        == 404
    )
    documents = client.get("/api/ip/documents", headers=headers)
    assert documents.status_code == 200, documents.text
    assert documents.json()["total"] == 0
    assert documents.json()["items"] == []
    source = client.get(
        f"/api/source-actions/targets/ip_document_version/{version_id}/open",
        headers=headers,
        params={"origin": "ip_document"},
        follow_redirects=False,
    )
    assert source.status_code == 404
    assert (
        client.get(f"/api/ip/documents/{document_id}", headers=headers).status_code
        == 404
    )


def test_restricted_ip_policy_is_shared_across_list_document_source_and_audit(
    client: TestClient,
) -> None:
    bootstrap = bootstrap_company(client)
    owner_token = str(bootstrap["access_token"])
    owner_headers = auth_headers(owner_token)
    company_id = str(bootstrap["company"]["id"])
    owner_membership_id = str(bootstrap["membership"]["id"])
    member_id, member_headers = _invite_member(client, owner_token)

    docket = _create_restricted_docket(client, owner_headers)
    docket_id = str(docket["id"])
    assert docket["access_policy_version"] == 1
    contract = client.get("/api/ip/access/foundation-contract", headers=owner_headers)
    assert contract.status_code == 200, contract.text
    assert contract.json()["owner_bypass"] == {
        "matter": True,
        "ip_docket": False,
    }
    assert contract.json()["forbidden_parallel_owners"] == [
        "parallel_ip_grant_store",
        "parallel_ip_wall_store",
    ]
    reconciliation = client.get(
        "/api/ip/access/reconciliation",
        headers=owner_headers,
    )
    assert reconciliation.status_code == 200, reconciliation.text
    assert reconciliation.json()["healthy"] is True
    document_id, version_id = _upload_document(client, owner_headers, docket_id)

    _assert_hidden_everywhere(
        client,
        headers=member_headers,
        docket_id=docket_id,
        document_id=document_id,
        version_id=version_id,
    )

    with get_session_factory()() as session:
        session.add(
            MatterAccessGrant(
                company_id=company_id,
                ip_docket_id=docket_id,
                membership_id=member_id,
                reason="Focused IP review.",
                granted_by_membership_id=owner_membership_id,
            )
        )
        stored = session.get(IpDocketRecord, docket_id)
        assert stored is not None
        stored.access_policy_version += 1
        session.commit()

    listed = client.get("/api/ip/dockets", headers=member_headers)
    assert listed.status_code == 200, listed.text
    assert listed.json()["count"] == 1
    assert listed.json()["dockets"][0]["id"] == docket_id
    assert client.get(
        f"/api/ip/dockets/{docket_id}", headers=member_headers
    ).status_code == 200
    documents = client.get("/api/ip/documents", headers=member_headers)
    assert documents.status_code == 200, documents.text
    assert documents.json()["total"] == 1
    assert documents.json()["items"][0]["id"] == document_id
    source = client.get(
        f"/api/source-actions/targets/ip_document_version/{version_id}/open",
        headers=member_headers,
        params={"origin": "ip_document"},
        follow_redirects=False,
    )
    assert source.status_code == 307, source.text
    assert source.headers["location"].endswith(
        f"/api/ip/documents/{document_id}/versions/1/download"
    )
    audit = client.get(f"/api/ip/dockets/{docket_id}/audit", headers=member_headers)
    assert audit.status_code == 200, audit.text
    assert audit.json()["total"] >= 2
    assert all(
        row["ip_docket_id"] == docket_id for row in audit.json()["events"]
    )
    assert {
        row["action"] for row in audit.json()["events"]
    }.issuperset({"ip_docket.created", "source_access.opened"})

    with get_session_factory()() as session:
        active_grant = session.query(MatterAccessGrant).filter_by(
            ip_docket_id=docket_id,
            membership_id=member_id,
            revoked_at=None,
        ).one()
        active_grant.revoked_at = datetime.now(UTC)
        active_grant.revoked_by_membership_id = owner_membership_id
        active_grant.record_version += 1
        stored = session.get(IpDocketRecord, docket_id)
        assert stored is not None
        stored.access_policy_version += 1
        session.commit()
    _assert_hidden_everywhere(
        client,
        headers=member_headers,
        docket_id=docket_id,
        document_id=document_id,
        version_id=version_id,
    )

    export = client.post(
        "/api/admin/audit/export/async",
        headers=member_headers,
        json={"format": "jsonl"},
    )
    assert export.status_code == 202, export.text
    job_id = str(export.json()["id"])
    status_response = client.get(
        f"/api/admin/audit/export/jobs/{job_id}",
        headers=member_headers,
    )
    assert status_response.status_code == 200, status_response.text
    assert status_response.json()["status"] == "completed"
    download = client.get(
        f"/api/admin/audit/export/jobs/{job_id}/download",
        headers=member_headers,
    )
    assert download.status_code == 200, download.text
    exported_rows = [
        json.loads(line) for line in download.text.splitlines() if line.strip()
    ]
    assert all(row["ip_docket_id"] != docket_id for row in exported_rows)
    assert not any(
        row["action"].startswith("ip_document.") for row in exported_rows
    )

    with get_session_factory()() as session:
        session.add(
            MatterAccessGrant(
                company_id=company_id,
                ip_docket_id=docket_id,
                membership_id=member_id,
                reason="Expired fixture.",
                effective_from=datetime.now(UTC) - timedelta(days=2),
                expires_at=datetime.now(UTC) - timedelta(days=1),
                granted_by_membership_id=owner_membership_id,
            )
        )
        session.commit()
    assert client.get(
        f"/api/ip/dockets/{docket_id}", headers=member_headers
    ).status_code == 404

    with get_session_factory()() as session:
        team = Team(
            company_id=company_id,
            name="Restricted IP team",
            slug="restricted-ip-team",
        )
        session.add(team)
        session.flush()
        session.add(TeamMembership(team_id=team.id, membership_id=member_id))
        session.add(
            MatterAccessGrant(
                company_id=company_id,
                ip_docket_id=docket_id,
                team_id=team.id,
                reason="Team review scope.",
                granted_by_membership_id=owner_membership_id,
            )
        )
        session.commit()
    assert client.get(
        f"/api/ip/dockets/{docket_id}", headers=member_headers
    ).status_code == 200

    with get_session_factory()() as session:
        session.add(
            EthicalWall(
                company_id=company_id,
                ip_docket_id=docket_id,
                excluded_membership_id=member_id,
                reason="Conflict discovered.",
                created_by_membership_id=owner_membership_id,
            )
        )
        session.commit()
    _assert_hidden_everywhere(
        client,
        headers=member_headers,
        docket_id=docket_id,
        document_id=document_id,
        version_id=version_id,
    )

    with get_session_factory()() as session:
        session.add(
            EthicalWall(
                company_id=company_id,
                ip_docket_id=docket_id,
                excluded_membership_id=owner_membership_id,
                reason="No owner bypass for restricted IP.",
                created_by_membership_id=owner_membership_id,
            )
        )
        session.commit()
    assert client.get(
        f"/api/ip/dockets/{docket_id}", headers=owner_headers
    ).status_code == 404


def _restricted_document(client: TestClient, headers: dict[str, str], index: int) -> str:
    docket = client.post(
        "/api/ip/dockets",
        headers=headers,
        json={
            "title": f"Restricted LIST{index}",
            "restricted": True,
            "particulars": _particulars(f"LIST{index}"),
        },
    )
    assert docket.status_code == 201, docket.text
    seeded = client.post("/api/ip/document-taxonomy/seed", headers=headers)
    assert seeded.status_code == 200, seeded.text
    response = client.post(
        "/api/ip/documents/upload",
        headers=headers,
        data={
            "metadata_json": json.dumps(
                {
                    "taxonomy_key": "evidence",
                    "title": f"Restricted list evidence {index}",
                    "confidentiality": "restricted",
                    "is_privileged": True,
                    "client_code": "LIST",
                    "asset_type": "Trademark",
                    "mark": f"LIST{index}",
                    "jurisdiction": "IN",
                    "application_no": f"LIST-{index}",
                    "document_date": "2026-11-04",
                    "links": [{"target_type": "docket", "target_id": docket.json()["id"]}],
                }
            )
        },
        files={
            "upload": (
                f"restricted-list-{index}.txt",
                f"Restricted list evidence {index} for the hidden-row list read.".encode(),
                "text/plain",
            )
        },
    )
    assert response.status_code == 200, response.text
    return str(response.json()["document"]["id"])


def test_restricted_member_document_list_hides_rows_without_per_row_denials(
    client: TestClient,
) -> None:
    """Production 2026-11-04: a restricted member's GET /api/ip/documents
    audited and committed one denial per hidden document and returned 504
    after 120 s. The list hides those rows in constant query work without a
    denial audit per row; a direct read of one still audits its denial."""
    bootstrap = bootstrap_company(client)
    owner_token = str(bootstrap["access_token"])
    owner_headers = auth_headers(owner_token)
    company_id = str(bootstrap["company"]["id"])
    _member_id, member_headers = _invite_member(client, owner_token)
    engine = get_engine()

    def hidden_list_statements() -> int:
        statements: list[str] = []

        def capture(_connection, _cursor, statement, _parameters, _context, _many) -> None:
            statements.append(statement)

        event.listen(engine, "before_cursor_execute", capture)
        try:
            response = client.get("/api/ip/documents", headers=member_headers)
        finally:
            event.remove(engine, "before_cursor_execute", capture)
        assert response.status_code == 200, response.text
        assert response.json() == {"items": [], "total": 0, "next_cursor": None}
        return len(statements)

    def denials() -> int:
        with get_session_factory()() as session:
            return (
                session.query(AuditEvent)
                .filter_by(company_id=company_id, action="access_denied")
                .count()
            )

    document_ids = [_restricted_document(client, owner_headers, 0)]
    before = denials()
    one_hidden = hidden_list_statements()
    document_ids += [_restricted_document(client, owner_headers, index) for index in range(1, 5)]
    five_hidden = hidden_list_statements()

    assert denials() == before
    assert five_hidden == one_hidden
    assert client.get(
        f"/api/ip/documents/{document_ids[0]}", headers=member_headers
    ).status_code == 404
    assert denials() > before


@pytest.mark.parametrize("subject", ["membership", "team"])
def test_ip_unique_subject_seek_preserves_windows_and_team_eligibility(client, subject):
    bootstrap = bootstrap_company(client)
    owner_token = str(bootstrap["access_token"])
    owner_headers = auth_headers(owner_token)
    company_id = str(bootstrap["company"]["id"])
    owner_id = str(bootstrap["membership"]["id"])
    member_id, headers = _invite_member(client, owner_token)
    docket_id = str(_create_restricted_docket(client, owner_headers)["id"])
    now = datetime.now(UTC)

    def assert_visible(expected):
        detail = client.get(f"/api/ip/dockets/{docket_id}", headers=headers)
        assert detail.status_code == (200 if expected else 404), detail.text
        listed = client.get("/api/ip/dockets", headers=headers)
        assert listed.status_code == 200, listed.text
        assert (docket_id in {str(row["id"]) for row in listed.json()["dockets"]}) == expected

    # A neighboring creator grant must never satisfy this membership's seek.
    assert_visible(False)
    with get_session_factory()() as session:
        team = Team(company_id=company_id, name="Window team", slug="window-team")
        session.add(team)
        session.flush()
        team_id = team.id
        team_member = TeamMembership(team_id=team_id, membership_id=member_id)
        session.add(team_member)
        session.flush()
        team_member_id = team_member.id
        grant = MatterAccessGrant(
            company_id=company_id,
            ip_docket_id=docket_id,
            membership_id=member_id if subject == "membership" else None,
            team_id=team_id if subject == "team" else None,
            granted_by_membership_id=owner_id,
            effective_from=now - timedelta(days=2),
        )
        session.add(grant)
        session.flush()
        grant_id = grant.id
        session.commit()

    for effective, expiry, revoked, expected in (
        (None, None, None, True),
        (now + timedelta(days=1), None, None, False),
        (now - timedelta(days=2), now - timedelta(days=1), None, False),
        (now - timedelta(days=2), now + timedelta(days=1), now, False),
        (now - timedelta(days=2), now + timedelta(days=1), None, True),
    ):
        with get_session_factory()() as session:
            grant = session.get(MatterAccessGrant, grant_id)
            grant.effective_from, grant.expires_at, grant.revoked_at = effective, expiry, revoked
            session.commit()
        assert_visible(expected)

    if subject == "team":
        with get_session_factory()() as session:
            session.get(Team, team_id).is_active = False
            session.commit()
        assert_visible(False)
        with get_session_factory()() as session:
            session.get(Team, team_id).is_active = True
            session.delete(session.get(TeamMembership, team_member_id))
            session.commit()
        assert_visible(False)
        with get_session_factory()() as session:
            session.add(TeamMembership(team_id=team_id, membership_id=member_id))
            session.commit()
        assert_visible(True)

    with get_session_factory()() as session:
        wall = EthicalWall(
            company_id=company_id,
            ip_docket_id=docket_id,
            excluded_membership_id=member_id if subject == "membership" else None,
            excluded_team_id=team_id if subject == "team" else None,
            created_by_membership_id=owner_id,
            effective_from=now - timedelta(days=2),
        )
        session.add(wall)
        session.flush()
        wall_id = wall.id
        session.commit()
    for effective, expiry, revoked, expected in (
        (None, None, None, False),
        (now + timedelta(days=1), None, None, True),
        (now - timedelta(days=2), now - timedelta(days=1), None, True),
        (now - timedelta(days=2), None, now, True),
        (now - timedelta(days=2), now + timedelta(days=1), None, False),
    ):
        with get_session_factory()() as session:
            wall = session.get(EthicalWall, wall_id)
            wall.effective_from, wall.expires_at, wall.revoked_at = effective, expiry, revoked
            session.commit()
        assert_visible(expected)
    if subject == "team":
        with get_session_factory()() as session:
            session.get(Team, team_id).is_active = False
            session.commit()
        # Disabling the team removes both its wall and its grant; no owner bypass.
        assert_visible(False)
