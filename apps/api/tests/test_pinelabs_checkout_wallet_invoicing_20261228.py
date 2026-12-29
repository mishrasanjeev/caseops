from __future__ import annotations

import base64
import hashlib
import hmac
import json
import time
from datetime import date, timedelta

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient
from sqlalchemy import func, select

from caseops_api.core.settings import get_settings
from caseops_api.db.models import (
    BillingAccount,
    BillingCoupon,
    BillingManualInvoice,
    BillingProviderEvent,
    BillingReconciliationException,
    BillingSellerProfile,
    BillingSettlementRow,
    BillingSubscription,
    BillingWalletLedger,
)
from caseops_api.db.session import get_session_factory
from caseops_api.services.pine_labs import (
    PineLabsCreatePaymentLinkResult,
    PineLabsPaymentStatusResult,
    PineLabsSettlementBatch,
)
from caseops_api.services.saas_billing import debit_ai_credits
from caseops_api.services.saas_reconciliation import (
    reconcile_pending_payment_orders,
    sync_pine_labs_settlements,
)
from caseops_api.services.saas_wallet_and_invoicing import debit_wallet_for_usage
from tests.pdf_legibility import assert_legible
from tests.test_auth_company import auth_headers, bootstrap_company


def _plural_signature(body: bytes, webhook_id: str, timestamp: str) -> str:
    signed = f"{webhook_id}.{timestamp}.".encode() + body
    return base64.b64encode(
        hmac.new(b"pine-webhook-secret", signed, hashlib.sha256).digest()
    ).decode()


def _send_webhook(client: TestClient, payload: dict[str, object], webhook_id: str):
    body = json.dumps(payload, separators=(",", ":")).encode()
    timestamp = str(int(time.time()))
    return client.post(
        "/api/payments/pine-labs/webhook",
        content=body,
        headers={
            "Content-Type": "application/json",
            "webhook-id": webhook_id,
            "webhook-timestamp": timestamp,
            "webhook-signature": _plural_signature(body, webhook_id, timestamp),
        },
    )


def _enable_mock_pine_labs(monkeypatch) -> None:
    monkeypatch.setenv("CASEOPS_PINE_LABS_ENV", "mock")
    monkeypatch.setenv("CASEOPS_PINE_LABS_WEBHOOK_SECRET", "pine-webhook-secret")
    get_settings.cache_clear()


def _setup_founder(client: TestClient, monkeypatch) -> tuple[str, str]:
    monkeypatch.setenv("CASEOPS_PLATFORM_SUPER_ADMIN_EMAIL", "owner@asterlegal.in")
    get_settings.cache_clear()
    boot = bootstrap_company(client)
    return str(boot["access_token"]), str(boot["company"]["id"])


def test_ios_checkout_fence_blocks_all_payment_mutations_while_web_and_android_succeed(
    client: TestClient,
    monkeypatch,
) -> None:
    _enable_mock_pine_labs(monkeypatch)
    token, company_id = _setup_founder(client, monkeypatch)

    # Create a pending manual invoice for testing the invoice pay-link fence too.
    inv_resp = client.post(
        "/api/platform-admin/manual-invoices",
        headers=auth_headers(token),
        json={
            "company_id": company_id,
            "invoice_number": "MAN-IOS-001",
            "amount_minor": 100_000,
            "tax_amount_minor": 18_000,
            "due_on": (date.today() + timedelta(days=7)).isoformat(),
            "reason": "Pending annual retainer",
        },
    )
    assert inv_resp.status_code == 200, inv_resp.text
    invoice_id = inv_resp.json()["id"]

    ios_headers = {**auth_headers(token), "X-CaseOps-Client-Platform": "ios"}
    blocked_calls = [
        ("POST", "/api/billing/checkout", {"plan_code": "solo_pro", "interval": "month"}),
        ("POST", "/api/billing/add-ons/checkout", {"add_on_code": "addon_ai_credits_250"}),
        ("POST", "/api/billing/wallet/topup", {"amount_minor": 100_000}),
        ("POST", "/api/billing/subscriptions/mandate", {"plan_code": "solo_pro"}),
        ("POST", "/api/billing/subscriptions/mandate/pause", None),
        ("POST", f"/api/billing/invoices/{invoice_id}/pay-link", {"send_email": False}),
    ]
    for method, path, body in blocked_calls:
        resp = client.request(method, path, headers=ios_headers, json=body)
        assert resp.status_code == 403, f"{path} returned {resp.status_code}: {resp.text}"
        assert "ios_checkout_disabled" in resp.text

    # Web and Android platforms must both succeed cleanly.
    for platform in ("web", "android"):
        headers = {**auth_headers(token), "X-CaseOps-Client-Platform": platform}
        topup = client.post(
            "/api/billing/wallet/topup",
            headers=headers,
            json={"amount_minor": 100_000},
        )
        assert topup.status_code == 200, f"{platform}: {topup.text}"
        assert topup.json()["amount_minor"] == 100_000
        assert topup.json()["tax_amount_minor"] == 18_000
        assert topup.json()["total_amount_minor"] == 118_000

        mandate = client.post(
            "/api/billing/subscriptions/mandate",
            headers=headers,
            json={"plan_code": "solo_pro", "interval": "month"},
        )
        assert mandate.status_code == 200, f"{platform}: {mandate.text}"

        pay_link = client.post(
            f"/api/billing/invoices/{invoice_id}/pay-link",
            headers=headers,
            json={"send_email": False},
        )
        assert pay_link.status_code == 200, f"{platform}: {pay_link.text}"
        assert pay_link.json()["payment_link_url"]


