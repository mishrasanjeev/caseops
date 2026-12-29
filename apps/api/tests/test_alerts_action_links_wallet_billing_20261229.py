"""End-to-end tests for action-linked alerts, cost-aware tiering, and prepaid wallet billing."""

from __future__ import annotations

from datetime import UTC, date, datetime, timedelta

import httpx
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from caseops_api.core.settings import get_settings
from caseops_api.db.models import (
    BillingAccount,
    BillingCheckoutSession,
    BillingPaymentOrder,
    BillingWalletLedger,
    Company,
    CompanyMembership,
    CompanyNotice,
    EthicalWall,
    InAppNotification,
    Matter,
    MatterDeadline,
    NotificationDeliveryChannel,
    NotificationDeliveryIntent,
    NotificationPhoneContact,
    ProviderCostProfile,
    TenantNotificationPreference,
)
from caseops_api.db.session import get_session_factory
from caseops_api.schemas.phone_channels import PhoneTemplateMessage
from caseops_api.services.alert_dispatcher import (
    emit_workspace_alert,
    sweep_critical_deadlines_and_notices,
)
from caseops_api.services.notification_delivery import (
    enqueue_notification_delivery_intent,
    process_notification_delivery_intent,
)
from caseops_api.services.notification_links import (
    build_public_action_url,
    resolve_notification_action_path,
    sanitize_action_path,
    whatsapp_button_url_suffix,
)
from caseops_api.services.phone_providers import use_phone_transport, whatsapp_request
from caseops_api.services.saas_billing import (
    PineLabsPaymentStatusResult,
    apply_billing_payment_result,
    ensure_billing_account,
)
from caseops_api.services.saas_wallet_and_invoicing import (
    resolve_alert_channel_rate_minor,
)
from caseops_api.services.session_context import SessionContext


def _bootstrap_firm(
    client: TestClient,
    *,
    slug: str,
    email: str,
    full_name: str = "Asha Partner",
) -> tuple[str, str, str]:
    resp = client.post(
        "/api/bootstrap/company",
        json={
            "company_name": f"Firm {slug}",
            "company_slug": slug,
            "company_type": "law_firm",
            "owner_full_name": full_name,
            "owner_email": email,
            "owner_password": "FoundersPass123!",
        },
    )
    assert resp.status_code == 200, resp.text
    data = resp.json()
    return data["access_token"], data["company"]["id"], data["membership"]["id"]


def _add_member(
    client: TestClient,
    *,
    admin_token: str,
    slug: str,
    email: str,
    full_name: str,
    role: str = "member",
) -> tuple[str, str]:
    created = client.post(
        "/api/companies/current/users",
        headers={"Authorization": f"Bearer {admin_token}"},
        json={
            "email": email,
            "full_name": full_name,
            "role": role,
            "password": "MemberPass123!",
        },
    )
    assert created.status_code in (200, 201), created.text
    body = created.json()
    member_id = body.get("membership_id") or body["id"]
    login = client.post(
        "/api/auth/login",
        json={
            "company_slug": slug,
            "email": email,
            "password": "MemberPass123!",
        },
    )
    assert login.status_code == 200, login.text
    return login.json()["access_token"], member_id


def _fund_wallet(company_id: str, amount_minor: int) -> None:
    with get_session_factory()() as session:
        company = session.get(Company, company_id)
        assert company is not None
        account = ensure_billing_account(session, company)
        account.wallet_balance_minor = int(account.wallet_balance_minor or 0) + amount_minor
        session.add(account)
        session.add(
            BillingWalletLedger(
                company_id=company_id,
                billing_account_id=account.id,
                direction="credit",
                entry_type="wallet_topup",
                amount_minor=amount_minor,
                balance_after_minor=account.wallet_balance_minor,
                currency="INR",
                narration="Test prepaid wallet load",
                category="wallet_topup",
                quantity=1,
                unit="unit",
                reference_code=f"test-load-{amount_minor}",
            )
        )
        session.commit()


def _enable_all_tenant_channels(company_id: str) -> None:
    with get_session_factory()() as session:
        pref = session.scalar(
            select(TenantNotificationPreference).where(
                TenantNotificationPreference.company_id == company_id
            )
        )
        channels = {"in_app": True, "email": True, "whatsapp": True, "sms": True}
        if pref is None:
            session.add(
                TenantNotificationPreference(company_id=company_id, channels_json=channels)
            )
        else:
            pref.channels_json = channels
            session.add(pref)
        session.commit()


