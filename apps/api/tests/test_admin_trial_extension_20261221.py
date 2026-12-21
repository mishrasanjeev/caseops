"""Trial period extension (up to 90 days / 3 months) for platform console and founder admins."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

from sqlalchemy import select

from caseops_api.core.console_auth import CONSOLE_CSRF_HEADER
from caseops_api.db.models import (
    BillingSubscription,
    BillingSubscriptionStatus,
    Company,
    PlatformAdminAuditEvent,
    PlatformReportAuditEvent,
)
from caseops_api.db.session import get_session_factory
from caseops_api.services.saas_billing import (
    MAX_TRIAL_EXTENSION_DAYS,
    TRIAL_ENDED_DETAIL,
    start_trial_for_company,
)
from tests.test_auth_company import auth_headers, bootstrap_company
from tests.test_platform_console import (
    BASE as CONSOLE_BASE,
)
from tests.test_platform_console import (
    _accept,
    _csrf,
    _enroll,
    _invite,
    _link,
    _manager,
    provision_report_console,
)


def _create_trial_company(client, *, slug: str, email: str, name: str) -> dict:
    response = client.post(
        "/api/bootstrap/company",
        json={
            "company_name": name,
            "company_slug": slug,
            "company_type": "law_firm",
            "owner_full_name": f"{name} Owner",
            "owner_email": email,
            "owner_password": "TrialUserPass123!",
        },
    )
    assert response.status_code == 200, response.text
    auth = response.json()
    with get_session_factory()() as session:
        company = session.get(Company, auth["company"]["id"])
        assert company is not None
        start_trial_for_company(session, company=company)
        session.commit()
    return auth


def test_report_viewer_can_list_and_extend_trial_up_to_90_days(client, monkeypatch):
    data = provision_report_console(client, monkeypatch)
    _manager(data)
    _invite(data, email="report-viewer@console.example")

    trial_auth = _create_trial_company(
        client,
        slug="trial-viewer-firm",
        email="owner@trialviewer.example",
        name="Trial Viewer Chambers",
    )
    paid_company_id = data["tenant"]["company"]["id"]
    trial_company_id = trial_auth["company"]["id"]

    # Switch console cookie jar to the report-viewer account (role == "viewer").
    client.cookies.clear()
    _accept(client, _link(data["messages"]))
    viewer_state = _enroll(client)
    assert viewer_state.json()["admin"]["role"] == "viewer"

    listed = client.get(f"{CONSOLE_BASE}/trials")
    assert listed.status_code == 200, listed.text
    items = listed.json()["items"]
    assert [row["company_id"] for row in items] == [trial_company_id]
    assert paid_company_id not in {row["company_id"] for row in items}
    row = items[0]
    assert row["company_name"] == "Trial Viewer Chambers"
    assert row["extension_days_used"] == 0
    assert row["extension_days_remaining"] == MAX_TRIAL_EXTENSION_DAYS
    assert row["max_extension_days"] == MAX_TRIAL_EXTENSION_DAYS
    assert row["can_extend"] is True
    original_end = datetime.fromisoformat(row["trial_end"])

    # Search filter works on name and slug.
    filtered = client.get(f"{CONSOLE_BASE}/trials", params={"q": "trial-viewer"})
    assert filtered.status_code == 200
    assert len(filtered.json()["items"]) == 1
    empty = client.get(f"{CONSOLE_BASE}/trials", params={"q": "no-such-workspace"})
    assert empty.status_code == 200
    assert empty.json()["items"] == []

    # Missing CSRF is rejected.
    no_csrf = client.post(
        f"{CONSOLE_BASE}/trials/{trial_company_id}/extend",
        json={"extension_days": 30, "reason": "Pilot evaluation"},
    )
    assert no_csrf.status_code == 403

    # First extension (+30 days) by report viewer succeeds.
    first = client.post(
        f"{CONSOLE_BASE}/trials/{trial_company_id}/extend",
        headers=_csrf(client),
        json={"extension_days": 30, "reason": "1-month partner pilot"},
    )
    assert first.status_code == 200, first.text
    first_body = first.json()
    first_end = datetime.fromisoformat(first_body["trial_end"])
    assert abs((first_end - original_end) - timedelta(days=30)) < timedelta(seconds=5)
    assert first_body["extension_days_used"] == 30
    assert first_body["extension_days_remaining"] == 60
    assert first_body["can_extend"] is True

    # Over-cap (+61 when 60 remains) is rejected cleanly.
    over_cap = client.post(
        f"{CONSOLE_BASE}/trials/{trial_company_id}/extend",
        headers=_csrf(client),
        json={"extension_days": 61, "reason": "Exceeds 3 months"},
    )
    assert over_cap.status_code == 400
    assert over_cap.json()["code"] == "trial_extension_limit_exceeded"

    # Second extension (+60 days) reaches exact 90-day / 3-month ceiling.
    second = client.post(
        f"{CONSOLE_BASE}/trials/{trial_company_id}/extend",
        headers=_csrf(client),
        json={"extension_days": 60, "reason": "Full 3-month enterprise pilot"},
    )
    assert second.status_code == 200, second.text
    second_body = second.json()
    second_end = datetime.fromisoformat(second_body["trial_end"])
    assert abs((second_end - first_end) - timedelta(days=60)) < timedelta(seconds=5)
    assert second_body["extension_days_used"] == 90
    assert second_body["extension_days_remaining"] == 0
    assert second_body["can_extend"] is False

    # Any further extension is refused.
    capped = client.post(
        f"{CONSOLE_BASE}/trials/{trial_company_id}/extend",
        headers=_csrf(client),
        json={"extension_days": 1, "reason": "One extra day"},
    )
    assert capped.status_code == 400
    assert capped.json()["code"] == "trial_extension_limit_exceeded"

    # Single request > 90 or < 1 is rejected by validation (422).
    too_large = client.post(
        f"{CONSOLE_BASE}/trials/{trial_company_id}/extend",
        headers=_csrf(client),
        json={"extension_days": 91, "reason": "Over max"},
    )
    assert too_large.status_code == 422

    # Non-trial paid/grandfathered company is rejected (409).
    non_trial = client.post(
        f"{CONSOLE_BASE}/trials/{paid_company_id}/extend",
        headers=_csrf(client),
        json={"extension_days": 14, "reason": "Not a trial"},
    )
    assert non_trial.status_code == 409
    assert non_trial.json()["code"] == "trial_extension_not_eligible"

    # Verify audit rows persisted in PlatformReportAuditEvent.
    with get_session_factory()() as session:
        audits = list(
            session.scalars(
                select(PlatformReportAuditEvent).where(
                    PlatformReportAuditEvent.action == "console.trial_extended",
                    PlatformReportAuditEvent.target_id == trial_company_id,
                )
            )
        )
        assert len(audits) == 2
        assert any("+30d:" in (row.reason or "") for row in audits)
        assert any("+60d:" in (row.reason or "") for row in audits)


def test_extending_expired_trial_unlocks_workspace_from_now(client, monkeypatch):
    data = provision_report_console(client, monkeypatch)
    _manager(data)

    trial_auth = _create_trial_company(
        client,
        slug="expired-trial-firm",
        email="owner@expiredtrial.example",
        name="Expired Trial Associates",
    )
    company_id = trial_auth["company"]["id"]
    token = trial_auth["access_token"]

    # Force trial expiry 10 days in the past.
    past = datetime.now(UTC) - timedelta(days=10)
    with get_session_factory()() as session:
        sub = session.scalar(
            select(BillingSubscription).where(BillingSubscription.company_id == company_id)
        )
        assert sub is not None
        sub.trial_end = past
        sub.current_period_end = past
        session.commit()

    # Workspace write is blocked with 402 while trial is expired.
    matter_payload = {
        "title": "Post-Extension Filing",
        "matter_code": "EXT-2026-01",
        "practice_area": "litigation",
        "forum_level": "high_court",
        "court_name": "Delhi High Court",
        "client_name": "Demo Client",
        "opposing_party": "Demo Respondent",
    }
    blocked = client.post("/api/matters/", headers=auth_headers(token), json=matter_payload)
    assert blocked.status_code == 402
    assert blocked.json()["detail"] == TRIAL_ENDED_DETAIL

    # Console manager extends expired trial by 90 days (3 months).
    before_extend = datetime.now(UTC)
    extended = client.post(
        f"{CONSOLE_BASE}/trials/{company_id}/extend",
        headers=_csrf(client),
        json={"extension_days": 90, "reason": "Re-engaged 3-month pilot"},
    )
    assert extended.status_code == 200, extended.text
    body = extended.json()
    assert body["trial_expired"] is False
    assert body["subscription_status"] == BillingSubscriptionStatus.TRIALING.value
    new_end = datetime.fromisoformat(body["trial_end"])
    # Anchors from `now` (not 10 days ago) so the workspace gets the full 90 days.
    assert new_end >= before_extend + timedelta(days=89, hours=23)

    # Workspace write now succeeds immediately.
    unblocked = client.post("/api/matters/", headers=auth_headers(token), json=matter_payload)
    assert unblocked.status_code == 200, unblocked.text


def test_founder_platform_admin_can_list_and_extend_trials_while_tenant_owner_cannot(
    client, monkeypatch
):
    from caseops_api.core.settings import get_settings

    monkeypatch.setenv("CASEOPS_PLATFORM_SUPER_ADMIN_EMAIL", "owner@asterlegal.in")
    get_settings.cache_clear()
    founder_auth = bootstrap_company(client)
    trial_auth = _create_trial_company(
        client,
        slug="founder-extended-trial",
        email="partner@newfirm.example",
        name="New Firm Chambers",
    )
    trial_company_id = trial_auth["company"]["id"]

    # Regular tenant owner cannot access founder trial endpoints.
    denied_list = client.get(
        "/api/platform-admin/trials",
        headers=auth_headers(trial_auth["access_token"]),
    )
    assert denied_list.status_code == 403
    denied_extend = client.post(
        f"/api/platform-admin/companies/{trial_company_id}/trial/extend",
        headers=auth_headers(trial_auth["access_token"]),
        json={"extension_days": 30, "reason": "Self extension attempt"},
    )
    assert denied_extend.status_code == 403

    # Founder super-admin lists and extends the trial.
    listed = client.get(
        "/api/platform-admin/trials",
        headers=auth_headers(founder_auth["access_token"]),
    )
    assert listed.status_code == 200, listed.text
    assert [row["company_id"] for row in listed.json()["items"]] == [trial_company_id]

    extended = client.post(
        f"/api/platform-admin/companies/{trial_company_id}/trial/extend",
        headers=auth_headers(founder_auth["access_token"]),
        json={"extension_days": 45, "reason": "Founder-approved pilot extension"},
    )
    assert extended.status_code == 200, extended.text
    assert extended.json()["extension_days_used"] == 45
    assert extended.json()["extension_days_remaining"] == 45

    with get_session_factory()() as session:
        audit = session.scalar(
            select(PlatformAdminAuditEvent).where(
                PlatformAdminAuditEvent.action == "platform.trial.extended",
                PlatformAdminAuditEvent.company_id == trial_company_id,
            )
        )
        assert audit is not None
        assert audit.metadata_json["extension_days"] == 45


def test_unverified_console_session_cannot_extend_trial(client, monkeypatch):
    data = provision_report_console(client, monkeypatch)
    trial_auth = _create_trial_company(
        client,
        slug="mfa-gated-trial",
        email="owner@mfagated.example",
        name="MFA Gated Chambers",
    )
    client.cookies.clear()
    _accept(client, _link(data["messages"]))
    # Session is still in mfa_enrollment_required state (not authenticated).
    denied = client.post(
        f"{CONSOLE_BASE}/trials/{trial_auth['company']['id']}/extend",
        headers={CONSOLE_CSRF_HEADER: client.cookies.get("caseops_console_csrf", "")},
        json={"extension_days": 30, "reason": "Before MFA"},
    )
    assert denied.status_code == 403
    assert denied.json()["code"] == "console_mfa_required"