def test_wallet_topup_gst_split_auto_invoice_receipt_and_timestamped_passbook(
    client: TestClient,
    monkeypatch,
) -> None:
    _enable_mock_pine_labs(monkeypatch)
    token, company_id = _setup_founder(client, monkeypatch)
    headers = auth_headers(token)

    # Verify default DB-persisted Seller Profile is Orchestrum Technologies LLP (09AANCM5923C1ZD).
    seller_resp = client.get("/api/platform-admin/seller-profile", headers=headers)
    assert seller_resp.status_code == 200, seller_resp.text
    seller = seller_resp.json()
    assert seller["legal_name"] == "Orchestrum Technologies LLP"
    assert seller["gstin"] == "09AANCM5923C1ZD"
    assert seller["state_code"] == "09"

    # Configure buyer in Uttar Pradesh (09) -> intrastate CGST 9% + SGST 9%.
    acct_resp = client.patch(
        "/api/billing/account",
        headers=headers,
        json={
            "billing_name": "Noida Chambers LLP",
            "billing_email": "accounts@noidachambers.in",
            "gstin": "09ABCDE1234F1Z5",
            "billing_state": "Uttar Pradesh",
            "billing_state_code": "09",
            "billing_mode": "hybrid",
            "low_balance_alert_minor": 20_000,
        },
    )
    assert acct_resp.status_code == 200, acct_resp.text
    assert acct_resp.json()["gstin"] == "09ABCDE1234F1Z5"

    # Load INR 1,000 wallet credit -> +18% GST = INR 1,180 total payable.
    topup = client.post(
        "/api/billing/wallet/topup",
        headers={**headers, "X-CaseOps-Client-Platform": "web"},
        json={"amount_minor": 100_000},
    )
    assert topup.status_code == 200, topup.text
    topup_body = topup.json()
    assert topup_body["amount_minor"] == 100_000
    assert topup_body["tax_amount_minor"] == 18_000
    assert topup_body["total_amount_minor"] == 118_000
    provider_order_id = topup_body["provider_order_id"]

    # Settle via Pine Labs webhook twice to prove strict idempotency.
    wh_payload = {
        "order_id": provider_order_id,
        "payment_id": "pl-pay-wallet-1",
        "status": "paid",
        "amount_received_minor": 118_000,
        "payment_mode": "UPI",
        "payment_method_summary": "UPI (firm@okicici)",
        "acquirer_rrn": "UTR436289100001",
    }
    w1 = _send_webhook(client, wh_payload, "wh-wallet-1")
    w2 = _send_webhook(client, wh_payload, "wh-wallet-1")
    assert w1.status_code == 200, w1.text
    assert w2.status_code == 200, w2.text
    assert w2.json()["already_processed"] is True

    # Wallet credited 100% of 100_000 minor (INR 1,000.00) with zero double credit.
    ledger_resp = client.get("/api/billing/wallet/ledger", headers=headers)
    assert ledger_resp.status_code == 200, ledger_resp.text
    ledger_data = ledger_resp.json()
    assert ledger_data["wallet_balance_minor"] == 100_000
    assert ledger_data["total_credited_minor"] == 100_000
    assert len(ledger_data["entries"]) == 1
    assert ledger_data["entries"][0]["direction"] == "credit"
    assert ledger_data["entries"][0]["timestamp_ist"]
    assert "Wallet load" in ledger_data["entries"][0]["narration"]

    # Auto-issued GST Tax Invoice has exact intrastate CGST 9% + SGST 9% & official receipt number.
    invs_resp = client.get("/api/billing/invoices", headers=headers)
    assert invs_resp.status_code == 200, invs_resp.text
    invoices = invs_resp.json()["invoices"]
    assert len(invoices) == 1
    inv = invoices[0]
    assert inv["invoice_number"].startswith("CO-INV-FY")
    assert inv["receipt_number"] and inv["receipt_number"].startswith("CO-RCP-FY")
    assert inv["amount_minor"] == 100_000
    assert inv["tax_amount_minor"] == 18_000
    assert inv["cgst_amount_minor"] == 9_000
    assert inv["sgst_amount_minor"] == 9_000
    assert inv["igst_amount_minor"] == 0
    assert inv["status"] == "paid"

    # Both GST Tax Invoice PDF and Official Payment Receipt PDF render legibly.
    inv_pdf = client.get(f"/api/billing/invoices/{inv['id']}/download?format=pdf", headers=headers)
    assert inv_pdf.status_code == 200, inv_pdf.text
    inv_rendered = assert_legible(inv_pdf.content)
    assert "Orchestrum Technologies LLP" in inv_rendered.text
    assert "09AANCM5923C1ZD" in inv_rendered.text
    assert inv["invoice_number"] in inv_rendered.text

    rcp_pdf = client.get(f"/api/billing/invoices/{inv['id']}/receipt", headers=headers)
    assert rcp_pdf.status_code == 200, rcp_pdf.text
    rcp_rendered = assert_legible(rcp_pdf.content)
    assert "Payment Receipt" in rcp_rendered.text
    assert inv["receipt_number"] in rcp_rendered.text
    assert "UTR436289100001" in rcp_rendered.text

    # Mutating Seller Profile later does NOT alter historical invoice snapshot.
    upd_seller = client.put(
        "/api/platform-admin/seller-profile",
        headers=headers,
        json={
            "legal_name": "Orchestrum Technologies LLP",
            "trade_name": "CaseOps India",
            "gstin": "09AANCM5923C1ZD",
            "pan": "AANCM5923C",
            "state_name": "Uttar Pradesh",
            "state_code": "09",
            "sac_code": "998314",
            "registered_address": "Sector 62, Noida, UP",
            "billing_email": "billing@caseops.ai",
            "reason": "Updated registered office street",
        },
    )
    assert upd_seller.status_code == 200, upd_seller.text
    assert upd_seller.json()["registered_address"] == "Sector 62, Noida, UP"
    with get_session_factory()() as session:
        stored_inv = session.get(BillingManualInvoice, inv["id"])
        assert stored_inv is not None
        assert stored_inv.seller_snapshot_json is not None
        assert stored_inv.seller_snapshot_json["registered_address"] != "Sector 62, Noida, UP"

    # Switch buyer to Maharashtra (27) -> interstate IGST 18% (CGST 0, SGST 0).
    mh_resp = client.patch(
        "/api/billing/account",
        headers=headers,
        json={
            "gstin": "27ABCDE1234F1Z5",
            "billing_state": "Maharashtra",
            "billing_state_code": "27",
        },
    )
    assert mh_resp.status_code == 200, mh_resp.text
    topup2 = client.post(
        "/api/billing/wallet/topup",
        headers=headers,
        json={"amount_minor": 50_000},
    )
    assert topup2.status_code == 200, topup2.text
    _send_webhook(
        client,
        {
            "order_id": topup2.json()["provider_order_id"],
            "status": "paid",
            "amount_received_minor": 59_000,
            "payment_mode": "CARD",
        },
        "wh-wallet-2",
    )
    invs2 = client.get("/api/billing/invoices", headers=headers).json()["invoices"]
    interstate_inv = next(i for i in invs2 if i["id"] != inv["id"])
    assert interstate_inv["igst_amount_minor"] == 9_000
    assert interstate_inv["cgst_amount_minor"] == 0
    assert interstate_inv["sgst_amount_minor"] == 0

    # Ongoing usage deductions log exact narration & IST timestamp and refuse negative overdraw.
    with get_session_factory()() as session:
        acct = session.scalar(select(BillingAccount).where(BillingAccount.company_id == company_id))
        assert acct is not None
        acct.billing_mode = "prepaid_wallet"
        session.add(acct)
        session.commit()

        debit_ai_credits(
            session,
            company_id=company_id,
            actor_membership_id=None,
            matter_id=None,
            purpose="draft_generation",
            credits=15,
            source_object_type="draft",
            source_object_id="draft-001",
        )
        session.commit()

        with pytest.raises(HTTPException) as exc_info:
            debit_wallet_for_usage(
                session,
                company_id=company_id,
                amount_minor=999_999_999,
                narration="Should not overdraw",
                category="ai_generation",
            )
        assert exc_info.value.status_code == 402
        session.rollback()

    after_ledger = client.get("/api/billing/wallet/ledger?direction=debit", headers=headers).json()
    assert after_ledger["wallet_balance_minor"] == 150_000 - 1_500
    assert len(after_ledger["entries"]) == 1
    assert "draft" in after_ledger["entries"][0]["narration"].lower()
    assert after_ledger["entries"][0]["timestamp_ist"]

    # Wallet passbook CSV export + Payments list + GSTR-2B Tax Filing Summary JSON & CSV.
    csv_resp = client.get("/api/billing/wallet/ledger/export", headers=headers)
    assert csv_resp.status_code == 200
    assert "timestamp_ist" in csv_resp.text and "narration" in csv_resp.text

    payments = client.get("/api/billing/payments", headers=headers).json()["payments"]
    assert len(payments) == 2
    assert all(p["invoice_number"] and p["receipt_number"] for p in payments)

    tax_json = client.get("/api/billing/tax-summary", headers=headers).json()
    assert tax_json["seller"]["gstin"] == "09AANCM5923C1ZD"
    assert tax_json["totals"]["invoice_count"] == 2
    assert tax_json["totals"]["taxable_total_minor"] == 150_000
    assert tax_json["totals"]["cgst_total_minor"] == 9_000
    assert tax_json["totals"]["sgst_total_minor"] == 9_000
    assert tax_json["totals"]["igst_total_minor"] == 9_000
    assert tax_json["totals"]["tax_total_minor"] == 27_000

    tax_csv = client.get("/api/billing/tax-summary/export", headers=headers)
    assert tax_csv.status_code == 200
    assert "09AANCM5923C1ZD" in tax_csv.text
    assert inv["invoice_number"] in tax_csv.text


