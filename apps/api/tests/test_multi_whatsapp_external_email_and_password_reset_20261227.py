"""Regressions for multi-number WhatsApp, external email, and Email/WhatsApp password reset."""

from __future__ import annotations

import hashlib
import hmac
import json
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import uuid4

import httpx
import pytest
from fastapi.testclient import TestClient

from caseops_api.core.settings import get_settings
from caseops_api.db.models import NotificationDeliveryIntent, ProviderCostProfile
from caseops_api.db.session import get_session_factory
from caseops_api.services.notification_delivery import drain_notification_delivery_intents
from caseops_api.services.phone_providers import use_phone_transport


def auth_headers(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def bootstrap_company(client: TestClient) -> dict[str, Any]:
    suffix = uuid4().hex[:8]
    resp = client.post(
        "/api/bootstrap/company",
        json={
            "company_name": f"Chambers {suffix}",
            "company_slug": f"chambers-{suffix}",
            "company_type": "law_firm",
            "owner_full_name": "Arjun Rao",
            "owner_email": f"arjun.{suffix}@chambers.example",
            "owner_password": "InitialPassword!2026",
        },
    )
    assert resp.status_code == 200, resp.text
    payload = resp.json()
    with get_session_factory()() as session:
        from caseops_api.db.models import Company
        from caseops_api.services.saas_billing import ensure_billing_account

        company = session.get(Company, payload["company"]["id"])
        if company is not None:
            acct = ensure_billing_account(session, company)
            acct.wallet_balance_minor = 100_000
            session.add(acct)
            session.commit()
    return payload


def _configure_inbound_whatsapp(monkeypatch: pytest.MonkeyPatch) -> None:
    settings = get_settings()
    monkeypatch.setattr(settings, "phone_notifications_kill_switch", False)
    monkeypatch.setattr(settings, "phone_notification_transport", "live")
    monkeypatch.setattr(settings, "whatsapp_enabled", True)
    monkeypatch.setattr(settings, "whatsapp_access_token", "wa-test-token")
    monkeypatch.setattr(settings, "whatsapp_phone_number_id", "1234567890")
    monkeypatch.setattr(settings, "whatsapp_hearing_template_name", "caseops_hearing_reminder")
    monkeypatch.setattr(settings, "whatsapp_alert_template_name", "caseops_alert")
    monkeypatch.setattr(settings, "whatsapp_otp_template_name", None)
    monkeypatch.setattr(settings, "whatsapp_app_secret", "wa-webhook-secret")
    monkeypatch.setattr(settings, "whatsapp_webhook_verify_token", "wa-verify-token")
    monkeypatch.setattr(settings, "whatsapp_business_phone_e164", "+911140001234")


def _post_signed_whatsapp_webhook(
    client: TestClient,
    *,
    sender_digits: str,
    text_body: str,
) -> httpx.Response:
    payload = {
        "object": "whatsapp_business_account",
        "entry": [
            {
                "id": "entry-1",
                "changes": [
                    {
                        "field": "messages",
                        "value": {
                            "messages": [
                                {
                                    "from": sender_digits,
                                    "id": f"wamid.{sender_digits}.{abs(hash(text_body))}",
                                    "timestamp": "1798350000",
                                    "type": "text",
                                    "text": {"body": text_body},
                                }
                            ]
                        },
                    }
                ],
            }
        ],
    }
    raw = json.dumps(payload).encode("utf-8")
    sig = "sha256=" + hmac.new(b"wa-webhook-secret", raw, hashlib.sha256).hexdigest()
    return client.post(
        "/api/webhooks/whatsapp",
        content=raw,
        headers={
            "Content-Type": "application/json",
            "X-Hub-Signature-256": sig,
        },
    )


def test_multi_number_whatsapp_verification_independent_consent_and_stop(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _configure_inbound_whatsapp(monkeypatch)
    boot = bootstrap_company(client)
    token = str(boot["access_token"])

    # Enable WhatsApp at workspace level.
    pref = client.patch(
        "/api/admin/notification-preferences",
        headers=auth_headers(token),
        json={"channels": {"whatsapp": True}},
    )
    assert pref.status_code == 200, pref.text

    # 1. Add and verify primary number.
    start1 = client.post(
        "/api/notification-preferences/phone/verification",
        headers=auth_headers(token),
        json={"phone_number": "98123 45678", "channel": "whatsapp", "label": "Primary"},
    )
    assert start1.status_code == 200, start1.text
    body1 = start1.json()
    assert len(body1["contacts"]) == 1
    c1 = body1["contacts"][0]
    assert c1["label"] == "Primary"
    assert c1["is_primary"] is True
    assert c1["verification_mode"] == "inbound_whatsapp"
    code1 = c1["verification_inbound_code"]
    assert code1 and len(code1) == 6

    wh1 = _post_signed_whatsapp_webhook(
        client, sender_digits="919812345678", text_body=f"VERIFY {code1}"
    )
    assert wh1.status_code == 200, wh1.text
    assert wh1.json()["matched"] == 1

    # Opt in Number 1 for WhatsApp.
    consent1 = client.post(
        "/api/notification-preferences/phone/consent",
        headers=auth_headers(token),
        json={
            "channel": "whatsapp",
            "opted_in": True,
            "consent_text_version": "2026-11-22",
            "contact_id": c1["id"],
        },
    )
    assert consent1.status_code == 200, consent1.text
    assert consent1.json()["contacts"][0]["channels"]["whatsapp"]["deliverable"] is True

    # 2. Add a SECOND WhatsApp number WITHOUT overwriting Number 1.
    start2 = client.post(
        "/api/notification-preferences/phone/verification",
        headers=auth_headers(token),
        json={"phone_number": "98123 99999", "channel": "whatsapp", "label": "Court clerk"},
    )
    assert start2.status_code == 200, start2.text
    body2 = start2.json()
    assert len(body2["contacts"]) == 2
    by_label = {row["label"]: row for row in body2["contacts"]}
    assert by_label["Primary"]["verified"] is True
    assert by_label["Primary"]["channels"]["whatsapp"]["deliverable"] is True
    assert by_label["Court clerk"]["verified"] is False
    code2 = by_label["Court clerk"]["verification_inbound_code"]
    assert code2 and len(code2) == 6

    wh2 = _post_signed_whatsapp_webhook(
        client, sender_digits="919812399999", text_body=f"VERIFY {code2}"
    )
    assert wh2.status_code == 200, wh2.text

    c2_id = by_label["Court clerk"]["id"]
    consent2 = client.post(
        "/api/notification-preferences/phone/consent",
        headers=auth_headers(token),
        json={
            "channel": "whatsapp",
            "opted_in": True,
            "consent_text_version": "2026-11-22",
            "contact_id": c2_id,
        },
    )
    assert consent2.status_code == 200, consent2.text
    assert all(row["channels"]["whatsapp"]["deliverable"] for row in consent2.json()["contacts"])

    # Admin view reports 1 member and 2 opted-in numbers.
    admin_status = client.get(
        "/api/admin/notification-phone-channels",
        headers=auth_headers(token),
    )
    assert admin_status.status_code == 200, admin_status.text
    wa_admin = admin_status.json()["channels"]["whatsapp"]
    assert wa_admin["opted_in_members"] == 1
    assert wa_admin["opted_in_numbers"] == 2

    # Fan-out dispatch sends one Meta WhatsApp template call to BOTH verified numbers.
    sent_to: list[str] = []

    def fanout_handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content.decode("utf-8"))
        sent_to.append(str(body["to"]))
        return httpx.Response(200, json={"messages": [{"id": f"wamid.fan.{len(sent_to)}"}]})

    with get_session_factory()() as session:
        session.add(
            ProviderCostProfile(
                category="whatsapp",
                provider="meta-whatsapp",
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
            NotificationDeliveryIntent(
                company_id=str(boot["company"]["id"]),
                recipient_membership_id=str(boot["membership"]["id"]),
                source_type="matter_alert",
                source_id=uuid4().hex,
                channel="whatsapp",
                event_type="new_order_uploaded",
                title="Order uploaded",
                body="Fresh High Court order synced.",
                idempotency_key=f"fanout-{uuid4().hex}",
                status="queued",
                scheduled_for=datetime.now(UTC) - timedelta(minutes=1),
            )
        )
        session.commit()

    with use_phone_transport(httpx.MockTransport(fanout_handler)):
        with get_session_factory()() as session:
            drain_notification_delivery_intents(session, limit=20)
    assert set(sent_to) == {"+919812345678", "+919812399999"}

    # STOP from Number 2 only opts out Number 2; Number 1 remains active.
    stop2 = _post_signed_whatsapp_webhook(client, sender_digits="919812399999", text_body="STOP")
    assert stop2.status_code == 200, stop2.text
    after_stop = client.get(
        "/api/notification-preferences/phone",
        headers=auth_headers(token),
    )
    assert after_stop.status_code == 200
    after_by_label = {row["label"]: row for row in after_stop.json()["contacts"]}
    assert after_by_label["Primary"]["channels"]["whatsapp"]["deliverable"] is True
    assert after_by_label["Court clerk"]["channels"]["whatsapp"]["opted_in"] is False

    # Delete ONLY Number 2; Number 1 stays verified and deliverable.
    del2 = client.delete(
        f"/api/notification-preferences/phone/{c2_id}",
        headers=auth_headers(token),
    )
    assert del2.status_code == 200, del2.text
    assert len(del2.json()["contacts"]) == 1
    assert del2.json()["contacts"][0]["label"] == "Primary"
    assert del2.json()["contacts"][0]["channels"]["whatsapp"]["deliverable"] is True


def test_external_email_delivery_is_enabled_in_preferences_and_rules(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    settings = get_settings()
    monkeypatch.setattr(settings, "notification_external_delivery_enabled", True)
    monkeypatch.setattr(settings, "notification_external_delivery_provider", "sendgrid")
    monkeypatch.setattr(settings, "sendgrid_api_key", "SG.test-key")
    monkeypatch.setattr(settings, "sendgrid_sender_email", "hearings@caseops.ai")

    boot = bootstrap_company(client)
    token = str(boot["access_token"])

    prefs = client.get("/api/notification-preferences", headers=auth_headers(token))
    assert prefs.status_code == 200, prefs.text
    data = prefs.json()
    assert data["external_delivery_enabled"] is True
    assert data["provider_configured"]["email"] is True
    assert data["tenant"]["channels"]["email"]["external_delivery_enabled"] is True
    assert data["user"]["channels"]["email"]["external_delivery_enabled"] is True
    assert data["tenant"]["external_delivery_policy"] == "enabled"

    # Admin can create multi-channel rule including external email and WhatsApp.
    rule = client.post(
        "/api/notification-rules",
        headers=auth_headers(token),
        json={
            "scope_type": "company",
            "event_type": "new_order_uploaded",
            "channels": ["in_app", "email", "whatsapp"],
            "enabled": True,
        },
    )
    assert rule.status_code == 200, rule.text
    assert rule.json()["channels"] == ["in_app", "email", "whatsapp"]

    # Admin disabling workspace email flips external_delivery_enabled to False cleanly.
    disabled = client.patch(
        "/api/admin/notification-preferences",
        headers=auth_headers(token),
        json={"channels": {"email": False}},
    )
    assert disabled.status_code == 200, disabled.text
    assert disabled.json()["tenant"]["channels"]["email"]["enabled"] is False
    assert disabled.json()["user"]["channels"]["email"]["external_delivery_enabled"] is False


def test_simple_password_reset_via_email_and_whatsapp_without_workspace_slug(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _configure_inbound_whatsapp(monkeypatch)
    boot = bootstrap_company(client)
    owner_email = str(boot["user"]["email"])
    company_slug = str(boot["company"]["slug"])

    # Options advertise both Email and WhatsApp.
    opts = client.get("/api/auth/password-reset/options")
    assert opts.status_code == 200, opts.text
    assert opts.json() == {
        "email_enabled": True,
        "whatsapp_enabled": True,
        "whatsapp_mode": "inbound_whatsapp",
    }

    # --- 1. Email password reset WITHOUT workspace slug using 6-digit code ---
    start_email = client.post(
        "/api/auth/password-reset/start",
        json={"channel": "email", "email": owner_email},
    )
    assert start_email.status_code == 200, start_email.text
    em_body = start_email.json()
    assert em_body["delivered"] is True
    assert em_body["channel"] == "email"
    assert em_body["challenge_id"]
    assert em_body["poll_key"]
    assert em_body["debug_code"] and len(em_body["debug_code"]) == 6

    # Wrong code fails cleanly.
    bad_code = "000000" if em_body["debug_code"] != "000000" else "999999"
    wrong = client.post(
        "/api/auth/password-reset/complete-challenge",
        json={
            "challenge_id": em_body["challenge_id"],
            "poll_key": em_body["poll_key"],
            "code": bad_code,
            "password": "EmailResetPass!2026",
        },
    )
    assert wrong.status_code == 400

    # Correct 6-digit code resets password and signs user straight in.
    done_email = client.post(
        "/api/auth/password-reset/complete-challenge",
        json={
            "challenge_id": em_body["challenge_id"],
            "poll_key": em_body["poll_key"],
            "code": em_body["debug_code"],
            "password": "EmailResetPass!2026",
        },
    )
    assert done_email.status_code == 200, done_email.text
    new_session_token = str(done_email.json()["access_token"])
    assert new_session_token

    # Verify login works with the new password.
    login1 = client.post(
        "/api/auth/login",
        json={
            "company_slug": company_slug,
            "email": owner_email,
            "password": "EmailResetPass!2026",
        },
    )
    assert login1.status_code == 200, login1.text
    fresh_token = str(login1.json()["access_token"])

    # --- 2. WhatsApp 1-tap inbound reset WITHOUT workspace slug ---
    # First verify a secondary WhatsApp number for this member.
    client.patch(
        "/api/admin/notification-preferences",
        headers=auth_headers(fresh_token),
        json={"channels": {"whatsapp": True}},
    )
    vstart = client.post(
        "/api/notification-preferences/phone/verification",
        headers=auth_headers(fresh_token),
        json={"phone_number": "+91 98123 77777", "channel": "whatsapp"},
    )
    assert vstart.status_code == 200, vstart.text
    vcode = vstart.json()["contacts"][0]["verification_inbound_code"]
    assert (
        _post_signed_whatsapp_webhook(
            client, sender_digits="919812377777", text_body=f"VERIFY {vcode}"
        ).status_code
        == 200
    )

    # Start WhatsApp reset with just the 10-digit Indian mobile (no workspace slug!).
    start_wa = client.post(
        "/api/auth/password-reset/start",
        json={"channel": "whatsapp", "phone_number": "98123 77777"},
    )
    assert start_wa.status_code == 200, start_wa.text
    wa_body = start_wa.json()
    assert wa_body["delivered"] is True
    assert wa_body["channel"] == "whatsapp"
    assert wa_body["verification_mode"] == "inbound_whatsapp"
    assert wa_body["whatsapp_code"] and len(wa_body["whatsapp_code"]) == 6
    assert wa_body["whatsapp_url"] == (
        f"https://wa.me/911140001234?text=RESET%20{wa_body['whatsapp_code']}"
    )
    # Smoke safety: never leak token/reset_token fields.
    assert "token" not in wa_body
    assert "reset_token" not in wa_body

    # Before WhatsApp reply: status is pending and completion returns 409.
    st_before = client.post(
        "/api/auth/password-reset/status",
        json={"challenge_id": wa_body["challenge_id"], "poll_key": wa_body["poll_key"]},
    )
    assert st_before.status_code == 200
    assert st_before.json()["status"] == "pending"

    # Spoofed sender does not verify the challenge.
    spoof = _post_signed_whatsapp_webhook(
        client,
        sender_digits="919812300000",
        text_body=f"RESET {wa_body['whatsapp_code']}",
    )
    assert spoof.status_code == 200
    assert spoof.json()["matched"] == 0

    # Real sender confirms via inbound WhatsApp `RESET <code>`.
    confirm_wh = _post_signed_whatsapp_webhook(
        client,
        sender_digits="919812377777",
        text_body=f"RESET {wa_body['whatsapp_code']}",
    )
    assert confirm_wh.status_code == 200
    assert confirm_wh.json()["matched"] == 1

    st_after = client.post(
        "/api/auth/password-reset/status",
        json={"challenge_id": wa_body["challenge_id"], "poll_key": wa_body["poll_key"]},
    )
    assert st_after.status_code == 200
    assert st_after.json()["status"] == "verified"

    # Complete reset without needing to re-type any code.
    done_wa = client.post(
        "/api/auth/password-reset/complete-challenge",
        json={
            "challenge_id": wa_body["challenge_id"],
            "poll_key": wa_body["poll_key"],
            "password": "WhatsAppPass!2026",
        },
    )
    assert done_wa.status_code == 200, done_wa.text
    assert done_wa.json()["access_token"]

    # Replay is refused.
    replay = client.post(
        "/api/auth/password-reset/complete-challenge",
        json={
            "challenge_id": wa_body["challenge_id"],
            "poll_key": wa_body["poll_key"],
            "password": "AnotherPass!2026",
        },
    )
    assert replay.status_code == 400

    # Login succeeds with the WhatsApp-reset password.
    login2 = client.post(
        "/api/auth/login",
        json={
            "company_slug": company_slug,
            "email": owner_email,
            "password": "WhatsAppPass!2026",
        },
    )
    assert login2.status_code == 200, login2.text

    # --- 3. Anti-enumeration on unknown phone number ---
    unknown = client.post(
        "/api/auth/password-reset/start",
        json={"channel": "whatsapp", "phone_number": "98111 22233"},
    )
    assert unknown.status_code == 200
    u_body = unknown.json()
    assert u_body["delivered"] is True
    assert u_body["whatsapp_code"] and u_body["whatsapp_url"]
    u_status = client.post(
        "/api/auth/password-reset/status",
        json={"challenge_id": u_body["challenge_id"], "poll_key": u_body["poll_key"]},
    )
    assert u_status.status_code == 200
    assert u_status.json()["status"] == "pending"

    # Also keep outbound OTP transport path tested cleanly via injected transport.
    sent_payloads: list[dict[str, Any]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        sent_payloads.append(json.loads(request.content.decode("utf-8")))
        return httpx.Response(200, json={"messages": [{"id": "wamid.otp.1"}]})

    monkeypatch.setattr(get_settings(), "whatsapp_otp_template_name", "caseops_otp")
    with use_phone_transport(httpx.MockTransport(handler)):
        otp_start = client.post(
            "/api/auth/password-reset/start",
            json={"channel": "whatsapp", "phone_number": "98123 77777"},
        )
    assert otp_start.status_code == 200, otp_start.text
    assert otp_start.json()["verification_mode"] == "outbound_code"
    assert len(sent_payloads) == 1
    assert sent_payloads[0]["to"] == "+919812377777"
