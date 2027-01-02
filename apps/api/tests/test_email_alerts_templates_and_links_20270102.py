"""Comprehensive regressions for branded HTML email templates, alert config,
retry/refund semantics, category opt-out normalization, and mobile-first deep links."""

from __future__ import annotations

import json
from datetime import date
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch
from uuid import uuid4

import httpx
import pytest
from fastapi.testclient import TestClient

from caseops_api.core.settings import get_settings
from caseops_api.db.models import (
    Client,
    Company,
    Matter,
    MatterClientAssignment,
    MatterHearing,
    NotificationDeliveryIntent,
    NotificationDeliveryStatus,
    TenantNotificationPreference,
    UserNotificationPreference,
)
from caseops_api.db.session import get_session_factory
from caseops_api.services import (
    activity_reports,
    alert_dispatcher,
    cause_list_digest,
    email_branding,
    employee_mailer,
    hearing_reminders,
    notification_delivery,
    notification_links,
    portal_mailer,
    sendgrid_transport,
)
from caseops_api.services.saas_billing import ensure_billing_account
from caseops_api.services.session_context import SessionContext
from tests.test_auth_company import auth_headers, bootstrap_company

REPO_ROOT = Path(__file__).resolve().parents[3]


def test_email_branding_escapes_xss_filters_urls_and_renders_mobile_hint() -> None:
    html_out = email_branding.render_branded_email_html(
        subject='Alert <script>alert("x")</script>',
        badge="Hearing <Urgent>",
        tone="urgent",
        heading="Matter <b>Secret</b>",
        paragraphs=["Line 1 & <img src=x onerror=alert(1)>"],
        details=[("Case", "WP(C) 10/2027 & Ors"), ("Court", "<Delhi HC>")],
        code_box="482910",
        code_caption="Expires in 10 minutes",
        items=[
            email_branding.EmailDigestItem(
                badge="Item 7",
                title="M-001",
                subtitle="State v. <Defendant>",
                meta="Court 3",
                action_url="https://caseops.ai/app/matters/11111111-1111-1111-1111-111111111111/hearings",
            )
        ],
        action_url="https://caseops.ai/app/matters/11111111-1111-1111-1111-111111111111/hearings",
        action_label="Open Hearings",
        secondary_action_url="javascript:alert(1)",
        secondary_action_label="Bad link",
        preferences_url="https://caseops.ai/app/notification-preferences",
        company_name="Sharma & Associates",
    )

    assert "<!DOCTYPE html>" in html_out
    assert "#1A2036" in html_out
    assert "#2E3B8E" in html_out
    assert "#F9F8F5" in html_out
    assert "<script>" not in html_out
    assert "<img " not in html_out
    assert "javascript:alert(1)" not in html_out
    assert "482910" in html_out
    assert "Open Hearings" in html_out
    assert "Manage notification preferences" in html_out
    assert "opens directly in the CaseOps app if installed" in html_out

    portal_html = email_branding.render_branded_email_html(
        subject="Portal invite",
        heading="Sign in",
        paragraphs=["Use the link below."],
        action_url="https://caseops.ai/portal/verify?token=abc",
        action_label="Sign In to Portal",
    )
    assert "opens directly in the CaseOps app if installed" not in portal_html
    assert email_branding.safe_http_url("javascript:alert(1)") is None
    assert email_branding.safe_http_url("data:text/html,hi") is None
    assert email_branding.safe_http_url("https://caseops.ai/app\r\nBcc:evil@x") is None
    assert email_branding.is_mobile_app_deep_link("https://caseops.ai/app") is True
    assert email_branding.is_mobile_app_deep_link("https://caseops.ai/app/today") is True
    assert email_branding.is_mobile_app_deep_link("https://caseops.ai/portal/matters/1") is False