def test_upi_autopay_mandate_lifecycle_and_recurring_charge_webhook(
    client: TestClient,
    monkeypatch,
) -> None:
    _enable_mock_pine_labs(monkeypatch)
    token, company_id = _setup_founder(client, monkeypatch)
    headers = auth_headers(token)

    mandate_resp = client.post(
        "/api/billing/subscriptions/mandate",
        headers={**headers, "X-CaseOps-Client-Platform": "android"},
        json={"plan_code": "solo_pro", "interval": "month"},
    )
    assert mandate_resp.status_code == 200, mandate_resp.text
    sub_id_provider = None
    with get_session_factory()() as session:
        sub = session.scalar(
            select(BillingSubscription).where(BillingSubscription.company_id == company_id)
        )
        assert sub is not None
        assert sub.mandate_status == "pending"
        assert sub.provider_subscription_id
        sub_id_provider = sub.provider_subscription_id

    # Pause -> Resume -> Sync mandate actions.
    for action, expected in (("pause", "paused"), ("resume", "active"), ("sync", "active")):
        r = client.post(f"/api/billing/subscriptions/mandate/{action}", headers=headers)
        assert r.status_code == 200, r.text
        assert r.json()["subscription"]["mandate_status"] == expected

    # Unsolicited recurring monthly UPI AutoPay debit webhook (replayed twice for idempotency).
    charge_payload = {
        "event_type": "subscription.charged",
        "subscription_id": sub_id_provider,
        "order_id": "pl-autopay-cycle-1",
        "payment_id": "pl-pay-cycle-1",
        "status": "paid",
        "amount_received_minor": mandate_resp.json()["total_amount_minor"],
        "payment_mode": "UPI",
        "acquirer_rrn": "UTR-AUTOPAY-001",
    }
    r1 = _send_webhook(client, charge_payload, "wh-mandate-charge-1")
    r2 = _send_webhook(client, charge_payload, "wh-mandate-charge-1")
    assert r1.status_code == 200, r1.text
    assert r2.status_code == 200, r2.text
    assert r2.json()["already_processed"] is True

    invoices = client.get("/api/billing/invoices", headers=headers).json()["invoices"]
    assert len(invoices) == 1
    assert invoices[0]["status"] == "paid"
    assert invoices[0]["receipt_number"]

    cancel_resp = client.post("/api/billing/subscriptions/mandate/cancel", headers=headers)
    assert cancel_resp.status_code == 200, cancel_resp.text
    assert cancel_resp.json()["subscription"]["mandate_status"] == "cancelled"