def _verify_whatsapp_contact(
    company_id: str, membership_id: str, phone: str = "+919812345678"
) -> None:
    with get_session_factory()() as session:
        now = datetime.now(UTC)
        session.add(
            NotificationPhoneContact(
                company_id=company_id,
                membership_id=membership_id,
                phone_number=phone,
                is_primary=True,
                verified_at=now,
                whatsapp_consent_at=now,
                sms_consent_at=now,
                consent_text_version="2026-11-22",
            )
        )
        session.commit()


def test_action_link_resolver_and_sanitizer() -> None:
    matter_id = "20000000-0000-4000-8000-000000000002"
    docket_id = "30000000-0000-4000-8000-000000000003"
    draft_id = "40000000-0000-4000-8000-000000000004"

    assert (
        resolve_notification_action_path(
            source_type="matter_hearing",
            event_type="hearing_rescheduled",
            matter_id=matter_id,
        )
        == f"/app/matters/{matter_id}/hearings"
    )
    assert (
        resolve_notification_action_path(
            source_type="matter_deadline",
            event_type="deadline_due",
            matter_id=matter_id,
        )
        == f"/app/matters/{matter_id}/tasks"
    )
    assert (
        resolve_notification_action_path(
            source_type="matter_draft",
            event_type="draft_submitted_for_review",
            matter_id=matter_id,
            source_id=f"{draft_id}:v1:submit",
        )
        == f"/app/matters/{matter_id}/drafts/{draft_id}"
    )
    assert (
        resolve_notification_action_path(
            source_type="official_cause_list",
            event_type="cause_list_supplementary",
            matter_id=matter_id,
            source_id=f"{matter_id}:2026-12-29:abcdef",
        )
        == "/app/cause-list?date=2026-12-29"
    )
    assert (
        resolve_notification_action_path(
            source_type="billing_wallet",
            event_type="wallet_insufficient_balance",
        )
        == "/app/admin/billing"
    )
    assert (
        resolve_notification_action_path(
            source_type="ip_renewal",
            event_type="ip_renewal_due",
            ip_docket_id=docket_id,
        )
        == f"/app/ip?docket={docket_id}"
    )
    assert (
        resolve_notification_action_path(
            source_type="document_processing",
            event_type="document_processing_failed",
            matter_id=matter_id,
        )
        == f"/app/matters/{matter_id}/documents"
    )

    for bad in (
        "https://evil.example/app/matters",
        "//evil.example/app/matters",
        "javascript:alert(1)",
        "/app/matters/../admin",
        "/other/path",
        "/app/matters\nfoo",
    ):
        assert sanitize_action_path(bad) is None

    assert whatsapp_button_url_suffix(f"/app/matters/{matter_id}/hearings") == (
        f"app/matters/{matter_id}/hearings"
    )
    assert whatsapp_button_url_suffix("https://evil.example/app") is None
    assert build_public_action_url("/app/admin/billing").endswith("/app/admin/billing")