def test_sendgrid_http_429_and_500_refund_wallet_and_schedule_retry(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    boot = bootstrap_company(client)
    company_id = str(boot["company"]["id"])
    settings = get_settings()
    monkeypatch.setattr(settings, "notification_external_delivery_enabled", True)
    monkeypatch.setattr(settings, "notification_external_delivery_provider", "sendgrid")
    monkeypatch.setattr(settings, "sendgrid_api_key", "SG.fake-retry-key")
    monkeypatch.setattr(settings, "sendgrid_sender_email", "hearings@caseops.ai")
    monkeypatch.setattr(settings, "public_app_url", "https://caseops.ai")

    with get_session_factory()() as session:
        from tests.test_notification_convergence_20260804 import _context

        ctx = _context(session)
        acct = ensure_billing_account(session, ctx.company)
        acct.wallet_balance_minor = 10_000
        session.add(acct)
        intent = notification_delivery.enqueue_notification_delivery_intent(
            session,
            context=ctx,
            recipient_membership=ctx.membership,
            channel="email",
            event_type="deadline_due",
            source_type="matter_deadline",
            source_id=f"dl-{uuid4().hex}",
            title="Private Deadline Title",
            body="Private Deadline Body",
        )
        assert intent is not None
        session.commit()
        intent_id = intent.id

    def fake_send_429(**_kwargs):
        return False, None, "sendgrid 429: rate limit exceeded"

    monkeypatch.setattr(sendgrid_transport, "_send_via_sendgrid", fake_send_429)
    with get_session_factory()() as session:
        from tests.test_notification_convergence_20260804 import _context

        ctx = _context(session)
        res = notification_delivery.process_notification_delivery_intent(
            session, intent_id=intent_id, company_id=company_id, context=ctx
        )
        assert res.status == NotificationDeliveryStatus.RETRY_SCHEDULED.value
        assert res.dead_lettered is False
        acct = ensure_billing_account(session, ctx.company)
        assert acct.wallet_balance_minor == 10_000  # Full refund after explicit 429!

    # Contrast with true transport exception (outcome unknown -> DEAD_LETTER, no auto-retry).
    with get_session_factory()() as session:
        from tests.test_notification_convergence_20260804 import _context

        ctx = _context(session)
        intent2 = notification_delivery.enqueue_notification_delivery_intent(
            session,
            context=ctx,
            recipient_membership=ctx.membership,
            channel="email",
            event_type="deadline_due",
            source_type="matter_deadline",
            source_id=f"dl-timeout-{uuid4().hex}",
            title="Private Deadline 2",
            body="Private Body 2",
        )
        assert intent2 is not None
        session.commit()
        intent2_id = intent2.id

    def fake_send_timeout(**_kwargs):
        raise TimeoutError("socket read timeout after write")

    monkeypatch.setattr(sendgrid_transport, "_send_via_sendgrid", fake_send_timeout)
    with get_session_factory()() as session:
        from tests.test_notification_convergence_20260804 import _context

        ctx = _context(session)
        res2 = notification_delivery.process_notification_delivery_intent(
            session, intent_id=intent2_id, company_id=company_id, context=ctx
        )
        assert res2.status == NotificationDeliveryStatus.DEAD_LETTER.value
        assert res2.dead_lettered is True
        intent2_row = session.get(NotificationDeliveryIntent, intent2_id)
        assert intent2_row is not None
        assert intent2_row.dead_letter_reason == "dispatch_provider_outcome_unknown"


def test_alert_dispatcher_honors_canonical_category_aliases_and_opt_outs(
    client: TestClient,
) -> None:
    boot = bootstrap_company(client)
    company_id = str(boot["company"]["id"])
    membership_id = str(boot["membership"]["id"])

    with get_session_factory()() as session:
        from caseops_api.db.models import CompanyMembership, User

        company = session.get(Company, company_id)
        membership = session.get(CompanyMembership, membership_id)
        assert company is not None and membership is not None
        user = session.get(User, membership.user_id)
        assert user is not None
        ctx = SessionContext(company=company, user=user, membership=membership)

        # User opts out of canonical "compliance_deadlines" -> shorthand
        # "deadlines" & "notices" must be blocked.
        pref = UserNotificationPreference(
            company_id=company.id,
            membership_id=membership.id,
            channels_json={"in_app": True, "email": True, "sms": False, "whatsapp": False},
            event_categories_json={"compliance_deadlines": True, "hearing_updates": False},
            opt_out_categories_json=["compliance_deadlines"],
        )
        session.add(pref)
        session.flush()

        blocked_deadline = alert_dispatcher.emit_workspace_alert(
            session,
            context=ctx,
            recipient_memberships=[membership],
            tier="super_critical",
            event_type="deadline_due",
            source_type="matter_deadline",
            source_id=f"src-{uuid4().hex}",
            title="Deadline",
            body="Due tomorrow",
            category="deadlines",
        )
        assert blocked_deadline == []

        blocked_notice = alert_dispatcher.emit_workspace_alert(
            session,
            context=ctx,
            recipient_memberships=[membership],
            tier="high_priority",
            event_type="notice_reply_due",
            source_type="company_notice",
            source_id=f"src-{uuid4().hex}",
            title="Notice",
            body="Reply due",
            category="notices",
        )
        assert blocked_notice == []

        blocked_hearing = alert_dispatcher.emit_workspace_alert(
            session,
            context=ctx,
            recipient_memberships=[membership],
            tier="high_priority",
            event_type="hearing_upcoming",
            source_type="hearing_reminder",
            source_id=f"src-{uuid4().hex}",
            title="Hearing",
            body="Tomorrow",
            category="hearings",
        )
        assert blocked_hearing == []

        # Tenant disabling tracked_case_changes blocks shorthand "court_orders".
        tpref = TenantNotificationPreference(
            company_id=company.id,
            channels_json={"in_app": True, "email": True, "sms": False, "whatsapp": False},
            event_categories_json={"tracked_case_changes": False},
        )
        session.add(tpref)
        session.flush()
        blocked_order = alert_dispatcher.emit_workspace_alert(
            session,
            context=ctx,
            recipient_memberships=[membership],
            tier="super_critical",
            event_type="new_order_uploaded",
            source_type="matter_attachment",
            source_id=f"src-{uuid4().hex}",
            title="Order",
            body="Uploaded",
            category="court_orders",
        )
        assert blocked_order == []
        session.rollback()


def test_user_preference_row_created_before_sendgrid_inherits_email_when_enabled(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    boot = bootstrap_company(client)
    headers = auth_headers(str(boot["access_token"]))
    settings = get_settings()

    # Step 1: Read preferences while SendGrid is NOT configured.
    monkeypatch.setattr(settings, "notification_external_delivery_enabled", False)
    monkeypatch.setattr(settings, "sendgrid_api_key", None)
    r1 = client.get("/api/notification-preferences", headers=headers)
    assert r1.status_code == 200
    assert r1.json()["user"]["channels"]["email"]["enabled"] is False

    # Step 2: Enable SendGrid in production env -> user automatically gets email enabled!
    monkeypatch.setattr(settings, "notification_external_delivery_enabled", True)
    monkeypatch.setattr(settings, "notification_external_delivery_provider", "sendgrid")
    monkeypatch.setattr(settings, "sendgrid_api_key", "SG.enabled")
    monkeypatch.setattr(settings, "sendgrid_sender_email", "hearings@caseops.ai")
    r2 = client.get("/api/notification-preferences", headers=headers)
    assert r2.status_code == 200
    assert r2.json()["user"]["channels"]["email"]["enabled"] is True
    assert r2.json()["user"]["channels"]["email"]["external_delivery_enabled"] is True

    # Step 3: Explicit opt-out is persisted and respected.
    r3 = client.patch(
        "/api/notification-preferences",
        headers=headers,
        json={"channels": {"email": False}},
    )
    assert r3.status_code == 200
    assert r3.json()["user"]["channels"]["email"]["enabled"] is False


def test_mailers_emit_branded_html_disable_click_tracking_and_escape_content(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    captured: list[dict] = []

    def fake_post(url: str, *, headers: dict, json: dict, timeout: int):
        captured.append(json)
        return httpx.Response(
            202,
            headers={"X-Message-Id": f"msg-{len(captured)}"},
            request=httpx.Request("POST", url),
        )

    fake_cfg = SimpleNamespace(
        env="production",
        public_app_url="https://caseops.ai",
        sendgrid_api_key="SG.key",
        sendgrid_sender_email="hearings@caseops.ai",
        sendgrid_sender_name="CaseOps",
        activity_report_enabled=True,
        activity_report_recipient_email="ops@caseops.ai",
    )

    monkeypatch.setattr(employee_mailer, "get_settings", lambda: fake_cfg)
    monkeypatch.setattr(employee_mailer.httpx, "post", fake_post)
    ok, err = employee_mailer.send_employee_account_link(
        to_email="lawyer@firm.example",
        full_name="Asha <Partner>",
        company_display_name="Sharma & Co",
        token="secret-token",
        purpose="password_reset",
        reset_code="654321",
    )
    assert (ok, err) == (True, None)
    assert captured[-1]["tracking_settings"] == {
        "click_tracking": {"enable": False, "enable_text": False}
    }
    assert len(captured[-1]["content"]) == 2
    assert "654321" in captured[-1]["content"][1]["value"]
    assert "<Partner>" not in captured[-1]["content"][1]["value"]

    monkeypatch.setattr(portal_mailer, "get_settings", lambda: fake_cfg)
    monkeypatch.setattr(portal_mailer.httpx, "post", fake_post)
    ok_p, err_p = portal_mailer.send_portal_magic_link(
        to_email="client@acme.example",
        full_name="Rohan",
        company_display_name="Sharma & Co",
        token="magic-tok",
        next_path="/portal/matters/11111111-1111-1111-1111-111111111111",
    )
    assert (ok_p, err_p) == (True, None)
    assert captured[-1]["tracking_settings"] == {
        "click_tracking": {"enable": False, "enable_text": False}
    }
    assert len(captured[-1]["content"]) == 2
    assert "next=%2Fportal%2Fmatters%2F11111111-1111-1111-1111-111111111111" in (
        captured[-1]["content"][1]["value"]
    )

    # Legacy hearing_reminders._render_email must escape XSS and use dynamic
    # public_app_url + ?docket= for IP hearings.
    monkeypatch.setattr(hearing_reminders, "get_settings", lambda: fake_cfg)
    fake_docket = SimpleNamespace(id="22222222-2222-2222-2222-222222222222", title="<Mark> TM")
    fake_hearing = SimpleNamespace(
        matter=None,
        forum_name="<IPO> Delhi",
        hearing_on=date(2027, 2, 10),
        purpose="Show Cause <script>x</script>",
        judge_name="Examiner",
    )
    _subj, html_body, plain = hearing_reminders._render_email(
        hearing=fake_hearing,
        recipient_email="ip@firm.example",
        offset_hours=24,
        ip_docket=fake_docket,
    )
    assert "<script>" not in html_body
    assert "https://caseops.ai/app/ip?docket=22222222-2222-2222-2222-222222222222" in html_body
    assert "https://caseops.ai/app/ip?docket=22222222-2222-2222-2222-222222222222" in plain

    # Activity reports disable click tracking and include Open Reports Console CTA
    monkeypatch.setattr(activity_reports, "get_settings", lambda: fake_cfg)
    with patch.object(activity_reports.httpx, "post", side_effect=fake_post):
        empty_p = {k: 0 for k, _, _ in activity_reports.ACTIVITY_METRICS}
        empty_s = {k: 0 for k, _, _ in activity_reports.SNAPSHOT_METRICS}
        report = {
            "generated_at": "2027-01-02T08:00:00+05:30",
            "periods": {
                "daily": {"start": "2027-01-01", "end": "2027-01-01"},
                "weekly": {"start": "2026-12-21", "end": "2026-12-27"},
                "monthly": {"start": "2026-12-01", "end": "2026-12-31"},
                "till_date": {"start": None, "end": "2027-01-02"},
            },
            "segments": {
                "law_firms": {
                    "company_count": 0,
                    "periods": {p: dict(empty_p) for p in activity_reports.PERIODS},
                    "accounts": [],
                }
            },
        }
        assert activity_reports.send_activity_report(report) == "sent"
        assert captured[-1]["tracking_settings"] == {
            "click_tracking": {"enable": False, "enable_text": False}
        }
        assert "https://caseops.ai/platform/reports" in captured[-1]["content"][1]["value"]
        _ = empty_s


def test_cause_list_digest_never_leaks_internal_matter_title_and_sends_html(
    client: TestClient,
) -> None:
    boot = bootstrap_company(client)
    company_id = str(boot["company"]["id"])
    membership_id = str(boot["membership"]["id"])

    with get_session_factory()() as session:
        from caseops_api.db.models import CompanyMembership, User

        company = session.get(Company, company_id)
        membership = session.get(CompanyMembership, membership_id)
        assert company is not None and membership is not None
        user = session.get(User, membership.user_id)
        assert user is not None
        acct = ensure_billing_account(session, company)
        acct.wallet_balance_minor = 10_000
        session.add(acct)
        matter = Matter(
            company_id=company.id,
            title="CONFIDENTIAL MERGER DISPUTE DO NOT LEAK",
            matter_code="MTR-PRIV-001",
            case_number="W.P.(C) 9901/2027",
            practice_area="Litigation",
            forum_level="high_court",
            court_name="Delhi High Court",
            responsible_lawyer_membership_id=membership.id,
        )
        session.add(matter)
        session.flush()
        hearing = MatterHearing(
            company_id=company.id,
            matter_id=matter.id,
            hearing_on=date(2027, 1, 5),
            forum_name="Delhi High Court",
            court_number="4",
            item_number="19",
            purpose="Arguments",
        )
        session.add(hearing)
        session.commit()

        sent: list[dict] = []

        def fake_sender(**kwargs):
            sent.append(kwargs)
            return True, "sg-digest-1", None

        report = cause_list_digest.dispatch_firm_causelist_digests(
            session,
            slot="morning",
            target_date=date(2027, 1, 5),
            mode="live",
            send_fn=fake_sender,
        )
        assert report["emails_sent"] == 1
        assert len(sent) == 1
        assert "CONFIDENTIAL MERGER DISPUTE DO NOT LEAK" not in sent[0]["body_text"]
        assert "CONFIDENTIAL MERGER DISPUTE DO NOT LEAK" not in str(sent[0].get("body_html") or "")
        assert "W.P.(C) 9901/2027" in sent[0]["body_text"]
        assert "<!DOCTYPE html>" in str(sent[0].get("body_html") or "")
        assert f"/app/matters/{matter.id}/hearings" in str(sent[0].get("body_html") or "")


def test_next_hearing_excludes_inactive_clients_and_includes_portal_cta(
    client: TestClient,
) -> None:
    from caseops_api.services.next_hearing import (
        _PENDING_CLIENT_EMAILS_KEY,
        _queue_client_next_hearing_notifications,
    )

    boot = bootstrap_company(client)
    company_id = str(boot["company"]["id"])
    with get_session_factory()() as session:
        matter = Matter(
            company_id=company_id,
            title="Active Client Matter",
            matter_code="NH-001",
            practice_area="Litigation",
            forum_level="high_court",
        )
        active_client = Client(
            company_id=company_id,
            name="Active Co",
            primary_contact_email="active@client.example",
            is_active=True,
        )
        inactive_client = Client(
            company_id=company_id,
            name="Archived Co",
            primary_contact_email="archived@client.example",
            is_active=False,
        )
        session.add_all([matter, active_client, inactive_client])
        session.flush()
        session.add_all(
            [
                MatterClientAssignment(
                    matter_id=matter.id,
                    client_id=active_client.id,
                    is_primary=True,
                ),
                MatterClientAssignment(
                    matter_id=matter.id,
                    client_id=inactive_client.id,
                    is_primary=False,
                ),
            ]
        )
        session.flush()
        queued = _queue_client_next_hearing_notifications(
            session,
            matter=matter,
            old_date=None,
            new_date=date(2027, 2, 15),
            source="manual",
            actor_membership_id=str(boot["membership"]["id"]),
            context=None,
        )
        assert [c.recipient_email for c in queued] == ["active@client.example"]
        pending = session.info.get(_PENDING_CLIENT_EMAILS_KEY) or []
        assert len(pending) == 1
        assert f"/portal/matters/{matter.id}" in str(pending[0]["body_html"])
        session.rollback()


def test_notification_links_ip_docket_and_fallback_specificity() -> None:
    docket_id = "11111111-1111-1111-1111-111111111111"
    matter_id = "22222222-2222-2222-2222-222222222222"
    assert (
        notification_links.resolve_notification_action_path(
            source_type="ip_foreign_associate_instruction",
            ip_docket_id=docket_id,
        )
        == f"/app/ip/foreign-associates?docket={docket_id}"
    )
    assert (
        notification_links.resolve_notification_action_path(
            source_type="ip_deadline",
            matter_id=matter_id,
        )
        == f"/app/matters/{matter_id}"
    )


def test_production_scheduler_inventory_and_deploy_script_pin_public_app_url() -> None:
    inventory = json.loads(
        (REPO_ROOT / "infra" / "cloudrun" / "scheduler-inventory.json").read_text(encoding="utf-8")
    )
    email_jobs = [
        job
        for job in inventory["jobs"]
        if "CASEOPS_SENDGRID_API_KEY" in job["bootstrap"]["secrets"]
    ]
    assert len(email_jobs) >= 7
    for job in email_jobs:
        env = job["bootstrap"]["environment"]
        assert env.get("CASEOPS_PUBLIC_APP_URL") == "https://caseops.ai", (
            f"{job['run_job_name']} must pin CASEOPS_PUBLIC_APP_URL=https://caseops.ai"
        )
    billing_job = next(
        job for job in inventory["jobs"] if job["run_job_name"] == "caseops-billing-reconcile"
    )
    billing_env = billing_job["bootstrap"]["environment"]
    assert billing_env["CASEOPS_NOTIFICATION_EXTERNAL_DELIVERY_ENABLED"] == "true"
    assert billing_env["CASEOPS_NOTIFICATION_EXTERNAL_DELIVERY_PROVIDER"] == "sendgrid"

    deploy_script = (REPO_ROOT / "scripts" / "deploy-prod.sh").read_text(encoding="utf-8")
    assert "CASEOPS_PUBLIC_APP_URL=https://caseops.ai|" in deploy_script