def test_reconciliation_settlements_coupons_manual_invoice_gst_and_webhook_isolation(
    client: TestClient,
    monkeypatch,
) -> None:
    _enable_mock_pine_labs(monkeypatch)
    token, company_id = _setup_founder(client, monkeypatch)
    headers = auth_headers(token)

    # 1. Create active 10% coupon and verify checkout applies discount cleanly.
    with get_session_factory()() as session:
        session.add(
            BillingCoupon(
                code="SAVE10",
                discount_type="percent",
                discount_value=10,
                status="active",
                max_redemptions=5,
            )
        )
        session.commit()

    co_resp = client.post(
        "/api/billing/checkout",
        headers=headers,
        json={"plan_code": "solo_core", "interval": "month", "coupon_code": "SAVE10"},
    )
    assert co_resp.status_code == 200, co_resp.text
    co_data = co_resp.json()
    assert co_data["total_amount_minor"] == 89_910  # 10% off 99,900 GST-inclusive
    assert co_data["amount_minor"] == 76_194
    assert co_data["tax_amount_minor"] == 13_716  # even paise so CGST (6858) == SGST (6858)
    order_provider_id = co_data["provider_order_id"]

    # 2. Automated pending-order reconciliation polls Pine Labs and settles the order.
    class _FakeGateway:
        def fetch_payment_status(
            self,
            *,
            provider_order_id: str,
            resource_type: str | None = None,
        ):
            _ = resource_type
            assert provider_order_id == order_provider_id
            return PineLabsPaymentStatusResult(
                provider_order_id=provider_order_id,
                provider_reference=None,
                status="paid",
                amount_received_minor=co_data["total_amount_minor"],
                payment_mode="UPI",
                payment_method_summary="UPI (reconciled)",
                acquirer_rrn="UTR-RECON-777",
                raw_payload={"status": "PROCESSED"},
            )

        def create_payment_link(
            self,
            *,
            merchant_order_id: str,
            amount_minor: int,
            currency: str,
            customer_name: str | None,
            customer_email: str | None,
            customer_phone: str | None,
            description: str | None,
            return_url: str,
            webhook_url: str,
            failure_url: str | None = None,
            expire_days: int = 30,
            gstin: str | None = None,
            **_extra: object,
        ):
            _ = (
                amount_minor,
                currency,
                customer_name,
                customer_email,
                customer_phone,
                description,
                return_url,
                failure_url,
                webhook_url,
                expire_days,
                gstin,
            )
            return PineLabsCreatePaymentLinkResult(
                provider_order_id=f"pl-link-{merchant_order_id[:10]}",
                payment_url=f"https://plural.example.test/pay/{merchant_order_id}",
                provider_reference=merchant_order_id,
                status="pending",
                raw_payload={"status": "CREATED"},
                provider_link_id=f"pl-link-{merchant_order_id[:10]}",
            )

        def list_settlements(self, *, start_date: str, end_date: str):
            _ = (start_date, end_date)
            # Intentional MDR GST discrepancy (500 minor vs expected 18% of 1000 = 180)
            # to verify exception detection & founder resolution.
            return [
                PineLabsSettlementBatch(
                    utr_number="UTR-SETTLE-999",
                    settled_date="2026-12-28",
                    bank_name="HDFC Bank",
                    total_amount_minor=co_data["total_amount_minor"] - 1_500,
                    actual_transaction_amount_minor=co_data["total_amount_minor"],
                    total_deduction_amount_minor=1_500,
                    total_transactions_count=1,
                    transactions=[
                        {
                            "order_id": order_provider_id,
                            "payment_id": "pl-pay-recon-1",
                            "transaction_amount": co_data["total_amount_minor"],
                            "platform_fee": 1_000,
                            "gst_on_fee": 500,
                            "settled_amount": co_data["total_amount_minor"] - 1_500,
                        }
                    ],
                    raw_payload={"utr": "UTR-SETTLE-999"},
                )
            ]

    monkeypatch.setattr(
        "caseops_api.services.saas_reconciliation.PineLabsGatewayClient",
        lambda: _FakeGateway(),
    )
    monkeypatch.setattr(
        "caseops_api.services.saas_wallet_and_invoicing.PineLabsGatewayClient",
        lambda: _FakeGateway(),
    )
    monkeypatch.setattr(
        "caseops_api.services.saas_billing.provider_readiness",
        lambda: {"provider_disabled": False, "mock": False, "mode": "pinelabs_live"},
    )
    with get_session_factory()() as session:
        order_summary = reconcile_pending_payment_orders(session, max_orders=20)
        assert order_summary["settled"] == 1
        settle_summary = sync_pine_labs_settlements(
            session,
            start_date=date.today() - timedelta(days=7),
            end_date=date.today(),
        )
        assert settle_summary["rows_imported"] == 1
        assert settle_summary["matched"] == 1
        assert settle_summary["exceptions"] >= 1
        exc = session.scalar(select(BillingReconciliationException))
        assert exc is not None
        exc_id = exc.id
        coupon = session.scalar(select(BillingCoupon).where(BillingCoupon.code == "SAVE10"))
        assert coupon is not None and coupon.redeemed_count == 1
        assert session.scalar(select(func.count(BillingSettlementRow.id))) == 1

    # Founder resolves the reconciliation exception via API.
    res_exc = client.post(
        f"/api/platform-admin/finance/reconciliation-exceptions/{exc_id}/resolve",
        headers=headers,
        json={
            "resolution_notes": "Verified MDR fee adjustment with Pine Labs batch UTR-SETTLE-999"
        },
    )
    assert res_exc.status_code == 200, res_exc.text
    assert res_exc.json()["status"] == "resolved"

    # 3. Manual invoice marked paid accounts for amount + tax + TDS and assigns receipt number.
    manual_resp = client.post(
        "/api/platform-admin/manual-invoices",
        headers=headers,
        json={
            "company_id": company_id,
            "invoice_number": "MAN-NEFT-001",
            "amount_minor": 200_000,
            "tax_amount_minor": 36_000,
            "reason": "Enterprise manual invoice",
        },
    )
    assert manual_resp.status_code == 200, manual_resp.text
    manual = manual_resp.json()

    # Platform admin sends pending manual invoice payment link & tenant can resend invoice email.
    send_link_resp = client.post(
        f"/api/platform-admin/manual-invoices/{manual['id']}/send-payment-link",
        headers=headers,
        json={"send_email": False},
    )
    assert send_link_resp.status_code == 200, send_link_resp.text
    assert send_link_resp.json()["payment_link_url"]

    resend_resp = client.post(
        f"/api/billing/invoices/{manual['id']}/resend",
        headers=headers,
    )
    assert resend_resp.status_code == 200, resend_resp.text
    assert resend_resp.json()["invoice_id"] == manual["id"]

    paid_manual = client.post(
        f"/api/platform-admin/manual-invoices/{manual['id']}/mark-paid",
        headers=headers,
        json={
            "amount_received_minor": 216_000,
            "tds_deducted_minor": 20_000,
            "payment_reference": "NEFT-HDFC-20261228",
            "reason": "NEFT received net of 10% TDS",
        },
    )
    assert paid_manual.status_code == 200, paid_manual.text
    assert paid_manual.json()["status"] == "paid"
    with get_session_factory()() as session:
        mi = session.get(BillingManualInvoice, manual["id"])
        assert mi is not None and mi.receipt_number

    # Platform admin can also trigger full Pine Labs reconciliation on demand via API.
    reconcile_api = client.post(
        "/api/platform-admin/finance/reconcile-pine-labs",
        headers=headers,
        json={
            "sync_pending_orders": True,
            "include_settlements": True,
            "sync_mandates": True,
            "send_pending_invoice_links": False,
            "days_back": 7,
        },
    )
    assert reconcile_api.status_code == 200, reconcile_api.text
    assert "pending_orders" in reconcile_api.json()

    # 4. Unrelated Matter AR webhook does not pollute SaaS billing_provider_events.
    with get_session_factory()() as session:
        events_before = int(session.scalar(select(func.count(BillingProviderEvent.id))) or 0)
    ar_wh = _send_webhook(
        client,
        {"order_id": "matter-ar-non-saas-order", "status": "paid", "amount_received_minor": 50000},
        "wh-matter-ar-1",
    )
    assert ar_wh.status_code == 200, ar_wh.text
    with get_session_factory()() as session:
        events_after = int(session.scalar(select(func.count(BillingProviderEvent.id))) or 0)
        assert events_after == events_before
        assert session.scalar(select(func.count(BillingSellerProfile.id))) >= 1
        assert session.scalar(select(func.count(BillingWalletLedger.id))) >= 0


