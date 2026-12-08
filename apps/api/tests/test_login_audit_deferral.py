"""P1-1 — the employee.login audit + last_login write is deferred off
the login hot path into a FastAPI BackgroundTask running on a fresh DB
session.

These tests prove:
  * login still returns 200 with a token (hot path unaffected),
  * authenticate_user no longer performs the write synchronously,
  * the employee.login AuditEvent + EmployeeProfile.last_login_at are
    *eventually* written by the background task (Starlette's TestClient
    runs background tasks after the response, before the call returns),
  * a membership with no EmployeeProfile (e.g. the bootstrap owner)
    still logs in cleanly and records activity without fabricating an HR row.
"""
from __future__ import annotations

import inspect
from datetime import UTC

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from caseops_api.api.routes import auth as auth_routes
from caseops_api.db.models import AuditEvent, Company, CompanyMembership, EmployeeProfile, User
from caseops_api.db.session import get_session_factory
from caseops_api.services.activity_reports import IST, build_activity_report
from caseops_api.services.employees import record_employee_login_async
from caseops_api.services.identity import authenticate_user
from tests.test_auth_company import auth_headers, bootstrap_company

_SLUG = "aster-legal"  # bootstrap_company's fixed slug


def test_login_releases_identity_fence_before_registering_background_audit() -> None:
    """Keep the request/audit transaction boundary explicit and synchronous.

    The login route must commit the completed Membership/User identity fence
    before invoking the isolated audit session (preventing a cross-session
    self-deadlock on PostgreSQL), and must complete the audit write before
    returning the HTTP response instead of using post-response BackgroundTasks
    which Cloud Run ``--cpu-throttling`` can stall or drop.
    """

    source = inspect.getsource(auth_routes.login)
    signature = inspect.signature(auth_routes.login)

    assert "background" not in signature.parameters
    assert "background_tasks" not in signature.parameters
    assert "add_task(" not in source
    assert source.index("session.commit()") < source.index("record_employee_login_async(")


def _create_employee(client: TestClient, owner_token: str, email: str) -> str:
    resp = client.post(
        "/api/companies/current/users",
        headers=auth_headers(owner_token),
        json={
            "full_name": "Deferred Audit Employee",
            "email": email,
            "role": "member",
            "password": "EmployeePass123!",
        },
    )
    assert resp.status_code == 200, resp.text
    return resp.json()["membership_id"]


def test_login_succeeds_and_defers_employee_login_write(
    client: TestClient,
) -> None:
    owner_token = str(bootstrap_company(client)["access_token"])
    email = "deferred@asterlegal.in"
    membership_id = _create_employee(client, owner_token, email)

    # Pre-state: no employee.login audit yet for this membership.
    factory = get_session_factory()
    with factory() as s:
        pre = s.scalar(
            select(AuditEvent).where(
                AuditEvent.action == "employee.login",
                AuditEvent.actor_membership_id == membership_id,
            )
        )
        assert pre is None

    login = client.post(
        "/api/auth/login",
        json={"company_slug": _SLUG, "email": email, "password": "EmployeePass123!"},
    )
    assert login.status_code == 200, login.text
    assert login.json()["access_token"]

    # Starlette TestClient runs BackgroundTasks before returning, so by
    # now the deferred write must have landed — on its own session.
    with factory() as s:
        ev = s.scalar(
            select(AuditEvent).where(
                AuditEvent.action == "employee.login",
                AuditEvent.actor_membership_id == membership_id,
            )
        )
        assert ev is not None, "deferred employee.login audit was not written"
        prof = s.scalar(
            select(EmployeeProfile).where(
                EmployeeProfile.membership_id == membership_id
            )
        )
        assert prof is not None
        assert prof.last_login_at is not None, "last_login_at not stamped"