def test_whatsapp_request_attaches_url_button_only_when_enabled(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("CASEOPS_WHATSAPP_ENABLED", "true")
    monkeypatch.setenv("CASEOPS_WHATSAPP_ACCESS_TOKEN", "fake-meta-token")
    monkeypatch.setenv("CASEOPS_WHATSAPP_PHONE_NUMBER_ID", "123456789012345")
    monkeypatch.setenv("CASEOPS_WHATSAPP_ALERT_TEMPLATE_NAME", "workspace_alert_v1")
    monkeypatch.setenv("CASEOPS_WHATSAPP_ALERT_TEMPLATE_URL_BUTTON", "false")
    get_settings.cache_clear()

    msg = PhoneTemplateMessage(
        channel="whatsapp",
        to="+919812345678",
        template="alert",
        variables=("MAT-101", "Hearing tomorrow"),
        idempotency_key="a" * 64,
        action_path="/app/matters/20000000-0000-4000-8000-000000000002/hearings",
    )
    _, _, body_disabled = whatsapp_request(msg)
    assert len(body_disabled["template"]["components"]) == 1

    monkeypatch.setenv("CASEOPS_WHATSAPP_ALERT_TEMPLATE_URL_BUTTON", "true")
    get_settings.cache_clear()
    _, _, body_enabled = whatsapp_request(msg)
    components = body_enabled["template"]["components"]
    assert len(components) == 2
    assert components[1] == {
        "type": "button",
        "sub_type": "url",
        "index": "0",
        "parameters": [
            {
                "type": "text",
                "text": "app/matters/20000000-0000-4000-8000-000000000002/hearings",
            }
        ],
    }
    get_settings.cache_clear()


def test_wallet_channel_rates_and_alert_debit_refund_and_zero_balance_guard(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("CASEOPS_PHONE_NOTIFICATION_TRANSPORT", "live")
    monkeypatch.setenv("CASEOPS_PHONE_NOTIFICATIONS_KILL_SWITCH", "false")
    monkeypatch.setenv("CASEOPS_WHATSAPP_ENABLED", "true")
    monkeypatch.setenv("CASEOPS_WHATSAPP_ACCESS_TOKEN", "fake-meta-token")
    monkeypatch.setenv("CASEOPS_WHATSAPP_PHONE_NUMBER_ID", "123456789012345")
    monkeypatch.setenv("CASEOPS_WHATSAPP_HEARING_TEMPLATE_NAME", "hearing_reminder_v1")
    monkeypatch.setenv("CASEOPS_WHATSAPP_ALERT_TEMPLATE_NAME", "workspace_alert_v1")
    monkeypatch.setenv("CASEOPS_WHATSAPP_OTP_TEMPLATE_NAME", "verification_code_v1")
    monkeypatch.setenv("CASEOPS_WHATSAPP_APP_SECRET", "fake-whatsapp-app-secret")
    monkeypatch.setenv("CASEOPS_WHATSAPP_WEBHOOK_VERIFY_TOKEN", "fake-verify-token")
    monkeypatch.setenv("CASEOPS_NOTIFICATION_EXTERNAL_DELIVERY_ENABLED", "true")
    monkeypatch.setenv("CASEOPS_NOTIFICATION_EXTERNAL_DELIVERY_PROVIDER", "sendgrid")
    monkeypatch.setenv("CASEOPS_SENDGRID_API_KEY", "fake-sendgrid-key")
    monkeypatch.setenv("CASEOPS_SENDGRID_SENDER_EMAIL", "alerts@caseops.ai")
    get_settings.cache_clear()

    admin_token, company_id, admin_member_id = _bootstrap_firm(
        client,
        slug="wallet-alerts-firm",
        email="owner@walletalerts.example.com",
    )
    _enable_all_tenant_channels(company_id)
    _verify_whatsapp_contact(company_id, admin_member_id)

    with get_session_factory()() as session:
        assert (
            resolve_alert_channel_rate_minor(
                session, channel="whatsapp", provider_key="meta-whatsapp"
            )
            == 21
        )
        assert (
            resolve_alert_channel_rate_minor(session, channel="sms", provider_key="msg91") == 30
        )
        assert (
            resolve_alert_channel_rate_minor(session, channel="email", provider_key="sendgrid")
            == 6
        )

        session.add(
            ProviderCostProfile(
                category="sms",
                provider="msg91",
                currency="INR",
                unit_amount_minor=25,
                unit_label="message",
                effective_from=datetime.now(UTC) - timedelta(days=1),
                status="active",
                source="Provider rate card (test fixture)",
                cost_basis="actual",
                confidence_level="high",
                evidence_ref="test-fixture-rate-card",
            )
        )
        session.add(
            ProviderCostProfile(
                category="whatsapp",
                provider="meta-whatsapp",
                currency="INR",
                unit_amount_minor=14,
                unit_label="message",
                effective_from=datetime.now(UTC) - timedelta(days=1),
                status="active",
                source="Provider rate card (test fixture)",
                cost_basis="actual",
                confidence_level="high",
                evidence_ref="test-fixture-wa-rate-card",
            )
        )
        session.commit()
        assert (
            resolve_alert_channel_rate_minor(session, channel="sms", provider_key="msg91") == 38
        )
        assert (
            resolve_alert_channel_rate_minor(
                session, channel="whatsapp", provider_key="meta-whatsapp"
            )
            == 21
        )

    sent_emails: list[dict[str, str]] = []

    def _fake_sendgrid(*, to_email: str, recipient_name: str, subject: str, body_text: str, **kw):
        sent_emails.append({"to": to_email, "subject": subject, "body": body_text})
        return True, f"sg-msg-{len(sent_emails)}", None

    monkeypatch.setattr(
        "caseops_api.services.sendgrid_transport._send_via_sendgrid",
        _fake_sendgrid,
    )

    with get_session_factory()() as session:
        company = session.get(Company, company_id)
        membership = session.get(CompanyMembership, admin_member_id)
        assert company is not None and membership is not None
        ctx = SessionContext(company=company, membership=membership, user=membership.user)
        wa_intent = enqueue_notification_delivery_intent(
            session,
            context=ctx,
            recipient_membership=membership,
            channel=NotificationDeliveryChannel.WHATSAPP.value,
            event_type="stay_status_changed",
            source_type="matter_stay",
            source_id="stay-zero-bal-1",
            title="Stay vacated: MTR-001",
            body="Stay order vacated today.",
            action_path="/app/matters/20000000-0000-4000-8000-000000000002",
            critical=True,
        )
        em_intent = enqueue_notification_delivery_intent(
            session,
            context=ctx,
            recipient_membership=membership,
            channel=NotificationDeliveryChannel.EMAIL.value,
            event_type="conflict_review_required",
            source_type="client_conflict_check",
            source_id="conflict-zero-bal-1",
            title="Conflict check pending review",
            body="Potential conflict match needs clearance.",
            action_path="/app/matters/20000000-0000-4000-8000-000000000002",
        )
        assert wa_intent is not None and em_intent is not None
        session.commit()
        wa_id, em_id = wa_intent.id, em_intent.id

    def _ok_whatsapp(_req: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={
                "messaging_product": "whatsapp",
                "contacts": [{"input": "+919812345678", "wa_id": "919812345678"}],
                "messages": [{"id": "wamid.ok1"}],
            },
        )

    with use_phone_transport(httpx.MockTransport(_ok_whatsapp)):
        with get_session_factory()() as session:
            wa_res = process_notification_delivery_intent(
                session, intent_id=wa_id, company_id=company_id
            )
            em_res = process_notification_delivery_intent(
                session, intent_id=em_id, company_id=company_id
            )
            session.commit()
            assert not wa_res.delivered
            assert not em_res.delivered

    with get_session_factory()() as session:
        wa_row = session.get(NotificationDeliveryIntent, wa_id)
        em_row = session.get(NotificationDeliveryIntent, em_id)
        assert wa_row is not None and wa_row.dead_letter_reason == "insufficient_wallet_balance"
        assert em_row is not None and em_row.dead_letter_reason == "insufficient_wallet_balance"
        billing_alerts = list(
            session.scalars(
                select(InAppNotification).where(
                    InAppNotification.company_id == company_id,
                    InAppNotification.source_type == "billing_wallet",
                    InAppNotification.event_type == "wallet_insufficient_balance",
                )
            ).all()
        )
        assert len(billing_alerts) == 1
        assert billing_alerts[0].metadata_json["action_path"] == "/app/admin/billing"

        sys_email_intents = list(
            session.scalars(
                select(NotificationDeliveryIntent).where(
                    NotificationDeliveryIntent.company_id == company_id,
                    NotificationDeliveryIntent.source_type == "billing_wallet",
                    NotificationDeliveryIntent.channel == NotificationDeliveryChannel.EMAIL.value,
                )
            ).all()
        )
        assert len(sys_email_intents) == 1
        sys_res = process_notification_delivery_intent(
            session, intent_id=sys_email_intents[0].id, company_id=company_id
        )
        session.commit()
        assert sys_res.status == "sent"
        assert len(sent_emails) == 1
        assert "/app/admin/billing" in sent_emails[0]["body"]

    _fund_wallet(company_id, 1000)

    with get_session_factory()() as session:
        company = session.get(Company, company_id)
        membership = session.get(CompanyMembership, admin_member_id)
        assert company is not None and membership is not None
        ctx = SessionContext(company=company, membership=membership, user=membership.user)
        wa_ok = enqueue_notification_delivery_intent(
            session,
            context=ctx,
            recipient_membership=membership,
            channel=NotificationDeliveryChannel.WHATSAPP.value,
            event_type="hearing_rescheduled",
            source_type="matter_hearing",
            source_id="hr-paid-1",
            title="Hearing rescheduled",
            body="Moved to tomorrow.",
            action_path="/app/matters/20000000-0000-4000-8000-000000000002/hearings",
            critical=True,
        )
        em_ok = enqueue_notification_delivery_intent(
            session,
            context=ctx,
            recipient_membership=membership,
            channel=NotificationDeliveryChannel.EMAIL.value,
            event_type="draft_submitted_for_review",
            source_type="matter_draft",
            source_id="dr-paid-1",
            title="Draft submitted for review",
            body="Ready for approval.",
            action_path=(
                "/app/matters/20000000-0000-4000-8000-000000000002"
                "/drafts/40000000-0000-4000-8000-000000000004"
            ),
        )
        wa_fail = enqueue_notification_delivery_intent(
            session,
            context=ctx,
            recipient_membership=membership,
            channel=NotificationDeliveryChannel.WHATSAPP.value,
            event_type="stay_status_changed",
            source_type="matter_stay",
            source_id="stay-rejected-1",
            title="Stay status changed",
            body="Stay granted.",
            action_path="/app/matters/20000000-0000-4000-8000-000000000002",
            critical=True,
        )
        assert wa_ok is not None and em_ok is not None and wa_fail is not None
        session.commit()
        wa_ok_id, em_ok_id, wa_fail_id = wa_ok.id, em_ok.id, wa_fail.id

    with use_phone_transport(httpx.MockTransport(_ok_whatsapp)):
        with get_session_factory()() as session:
            r1 = process_notification_delivery_intent(
                session, intent_id=wa_ok_id, company_id=company_id
            )
            r2 = process_notification_delivery_intent(
                session, intent_id=em_ok_id, company_id=company_id
            )
            session.commit()
            assert r1.status == "sent" and r2.status == "sent"

    def _reject_whatsapp(_req: httpx.Request) -> httpx.Response:
        return httpx.Response(
            400,
            json={"error": {"code": 131026, "message": "Recipient phone not on WhatsApp"}},
        )

    with use_phone_transport(httpx.MockTransport(_reject_whatsapp)):
        with get_session_factory()() as session:
            r3 = process_notification_delivery_intent(
                session, intent_id=wa_fail_id, company_id=company_id
            )
            session.commit()
            assert r3.status != "sent"

    with get_session_factory()() as session:
        acct = session.scalar(
            select(BillingAccount).where(BillingAccount.company_id == company_id)
        )
        assert acct is not None
        assert acct.wallet_balance_minor == 973
        ledger = list(
            session.scalars(
                select(BillingWalletLedger).where(BillingWalletLedger.company_id == company_id)
            ).all()
        )
        net = sum(e.amount_minor for e in ledger)
        assert net == acct.wallet_balance_minor

    ledger_resp = client.get(
        "/api/billing/wallet/ledger",
        headers={"Authorization": f"Bearer {admin_token}"},
    )
    assert ledger_resp.status_code == 200, ledger_resp.text
    ledger_json = ledger_resp.json()
    assert ledger_json["wallet_balance_minor"] == 973
    wa_entries = [e for e in ledger_json["entries"] if e["category"] == "whatsapp_alert"]
    em_entries = [e for e in ledger_json["entries"] if e["category"] == "email_alert"]
    assert any(e["direction"] == "debit" and e["amount_minor"] == -21 for e in wa_entries)
    assert any(e["direction"] == "credit" and e["amount_minor"] == 21 for e in wa_entries)
    assert any(e["direction"] == "debit" and e["amount_minor"] == -6 for e in em_entries)

    csv_resp = client.get(
        "/api/billing/wallet/ledger/export",
        headers={"Authorization": f"Bearer {admin_token}"},
    )
    assert csv_resp.status_code == 200
    assert "0.21" in csv_resp.text or "21" in csv_resp.text

    assert any(
        "/app/matters/20000000-0000-4000-8000-000000000002"
        "/drafts/40000000-0000-4000-8000-000000000004" in e["body"]
        for e in sent_emails
    )
    get_settings.cache_clear()


def test_cost_aware_tiering_missing_alerts_recipient_inbox_and_ethical_wall(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("CASEOPS_PHONE_NOTIFICATION_TRANSPORT", "live")
    monkeypatch.setenv("CASEOPS_PHONE_NOTIFICATIONS_KILL_SWITCH", "false")
    monkeypatch.setenv("CASEOPS_WHATSAPP_ENABLED", "true")
    monkeypatch.setenv("CASEOPS_WHATSAPP_ACCESS_TOKEN", "fake-meta-token")
    monkeypatch.setenv("CASEOPS_WHATSAPP_PHONE_NUMBER_ID", "123456789012345")
    monkeypatch.setenv("CASEOPS_WHATSAPP_HEARING_TEMPLATE_NAME", "hearing_reminder_v1")
    monkeypatch.setenv("CASEOPS_WHATSAPP_ALERT_TEMPLATE_NAME", "workspace_alert_v1")
    monkeypatch.setenv("CASEOPS_WHATSAPP_OTP_TEMPLATE_NAME", "verification_code_v1")
    monkeypatch.setenv("CASEOPS_WHATSAPP_APP_SECRET", "fake-whatsapp-app-secret")
    monkeypatch.setenv("CASEOPS_WHATSAPP_WEBHOOK_VERIFY_TOKEN", "fake-verify-token")
    get_settings.cache_clear()

    slug = "alerts-tiering-firm"
    admin_token, company_id, admin_member_id = _bootstrap_firm(
        client,
        slug=slug,
        email="partner@tieringfirm.example.com",
    )
    assoc_token, assoc_member_id = _add_member(
        client,
        admin_token=admin_token,
        slug=slug,
        email="assoc@tieringfirm.example.com",
        full_name="Dev Associate",
        role="member",
    )
    walled_token, walled_member_id = _add_member(
        client,
        admin_token=admin_token,
        slug=slug,
        email="walled@tieringfirm.example.com",
        full_name="Walled Counsel",
        role="member",
    )
    _enable_all_tenant_channels(company_id)
    _verify_whatsapp_contact(company_id, admin_member_id, "+919811111111")
    _verify_whatsapp_contact(company_id, assoc_member_id, "+919822222222")
    _verify_whatsapp_contact(company_id, walled_member_id, "+919833333333")
    _fund_wallet(company_id, 50000)

    matter_resp = client.post(
        "/api/matters/",
        headers={"Authorization": f"Bearer {admin_token}"},
        json={
            "title": "Apex Pharma v. Union of India",
            "matter_code": "MTR-TIER-001",
            "practice_area": "commercial",
            "forum_level": "high_court",
            "status": "active",
            "responsible_lawyer_membership_id": admin_member_id,
            "assignee_membership_id": assoc_member_id,
        },
    )
    assert matter_resp.status_code in (200, 201), matter_resp.text
    matter_id = matter_resp.json()["id"]

    with get_session_factory()() as session:
        session.add(
            EthicalWall(
                company_id=company_id,
                matter_id=matter_id,
                excluded_membership_id=walled_member_id,
                reason="Conflict wall",
                created_by_membership_id=admin_member_id,
            )
        )
        session.commit()

    # 1. Tier 1 (super_critical): Stay status change -> In-App + Email + WhatsApp!
    order_resp = client.post(
        f"/api/matters/{matter_id}/court-orders",
        headers={"Authorization": f"Bearer {admin_token}"},
        json={
            "order_date": date.today().isoformat(),
            "title": "Interim Stay Granted",
            "summary": "Interim stay granted till next date of hearing.",
            "order_kind": "interim_order",
            "is_interim_order": True,
            "stay_status": "granted",
        },
    )
    assert order_resp.status_code in (200, 201), order_resp.text

    with get_session_factory()() as session:
        stay_intents = list(
            session.scalars(
                select(NotificationDeliveryIntent).where(
                    NotificationDeliveryIntent.company_id == company_id,
                    NotificationDeliveryIntent.source_type == "matter_stay",
                    NotificationDeliveryIntent.recipient_membership_id == assoc_member_id,
                )
            ).all()
        )
        stay_channels = {i.channel for i in stay_intents}
        assert NotificationDeliveryChannel.IN_APP.value in stay_channels
        assert NotificationDeliveryChannel.EMAIL.value in stay_channels
        assert NotificationDeliveryChannel.WHATSAPP.value in stay_channels

    # 2. Tier 2 (high_priority): Conflict check pending -> In-App + Email, ZERO WhatsApp!
    client_resp = client.post(
        "/api/clients/",
        headers={"Authorization": f"Bearer {admin_token}"},
        json={"name": "Horizon Opposing Corp", "client_type": "corporate"},
    )
    assert client_resp.status_code in (200, 201), client_resp.text

    conflict_resp = client.post(
        f"/api/matters/{matter_id}/conflict-checks",
        headers={"Authorization": f"Bearer {assoc_token}"},
        json={"opposing_party_name": "Horizon Opposing Corp"},
    )
    assert conflict_resp.status_code in (200, 201), conflict_resp.text
    assert conflict_resp.json()["status"] == "pending"

    with get_session_factory()() as session:
        conflict_intents = list(
            session.scalars(
                select(NotificationDeliveryIntent).where(
                    NotificationDeliveryIntent.company_id == company_id,
                    NotificationDeliveryIntent.source_type == "client_conflict_check",
                    NotificationDeliveryIntent.recipient_membership_id == admin_member_id,
                )
            ).all()
        )
        conflict_channels = {i.channel for i in conflict_intents}
        assert NotificationDeliveryChannel.IN_APP.value in conflict_channels
        assert NotificationDeliveryChannel.EMAIL.value in conflict_channels
        assert NotificationDeliveryChannel.WHATSAPP.value not in conflict_channels
        assert NotificationDeliveryChannel.SMS.value not in conflict_channels

    # 3. Tier 3 (in_app_only): Matter intake submitted -> In-App ONLY, ZERO Email/WhatsApp!
    intake_resp = client.post(
        "/api/intake/requests",
        headers={"Authorization": f"Bearer {assoc_token}"},
        json={
            "title": "New Commercial Arbitration Request",
            "category": "litigation_support",
            "priority": "high",
            "requester_name": "General Counsel",
            "description": "Arbitration notice received for infrastructure dispute.",
        },
    )
    assert intake_resp.status_code in (200, 201), intake_resp.text

    with get_session_factory()() as session:
        intake_intents = list(
            session.scalars(
                select(NotificationDeliveryIntent).where(
                    NotificationDeliveryIntent.company_id == company_id,
                    NotificationDeliveryIntent.source_type == "matter_intake",
                    NotificationDeliveryIntent.recipient_membership_id == admin_member_id,
                )
            ).all()
        )
        intake_channels = {i.channel for i in intake_intents}
        assert intake_channels == {NotificationDeliveryChannel.IN_APP.value}

    # 4. Critical deadline (<= 24h -> Tier 1) & Received notice reply-due (<= 48h -> Tier 2) sweeper
    with get_session_factory()() as session:
        tomorrow = date.today() + timedelta(days=1)
        dl = MatterDeadline(
            company_id=company_id,
            matter_id=matter_id,
            source="manual",
            kind="limitation",
            title="Statutory limitation filing deadline",
            due_on=tomorrow,
            status="open",
            assignee_membership_id=assoc_member_id,
        )
        notice = CompanyNotice(
            company_id=company_id,
            created_by_membership_id=admin_member_id,
            direction="received",
            subject="Demand Notice under Section 138",
            status="Open",
            reply_required=True,
            reply_sent=False,
            reply_due_on=tomorrow,
            owner_membership_id=assoc_member_id,
        )
        session.add_all([dl, notice])
        session.commit()
        dl_id, notice_id = dl.id, notice.id

        sweep_stats = sweep_critical_deadlines_and_notices(session)
        assert sweep_stats["deadline_intents_enqueued"] >= 1
        assert sweep_stats["notice_intents_enqueued"] >= 1

        deadline_channels = {
            i.channel
            for i in session.scalars(
                select(NotificationDeliveryIntent).where(
                    NotificationDeliveryIntent.company_id == company_id,
                    NotificationDeliveryIntent.source_type == "matter_deadline",
                )
            ).all()
        }
        assert NotificationDeliveryChannel.WHATSAPP.value in deadline_channels

        notice_channels = {
            i.channel
            for i in session.scalars(
                select(NotificationDeliveryIntent).where(
                    NotificationDeliveryIntent.company_id == company_id,
                    NotificationDeliveryIntent.source_type == "company_notice",
                )
            ).all()
        }
        assert NotificationDeliveryChannel.IN_APP.value in notice_channels
        assert NotificationDeliveryChannel.EMAIL.value in notice_channels
        assert NotificationDeliveryChannel.WHATSAPP.value not in notice_channels

        # 5. Failed SaaS payment triggers free billing_payment_failed admin alert
        # routing directly to /app/admin/billing.
        checkout = BillingCheckoutSession(
            company_id=company_id,
            created_by_membership_id=admin_member_id,
            checkout_type="wallet_topup",
            status="payment_pending",
            amount_minor=100000,
            tax_amount_minor=18000,
            total_amount_minor=118000,
            currency="INR",
            provider="pine_labs_plural",
        )
        session.add(checkout)
        session.flush()
        order = BillingPaymentOrder(
            company_id=company_id,
            checkout_session_id=checkout.id,
            merchant_reference=f"MR-FAIL-{dl_id[:8]}",
            amount_minor=100000,
            tax_amount_minor=18000,
            currency="INR",
            status="pending",
            provider="pine_labs_plural",
        )
        session.add(order)
        session.flush()
        apply_billing_payment_result(
            session,
            order=order,
            result=PineLabsPaymentStatusResult(
                status="failed",
                provider_order_id="pl-fail-1",
                provider_payment_id=None,
                provider_reference=None,
                amount_received_minor=0,
                payment_mode=None,
                payment_method_summary=None,
                acquirer_rrn=None,
                provider_subscription_id=None,
                raw_payload={"status": "FAILED"},
            ),
            event_source="webhook",
        )
        session.commit()

    # 6. Verify ALL alerts appear in GET /api/recipient-inbox with exact action_path & action_url!
    admin_inbox = client.get(
        "/api/recipient-inbox?view=active&limit=25",
        headers={"Authorization": f"Bearer {admin_token}"},
    )
    assert admin_inbox.status_code == 200, admin_inbox.text
    admin_items = admin_inbox.json()["items"]
    admin_by_event = {item["event_type"]: item for item in admin_items}
    assert "conflict_review_required" in admin_by_event
    assert admin_by_event["conflict_review_required"]["action_path"] == f"/app/matters/{matter_id}"
    assert "intake_submitted" in admin_by_event
    assert admin_by_event["intake_submitted"]["action_path"] == "/app/intake"
    assert admin_by_event["intake_submitted"]["target"]["kind"] == "workspace"
    assert "billing_payment_failed" in admin_by_event
    assert admin_by_event["billing_payment_failed"]["action_path"] == "/app/admin/billing"
    assert admin_by_event["billing_payment_failed"]["action_url"].endswith("/app/admin/billing")

    assoc_inbox = client.get(
        "/api/recipient-inbox?view=active&limit=25",
        headers={"Authorization": f"Bearer {assoc_token}"},
    )
    assert assoc_inbox.status_code == 200, assoc_inbox.text
    assoc_items = assoc_inbox.json()["items"]
    assoc_by_event = {item["event_type"]: item for item in assoc_items}
    assert "stay_status_changed" in assoc_by_event
    assert assoc_by_event["stay_status_changed"]["action_path"] == f"/app/matters/{matter_id}"
    assert "deadline_due" in assoc_by_event
    assert (
        assoc_by_event["deadline_due"]["action_path"]
        == f"/app/matters/{matter_id}/tasks?deadline={dl_id}"
    )
    assert "notice_reply_due" in assoc_by_event
    assert assoc_by_event["notice_reply_due"]["action_path"] == f"/app/notices?find={notice_id}"

    # 7. Ethical wall exclusion: walled_member must NEVER see restricted matter alerts in inbox!
    with get_session_factory()() as session:
        company = session.get(Company, company_id)
        walled_member = session.get(CompanyMembership, walled_member_id)
        matter = session.get(Matter, matter_id)
        assert company is not None and walled_member is not None and matter is not None
        emit_workspace_alert(
            session,
            context=SessionContext(
                company=company, membership=walled_member, user=walled_member.user
            ),
            recipient_memberships=[walled_member],
            tier="in_app_only",
            event_type="stay_status_changed",
            source_type="matter_stay",
            source_id=f"walled-test-{matter_id}",
            matter=matter,
            title="Restricted stay update",
            body="Should be filtered by ethical wall.",
            action_path=f"/app/matters/{matter_id}",
        )
        session.commit()

    walled_inbox = client.get(
        "/api/recipient-inbox?view=active&limit=25",
        headers={"Authorization": f"Bearer {walled_token}"},
    )
    assert walled_inbox.status_code == 200, walled_inbox.text
    assert all(
        item["target"]["id"] != matter_id for item in walled_inbox.json()["items"]
    )


def test_suppressed_email_still_delivers_in_app_task_alert_with_action_link(
    client: TestClient,
) -> None:
    """Email suppression must skip email without hiding the In-App task alert."""
    from caseops_api.db.models import Communication, EmailSuppressionReason
    from caseops_api.services.email_suppression import record_suppression

    admin_token, company_id, membership_id = _bootstrap_firm(
        client,
        slug="alerts-suppressed-task-20261229",
        email="suppressed-owner@example.com",
    )
    matter_resp = client.post(
        "/api/matters/",
        headers={"Authorization": f"Bearer {admin_token}"},
        json={
            "matter_code": "MAT-SUP-01",
            "title": "Suppressed Email Task Matter",
            "client_name": "Meridian Infra Holdings Ltd",
            "opposing_party": "Apex Counterparty Private Limited",
            "practice_area": "Commercial Litigation",
            "forum_level": "high_court",
            "court_name": "High Court of Delhi at New Delhi",
            "status": "active",
        },
    )
    assert matter_resp.status_code == 200, matter_resp.text
    matter_id = matter_resp.json()["id"]

    with get_session_factory()() as session:
        record_suppression(
            session,
            company_id=company_id,
            recipient_email="suppressed-owner@example.com",
            reason=EmailSuppressionReason.BOUNCE,
            detail="Simulated hard bounce",
        )
        session.commit()

    task_resp = client.post(
        f"/api/matters/{matter_id}/tasks",
        headers={"Authorization": f"Bearer {admin_token}"},
        json={
            "title": "Prepare written synopsis despite bounced email",
            "priority": "high",
            "owner_membership_id": membership_id,
        },
    )
    assert task_resp.status_code == 200, task_resp.text
    task_id = task_resp.json()["id"]

    with get_session_factory()() as session:
        comms = list(
            session.scalars(
                select(Communication).where(
                    Communication.company_id == company_id,
                    Communication.matter_id == matter_id,
                )
            ).all()
        )
        assert comms == []

    inbox_resp = client.get(
        "/api/recipient-inbox?view=active&limit=25",
        headers={"Authorization": f"Bearer {admin_token}"},
    )
    assert inbox_resp.status_code == 200, inbox_resp.text
    expected_path = f"/app/matters/{matter_id}/tasks?task={task_id}"
    matches = [
        item
        for item in inbox_resp.json()["items"]
        if item["event_type"] == "task_assigned" and item["action_path"] == expected_path
    ]
    assert len(matches) == 1
    assert matches[0]["status"] == "unread"
    assert matches[0]["action_url"].endswith(expected_path)