def test_return_url_pay_with_wallet_live_refund_credit_notes_coupons_and_ios_guide(
    client: TestClient,
    monkeypatch,
) -> None:
    from caseops_api.db.models import BillingCreditNote, BillingPaymentOrder, BillingRefundRecord

    _enable_mock_pine_labs(monkeypatch)
    token, company_id = _setup_founder(client, monkeypatch)
    headers = auth_headers(token)

    # 1. Manual invoice with omitted tax_amount_minor auto-computes 18% GST & lists via admin API.
    auto_gst_inv = client.post(
        "/api/platform-admin/manual-invoices",
        headers=headers,
        json={
            "company_id": company_id,
            "invoice_number": "MAN-AUTOGST-001",
            "amount_minor": 100_000,
            "reason": "Auto 18% GST invoice",
        },
    )
    assert auto_gst_inv.status_code == 200, auto_gst_inv.text
    inv_data = auto_gst_inv.json()
    assert inv_data["tax_amount_minor"] == 18_000

    list_manual = client.get(
        f"/api/platform-admin/manual-invoices?company_id={company_id}",
        headers=headers,
    )
    assert list_manual.status_code == 200, list_manual.text
    assert any(r["invoice_number"] == "MAN-AUTOGST-001" for r in list_manual.json()["invoices"])

    # 2. Pay pending invoice with wallet: iOS blocked (403), empty wallet blocked (402),
    # then succeeds after platform-admin wallet adjustment (with non-negative debit guard).
    ios_pay = client.post(
        f"/api/billing/invoices/{inv_data['id']}/pay-with-wallet",
        headers={**headers, "X-CaseOps-Client-Platform": "ios"},
    )
    assert ios_pay.status_code == 403
    assert "ios_checkout_disabled" in ios_pay.text

    empty_pay = client.post(
        f"/api/billing/invoices/{inv_data['id']}/pay-with-wallet",
        headers={**headers, "X-CaseOps-Client-Platform": "web"},
    )
    assert empty_pay.status_code == 402

    over_debit = client.post(
        f"/api/platform-admin/companies/{company_id}/wallet-adjust",
        headers=headers,
        json={
            "amount_minor": -50_000,
            "narration": "Test over-debit guard",
            "reason": "Should fail non-negative balance",
        },
    )
    assert over_debit.status_code in (400, 409)

    adj_credit = client.post(
        f"/api/platform-admin/companies/{company_id}/wallet-adjust",
        headers=headers,
        json={
            "amount_minor": 150_000,
            "narration": "Goodwill wallet credit for pending invoice",
            "reason": "Goodwill wallet credit for pending invoice",
        },
    )
    assert adj_credit.status_code == 200, adj_credit.text
    assert adj_credit.json()["wallet_balance_minor"] == 150_000

    paid_via_wallet = client.post(
        f"/api/billing/invoices/{inv_data['id']}/pay-with-wallet",
        headers={**headers, "X-CaseOps-Client-Platform": "web"},
    )
    assert paid_via_wallet.status_code == 200, paid_via_wallet.text
    pw_body = paid_via_wallet.json()
    assert pw_body["status"] == "paid"
    assert pw_body["amount_paid_minor"] == 118_000
    assert pw_body["wallet_balance_minor"] == 32_000
    assert pw_body["receipt_number"].startswith("CO-RCP-FY")

    # Filtered wallet passbook CSV export honors direction & category filters.
    filtered_csv = client.get(
        "/api/billing/wallet/ledger/export?direction=debit&category=invoice_settlement",
        headers=headers,
    )
    assert filtered_csv.status_code == 200
    assert "MAN-AUTOGST-001" in filtered_csv.text
    assert "Goodwill wallet credit" not in filtered_csv.text

    # 3. GET & CSRF-exempt POST /api/payments/pine-labs/return -> 303 strictly to public_app_url.
    topup = client.post(
        "/api/billing/wallet/topup",
        headers={**headers, "X-CaseOps-Client-Platform": "web"},
        json={"amount_minor": 100_000},
    )
    assert topup.status_code == 200
    chk_id = topup.json()["id"]
    prov_ord_id = topup.json()["provider_order_id"]

    ret_get = client.get(
        f"/api/payments/pine-labs/return?checkout_session={chk_id}&next=https://evil.example/phish",
        follow_redirects=False,
    )
    assert ret_get.status_code == 303
    assert ret_get.headers["location"].startswith(str(get_settings().public_app_url).rstrip("/"))
    assert "evil.example" not in ret_get.headers["location"]

    ret_post = client.post(
        "/api/payments/pine-labs/return",
        data={"checkout_session": chk_id, "status": "PROCESSED"},
        follow_redirects=False,
    )
    assert ret_post.status_code == 303
    assert f"checkout_session={chk_id}" in ret_post.headers["location"]

    # 4. Settle wallet topup, execute refund via provider -> Credit Note + wallet reversal + GSTR2B.
    wh_paid = _send_webhook(
        client,
        {
            "order_id": prov_ord_id,
            "payment_id": "pl-pay-refund-src",
            "status": "paid",
            "amount_received_minor": 118_000,
            "payment_mode": "UPI",
        },
        "wh-topup-for-refund",
    )
    assert wh_paid.status_code == 200
    with get_session_factory()() as session:
        pay_order = session.scalar(
            select(BillingPaymentOrder).where(
                BillingPaymentOrder.provider_order_id == prov_ord_id
            )
        )
        assert pay_order is not None
        pay_order_id = pay_order.id

    bal_before_refund = client.get("/api/billing/wallet/ledger", headers=headers).json()[
        "wallet_balance_minor"
    ]
    assert bal_before_refund == 132_000

    # Partial refund (50% = 59,000 gross -> reverses 50,000 wallet + issues Credit Note).
    partial_rfnd = client.post(
        "/api/platform-admin/finance/refunds",
        headers=headers,
        json={
            "company_id": company_id,
            "payment_order_id": pay_order_id,
            "provider_order_id": prov_ord_id,
            "amount_minor": 59_000,
            "reason": "Customer requested 50% partial wallet refund",
            "execute_via_provider": True,
        },
    )
    assert partial_rfnd.status_code == 200, partial_rfnd.text
    assert partial_rfnd.json()["status"] == "processed"
    assert partial_rfnd.json().get("credit_note_number", "").startswith("CO-CN-")

    bal_after_refund = client.get("/api/billing/wallet/ledger", headers=headers).json()[
        "wallet_balance_minor"
    ]
    assert bal_after_refund == 82_000

    # Over-refund exceeding remaining 59,000 minor is rejected (400).
    over_rfnd = client.post(
        "/api/platform-admin/finance/refunds",
        headers=headers,
        json={
            "company_id": company_id,
            "payment_order_id": pay_order_id,
            "provider_order_id": prov_ord_id,
            "amount_minor": 90_000,
            "reason": "Over-refund attempt",
            "execute_via_provider": True,
        },
    )
    assert over_rfnd.status_code == 400

    # GSTR-2B tax summary JSON & CSV include issued BillingCreditNote and block CRLF FY injection.
    tax_json = client.get("/api/billing/tax-summary", headers=headers).json()
    assert tax_json["totals"]["credit_note_count"] >= 1
    assert tax_json["totals"]["credit_note_total_minor"] == 59_000
    assert len(tax_json["credit_notes"]) >= 1

    tax_csv = client.get("/api/billing/tax-summary/export", headers=headers)
    assert tax_csv.status_code == 200
    assert "credit_note" in tax_csv.text

    bad_fy_long = client.get(
        "/api/billing/tax-summary/export?financial_year=2026-27%0d%0aX-Injected:1",
        headers=headers,
    )
    assert bad_fy_long.status_code == 422

    bad_fy_crlf = client.get(
        "/api/billing/tax-summary/export?financial_year=FY26%0d%0aX",
        headers=headers,
    )
    assert bad_fy_crlf.status_code == 400

    # 5. REFUND_FAILED webhook updates pending refund to failed without refunding order.
    with get_session_factory()() as session:
        pend_rfnd = BillingRefundRecord(
            company_id=company_id,
            payment_order_id=pay_order_id,
            provider="pine_labs_plural",
            provider_order_id=prov_ord_id,
            provider_refund_id="rfnd-pending-fail",
            status="pending",
            reason="Pending bank refund",
            amount_minor=10_000,
            currency="INR",
        )
        session.add(pend_rfnd)
        session.commit()
        pend_id = pend_rfnd.id

    rfnd_fail_wh = _send_webhook(
        client,
        {
            "event_type": "REFUND_FAILED",
            "order_id": prov_ord_id,
            "status": "PROCESSED",
        },
        "wh-refund-failed-1",
    )
    assert rfnd_fail_wh.status_code == 200
    with get_session_factory()() as session:
        updated_rfnd = session.get(BillingRefundRecord, pend_id)
        assert updated_rfnd is not None and updated_rfnd.status == "failed"
        assert session.scalar(select(func.count(BillingCreditNote.id))) >= 1

    # 6. 100% coupon settles cleanly in-band & scoped coupon enforces plan/segment/single-use.
    with get_session_factory()() as session:
        session.add_all(
            [
                BillingCoupon(
                    code="FREE100",
                    discount_type="percent",
                    discount_value=100,
                    status="active",
                    plan_scope_json=["solo_core"],
                    max_redemptions=2,
                ),
                BillingCoupon(
                    code="FIRM50",
                    discount_type="percent",
                    discount_value=50,
                    status="active",
                    segment_scope_json=["law_firm"],
                ),
            ]
        )
        session.commit()

    wrong_seg = client.post(
        "/api/billing/checkout",
        headers=headers,
        json={"plan_code": "solo_core", "interval": "month", "coupon_code": "FIRM50"},
    )
    assert wrong_seg.status_code == 400

    free_co = client.post(
        "/api/billing/checkout",
        headers=headers,
        json={"plan_code": "solo_core", "interval": "month", "coupon_code": "FREE100"},
    )
    assert free_co.status_code == 200, free_co.text
    assert free_co.json()["status"] == "paid"
    assert free_co.json()["total_amount_minor"] == 0

    # Reusing same coupon by same company is rejected (single-use per workspace).
    reuse_co = client.post(
        "/api/billing/checkout",
        headers=headers,
        json={"plan_code": "solo_core", "interval": "month", "coupon_code": "FREE100"},
    )
    assert reuse_co.status_code == 400

    # 7. Product Guide filters billing sections & suggested queries on iOS (Guideline 3.1.1).
    ios_guide = client.get(
        "/api/product-guide/catalog",
        headers={**headers, "X-CaseOps-Client-Platform": "ios"},
    )
    assert ios_guide.status_code == 200
    ios_body = ios_guide.json()
    assert not any("billing" in str(s.get("id", "")).lower() for s in ios_body.get("sections", []))
    assert not any("billing" in str(q).lower() for q in ios_body.get("suggested_queries", []))

    web_guide = client.get(
        "/api/product-guide/catalog",
        headers={**headers, "X-CaseOps-Client-Platform": "web"},
    )
    assert web_guide.status_code == 200
    assert any(
        "billing" in str(s.get("id", "")).lower()
        for s in web_guide.json().get("sections", [])
    )