def test_authenticate_user_does_not_write_synchronously(
    client: TestClient,
) -> None:
    """Genuine deferral proof — independent of TestClient's
    background-task behavior. Calling authenticate_user directly must
    perform NO audit/last_login write (hot path is read-only after
    password verification). Only record_employee_login_async does it."""
    owner_token = str(bootstrap_company(client)["access_token"])
    email = "sync-proof@asterlegal.in"
    membership_id = _create_employee(client, owner_token, email)
    factory = get_session_factory()

    # Call the hot-path function directly.
    with factory() as s:
        auth = authenticate_user(
            s, email=email, password="EmployeePass123!", company_slug=_SLUG
        )
        assert auth.access_token
        # Same session: authenticate_user must not have flushed/written
        # an employee.login row, and must not have stamped last_login.
        assert (
            s.scalar(
                select(AuditEvent).where(
                    AuditEvent.action == "employee.login",
                    AuditEvent.actor_membership_id == membership_id,
                )
            )
            is None
        )

    # Independent fresh session: still nothing (authenticate_user did
    # not commit anything either).
    with factory() as s:
        assert (
            s.scalar(
                select(AuditEvent).where(
                    AuditEvent.action == "employee.login",
                    AuditEvent.actor_membership_id == membership_id,
                )
            )
            is None
        )
        prof = s.scalar(
            select(EmployeeProfile).where(
                EmployeeProfile.membership_id == membership_id
            )
        )
        assert prof is not None and prof.last_login_at is None

    # The deferred entrypoint (what the BackgroundTask runs) DOES write.
    record_employee_login_async(membership_id)

    with factory() as s:
        assert (
            s.scalar(
                select(AuditEvent).where(
                    AuditEvent.action == "employee.login",
                    AuditEvent.actor_membership_id == membership_id,
                )
            )
            is not None
        )
        prof = s.scalar(
            select(EmployeeProfile).where(
                EmployeeProfile.membership_id == membership_id
            )
        )
        assert prof is not None and prof.last_login_at is not None


def test_login_without_employee_profile_still_succeeds(
    client: TestClient,
) -> None:
    """An owner login is human activity even without an HR profile."""
    bootstrap = bootstrap_company(client)
    membership_id = str(bootstrap["membership"]["id"])
    with get_session_factory()() as session:
        assert session.scalar(select(EmployeeProfile).where(
            EmployeeProfile.membership_id == membership_id,
        )) is None
        assert session.scalar(select(AuditEvent).where(
            AuditEvent.action == "employee.login", AuditEvent.actor_membership_id == membership_id,
        )) is None
    # bootstrap_company's fixed owner credentials.
    login = client.post(
        "/api/auth/login",
        json={
            "company_slug": _SLUG,
            "email": "owner@asterlegal.in",
            "password": "FoundersPass123!",
        },
    )
    assert login.status_code == 200, login.text
    assert login.json()["access_token"]
    with get_session_factory()() as session:
        audit = session.scalar(select(AuditEvent).where(
            AuditEvent.action == "employee.login", AuditEvent.actor_membership_id == membership_id,
        ))
        assert audit is not None and audit.actor_type == "human" and audit.result == "success"
        report = build_activity_report(session, now=audit.created_at.replace(tzinfo=UTC))
        account = next(
            account for account in report["segments"]["law_firms"]["accounts"]
            if account["company_id"] == audit.company_id
        )
        assert account["usage_status"] == "recent"
        assert account["last_meaningful_activity_at"] == (
            audit.created_at.replace(tzinfo=UTC).astimezone(IST).isoformat()
        )
        assert session.scalar(select(EmployeeProfile).where(
            EmployeeProfile.membership_id == membership_id,
        )) is None


@pytest.mark.parametrize("revoked", ["membership", "user", "company", "deleted"])
def test_deferred_login_does_not_record_activity_after_revocation(client, revoked) -> None:
    bootstrap = bootstrap_company(client)
    membership_id = str(bootstrap["membership"]["id"])
    with get_session_factory()() as session:
        membership = session.get(CompanyMembership, membership_id)
        assert membership is not None
        if revoked == "membership":
            membership.is_active = False
        elif revoked == "user":
            session.get(User, membership.user_id).is_active = False
        elif revoked == "company":
            session.get(Company, membership.company_id).is_active = False
        else:
            session.delete(membership)
        session.commit()
    record_employee_login_async(membership_id)
    with get_session_factory()() as session:
        assert session.scalar(select(AuditEvent).where(
            AuditEvent.action == "employee.login", AuditEvent.actor_membership_id == membership_id,
        )) is None