def test_pine_labs_return_callback_post_body_variants_and_bounds(client: TestClient) -> None:
    """Exercise JSON dict/non-dict/malformed, empty POST, and 413 body-limit branches."""

    import asyncio

    from fastapi import HTTPException
    from starlette.requests import Request

    from caseops_api.api.routes.payments import _read_bounded_webhook_body

    # 1. JSON dict POST merges scalar fields and skips None / nested objects/lists.
    json_dict_resp = client.post(
        "/api/payments/pine-labs/return",
        headers={"Content-Type": "application/json"},
        json={
            "checkout_session": "sess-json-1",
            "order_id": "ord-json-1",
            "ignored_none": None,
            "ignored_dict": {"nested": True},
            "ignored_list": ["a", "b"],
        },
        follow_redirects=False,
    )
    assert json_dict_resp.status_code == 303
    assert "/app/admin/billing" in json_dict_resp.headers["location"]

    # 2. JSON non-dict payload (array) is ignored safely and still redirects 303.
    json_list_resp = client.post(
        "/api/payments/pine-labs/return",
        headers={"Content-Type": "application/json"},
        content=b'["not-a-dict"]',
        follow_redirects=False,
    )
    assert json_list_resp.status_code == 303
    assert "/app/admin/billing" in json_list_resp.headers["location"]

    # 3. Malformed JSON payload is ignored safely and falls back to query params.
    bad_json_resp = client.post(
        "/api/payments/pine-labs/return?checkout_session=sess-q-1",
        headers={"Content-Type": "application/json"},
        content=b"{broken-json",
        follow_redirects=False,
    )
    assert bad_json_resp.status_code == 303
    assert "/app/admin/billing" in bad_json_resp.headers["location"]

    # 4. Empty POST body skips form parsing cleanly.
    empty_post_resp = client.post(
        "/api/payments/pine-labs/return",
        content=b"",
        follow_redirects=False,
    )
    assert empty_post_resp.status_code == 303
    assert "/app/admin/billing" in empty_post_resp.headers["location"]

    # 5. Oversized POST body (> 64 KiB) returns 413 Content Too Large.
    oversized_resp = client.post(
        "/api/payments/pine-labs/return",
        headers={"Content-Type": "application/x-www-form-urlencoded"},
        content=b"a=" + (b"x" * 70_000),
        follow_redirects=False,
    )
    assert oversized_resp.status_code == 413

    # 6. Streaming request without Content-Length that exceeds max_bytes raises 413.
    chunks = [b"x" * 32, b"y" * 32]

    async def _receive() -> dict[str, object]:
        if chunks:
            return {"type": "http.request", "body": chunks.pop(0), "more_body": bool(chunks)}
        return {"type": "http.request", "body": b"", "more_body": False}

    req = Request(
        {
            "type": "http",
            "method": "POST",
            "path": "/api/payments/pine-labs/webhook",
            "headers": [],
        },
        receive=_receive,
    )
    with pytest.raises(HTTPException) as exc_info:
        asyncio.run(_read_bounded_webhook_body(req, max_bytes=40))
    assert exc_info.value.status_code == 413


