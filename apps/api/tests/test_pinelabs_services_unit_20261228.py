"""Fast unit and service-level tests for Pine Labs V2, wallet/invoicing, and reconciliation.

Covers every Pine Labs Plural V2 REST endpoint client method, OAuth2 token
caching/refresh, webhook & return-URL signature verification, GST/CGST/SGST/IGST
helpers, live-mode wallet top-up and UPI AutoPay mandate flows, SendGrid PDF
email dispatch, settlement UTR exception generation, and event reprocessing.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
from datetime import UTC, date, datetime, timedelta
from types import SimpleNamespace
from uuid import uuid4

import httpx
import pytest
from fastapi import HTTPException
from sqlalchemy import create_engine
from sqlalchemy.orm import Session, sessionmaker

from caseops_api.core.settings import get_settings
from caseops_api.db.base import Base
from caseops_api.db.models import (
    BillingCheckoutSession,
    BillingCheckoutStatus,
    BillingMandateStatus,
    BillingManualInvoice,
    BillingPaymentOrder,
    BillingPaymentOrderStatus,
    BillingPlanEntitlement,
    BillingPlanPrice,
    BillingPlanVersion,
    BillingProviderEvent,
    BillingReconciliationException,
    BillingSubscription,
    BillingSubscriptionStatus,
    Company,
    CompanyMembership,
    Matter,
    PlatformAdminMembership,
    TrackedCase,
    User,
)
from caseops_api.db.session import CaseOpsSession
from caseops_api.services import pine_labs as pine_labs_mod
from caseops_api.services import saas_billing as saas_billing_mod
from caseops_api.services import saas_reconciliation as recon_mod
from caseops_api.services import saas_wallet_and_invoicing as wallet_mod
from caseops_api.services.pine_labs import (
    PineLabsCreatePaymentLinkResult,
    PineLabsCustomerResult,
    PineLabsGatewayClient,
    PineLabsPaymentStatusResult,
    PineLabsSettlementBatch,
    PineLabsSubscriptionPlanResult,
    PineLabsSubscriptionResult,
    WebhookSecretNotConfigured,
    _BearerTokenCache,
    _coerce_minor_value,
    _extract_amount_minor,
    _extract_first,
    _extract_payment_details,
    _normalize_mobile_digits,
    _normalize_status,
    _signature_values,
    _split_customer_name,
    normalize_mandate_status,
    redact_provider_payload,
    verify_pine_labs_plural_signature,
    verify_pine_labs_return_signature,
    verify_pine_labs_signature,
)
from caseops_api.services.session_context import SessionContext


def _fake_response(status_code: int, payload: object) -> httpx.Response:
    body = json.dumps(payload).encode("utf-8") if payload is not None else b""
    return httpx.Response(
        status_code=status_code,
        content=body,
        headers={"content-type": "application/json"},
        request=httpx.Request("POST", "https://api.pluralonline.test/mock"),
    )


@pytest.fixture()
def in_memory_db():
    engine = create_engine("sqlite+pysqlite:///:memory:", future=True)
    Base.metadata.create_all(engine)
    SessionLocal = sessionmaker(
        bind=engine, class_=CaseOpsSession, autoflush=False, autocommit=False
    )
    session = SessionLocal()
    try:
        company = Company(
            id=str(uuid4()),
            name="Acme Legal LLP",
            slug="acme-legal",
            company_type="law_firm",
            tenant_key="acme-legal",
            is_active=True,
        )
        user = User(
            id=str(uuid4()),
            email="partner@acme-legal.in",
            full_name="Asha Partner",
            password_hash="hashed",
            is_active=True,
        )
        membership = CompanyMembership(
            id=str(uuid4()),
            company_id=company.id,
            user_id=user.id,
            role="owner",
            is_active=True,
        )
        platform_admin = PlatformAdminMembership(
            id=str(uuid4()),
            user_id=user.id,
            role="founder_admin",
            status="active",
        )
        version = BillingPlanVersion(
            id=str(uuid4()),
            plan_code="solo_pro",
            version="2026.11.v1",
            segment="solo",
            display_name="Solo Pro",
            description="Solo Pro Plan",
            status="active",
            publicly_visible=True,
        )
        price = BillingPlanPrice(
            id=str(uuid4()),
            plan_version_id=version.id,
            interval="month",
            currency="INR",
            amount_minor=199900,
            tax_behavior="exclusive",
            tax_rate_bps=1800,
        )
        ent = BillingPlanEntitlement(
            id=str(uuid4()),
            plan_version_id=version.id,
            entitlement_key="ai_credits_monthly",
            value_type="int",
            value_json=250,
        )
        sub = BillingSubscription(
            id=str(uuid4()),
            company_id=company.id,
            plan_version_id=version.id,
            status=BillingSubscriptionStatus.ACTIVE,
            segment="solo",
            billing_interval="month",
        )
        session.add_all([company, user, membership, platform_admin, version, price, ent, sub])
        session.commit()
        context = SessionContext(
            user=user,
            company=company,
            membership=membership,
        )
        yield SimpleNamespace(
            session=session,
            company=company,
            user=user,
            membership=membership,
            platform_admin=platform_admin,
            context=context,
            plan_version=version,
            price=price,
            subscription=sub,
        )
    finally:
        session.close()
        engine.dispose()


def _configure_live_pinelabs(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("CASEOPS_PINE_LABS_ENV", "production")
    monkeypatch.setenv("CASEOPS_PINE_LABS_API_BASE_URL", "https://api.pluralonline.test")
    monkeypatch.setenv("CASEOPS_PINE_LABS_CLIENT_ID", "pl-client-id")
    monkeypatch.setenv("CASEOPS_PINE_LABS_CLIENT_SECRET", "pl-client-secret")
    monkeypatch.setenv("CASEOPS_PINE_LABS_MERCHANT_ID", "pl-merchant-01")
    monkeypatch.setenv(
        "CASEOPS_PINE_LABS_WEBHOOK_SECRET",
        base64.b64encode(b"local-test-webhook").decode("ascii"),
    )
    monkeypatch.setenv("CASEOPS_PINE_LABS_LIVE_CHECKOUT_ENABLED", "true")
    monkeypatch.setenv("CASEOPS_PINE_LABS_SUBSCRIPTIONS_ENABLED", "true")
    monkeypatch.setenv("CASEOPS_PINE_LABS_PAYMENT_ORDER_PATH", "/api/checkout/v1/orders")
    monkeypatch.setenv("CASEOPS_PINE_LABS_PAYMENT_LINK_PATH", "/api/pay/v1/paymentlink")
    get_settings.cache_clear()
    _BearerTokenCache.clear()


def test_pine_labs_parsers_signatures_and_redaction(monkeypatch: pytest.MonkeyPatch) -> None:
    # Status normalization branches
    assert _normalize_status("CREATED") == "created"
    assert _normalize_status("ORDER_PROCESSED") == "paid"
    assert _normalize_status("PAYMENT_PENDING") == "pending"
    assert _normalize_status("processing") == "pending"
    assert _normalize_status("partially_paid") == "partially_paid"
    assert _normalize_status("captured") == "paid"
    assert _normalize_status("REFUND_PROCESSED") == "refunded"
    assert _normalize_status("declined") == "failed"
    assert _normalize_status("PAYMENT_FAILED") == "failed"
    assert _normalize_status("cancelled") == "cancelled"
    assert _normalize_status("SUBSCRIPTION_CANCELLED") == "cancelled"
    assert _normalize_status("expired") == "expired"
    assert _normalize_status("mystery_state") == "unknown"

    # Mandate status normalization branches
    assert normalize_mandate_status("SUBSCRIPTION_ACTIVATED") == "active"
    assert normalize_mandate_status("SUBSCRIPTION_CREATED") == "pending"
    assert normalize_mandate_status("SUBSCRIPTION_PAUSED") == "paused"
    assert normalize_mandate_status("SUBSCRIPTION_HALTED") == "halted"
    assert normalize_mandate_status("revoked") == "cancelled"
    assert normalize_mandate_status("SUBSCRIPTION_COMPLETED") == "expired"
    assert normalize_mandate_status("unknown_mandate") == "pending"

    # Scalar / minor coercion & amount extraction
    assert _extract_first({"a": {"nested": 1}, "b": "  ok  "}, "a", "b") == "ok"
    assert _extract_first({"a": ""}, "a") is None
    assert _coerce_minor_value(None) is None
    assert _coerce_minor_value(True) is None
    assert _coerce_minor_value({"amount": "1180.50"}) == 118050
    assert _coerce_minor_value(12.6) == 13
    assert _coerce_minor_value("   ") is None
    assert _coerce_minor_value("not-a-num") is None
    assert _coerce_minor_value("2500") == 2500
    assert (
        _extract_amount_minor({"payments": ["skip", {"payment_amount": {"value": 50000}}]}) == 50000
    )
    assert _extract_amount_minor({}) == 0

    # Payment details across card, UPI, netbanking, wallet, autopay & acquirer RRN
    card_payload = {
        "payments": [
            {
                "id": "pay-card-1",
                "status": "PROCESSED",
                "payment_option": {"card_data": {"network_name": "VISA", "last4_digit": "4242"}},
                "acquirer_data": {"rrn": "RRN-CARD-1"},
            }
        ]
    }
    assert _extract_payment_details(card_payload) == (
        "CARD",
        "Visa •••• 4242",
        "RRN-CARD-1",
        "pay-card-1",
    )
    upi_payload = {
        "payment_id": "pay-upi-1",
        "payment_option": {"upi_details": {"txn_mode": "INTENT"}},
        "acquirer_rrn": "RRN-UPI-1",
    }
    assert _extract_payment_details(upi_payload) == (
        "UPI",
        "UPI (Intent)",
        "RRN-UPI-1",
        "pay-upi-1",
    )
    nb_payload = {"payment_option": {"netbanking_details": {"bank_code": "HDFC"}}}
    assert _extract_payment_details(nb_payload)[:2] == ("NETBANKING", "NetBanking")
    wallet_payload = {"payment_option": {"wallet_details": {"wallet_name": "PAYTM"}}}
    assert _extract_payment_details(wallet_payload)[:2] == ("WALLET", "Wallet (Paytm)")
    mandate_payload = {"payment_mode": "UPI_MANDATE"}
    assert _extract_payment_details(mandate_payload)[:2] == ("UPI_MANDATE", "UPI AutoPay")

    # Customer name & mobile normalization + redaction
    assert _split_customer_name(None) == ("CaseOps", "Customer")
    assert _split_customer_name("Solo") == ("Solo", "Customer")
    assert _split_customer_name("Asha Sharma") == ("Asha", "Sharma")
    assert _normalize_mobile_digits(None) is None
    assert _normalize_mobile_digits("+91 98765 43210") == ("91", "9876543210")
    assert _normalize_mobile_digits("9876543210") == ("91", "9876543210")
    assert _normalize_mobile_digits("1234") is None
    assert redact_provider_payload(
        {"card_number": "4111", "items": [{"upi_vpa": "a@upi", "ok": 1}]}
    ) == {
        "card_number": "[redacted]",
        "items": [{"upi_vpa": "[redacted]", "ok": 1}],
    }
    assert _signature_values(None) == []
    assert _signature_values("v1,abc=def; ,ghi")

    # Signatures: missing secret, legacy hex HMAC, return URL HMAC, Standard Webhooks v1
    monkeypatch.delenv("CASEOPS_PINE_LABS_WEBHOOK_SECRET", raising=False)
    monkeypatch.delenv("CASEOPS_PINE_LABS_CLIENT_SECRET", raising=False)
    get_settings.cache_clear()
    with pytest.raises(WebhookSecretNotConfigured):
        verify_pine_labs_signature(raw_body=b"{}", signature="x")
    with pytest.raises(WebhookSecretNotConfigured):
        verify_pine_labs_plural_signature(
            raw_body=b"{}", webhook_id="id1", webhook_timestamp="1", signature="v1,x"
        )
    assert verify_pine_labs_return_signature(params={"a": "1"}, signature="sig") is False

    raw_secret = "aabbccddeeff0011"
    monkeypatch.setenv("CASEOPS_PINE_LABS_WEBHOOK_SECRET", raw_secret)
    get_settings.cache_clear()
    body = b'{"event_type":"ORDER_PROCESSED"}'
    hex_sig = hmac.new(raw_secret.encode("utf-8"), body, hashlib.sha256).hexdigest()
    assert verify_pine_labs_signature(raw_body=body, signature=None) is False
    assert verify_pine_labs_signature(raw_body=body, signature=hex_sig) is True

    params = {"order_id": "ord-1", "status": "PROCESSED"}
    canonical = "order_id=ord-1&status=PROCESSED"
    ret_sig = hmac.new(
        bytes.fromhex(raw_secret), canonical.encode("utf-8"), hashlib.sha256
    ).hexdigest()
    assert verify_pine_labs_return_signature(params=params, signature=ret_sig) is True
    assert verify_pine_labs_return_signature(params=params, signature="BADSIG") is False

    now = datetime(2026, 12, 27, 12, 0, 0, tzinfo=UTC)
    ts = str(int(now.timestamp()))
    signed_content = f"msg_1.{ts}.".encode() + body
    b64_sig = base64.b64encode(
        hmac.new(raw_secret.encode("utf-8"), signed_content, hashlib.sha256).digest()
    ).decode("ascii")
    assert (
        verify_pine_labs_plural_signature(
            raw_body=body,
            webhook_id="msg_1",
            webhook_timestamp=ts,
            signature=f"v1,{b64_sig}",
            now=now,
        )
        is True
    )
    assert (
        verify_pine_labs_plural_signature(
            raw_body=body,
            webhook_id="",
            webhook_timestamp=ts,
            signature=f"v1,{b64_sig}",
            now=now,
        )
        is False
    )
    assert (
        verify_pine_labs_plural_signature(
            raw_body=body,
            webhook_id="msg_1",
            webhook_timestamp="not-int",
            signature=f"v1,{b64_sig}",
            now=now,
        )
        is False
    )
    assert (
        verify_pine_labs_plural_signature(
            raw_body=body,
            webhook_id="msg_1",
            webhook_timestamp=str(int((now - timedelta(hours=2)).timestamp())),
            signature=f"v1,{b64_sig}",
            now=now,
        )
        is False
    )
    assert (
        verify_pine_labs_plural_signature(
            raw_body=body,
            webhook_id="msg_1",
            webhook_timestamp=ts,
            signature="v1,wrongsig",
            now=now,
        )
        is False
    )


def test_pine_labs_gateway_client_v2_rest_methods(monkeypatch: pytest.MonkeyPatch) -> None:
    # Unconfigured error branches
    monkeypatch.delenv("CASEOPS_PINE_LABS_API_BASE_URL", raising=False)
    monkeypatch.delenv("CASEOPS_PINE_LABS_CLIENT_ID", raising=False)
    monkeypatch.delenv("CASEOPS_PINE_LABS_CLIENT_SECRET", raising=False)
    monkeypatch.delenv("CASEOPS_PINE_LABS_API_KEY", raising=False)
    monkeypatch.delenv("CASEOPS_PINE_LABS_API_SECRET", raising=False)
    get_settings.cache_clear()
    _BearerTokenCache.clear()
    unconfigured = PineLabsGatewayClient()
    with pytest.raises(HTTPException) as exc_url:
        unconfigured._build_url("/api/checkout/v1/orders")
    assert exc_url.value.status_code == 503
    with pytest.raises(HTTPException) as exc_tok:
        unconfigured._fetch_bearer_token()
    assert exc_tok.value.status_code == 503

    _configure_live_pinelabs(monkeypatch)
    client = PineLabsGatewayClient()

    # Token missing -> 502; token with invalid expires_at -> fallback 30m; 401 refresh retry
    token_calls = {"n": 0}
    post_401_once = {"done": False}
    req_401_once = {"done": False}

    def fake_post(url: str, *, json: dict[str, object], headers: dict[str, str], timeout: int):
        _ = headers, timeout
        if url.endswith("/api/auth/v1/token"):
            token_calls["n"] += 1
            if token_calls["n"] == 1:
                return _fake_response(200, {"access_token": ""})
            if token_calls["n"] == 2:
                return _fake_response(200, {"access_token": "tok-1", "expires_at": "invalid-date"})
            return _fake_response(
                200,
                {
                    "access_token": "tok-2",
                    "expires_at": (datetime.now(UTC) + timedelta(minutes=20)).isoformat(),
                },
            )
        if not post_401_once["done"]:
            post_401_once["done"] = True
            return _fake_response(401, {"error": "expired"})
        if url.endswith("/api/checkout/v1/orders"):
            return _fake_response(
                200,
                {
                    "data": {
                        "order_id": "v2-ord-1",
                        "redirect_url": "https://checkout.pluralonline.test/v2-ord-1",
                        "status": "CREATED",
                        "token": "chk-tok-1",
                    }
                },
            )
        if url.endswith("/api/pay/v1/paymentlink"):
            return _fake_response(
                200,
                {
                    "data": {
                        "payment_link_id": "pl-100",
                        "payment_link": "https://pay.pluralonline.test/pl-100",
                        "status": "CREATED",
                    }
                },
            )
        if url.endswith("/api/v1/customer"):
            if json.get("merchant_customer_reference") == "fail-cust":
                return _fake_response(200, {"data": {}})
            return _fake_response(200, {"data": {"customer_id": "cust-1", "status": "ACTIVE"}})
        if url.endswith("/ps/api/v1/public/plans"):
            if json.get("merchant_plan_reference") == "fail-plan":
                return _fake_response(200, {"data": {}})
            return _fake_response(200, {"data": {"plan_id": "plan-1", "status": "ACTIVE"}})
        if url.endswith("/ps/api/v1/public/subscriptions"):
            if json.get("merchant_subscription_reference") == "fail-sub":
                return _fake_response(200, {"data": {}})
            return _fake_response(
                200,
                {
                    "data": {
                        "subscription_id": "sub-1",
                        "order_id": "ord-sub-1",
                        "redirect_url": "https://mandate.pluralonline.test/sub-1",
                        "status": "CREATED",
                    }
                },
            )
        if "/subscriptions/sub-1/pause" in url:
            return _fake_response(200, {"data": {"subscription_id": "sub-1", "status": "PAUSED"}})
        if "/subscriptions/sub-1/resume" in url:
            return _fake_response(200, {"data": {"subscription_id": "sub-1", "status": "ACTIVE"}})
        if "/subscriptions/sub-1/cancel" in url:
            return _fake_response(
                200, {"data": {"subscription_id": "sub-1", "status": "CANCELLED"}}
            )
        if "/presentations" in url or "/notify" in url or "/execute" in url:
            return _fake_response(200, {"data": {"presentation_id": "pres-1", "status": "PENDING"}})
        if "/refunds/" in url:
            return _fake_response(
                200,
                {
                    "data": {
                        "refund_id": "ref-1",
                        "status": "PROCESSED",
                        "order_amount": {"value": 5000},
                    }
                },
            )
        return _fake_response(200, {"ok": True})

    def fake_request_with_retries(method: str, url: str, **kwargs):
        _ = method, kwargs
        if not req_401_once["done"]:
            req_401_once["done"] = True
            return _fake_response(401, {"error": "expired"})
        if url.endswith("/notify") or url.endswith("/cancel"):
            return _fake_response(200, {"status": "ok"})
        if "/orders/" in url or "/paymentlink/pl-100" in url:
            return _fake_response(
                200,
                {
                    "data": {
                        "order_id": "v2-ord-1",
                        "status": "PROCESSED",
                        "order_amount": {"value": 118000, "currency": "INR"},
                        "payments": [
                            {"id": "pay-1", "status": "PROCESSED", "payment_method": "UPI"}
                        ],
                    }
                },
            )
        if "/subscriptions/sub-1" in url:
            return _fake_response(200, {"data": {"subscription_id": "sub-1", "status": "ACTIVE"}})
        if "/settlements/v1/list" in url:
            return _fake_response(
                200,
                {
                    "data": [
                        "ignore-non-dict",
                        {"bank_name": "missing-utr"},
                        {
                            "utr_number": "UTR-BATCH-1",
                            "settled_date": "2026-12-27",
                            "bank_name": "HDFC",
                            "total_settled_amount": 1150.00,
                            "actual_transaction_amount": 1180.00,
                            "total_mdr_amount": 25.42,
                            "total_gst_amount": 4.58,
                            "total_deduction_amount": 30.00,
                            "total_transaction_count": 1,
                        },
                    ]
                },
            )
        if "/settlements/v1/detail/" in url:
            return _fake_response(
                200,
                {
                    "data": {
                        "utr_number": "UTR-BATCH-1",
                        "settled_date": "2026-12-27",
                        "bank_name": "HDFC",
                        "total_settled_amount": 1150.00,
                        "total_transaction_count": 1,
                        "transactions": [
                            {
                                "order_id": "v2-ord-1",
                                "transaction_amount": 1180.00,
                                "mdr_amount": 25.42,
                                "gst_amount": 4.58,
                                "settled_amount": 1150.00,
                            }
                        ],
                    }
                },
            )
        return _fake_response(200, {"status": "ok"})

    def fake_httpx_request(method: str, url: str, **kwargs):
        assert method.upper() in {"POST", "PATCH", "PUT"}
        if "/paymentlink/" in url and (url.endswith("/notify") or url.endswith("/cancel")):
            return _fake_response(200, {"status": "ok"})
        body_json = kwargs.pop("json", {})
        return fake_post(url, json=body_json, **kwargs)

    monkeypatch.setattr(httpx, "post", fake_post)
    monkeypatch.setattr(httpx, "request", fake_httpx_request)
    monkeypatch.setattr(pine_labs_mod, "request_with_retries", fake_request_with_retries)

    with pytest.raises(HTTPException) as exc_bad_tok:
        client._fetch_bearer_token()
    assert exc_bad_tok.value.status_code == 502

    order_res = client.create_checkout_order(
        merchant_order_id="co-ord-1",
        amount_minor=118000,
        currency="INR",
        customer_name="Asha Partner",
        customer_email="partner@acme-legal.in",
        customer_phone="+919876543210",
        description="Wallet load",
        return_url="https://caseops.ai/app/admin/billing",
        customer_id="cust-1",
        gstin="09AANCM5923C1ZD",
        merchant_metadata={"env": "test"},
    )
    assert order_res.provider_order_id == "v2-ord-1"
    assert order_res.checkout_token == "chk-tok-1"

    status_res = client.fetch_order_status(order_id="v2-ord-1")
    assert status_res.status == "paid"
    link_res = client.create_payment_link(
        merchant_order_id="co-link-1",
        amount_minor=118000,
        currency="INR",
        customer_name="Asha Partner",
        customer_email="partner@acme-legal.in",
        customer_phone="9876543210",
        description="Pending invoice",
        return_url="https://caseops.ai/app/admin/billing",
        webhook_url="https://api.caseops.ai/api/payments/pine-labs/webhook",
        gstin="09AANCM5923C1ZD",
        merchant_metadata={"inv": "1"},
    )
    assert link_res.provider_link_id == "pl-100"
    assert client.resend_payment_link_notification(payment_link_id="pl-100")["status"] == "ok"
    assert client.cancel_payment_link(payment_link_id="pl-100")["status"] == "ok"
    assert client.fetch_payment_status(provider_order_id="pl-100").status == "paid"
    assert client.fetch_payment_status(provider_order_id="v2-ord-1").status == "paid"

    cust = client.create_customer(
        merchant_customer_reference="co-acme",
        customer_name="Asha Partner",
        customer_email="partner@acme-legal.in",
        customer_phone="9876543210",
        billing_address={"city": "Noida"},
    )
    assert cust.customer_id == "cust-1"
    with pytest.raises(HTTPException):
        client.create_customer(
            merchant_customer_reference="fail-cust",
            customer_name="Asha",
            customer_email=None,
            customer_phone=None,
        )

    plan_res = client.create_subscription_plan(
        merchant_plan_reference="co-plan-1",
        plan_name="Solo Pro",
        plan_description="Monthly",
        frequency="Month",
        amount_minor=235882,
        max_limit_amount_minor=471764,
        initial_debit_amount_minor=235882,
        merchant_metadata={"tier": "solo"},
    )
    assert plan_res.plan_id == "plan-1"
    with pytest.raises(HTTPException):
        client.create_subscription_plan(
            merchant_plan_reference="fail-plan",
            plan_name="X",
            plan_description="X",
            frequency="Month",
            amount_minor=100,
            max_limit_amount_minor=200,
        )

    sub_res = client.create_subscription(
        merchant_subscription_reference="co-sub-1",
        plan_id="plan-1",
        customer_id="cust-1",
        callback_url="https://caseops.ai/app/admin/billing",
        merchant_metadata={"a": "b"},
    )
    assert sub_res.subscription_id == "sub-1"
    with pytest.raises(HTTPException):
        client.create_subscription(
            merchant_subscription_reference="fail-sub",
            plan_id="plan-1",
            customer_id="cust-1",
            callback_url="https://caseops.ai/app/admin/billing",
        )

    assert client.fetch_subscription(subscription_id="sub-1").mandate_status == "active"
    assert client.pause_subscription(subscription_id="sub-1").mandate_status == "paused"
    assert client.resume_subscription(subscription_id="sub-1").mandate_status == "active"
    assert client.cancel_subscription(subscription_id="sub-1").mandate_status == "cancelled"

    due = datetime.now(UTC) + timedelta(days=2)
    assert (
        client.create_subscription_presentation(
            subscription_id="sub-1",
            merchant_presentation_reference="pres-ref-1",
            amount_minor=118000,
            due_date=due,
        ).presentation_id
        == "pres-1"
    )
    assert (
        client.send_subscription_pre_debit_notification(
            subscription_id="sub-1",
            merchant_presentation_reference="pres-ref-1",
            amount_minor=118000,
            due_date=due,
        ).presentation_id
        == "pres-1"
    )
    assert (
        client.execute_subscription_debit(
            presentation_id="pres-1",
            merchant_presentation_reference="pres-ref-1",
        ).presentation_id
        == "pres-1"
    )
    refund_res = client.create_refund(
        order_id="v2-ord-1",
        merchant_refund_reference="ref-1",
        amount_minor=5000,
        reason="Duplicate charge",
    )
    assert refund_res.refund_id == "ref-1"

    batches = client.list_settlements(start_date="2026-12-20", end_date="2026-12-27")
    assert len(batches) == 1 and batches[0].utr_number == "UTR-BATCH-1"
    detail = client.get_settlement_by_utr(utr="UTR-BATCH-1")
    assert len(detail.transactions) == 1


def test_wallet_invoicing_live_flows_emails_and_mandate_webhooks(
    in_memory_db, monkeypatch: pytest.MonkeyPatch
) -> None:
    session: Session = in_memory_db.session
    company = in_memory_db.company
    context = in_memory_db.context
    platform_admin = in_memory_db.platform_admin

    # Helpers: timestamp, Indian currency words (crore/lakh/thousand/paise), GST/PAN validation
    assert wallet_mod.format_ist_timestamp(None) == ""
    assert wallet_mod.inr_amount_in_words(0) == "Rupees Zero Only"
    assert wallet_mod.inr_amount_in_words(50) == "Rupees Zero and Fifty Paise Only"
    assert "Crore" in wallet_mod.inr_amount_in_words(12345678950)
    assert "Lakh" in wallet_mod.inr_amount_in_words(23456789)
    assert "Twenty Five" in wallet_mod.inr_amount_in_words(2500)

    # Seller profile auto-seed + invalid GSTIN rejection + buyer billing profile validation
    seller = wallet_mod.get_active_seller_profile(session)
    assert seller.legal_name == "Orchestrum Technologies LLP"
    with pytest.raises(HTTPException) as exc_seller:
        wallet_mod.upsert_seller_profile(
            session,
            legal_name="Bad Co",
            trade_name="Bad",
            gstin="INVALID",
            pan=None,
            state_name="UP",
            state_code="09",
            sac_code="998314",
            registered_address="Noida",
            billing_email="a@b.com",
            reason="test",
            platform_admin=platform_admin,
            context=context,
        )
    assert exc_seller.value.status_code == 400

    for bad_kwargs in (
        {"gstin": "BADGSTIN"},
        {"pan": "BADPAN"},
        {"billing_mode": "invalid_mode"},
        {"low_balance_alert_minor": -100},
    ):
        with pytest.raises(HTTPException) as exc_acct:
            wallet_mod.update_billing_account(session, context=context, **bad_kwargs)
        assert exc_acct.value.status_code == 400

    acct = wallet_mod.update_billing_account(
        session,
        context=context,
        billing_name="Acme Legal LLP",
        billing_email="accounts@acme-legal.in",
        billing_phone="+919876543210",
        gstin="",
        pan="",
        billing_state="Maharashtra",
        billing_address={"line1": "Nariman Point", "city": "Mumbai"},
        billing_mode="hybrid",
        low_balance_alert_minor=25000,
    )
    assert acct.billing_state_code == "27"
    assert acct.billing_address_json == {"line1": "Nariman Point", "city": "Mumbai"}

    # Live Pine Labs wallet top-up (hosted order path AND payment link fallback path)
    _configure_live_pinelabs(monkeypatch)
    monkeypatch.setattr(
        PineLabsGatewayClient,
        "create_checkout_order",
        lambda self, **kwargs: PineLabsCreatePaymentLinkResult(
            provider_order_id="pl-live-order-1",
            payment_url="https://checkout.pluralonline.test/live-1",
            provider_reference=kwargs["merchant_order_id"],
            status="created",
            raw_payload={"order_id": "pl-live-order-1"},
        ),
    )
    live_checkout = wallet_mod.create_wallet_topup_checkout(
        session, context=context, amount_minor=100000, client_platform="web"
    )
    assert live_checkout.provider_order_id == "pl-live-order-1"
    assert live_checkout.total_amount_minor == 118000

    monkeypatch.setenv("CASEOPS_PINE_LABS_PAYMENT_ORDER_PATH", "")
    get_settings.cache_clear()
    monkeypatch.setattr(
        PineLabsGatewayClient,
        "create_payment_link",
        lambda self, **kwargs: PineLabsCreatePaymentLinkResult(
            provider_order_id="pl-link-wallet-2",
            provider_link_id="pl-link-wallet-2",
            payment_url="https://pay.pluralonline.test/wallet-2",
            provider_reference=kwargs["merchant_order_id"],
            status="created",
            raw_payload={"payment_link_id": "pl-link-wallet-2"},
        ),
    )
    live_link_checkout = wallet_mod.create_wallet_topup_checkout(
        session, context=context, amount_minor=50000, client_platform="android"
    )
    assert live_link_checkout.provider_order_id == "pl-link-wallet-2"

    # Build usage narration with real Matter, TrackedCase, actor membership & extra
    matter = Matter(
        id=str(uuid4()),
        company_id=company.id,
        matter_code="WP-42",
        title="Acme vs State",
        practice_area="Constitutional",
        forum_level="high_court",
        status="active",
    )
    tracked = TrackedCase(
        id=str(uuid4()),
        company_id=company.id,
        provider="ecourts",
        identity_key="DLHC010000422026",
        cnr_number="DLHC010000422026",
        case_title="Acme vs State",
    )
    session.add_all([matter, tracked])
    session.flush()
    narration = wallet_mod.build_usage_narration(
        session,
        purpose_or_feature="draft_generation",
        credits=2,
        matter_id=matter.id,
        tracked_case_id=tracked.id,
        actor_membership_id=in_memory_db.membership.id,
        extra="Writ Petition",
    )
    assert "WP-42" in narration and "DLHC010000422026" in narration and "Asha Partner" in narration

    # Wallet debit errors (non-positive + insufficient) + filtered ledger search
    with pytest.raises(ValueError):
        wallet_mod.debit_wallet_for_usage(
            session, company_id=company.id, amount_minor=0, narration="x", category="ai_usage"
        )
    acct.wallet_balance_minor = 10000
    session.add(acct)
    session.flush()
    wallet_mod.debit_wallet_for_usage(
        session,
        company_id=company.id,
        amount_minor=2500,
        narration=narration,
        category="ai_usage",
        actor_membership_id=in_memory_db.membership.id,
        matter_id=matter.id,
        reference_code="REF-99",
    )
    filtered = wallet_mod.list_wallet_ledger(
        session, company=company, direction="debit", category="ai_usage", search="WP-42"
    )
    assert len(filtered["entries"]) == 1
    assert filtered["entries"][0]["matter_reference"].startswith("WP-42")
    assert filtered["entries"][0]["actor_name"] == "Asha Partner"

    # Existing pending invoice settlement (partial then full) + SendGrid email dispatch
    pending_inv = BillingManualInvoice(
        id=str(uuid4()),
        company_id=company.id,
        invoice_number="CO-INV-FY2627-9001",
        invoice_type="manual",
        amount_minor=100000,
        tax_amount_minor=18000,
        amount_received_minor=0,
        currency="INR",
        status="issued",
        issued_on=date(2026, 12, 27),
        due_on=date(2027, 1, 3),
    )
    session.add(pending_inv)
    session.flush()

    partial_order = BillingPaymentOrder(
        id=str(uuid4()),
        company_id=company.id,
        invoice_id=pending_inv.id,
        provider="pine_labs_plural",
        merchant_reference="MERCH-PARTIAL-1",
        provider_order_id="pl-part-1",
        amount_minor=50000,
        tax_amount_minor=9000,
        amount_paid_minor=59000,
        currency="INR",
        status=BillingPaymentOrderStatus.PAID,
        payment_mode="UPI",
        acquirer_rrn="RRN-PART-1",
    )
    session.add(partial_order)
    session.flush()
    settled_partial = wallet_mod.issue_saas_invoice_for_payment(
        session, order=partial_order, checkout=None
    )
    assert settled_partial.status == "partially_paid" and settled_partial.receipt_number

    full_order = BillingPaymentOrder(
        id=str(uuid4()),
        company_id=company.id,
        invoice_id=pending_inv.id,
        provider="pine_labs_plural",
        merchant_reference="MERCH-FULL-1",
        provider_order_id="pl-full-1",
        amount_minor=100000,
        tax_amount_minor=18000,
        amount_paid_minor=118000,
        currency="INR",
        status=BillingPaymentOrderStatus.PAID,
        payment_mode="CARD",
        acquirer_rrn="RRN-FULL-1",
    )
    session.add(full_order)
    session.flush()
    settled_full = wallet_mod.issue_saas_invoice_for_payment(
        session, order=full_order, checkout=None
    )
    assert settled_full.status == "paid" and settled_full.igst_amount_minor == 18000

    # Email dispatch branches: suppressed, missing email, missing SendGrid, success & failure
    monkeypatch.setenv("CASEOPS_SENDGRID_API_KEY", "sg-test-key")
    monkeypatch.setenv("CASEOPS_SENDGRID_SENDER_EMAIL", "billing@caseops.ai")
    get_settings.cache_clear()
    ok_sup, err_sup = wallet_mod.dispatch_billing_email_best_effort(
        session, invoice=settled_full, company=company, kind="payment_receipt"
    )
    assert not ok_sup and err_sup == "pytest_email_suppressed"

    monkeypatch.setenv("CASEOPS_ALLOW_TEST_BILLING_EMAIL", "1")
    monkeypatch.setattr(
        wallet_mod,
        "_send_via_sendgrid_with_attachments",
        lambda **kwargs: (True, "sg-msg-1", None),
    )
    ok_rcp, err_rcp = wallet_mod.dispatch_billing_email_best_effort(
        session, invoice=settled_full, company=company, kind="payment_receipt"
    )
    assert ok_rcp and err_rcp is None and settled_full.receipt_emailed_at is not None

    settled_full.payment_link_url = "https://pay.pluralonline.test/inv-9001"
    ok_inv, err_inv = wallet_mod.dispatch_billing_email_best_effort(
        session, invoice=settled_full, company=company, kind="invoice_pending"
    )
    assert ok_inv and err_inv is None

    monkeypatch.setattr(
        wallet_mod,
        "_send_via_sendgrid_with_attachments",
        lambda **kwargs: (False, None, "sendgrid_500"),
    )
    ok_fail, err_fail = wallet_mod.dispatch_billing_email_best_effort(
        session, invoice=settled_full, company=company, kind="invoice_pending"
    )
    assert not ok_fail and err_fail == "sendgrid_500"

    # Live UPI AutoPay mandate create + manage (pause/resume/cancel/sync) + 404 when absent
    with pytest.raises(HTTPException) as exc_nomandate:
        wallet_mod.manage_upi_mandate(session, context=context, action="pause")
    assert exc_nomandate.value.status_code == 404

    monkeypatch.setattr(
        PineLabsGatewayClient,
        "create_customer",
        lambda self, **kwargs: PineLabsCustomerResult(
            customer_id="cust-live-1", status="ACTIVE", raw_payload={}
        ),
    )
    monkeypatch.setattr(
        PineLabsGatewayClient,
        "create_subscription_plan",
        lambda self, **kwargs: PineLabsSubscriptionPlanResult(
            plan_id="plan-live-1", status="ACTIVE", raw_payload={}
        ),
    )
    monkeypatch.setattr(
        PineLabsGatewayClient,
        "create_subscription",
        lambda self, **kwargs: PineLabsSubscriptionResult(
            subscription_id="sub-live-1",
            order_id="ord-live-sub-1",
            redirect_url="https://mandate.pluralonline.test/sub-live-1",
            status="CREATED",
            mandate_status="pending",
            raw_payload={"subscription_id": "sub-live-1"},
        ),
    )
    monkeypatch.setattr(
        PineLabsGatewayClient,
        "pause_subscription",
        lambda self, **kwargs: PineLabsSubscriptionResult(
            subscription_id="sub-live-1",
            order_id=None,
            redirect_url=None,
            status="PAUSED",
            mandate_status="paused",
            raw_payload={},
        ),
    )
    monkeypatch.setattr(
        PineLabsGatewayClient,
        "resume_subscription",
        lambda self, **kwargs: PineLabsSubscriptionResult(
            subscription_id="sub-live-1",
            order_id=None,
            redirect_url=None,
            status="ACTIVE",
            mandate_status="active",
            raw_payload={},
        ),
    )
    monkeypatch.setattr(
        PineLabsGatewayClient,
        "cancel_subscription",
        lambda self, **kwargs: PineLabsSubscriptionResult(
            subscription_id="sub-live-1",
            order_id=None,
            redirect_url=None,
            status="CANCELLED",
            mandate_status="cancelled",
            raw_payload={},
        ),
    )
    monkeypatch.setattr(
        PineLabsGatewayClient,
        "fetch_subscription",
        lambda self, **kwargs: PineLabsSubscriptionResult(
            subscription_id="sub-live-1",
            order_id=None,
            redirect_url=None,
            status="ACTIVE",
            mandate_status="active",
            raw_payload={},
        ),
    )
    mandate_chk = wallet_mod.create_upi_mandate_subscription_checkout(
        session, context=context, plan_code="solo_pro", interval="month", client_platform="web"
    )
    assert mandate_chk.provider_order_id == "ord-live-sub-1"

    assert (
        wallet_mod.manage_upi_mandate(session, context=context, action="pause").mandate_status
        == "paused"
    )
    assert (
        wallet_mod.manage_upi_mandate(session, context=context, action="resume").mandate_status
        == "active"
    )
    assert (
        wallet_mod.manage_upi_mandate(session, context=context, action="sync").mandate_status
        == "active"
    )
    assert (
        wallet_mod.manage_upi_mandate(session, context=context, action="cancel").mandate_status
        == "cancelled"
    )

    # Subscription webhook lifecycle branches (paused, resumed, cancelled, halted, completed)
    ev = BillingProviderEvent(
        id=str(uuid4()),
        provider="pine_labs_plural",
        provider_event_id="ev-sub-1",
        event_type="SUBSCRIPTION_PAUSED",
        processing_status="received",
        provider_subscription_id="sub-live-1",
        payload_json={},
    )
    session.add(ev)
    session.flush()
    for ev_type, expected_status in (
        ("SUBSCRIPTION_PAUSED", BillingMandateStatus.PAUSED),
        ("SUBSCRIPTION_RESUMED", BillingMandateStatus.ACTIVE),
        ("SUBSCRIPTION_CANCELLED", BillingMandateStatus.CANCELLED),
        ("SUBSCRIPTION_HALTED", BillingMandateStatus.HALTED),
        ("SUBSCRIPTION_COMPLETED", BillingMandateStatus.EXPIRED),
    ):
        handled = wallet_mod.handle_subscription_webhook_event(
            session,
            event=ev,
            payload={"event_type": ev_type},
            result=PineLabsPaymentStatusResult(
                provider_order_id="ord-renew-" + ev_type,
                provider_reference="ref-" + ev_type,
                status="paid" if ev_type == "SUBSCRIPTION_COMPLETED" else "pending",
                amount_received_minor=235882,
                event_type=ev_type,
                provider_subscription_id="sub-live-1",
                raw_payload={},
            ),
        )
        assert handled is True
        sub_row = session.query(BillingSubscription).filter_by(company_id=company.id).one()
        assert sub_row.mandate_status == expected_status

    assert (
        wallet_mod.handle_subscription_webhook_event(
            session,
            event=ev,
            payload={},
            result=PineLabsPaymentStatusResult(
                provider_order_id=None,
                provider_reference=None,
                status="pending",
                amount_received_minor=0,
                provider_subscription_id="nonexistent-sub",
                raw_payload={},
            ),
        )
        is False
    )


def test_reconciliation_settlements_exceptions_and_reprocess(
    in_memory_db, monkeypatch: pytest.MonkeyPatch
) -> None:
    session: Session = in_memory_db.session
    company = in_memory_db.company
    context = in_memory_db.context
    platform_admin = in_memory_db.platform_admin

    # Pure helper branches
    assert recon_mod._coerce_txn_minor(None) == 0
    assert recon_mod._coerce_txn_minor(True) == 0
    assert recon_mod._coerce_txn_minor({"value": "100.25"}) == 10025
    assert recon_mod._coerce_txn_minor(10.4) == 10
    assert recon_mod._coerce_txn_minor("   ") == 0
    assert recon_mod._coerce_txn_minor("bad") == 0
    assert recon_mod._coerce_txn_minor("500") == 500
    assert recon_mod._parse_date(None) is None
    assert recon_mod._parse_date("not-a-date") is None
    assert recon_mod._parse_date("2026-12-27T10:00:00Z") == date(2026, 12, 27)
    assert (
        recon_mod._match_payment_order(session, provider_order_id=None, provider_payment_id=None)
        is None
    )

    # Create stale orphan order, live-poll failed order, live-poll stale pending order
    old_ts = datetime.now(UTC) - timedelta(hours=48)
    chk_orphan = BillingCheckoutSession(
        id=str(uuid4()),
        company_id=company.id,
        checkout_type="wallet_topup",
        status=BillingCheckoutStatus.PAYMENT_PENDING,
        amount_minor=10000,
        tax_amount_minor=1800,
        total_amount_minor=11800,
        currency="INR",
    )
    ord_orphan = BillingPaymentOrder(
        id=str(uuid4()),
        company_id=company.id,
        checkout_session_id=chk_orphan.id,
        provider="pine_labs_plural",
        merchant_reference="M-ORPHAN",
        amount_minor=10000,
        tax_amount_minor=1800,
        currency="INR",
        status=BillingPaymentOrderStatus.PENDING,
        created_at=old_ts,
    )
    chk_fail = BillingCheckoutSession(
        id=str(uuid4()),
        company_id=company.id,
        checkout_type="wallet_topup",
        status=BillingCheckoutStatus.PAYMENT_PENDING,
        amount_minor=20000,
        tax_amount_minor=3600,
        total_amount_minor=23600,
        currency="INR",
    )
    ord_fail = BillingPaymentOrder(
        id=str(uuid4()),
        company_id=company.id,
        checkout_session_id=chk_fail.id,
        provider="pine_labs_plural",
        merchant_reference="M-FAIL",
        provider_order_id="pl-fail-1",
        amount_minor=20000,
        tax_amount_minor=3600,
        currency="INR",
        status=BillingPaymentOrderStatus.PENDING,
        created_at=old_ts,
    )
    chk_exp = BillingCheckoutSession(
        id=str(uuid4()),
        company_id=company.id,
        checkout_type="wallet_topup",
        status=BillingCheckoutStatus.PAYMENT_PENDING,
        amount_minor=30000,
        tax_amount_minor=5400,
        total_amount_minor=35400,
        currency="INR",
    )
    ord_exp = BillingPaymentOrder(
        id=str(uuid4()),
        company_id=company.id,
        checkout_session_id=chk_exp.id,
        provider="pine_labs_plural",
        merchant_reference="M-EXP",
        provider_order_id="pl-exp-1",
        amount_minor=30000,
        tax_amount_minor=5400,
        currency="INR",
        status=BillingPaymentOrderStatus.PENDING,
        created_at=old_ts,
    )
    inv_matched = BillingManualInvoice(
        id=str(uuid4()),
        company_id=company.id,
        invoice_number="CO-INV-FY2627-9500",
        invoice_type="manual",
        amount_minor=100000,
        tax_amount_minor=18000,
        amount_received_minor=118000,
        currency="INR",
        status="paid",
        issued_on=date(2026, 12, 27),
    )
    ord_paid = BillingPaymentOrder(
        id=str(uuid4()),
        company_id=company.id,
        invoice_id=inv_matched.id,
        provider="pine_labs_plural",
        merchant_reference="M-PAID",
        provider_order_id="pl-paid-1",
        provider_payment_id="pay-paid-1",
        amount_minor=100000,
        tax_amount_minor=18000,
        amount_paid_minor=118000,
        currency="INR",
        status=BillingPaymentOrderStatus.PAID,
    )
    sub_live = in_memory_db.subscription
    sub_live.provider = "pine_labs_plural"
    sub_live.provider_subscription_id = "sub-recon-1"
    sub_live.mandate_status = BillingMandateStatus.PENDING
    inv_unemailed = BillingManualInvoice(
        id=str(uuid4()),
        company_id=company.id,
        invoice_number="CO-INV-FY2627-9501",
        invoice_type="manual",
        amount_minor=50000,
        tax_amount_minor=9000,
        amount_received_minor=0,
        currency="INR",
        status="issued",
        issued_on=date(2026, 12, 27),
        due_on=date(2027, 1, 5),
    )
    session.add_all(
        [
            chk_orphan,
            ord_orphan,
            chk_fail,
            ord_fail,
            chk_exp,
            ord_exp,
            inv_matched,
            ord_paid,
            sub_live,
            inv_unemailed,
        ]
    )
    session.commit()

    # Disabled mode returns zero counts immediately
    monkeypatch.setenv("CASEOPS_PINE_LABS_ENV", "disabled")
    get_settings.cache_clear()
    assert recon_mod.sync_pine_labs_settlements(session)["batches_fetched"] == 0

    _configure_live_pinelabs(monkeypatch)
    monkeypatch.setattr(
        PineLabsGatewayClient,
        "fetch_payment_status",
        lambda self, *, provider_order_id: PineLabsPaymentStatusResult(
            provider_order_id=provider_order_id,
            provider_reference=provider_order_id,
            status="failed" if provider_order_id == "pl-fail-1" else "pending",
            amount_received_minor=0,
            raw_payload={},
        ),
    )
    monkeypatch.setattr(
        PineLabsGatewayClient,
        "list_settlements",
        lambda self, **kwargs: [
            PineLabsSettlementBatch(
                utr_number="UTR-EXC-1",
                settled_date="2026-12-27",
                bank_name="HDFC",
                total_amount_minor=110000,
                actual_transaction_amount_minor=125000,
                total_deduction_amount_minor=9500,
                total_transactions_count=2,
                transactions=[],
                raw_payload={"utr": "UTR-EXC-1"},
            )
        ],
    )
    monkeypatch.setattr(
        PineLabsGatewayClient,
        "get_settlement_by_utr",
        lambda self, *, utr: PineLabsSettlementBatch(
            utr_number=utr,
            settled_date="2026-12-27",
            bank_name="HDFC",
            total_amount_minor=110000,
            actual_transaction_amount_minor=125000,
            total_deduction_amount_minor=9500,
            total_transactions_count=2,
            transactions=[
                {
                    "order_id": "unknown-ord-999",
                    "amount": 10000,
                    "fee_amount": 0,
                    "tax_amount": 0,
                },
                {
                    "order_id": "pl-paid-1",
                    "payment_id": "pay-paid-1",
                    "amount": 115000,  # amount_mismatch vs 118000
                    "mdr_amount": 9000,  # provider_fee_mismatch
                    "gst_on_fee": 500,  # tax_mismatch vs round(9000*0.18)=1620
                },
            ],
            raw_payload={"utr": utr},
        ),
    )
    monkeypatch.setattr(
        PineLabsGatewayClient,
        "fetch_subscription",
        lambda self, *, subscription_id: PineLabsSubscriptionResult(
            subscription_id=subscription_id,
            order_id=None,
            redirect_url=None,
            status="ACTIVE",
            mandate_status="active",
            raw_payload={},
        ),
    )
    monkeypatch.setattr(
        PineLabsGatewayClient,
        "create_payment_link",
        lambda self, **kwargs: PineLabsCreatePaymentLinkResult(
            provider_order_id="pl-inv-link-9501",
            provider_link_id="pl-inv-link-9501",
            payment_url="https://pay.pluralonline.test/inv-9501",
            provider_reference=kwargs["merchant_order_id"],
            status="created",
            raw_payload={},
        ),
    )

    summary = recon_mod.run_full_reconciliation(
        session,
        days_back=7,
        context=context,
        platform_admin=platform_admin,
    )
    assert summary["pending_orders"]["failed"] == 1
    assert summary["pending_orders"]["expired"] == 2
    assert summary["settlements"]["matched"] == 1
    assert summary["settlements"]["exceptions"] == 4
    assert summary["mandates_and_invoices"]["mandates_synced"] == 1
    assert summary["mandates_and_invoices"]["pending_invoices_notified"] == 1

    # Duplicate UTR import is skipped idempotently
    assert recon_mod.sync_pine_labs_settlements(session)["rows_imported"] == 0

    # Resolve exception error paths & valid resolution
    with pytest.raises(HTTPException) as exc_404:
        recon_mod.resolve_reconciliation_exception(
            session,
            exception_id="missing-id",
            resolution_notes="n/a",
            resolution_status="resolved",
            context=context,
            platform_admin=platform_admin,
        )
    assert exc_404.value.status_code == 404

    exc_row = session.query(BillingReconciliationException).first()
    assert exc_row is not None
    with pytest.raises(HTTPException) as exc_400:
        recon_mod.resolve_reconciliation_exception(
            session,
            exception_id=exc_row.id,
            resolution_notes="bad status",
            resolution_status="reopen",
            context=context,
            platform_admin=platform_admin,
        )
    assert exc_400.value.status_code == 400
    resolved = recon_mod.resolve_reconciliation_exception(
        session,
        exception_id=exc_row.id,
        resolution_notes="Verified UTR",
        resolution_status="ignored",
        context=context,
        platform_admin=platform_admin,
    )
    assert resolved["status"] == "ignored"

    # Reprocess provider event: 404, order match, subscription match, and ignored fallback
    with pytest.raises(HTTPException) as exc_ev404:
        recon_mod.reprocess_provider_event_now(
            session,
            event_id="no-such-ev",
            reason="retry",
            context=context,
            platform_admin=platform_admin,
        )
    assert exc_ev404.value.status_code == 404

    ev_order = BillingProviderEvent(
        id=str(uuid4()),
        provider="pine_labs_plural",
        provider_event_id="ev-ord-reproc",
        event_type="ORDER_PROCESSED",
        processing_status="failed",
        provider_order_id="pl-paid-1",
        payload_json={
            "event_type": "ORDER_PROCESSED",
            "data": {"order_id": "pl-paid-1", "status": "PROCESSED"},
        },
    )
    ev_sub = BillingProviderEvent(
        id=str(uuid4()),
        provider="pine_labs_plural",
        provider_event_id="ev-sub-reproc",
        event_type="SUBSCRIPTION_PAUSED",
        processing_status="failed",
        provider_subscription_id="sub-recon-1",
        payload_json={
            "event_type": "SUBSCRIPTION_PAUSED",
            "data": {"subscription_id": "sub-recon-1"},
        },
    )
    ev_none = BillingProviderEvent(
        id=str(uuid4()),
        provider="pine_labs_plural",
        provider_event_id="ev-none-reproc",
        event_type="UNKNOWN_EVENT",
        processing_status="failed",
        payload_json={"event_type": "UNKNOWN_EVENT"},
    )
    session.add_all([ev_order, ev_sub, ev_none])
    session.commit()

    monkeypatch.setattr(saas_billing_mod, "apply_billing_payment_result", lambda *a, **kw: None)
    assert (
        recon_mod.reprocess_provider_event_now(
            session,
            event_id=ev_order.id,
            reason="reprocess order",
            context=context,
            platform_admin=platform_admin,
        )["status"]
        == "processed"
    )
    assert (
        recon_mod.reprocess_provider_event_now(
            session,
            event_id=ev_sub.id,
            reason="reprocess sub",
            context=context,
            platform_admin=platform_admin,
        )["status"]
        == "processed"
    )
    assert (
        recon_mod.reprocess_provider_event_now(
            session,
            event_id=ev_none.id,
            reason="reprocess orphan",
            context=context,
            platform_admin=platform_admin,
        )["status"]
        == "ignored"
    )


def test_pine_labs_canonical_urls_non_local_mock_guard_rest_and_settlement_retry(
    in_memory_db, monkeypatch: pytest.MonkeyPatch
) -> None:
    session: Session = in_memory_db.session

    # 1. Canonical official Plural V2 URLs for production & UAT (never api.pluralonline.com).
    monkeypatch.delenv("CASEOPS_PINE_LABS_API_BASE_URL", raising=False)
    monkeypatch.setenv("CASEOPS_PINE_LABS_ENV", "production")
    get_settings.cache_clear()
    assert pine_labs_mod.resolve_pine_labs_api_base_url(get_settings()) == "https://api.pluralpay.in"

    monkeypatch.setenv("CASEOPS_PINE_LABS_ENV", "uat")
    get_settings.cache_clear()
    assert (
        pine_labs_mod.resolve_pine_labs_api_base_url(get_settings())
        == "https://pluraluat.v2.pinepg.in"
    )

    # 2. Non-local CASEOPS_ENV refuses mock Pine Labs mode (fail-closed startup fence).
    monkeypatch.setenv("CASEOPS_ENV", "cloud")
    monkeypatch.setenv("CASEOPS_AUTH_SECRET", "unit-test-" + ("a" * 36))
    monkeypatch.setenv("CASEOPS_AUTO_MIGRATE", "false")
    monkeypatch.setenv("CASEOPS_PINE_LABS_ENV", "mock")
    get_settings.cache_clear()
    with pytest.raises(ValueError, match="CASEOPS_PINE_LABS_ENV=mock is rejected"):
        get_settings()
    monkeypatch.delenv("CASEOPS_AUTH_SECRET", raising=False)
    monkeypatch.delenv("CASEOPS_AUTO_MIGRATE", raising=False)
    monkeypatch.setenv("CASEOPS_ENV", "local")
    get_settings.cache_clear()

    # 3. Verify REST contracts: empty body on subscription pause/resume/cancel, pre_auth="false",
    # merchant_metadata on refunds, and explicit resource_type routing on fetch_payment_status.
    _configure_live_pinelabs(monkeypatch)
    captured_calls: list[tuple[str, str, dict[str, object]]] = []

    def fake_post(url: str, *, json: dict[str, object], headers: dict[str, str], timeout: int):
        _ = headers, timeout
        if url.endswith("/api/auth/v1/token"):
            return _fake_response(
                200,
                {
                    "access_token": "tok-live-unit",
                    "expires_at": (datetime.now(UTC) + timedelta(minutes=30)).isoformat(),
                },
            )
        captured_calls.append(("POST", url, {"json": json}))
        return _fake_response(200, {"ok": True})

    def fake_request(method: str, url: str, **kwargs):
        captured_calls.append((method.upper(), url, dict(kwargs)))
        if "/paymentlink" in url:
            return _fake_response(
                200,
                {
                    "data": {
                        "payment_link_id": "pl-v2-1",
                        "payment_link": "https://pay.pluralpay.in/pl-v2-1",
                        "status": "CREATED",
                    }
                },
            )
        if "/subscriptions/sub-empty/" in url:
            return _fake_response(
                200, {"data": {"subscription_id": "sub-empty", "status": "PAUSED"}}
            )
        if "/refunds/" in url:
            return _fake_response(
                200,
                {
                    "data": {
                        "refund_id": "rfnd-v2-1",
                        "status": "PROCESSED",
                        "order_amount": {"value": 11800},
                    }
                },
            )
        return _fake_response(200, {"data": {}})

    get_calls: list[str] = []

    def fake_get(method: str, url: str, **kwargs):
        _ = method
        get_calls.append(url)
        if "/ps/api/v1/public/subscriptions/" in url:
            return _fake_response(
                200, {"data": {"subscription_id": "sub-route-1", "status": "ACTIVE"}}
            )
        if "/api/pay/v1/paymentlink/" in url:
            return _fake_response(
                200, {"data": {"payment_link_id": "link-route-1", "status": "PROCESSED"}}
            )
        if "/settlements/v1/list" in url:
            page = (kwargs.get("params") or {}).get("page", 1)
            if page == 1:
                return _fake_response(
                    200,
                    {
                        "data": [
                            {
                                "utr_number": f"UTR-P1-{idx}",
                                "settled_date": "2026-12-27",
                                "bank_name": "HDFC",
                                "total_settled_amount": 100.0,
                                "actual_transaction_amount": 102.36,
                                "total_mdr_amount": 2.0,
                                "total_gst_amount": 0.36,
                                "total_transaction_count": 1,
                            }
                            for idx in range(10)
                        ]
                    },
                )
            return _fake_response(
                200,
                {
                    "data": [
                        {
                            "utr_number": "UTR-P2-0",
                            "settled_date": "2026-12-27",
                            "bank_name": "HDFC",
                            "total_settled_amount": 50.0,
                            "actual_transaction_amount": 51.18,
                            "total_mdr_amount": 1.0,
                            "total_gst_amount": 0.18,
                            "total_transaction_count": 1,
                        }
                    ]
                },
            )
        if "/settlements/v1/detail/UTR-PAGED" in url:
            page = (kwargs.get("params") or {}).get("page", 1)
            return _fake_response(
                200,
                {
                    "pagination": {"total_pages": 2, "page": page},
                    "data": {
                        "utr_number": "UTR-PAGED",
                        "settled_date": "2026-12-27",
                        "bank_name": "ICICI",
                        "total_settled_amount": 230.00,
                        "total_transaction_count": 2,
                        "transactions": [
                            {
                                "order_id": f"ord-pg-{page}",
                                "transaction_amount": 118.00,
                                "mdr_amount": 2.54,
                                "gst_amount": 0.46,
                                "settled_amount": 115.00,
                            }
                        ],
                    },
                },
            )
        return _fake_response(200, {"data": {"order_id": "ord-route-1", "status": "PROCESSED"}})

    monkeypatch.setattr(httpx, "post", fake_post)
    monkeypatch.setattr(httpx, "request", fake_request)
    monkeypatch.setattr(pine_labs_mod, "request_with_retries", fake_get)

    client = PineLabsGatewayClient()
    client.create_payment_link(
        merchant_order_id="co-preauth-check",
        amount_minor=118000,
        currency="INR",
        customer_name="Asha Partner",
        customer_email="partner@acme-legal.in",
        customer_phone="9876543210",
        description="Invoice",
        return_url="https://api.caseops.ai/api/payments/pine-labs/return",
        webhook_url="https://api.caseops.ai/api/payments/pine-labs/webhook",
    )
    link_call = next(c for c in captured_calls if "/paymentlink" in c[1])
    assert link_call[2]["json"]["pre_auth"] == "false"

    client.pause_subscription(subscription_id="sub-empty")
    client.resume_subscription(subscription_id="sub-empty")
    client.cancel_subscription(subscription_id="sub-empty")
    sub_mut_calls = [c for c in captured_calls if "/subscriptions/sub-empty/" in c[1]]
    assert len(sub_mut_calls) == 3
    assert all("json" not in c[2] for c in sub_mut_calls)

    client.create_refund(
        order_id="ord-1",
        merchant_refund_reference="rfnd-ref-1",
        amount_minor=11800,
        reason="Duplicate payment",
    )
    rfnd_call = next(c for c in captured_calls if "/refunds/" in c[1])
    assert rfnd_call[2]["json"]["merchant_metadata"]["reason"] == "Duplicate payment"

    client.fetch_payment_status(provider_order_id="sub-route-1", resource_type="subscription")
    client.fetch_payment_status(provider_order_id="link-route-1", resource_type="payment_link")
    client.fetch_payment_status(provider_order_id="ord-route-1", resource_type="order")
    assert any("/ps/api/v1/public/subscriptions/sub-route-1" in u for u in get_calls)
    assert any("/api/pay/v1/paymentlink/link-route-1" in u for u in get_calls)
    assert any("/api/pay/v1/orders/ord-route-1" in u for u in get_calls)

    # 4. Paginated settlements + rupee-to-paise normalization on detail pages.
    all_batches = client.list_all_settlements(start_date="2026-12-27", end_date="2026-12-27")
    assert len(all_batches) == 11
    paged_detail = client.get_settlement_by_utr(utr="UTR-PAGED")
    assert len(paged_detail.transactions) == 2
    assert paged_detail.transactions[0]["transaction_amount_minor"] == 11800
    assert paged_detail.transactions[0]["platform_fee_minor"] == 254
    assert paged_detail.transactions[0]["gst_on_fee_minor"] == 46
    assert paged_detail.transactions[0]["settled_amount_minor"] == 11500

    # 5. event_type takes precedence over order status on REFUND_FAILED payloads.
    parsed_failed_refund = client._parse_status_response(
        {
            "event_type": "REFUND_FAILED",
            "data": {"order_id": "ord-1", "status": "PROCESSED"},
        }
    )
    assert parsed_failed_refund.status == "failed"
    assert parsed_failed_refund.event_type == "REFUND_FAILED"

    # 6. Settlement UTR detail failure does NOT poison BillingSettlementImport (retriable next run).
    monkeypatch.setattr(
        PineLabsGatewayClient,
        "list_all_settlements",
        lambda self, **kwargs: [
            PineLabsSettlementBatch(
                utr_number="UTR-RETRY-ME",
                settled_date="2026-12-27",
                bank_name="HDFC",
                total_amount_minor=10000,
                actual_transaction_amount_minor=10200,
                total_deduction_amount_minor=200,
                total_transactions_count=1,
                transactions=[],
                raw_payload={"utr": "UTR-RETRY-ME"},
            )
        ],
    )
    monkeypatch.setattr(
        PineLabsGatewayClient,
        "get_settlement_by_utr",
        lambda self, *, utr: (_ for _ in ()).throw(RuntimeError("temporary 503")),
    )
    err_summary = recon_mod.sync_pine_labs_settlements(session)
    assert err_summary["errors"] == 1
    assert err_summary["rows_imported"] == 0

    # Next cycle succeeds, matches paid order, and flags missing GST on non-zero MDR fee.
    no_gst_order = BillingPaymentOrder(
        id=str(uuid4()),
        company_id=in_memory_db.company.id,
        provider="pine_labs_plural",
        merchant_reference="M-NO-GST",
        provider_order_id="ord-no-gst",
        amount_minor=100000,
        tax_amount_minor=18000,
        amount_paid_minor=118000,
        currency="INR",
        status=BillingPaymentOrderStatus.PAID,
    )
    session.add(no_gst_order)
    session.commit()
    monkeypatch.setattr(
        PineLabsGatewayClient,
        "get_settlement_by_utr",
        lambda self, *, utr: PineLabsSettlementBatch(
            utr_number=utr,
            settled_date="2026-12-27",
            bank_name="HDFC",
            total_amount_minor=116000,
            actual_transaction_amount_minor=118000,
            total_deduction_amount_minor=2000,
            total_transactions_count=1,
            transactions=[
                {
                    "order_id": "ord-no-gst",
                    "transaction_amount_minor": 118000,
                    "platform_fee_minor": 2000,
                    "gst_on_fee_minor": 0,
                    "settled_amount_minor": 116000,
                }
            ],
            raw_payload={"utr": utr},
        ),
    )
    retry_summary = recon_mod.sync_pine_labs_settlements(session)
    assert retry_summary["errors"] == 0
    assert retry_summary["rows_imported"] == 1
    assert retry_summary["matched"] == 1
    excs = session.query(BillingReconciliationException).all()
    assert any(e.exception_type == "tax_mismatch" for e in excs)


def test_mandate_npci_pre_debit_positive_charge_guard_and_metered_wallet_modes(
    in_memory_db, monkeypatch: pytest.MonkeyPatch
) -> None:
    from caseops_api.db.models import AuditEvent, BillingAccount, BillingMode
    from caseops_api.services.pine_labs import PineLabsPresentationResult

    session: Session = in_memory_db.session
    company = in_memory_db.company
    sub = in_memory_db.subscription

    _configure_live_pinelabs(monkeypatch)
    now = datetime.now(UTC)

    # 1. SUBSCRIPTION_CHARGED with 0 amount & no checkout MUST NOT fabricate 2x mandate_max_amount.
    sub.provider = "pine_labs_plural"
    sub.provider_subscription_id = "sub-zero-guard"
    sub.mandate_status = BillingMandateStatus.ACTIVE
    sub.mandate_max_amount_minor = 500_000
    session.add(sub)
    session.commit()

    ev_zero = BillingProviderEvent(
        id=str(uuid4()),
        provider="pine_labs_plural",
        provider_event_id="ev-zero-charge",
        event_type="SUBSCRIPTION_CHARGED",
        provider_subscription_id="sub-zero-guard",
        payload_json={"event_type": "SUBSCRIPTION_CHARGED"},
    )
    session.add(ev_zero)
    session.commit()
    orders_before = session.query(BillingPaymentOrder).count()
    handled = wallet_mod.handle_subscription_webhook_event(
        session,
        event=ev_zero,
        payload={"event_type": "SUBSCRIPTION_CHARGED"},
        result=PineLabsPaymentStatusResult(
            provider_order_id=None,
            provider_reference=None,
            status="paid",
            amount_received_minor=0,
            raw_payload={},
            provider_subscription_id="sub-zero-guard",
            event_type="SUBSCRIPTION_CHARGED",
        ),
    )
    assert handled is True
    assert session.query(BillingPaymentOrder).count() == orders_before

    # 2. NPCI 24h Pre-Debit Notification -> Debit Execution & sync_mandates=False flag.
    sub.mandate_next_debit_at = now + timedelta(hours=36)
    sub.metadata_json = {}
    session.add(sub)
    session.commit()

    pdn_calls: list[dict[str, object]] = []
    exec_calls: list[dict[str, object]] = []

    monkeypatch.setattr(
        PineLabsGatewayClient,
        "fetch_subscription",
        lambda self, *, subscription_id: PineLabsSubscriptionResult(
            subscription_id=subscription_id,
            order_id=None,
            redirect_url=None,
            status="ACTIVE",
            mandate_status="active",
            raw_payload={},
        ),
    )
    monkeypatch.setattr(
        PineLabsGatewayClient,
        "send_subscription_pre_debit_notification",
        lambda self, **kwargs: (
            pdn_calls.append(kwargs)
            or PineLabsPresentationResult(
                presentation_id="pres-npci-1",
                status="notified",
                raw_payload={},
            )
        ),
    )
    monkeypatch.setattr(
        PineLabsGatewayClient,
        "execute_subscription_debit",
        lambda self, **kwargs: (
            exec_calls.append(kwargs)
            or PineLabsPresentationResult(
                presentation_id=str(kwargs["presentation_id"]),
                status="executed",
                raw_payload={},
            )
        ),
    )

    # sync_mandates=False skips mandate API polling completely.
    skipped = recon_mod.reconcile_mandates_and_pending_invoices(
        session, sync_mandates=False, send_pending_invoice_links=False
    )
    assert skipped["mandates_synced"] == 0
    assert len(pdn_calls) == 0

    # Within 24-48h window -> sends NPCI Pre-Debit Notification once.
    pdn_summary = recon_mod.reconcile_mandates_and_pending_invoices(
        session, sync_mandates=True, send_pending_invoice_links=False
    )
    assert pdn_summary["pre_debit_notified"] == 1
    assert pdn_summary["debits_executed"] == 0
    assert len(pdn_calls) == 1

    # Advance past due date & >24h after notification -> executes debit once.
    refreshed_sub = session.get(BillingSubscription, sub.id)
    assert refreshed_sub is not None
    cycle_key = (refreshed_sub.metadata_json or {})["pre_debit_notified_cycle"]
    refreshed_sub.mandate_next_debit_at = now - timedelta(hours=1)
    refreshed_sub.metadata_json = {
        **dict(refreshed_sub.metadata_json or {}),
        "pre_debit_notified_cycle": (now - timedelta(hours=1)).date().isoformat(),
        "pre_debit_notified_at": (now - timedelta(hours=25)).isoformat(),
    }
    assert cycle_key
    session.add(refreshed_sub)
    session.commit()

    exec_summary = recon_mod.reconcile_mandates_and_pending_invoices(
        session, sync_mandates=True, send_pending_invoice_links=False
    )
    assert exec_summary["debits_executed"] == 1
    assert len(exec_calls) == 1

    # 3. Metered provider wallet modes: subscription (no raid) vs hybrid vs prepaid_wallet (+ 24h
    # debounced low-balance AuditEvent).
    acct = BillingAccount(
        id=str(uuid4()),
        company_id=company.id,
        billing_mode=BillingMode.SUBSCRIPTION,
        wallet_balance_minor=5000,
        low_balance_alert_minor=4500,
    )
    session.add(acct)
    session.commit()

    assert (
        wallet_mod.debit_wallet_for_metered_provider_usage(
            session,
            company_id=company.id,
            amount_minor=1000,
            purpose_or_feature="ecourts_case_refresh",
            category="case_tracking",
            provider_key="ecourts",
        )
        is None
    )
    assert session.get(BillingAccount, acct.id).wallet_balance_minor == 5000

    acct.billing_mode = BillingMode.PREPAID_WALLET
    session.add(acct)
    session.commit()
    entry1 = wallet_mod.debit_wallet_for_metered_provider_usage(
        session,
        company_id=company.id,
        amount_minor=1000,
        purpose_or_feature="ecourts_case_refresh",
        category="case_tracking",
        provider_key="ecourts",
    )
    assert entry1 is not None
    assert entry1.balance_after_minor == 4000
    # Second debit while still below threshold must NOT duplicate 24h-debounced low-balance alert.
    entry2 = wallet_mod.debit_wallet_for_metered_provider_usage(
        session,
        company_id=company.id,
        amount_minor=500,
        purpose_or_feature="indian_kanoon_search",
        category="legal_research",
        provider_key="indian_kanoon",
    )
    assert entry2 is not None and entry2.balance_after_minor == 3500
    alerts = (
        session.query(AuditEvent)
        .filter(
            AuditEvent.company_id == company.id,
            AuditEvent.action == "billing.wallet.low_balance_alert",
        )
        .count()
    )
    assert alerts == 1

    # Insufficient balance in prepaid_wallet enforces HTTP 402 even with unlimited plan credits.
    with pytest.raises(HTTPException) as exc_402:
        saas_billing_mod.assert_ai_credits_available(
            session, company_id=company.id, estimated_credits=999
        )
    assert exc_402.value.status_code == 402


def test_pine_labs_subscription_payload_sanitization_and_uat_checkout_margin_gate(
    in_memory_db,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Regress live Pine Labs UAT findings: special-char 400 in subscription plans & UAT gate."""
    import re

    from caseops_api.schemas.saas_billing import BillingCheckoutRequest

    # 1. Text and reference sanitizers strip characters rejected by Pine Labs ((), %, ., _).
    assert (
        pine_labs_mod._sanitize_pine_labs_text(
            "CaseOps Solo Pro (month) — incl. 18% GST!", max_len=120
        )
        == "CaseOps Solo Pro month incl 18 GST"
    )
    assert pine_labs_mod._sanitize_pine_labs_text("!!!", max_len=20, fallback="Plan") == "Plan"
    assert (
        pine_labs_mod._sanitize_pine_labs_ref("co-solo_pro/m__199900!", max_len=50)
        == "co-solo-pro-m-199900"
    )
    assert pine_labs_mod._sanitize_pine_labs_ref("___", max_len=20, fallback="co-ref") == "co-ref"

    # 2. create_subscription_plan & create_subscription sanitize outgoing JSON payloads.
    _configure_live_pinelabs(monkeypatch)
    captured_payloads: list[tuple[str, dict[str, object]]] = []

    def _fake_request(method: str, url: str, **kwargs):
        if "/api/auth/v1/token" in url:
            return _fake_response(200, {"access_token": "tok-san", "expires_in": 3600})
        if "/ps/api/v1/public/plans" in url:
            captured_payloads.append(("plan", dict(kwargs.get("json") or {})))
            return _fake_response(201, {"plan_id": "pl-san-1", "status": "ACTIVE"})
        if "/ps/api/v1/public/subscriptions" in url:
            captured_payloads.append(("subscription", dict(kwargs.get("json") or {})))
            return _fake_response(
                201,
                {
                    "subscription_id": "sub-san-1",
                    "order_id": "ord-san-1",
                    "redirect_url": "https://plcheckout-uat.v2.pinepg.in/mandate/sub-san-1",
                    "status": "CREATED",
                },
            )
        if "/api/v1/customer" in url:
            captured_payloads.append(("customer", dict(kwargs.get("json") or {})))
            return _fake_response(201, {"customer_id": "cust-san-1", "status": "ACTIVE"})
        raise AssertionError(f"Unexpected URL: {method} {url}")

    monkeypatch.setattr(httpx, "post", lambda url, **kw: _fake_request("POST", url, **kw))
    monkeypatch.setattr(httpx, "request", _fake_request)
    monkeypatch.setattr(pine_labs_mod, "request_with_retries", _fake_request)
    client = PineLabsGatewayClient()
    plan_res = client.create_subscription_plan(
        merchant_plan_reference="co-solo_pro-m-199900-abc123",
        plan_name="CaseOps Solo Pro (month)",
        plan_description="Recurring monthly subscription for CaseOps Solo Pro (incl. 18% GST)",
        frequency="Month",
        amount_minor=199900,
        max_limit_amount_minor=399800,
    )
    assert plan_res.plan_id == "pl-san-1"
    plan_body = next(body for kind, body in captured_payloads if kind == "plan")
    assert re.fullmatch(r"[A-Za-z0-9-]+", str(plan_body["merchant_plan_reference"]))
    assert re.fullmatch(r"[A-Za-z0-9 -]+", str(plan_body["plan_name"]))
    assert re.fullmatch(r"[A-Za-z0-9 -]+", str(plan_body["plan_description"]))

    # Also verify full mandate service flow produces Pine Labs-safe fields end-to-end.
    captured_payloads.clear()
    mandate_resp = wallet_mod.create_upi_mandate_subscription_checkout(
        in_memory_db.session,
        context=in_memory_db.context,
        plan_code="solo_pro",
        interval="month",
    )
    assert mandate_resp.status == BillingCheckoutStatus.PAYMENT_PENDING
    assert mandate_resp.provider_checkout_url == (
        "https://plcheckout-uat.v2.pinepg.in/mandate/sub-san-1"
    )
    svc_plan = next(body for kind, body in captured_payloads if kind == "plan")
    svc_sub = next(body for kind, body in captured_payloads if kind == "subscription")
    assert svc_plan["plan_name"] == "CaseOps Solo Pro Monthly"
    assert "including 18 percent GST" in str(svc_plan["plan_description"])
    assert "_" not in str(svc_plan["merchant_plan_reference"])
    assert "_" not in str(svc_sub["merchant_subscription_reference"])
    assert all(
        "_" not in str(k) and "_" not in str(v) for k, v in svc_sub["merchant_metadata"].items()
    )

    # 3. UAT checkout proceeds even when margin_readiness is blocked; live_mode STILL blocks!
    monkeypatch.setattr(
        saas_billing_mod,
        "margin_readiness",
        lambda _s: SimpleNamespace(blocked=True),
    )

    class _StubGateway:
        def create_checkout_order(self, **_kwargs) -> PineLabsCreatePaymentLinkResult:
            return PineLabsCreatePaymentLinkResult(
                provider_order_id="v1-uat-ord-1",
                payment_url="https://pluraluat.v2.pinepg.in/api/v3/checkout-bff/redirect?token=uat1",
                provider_reference="co-uat-ref-1",
                status="created",
                raw_payload={"order_id": "v1-uat-ord-1"},
            )

    monkeypatch.setattr(saas_billing_mod, "PineLabsGatewayClient", _StubGateway)

    # UAT mode (uat_safe=True, live_mode=False) -> succeeds even with blocked margin_readiness.
    monkeypatch.setenv("CASEOPS_PINE_LABS_ENV", "uat")
    monkeypatch.setenv("CASEOPS_PINE_LABS_API_BASE_URL", "https://pluraluat.v2.pinepg.in")
    monkeypatch.setenv("CASEOPS_PINE_LABS_LIVE_CHECKOUT_ENABLED", "false")
    get_settings.cache_clear()

    uat_checkout = saas_billing_mod.create_checkout(
        in_memory_db.session,
        context=in_memory_db.context,
        payload=BillingCheckoutRequest(
            plan_code="solo_pro",
            checkout_type="new_subscription",
            interval="month",
            quantity=1,
        ),
    )
    assert uat_checkout.status == BillingCheckoutStatus.PAYMENT_PENDING
    assert uat_checkout.provider_disabled is False
    assert uat_checkout.provider_order_id == "v1-uat-ord-1"

    # Production live_mode=True -> MUST stay blocked when margin_readiness is blocked.
    _configure_live_pinelabs(monkeypatch)
    live_checkout = saas_billing_mod.create_checkout(
        in_memory_db.session,
        context=in_memory_db.context,
        payload=BillingCheckoutRequest(
            plan_code="solo_pro",
            checkout_type="new_subscription",
            interval="month",
            quantity=1,
        ),
    )
    assert live_checkout.status == BillingCheckoutStatus.PROVIDER_DISABLED
    assert live_checkout.provider_disabled is True
    assert live_checkout.provider_checkout_url is None


def test_frictionless_billing_emails_reminders_alerts_and_deep_links_20270102(
    in_memory_db, monkeypatch
):
    """Covers HTML CTA emails, owner email fallback, automated payment reminders,
    mandate pre-debit/halted admin alerts, metered low-wallet alerts, and deep links."""

    from sqlalchemy import select

    from caseops_api.db.models import InAppNotification, NotificationDeliveryIntent
    from caseops_api.scripts import reconcile_saas_billing as cli_mod
    from caseops_api.services import notification_delivery as notif_mod
    from caseops_api.services import notification_links as links_mod
    from caseops_api.services import saas_reconciliation as recon_mod
    from caseops_api.services import saas_wallet_and_invoicing as wallet_mod
    from caseops_api.services import sendgrid_transport as sg_mod
    from caseops_api.services.pine_labs import (
        PineLabsPresentationResult,
        PineLabsSubscriptionResult,
    )
    from caseops_api.services.saas_billing_core import ensure_billing_account

    session = in_memory_db.session
    company = in_memory_db.company
    account = ensure_billing_account(session, company)
    now = datetime.now(UTC)

    # 1. SendGrid attachment transport includes text/html after text/plain when body_html given.
    sg_payloads: list[dict] = []
    monkeypatch.setenv("CASEOPS_SENDGRID_API_KEY", "sg-unit-key")
    monkeypatch.setenv("CASEOPS_SENDGRID_SENDER_EMAIL", "hearings@caseops.ai")
    monkeypatch.setenv("CASEOPS_SENDGRID_SENDER_NAME", "CaseOps Billing")
    get_settings.cache_clear()

    def _fake_sg_post(url, **kwargs):
        sg_payloads.append(kwargs["json"])
        return httpx.Response(202, headers={"X-Message-Id": "sg-html-1"})

    monkeypatch.setattr(httpx, "post", _fake_sg_post)
    ok_sg, msg_sg, err_sg = sg_mod._send_via_sendgrid_with_attachments(
        to_email="owner@firm.in",
        recipient_name="Firm Owner",
        subject="Test HTML",
        body_text="Plain text body",
        body_html="<p>HTML body</p>",
        attachments=[{"content": "YQ==", "type": "application/pdf", "filename": "a.pdf"}],
    )
    assert ok_sg and msg_sg == "sg-html-1" and err_sg is None
    assert [c["type"] for c in sg_payloads[-1]["content"]] == ["text/plain", "text/html"]

    # 2. Billing notification deep links preserve /app/admin/billing default & specialize safely.
    sample_inv_id = str(uuid4())
    assert (
        links_mod.resolve_notification_action_path(
            source_type="billing_wallet", event_type="wallet_low_balance"
        )
        == "/app/admin/billing"
    )
    assert (
        links_mod.resolve_notification_action_path(
            source_type="saas_billing",
            event_type="billing_invoice_overdue",
            metadata={"invoice_id": sample_inv_id},
        )
        == f"/app/admin/billing?pay_invoice={sample_inv_id}"
    )
    assert (
        links_mod.sanitize_action_path(f"/app/admin/billing?pay_invoice={sample_inv_id}")
        == f"/app/admin/billing?pay_invoice={sample_inv_id}"
    )
    assert (
        links_mod.resolve_notification_action_path(
            source_type="saas_billing",
            event_type="wallet_low_balance",
            metadata={"billing_action": "topup"},
        )
        == "/app/admin/billing?action=topup"
    )
    assert (
        links_mod.resolve_notification_action_path(
            source_type="saas_billing",
            event_type="billing_mandate_halted",
            metadata={"billing_action": "mandate"},
        )
        == "/app/admin/billing?section=mandate"
    )
    assert (
        links_mod.resolve_notification_action_path(
            source_type="saas_billing",
            event_type="billing_receipt_ready",
            metadata={"billing_action": "invoices"},
        )
        == "/app/admin/billing?section=invoices"
    )

    # 3. Owner email fallback when billing_email is blank + HTML CTAs + reminder kind.
    account.billing_email = None
    session.add(account)
    session.flush()

    inv_due_soon = BillingManualInvoice(
        id=str(uuid4()),
        company_id=company.id,
        invoice_number="CO-INV-REM-1",
        invoice_type="manual",
        amount_minor=100000,
        tax_amount_minor=18000,
        amount_received_minor=0,
        currency="INR",
        status="issued",
        issued_on=date.today() - timedelta(days=5),
        due_on=date.today() + timedelta(days=2),
        payment_link_url="https://pay.pluralpay.in/link/rem-1",
        payment_link_expires_at=now + timedelta(days=5),
    )
    session.add(inv_due_soon)
    session.flush()

    sent_billing_emails: list[dict] = []
    monkeypatch.setenv("CASEOPS_ALLOW_TEST_BILLING_EMAIL", "1")
    monkeypatch.setattr(
        wallet_mod,
        "_send_via_sendgrid_with_attachments",
        lambda **kwargs: (sent_billing_emails.append(kwargs) or (True, "sg-b1", None)),
    )
    ok_em, err_em = wallet_mod.dispatch_billing_email_best_effort(
        session, invoice=inv_due_soon, company=company, kind="invoice_pending"
    )
    assert ok_em and err_em is None
    assert sent_billing_emails[-1]["to_email"] == in_memory_db.context.user.email
    assert f"?pay_invoice={inv_due_soon.id}" in sent_billing_emails[-1]["body_text"]
    assert "https://pay.pluralpay.in/link/rem-1" in sent_billing_emails[-1]["body_html"]
    assert f"?pay_invoice={inv_due_soon.id}" in sent_billing_emails[-1]["body_html"]
    assert "Pay Online Now" in sent_billing_emails[-1]["body_html"]

    # payment_reminder kind on due-soon invoice updates reminder metadata.
    ok_rem, err_rem = wallet_mod.dispatch_billing_email_best_effort(
        session, invoice=inv_due_soon, company=company, kind="payment_reminder"
    )
    assert ok_rem and err_rem is None
    assert "Payment Reminder:" in sent_billing_emails[-1]["subject"]
    assert "PAYMENT REMINDER" in sent_billing_emails[-1]["body_html"]
    assert inv_due_soon.metadata_json["reminder_count"] == 1
    assert inv_due_soon.metadata_json["last_reminder_at"]

    # payment_receipt kind includes ?section=invoices link and HTML confirmation badge.
    inv_due_soon.status = "paid"
    inv_due_soon.amount_received_minor = 118000
    inv_due_soon.paid_on = date.today()
    session.add(inv_due_soon)
    session.flush()
    ok_rcp, err_rcp = wallet_mod.dispatch_billing_email_best_effort(
        session, invoice=inv_due_soon, company=company, kind="payment_receipt"
    )
    assert ok_rcp and err_rcp is None
    assert "PAYMENT CONFIRMED" in sent_billing_emails[-1]["body_html"]
    assert "?section=invoices" in sent_billing_emails[-1]["body_html"]
    assert len(sent_billing_emails[-1]["attachments"]) == 2

    # Zero active owners/admins + blank billing_email returns no_billing_email cleanly.
    orphan_company = Company(
        id=str(uuid4()),
        name="Orphan Firm",
        slug="orphan-firm-billing-email",
        company_type="law_firm",
        tenant_key="orphan-firm-billing-email",
        is_active=True,
    )
    session.add(orphan_company)
    session.flush()
    orphan_inv = BillingManualInvoice(
        id=str(uuid4()),
        company_id=orphan_company.id,
        invoice_number="CO-INV-ORPHAN-1",
        invoice_type="manual",
        amount_minor=10000,
        tax_amount_minor=1800,
        amount_received_minor=0,
        currency="INR",
        status="issued",
        issued_on=date.today(),
    )
    session.add(orphan_inv)
    session.flush()
    ok_no, err_no = wallet_mod.dispatch_billing_email_best_effort(
        session, invoice=orphan_inv, company=orphan_company, kind="invoice_pending"
    )
    assert not ok_no and err_no == "no_billing_email"
    orphan_inv.status = "void"
    session.add(orphan_inv)
    session.flush()
    assert (
        notif_mod.notify_billing_admin_alert(
            session,
            company_id=orphan_company.id,
            event_type="billing_invoice_issued",
            source_id="orphan-1",
            title="Test",
            body="Test",
        )
        == 0
    )
    assert (
        notif_mod.notify_billing_admin_alert(
            session,
            company_id="nonexistent-company-id",
            event_type="billing_invoice_issued",
            source_id="missing-1",
            title="Test",
            body="Test",
        )
        == 0
    )

    # 4. Metered wallet debit below threshold triggers BOTH audit AND in-app/email alert.
    account.wallet_balance_minor = 30000
    account.low_balance_alert_minor = 25000
    session.add(account)
    session.flush()
    wallet_mod.debit_wallet_for_usage(
        session,
        company_id=company.id,
        amount_minor=10000,
        narration="AI Draft Generation (Gemini)",
        category="ai_usage",
        feature_key="ai_drafting",
        reference_code="draft-low-1",
    )
    session.flush()
    low_wallet_alerts = list(
        session.scalars(
            select(InAppNotification).where(
                InAppNotification.company_id == company.id,
                InAppNotification.event_type == "wallet_low_balance",
            )
        ).all()
    )
    assert len(low_wallet_alerts) >= 1

    # 5. Reconcile mandates + overdue/due-soon reminders + debounce + max-cap.
    _configure_live_pinelabs(monkeypatch)
    inv_overdue = BillingManualInvoice(
        id=str(uuid4()),
        company_id=company.id,
        invoice_number="CO-INV-OVERDUE-1",
        invoice_type="manual",
        amount_minor=50000,
        tax_amount_minor=9000,
        amount_received_minor=0,
        currency="INR",
        status="issued",
        issued_on=date.today() - timedelta(days=12),
        due_on=date.today() - timedelta(days=2),
        invoice_emailed_at=now - timedelta(hours=96),
        payment_link_url="https://pay.pluralpay.in/link/overdue-1",
        payment_link_expires_at=now + timedelta(days=5),
    )
    inv_capped = BillingManualInvoice(
        id=str(uuid4()),
        company_id=company.id,
        invoice_number="CO-INV-CAPPED-1",
        invoice_type="manual",
        amount_minor=50000,
        tax_amount_minor=9000,
        amount_received_minor=0,
        currency="INR",
        status="issued",
        issued_on=date.today() - timedelta(days=30),
        due_on=date.today() - timedelta(days=20),
        invoice_emailed_at=now - timedelta(days=25),
        payment_link_url="https://pay.pluralpay.in/link/capped-1",
        payment_link_expires_at=now + timedelta(days=5),
        metadata_json={
            "reminder_count": 5,
            "last_reminder_at": (now - timedelta(days=5)).isoformat(),
        },
    )
    inv_fresh_pending = BillingManualInvoice(
        id=str(uuid4()),
        company_id=company.id,
        invoice_number="CO-INV-FRESH-1",
        invoice_type="manual",
        amount_minor=20000,
        tax_amount_minor=3600,
        amount_received_minor=0,
        currency="INR",
        status="issued",
        issued_on=date.today(),
        due_on=date.today() + timedelta(days=7),
        payment_link_url="https://pay.pluralpay.in/link/fresh-1",
        payment_link_expires_at=now + timedelta(days=7),
    )
    sub_pdn = in_memory_db.subscription
    sub_pdn.mandate_status = BillingMandateStatus.ACTIVE
    sub_pdn.provider_subscription_id = "pl-sub-pdn-1"
    sub_pdn.mandate_next_debit_at = now + timedelta(hours=30)

    company_b = Company(
        id=str(uuid4()),
        name="Beta Chambers LLP",
        slug="beta-chambers-billing",
        company_type="law_firm",
        tenant_key="beta-chambers-billing",
        is_active=True,
    )
    user_b = User(
        id=str(uuid4()),
        email="owner@beta-chambers.in",
        full_name="Beta Owner",
        password_hash="hashed",
        is_active=True,
    )
    member_b = CompanyMembership(
        id=str(uuid4()),
        company_id=company_b.id,
        user_id=user_b.id,
        role="owner",
        is_active=True,
    )
    sub_halted = BillingSubscription(
        id=str(uuid4()),
        company_id=company_b.id,
        plan_version_id=in_memory_db.subscription.plan_version_id,
        segment="solo",
        billing_interval="month",
        status=BillingSubscriptionStatus.ACTIVE,
        mandate_status=BillingMandateStatus.ACTIVE,
        provider_subscription_id="pl-sub-halted-1",
    )
    session.add_all(
        [
            inv_overdue,
            inv_capped,
            inv_fresh_pending,
            sub_pdn,
            company_b,
            user_b,
            member_b,
            sub_halted,
        ]
    )
    session.commit()

    def _fake_fetch_sub(self, *, subscription_id: str) -> PineLabsSubscriptionResult:
        if subscription_id == "pl-sub-halted-1":
            return PineLabsSubscriptionResult(
                subscription_id=subscription_id,
                order_id=None,
                redirect_url=None,
                status="HALTED",
                mandate_status=BillingMandateStatus.HALTED,
                raw_payload={},
            )
        return PineLabsSubscriptionResult(
            subscription_id=subscription_id,
            order_id=None,
            redirect_url=None,
            status="ACTIVE",
            mandate_status=BillingMandateStatus.ACTIVE,
            raw_payload={},
        )

    monkeypatch.setattr(PineLabsGatewayClient, "fetch_subscription", _fake_fetch_sub)
    monkeypatch.setattr(
        PineLabsGatewayClient,
        "send_subscription_pre_debit_notification",
        lambda self, **kwargs: PineLabsPresentationResult(
            presentation_id="pres-2027-1", status="NOTIFIED", raw_payload={}
        ),
    )

    counts = recon_mod.reconcile_mandates_and_pending_invoices(
        session, sync_mandates=True, send_pending_invoice_links=True
    )
    assert counts["mandates_synced"] == 2
    assert counts["pre_debit_notified"] == 1
    assert counts["pending_invoices_notified"] == 1
    assert counts["payment_reminders_sent"] == 1
    assert counts["errors"] == 0

    # Verify overdue reminder email, mandate alerts, and direct ?pay_invoice action paths.
    assert any("Overdue Payment Reminder:" in e["subject"] for e in sent_billing_emails)
    in_app_rows = list(
        session.scalars(
            select(InAppNotification).where(InAppNotification.company_id == company.id)
        ).all()
    )
    by_event = {row.event_type: row for row in in_app_rows}
    in_app_rows_b = list(
        session.scalars(
            select(InAppNotification).where(InAppNotification.company_id == company_b.id)
        ).all()
    )
    by_event_b = {row.event_type: row for row in in_app_rows_b}
    assert by_event_b["billing_mandate_halted"].metadata_json["action_path"] == (
        "/app/admin/billing?section=mandate"
    )
    assert by_event["billing_mandate_pre_debit"].metadata_json["action_path"] == (
        "/app/admin/billing?section=mandate"
    )
    assert by_event["billing_invoice_issued"].metadata_json["action_path"] == (
        f"/app/admin/billing?pay_invoice={inv_fresh_pending.id}"
    )
    assert by_event["billing_invoice_overdue"].metadata_json["action_path"] == (
        f"/app/admin/billing?pay_invoice={inv_overdue.id}"
    )
    # Email intents created for mandate alerts; no duplicate email for emailed invoice.
    email_events = {
        row.event_type
        for row in session.scalars(
            select(NotificationDeliveryIntent).where(
                NotificationDeliveryIntent.company_id.in_((company.id, company_b.id)),
                NotificationDeliveryIntent.channel == "email",
            )
        ).all()
    }
    assert "billing_mandate_halted" in email_events
    assert "billing_mandate_pre_debit" in email_events
    assert "billing_invoice_overdue" not in email_events

    # Immediate second run debounces the overdue reminder and never sends for capped invoice.
    counts_second = recon_mod.reconcile_mandates_and_pending_invoices(
        session, sync_mandates=False, send_pending_invoice_links=True
    )
    assert counts_second["payment_reminders_sent"] == 0
    assert recon_mod._parse_utc_timestamp("not-a-timestamp") is None
    assert recon_mod._parse_utc_timestamp(None) is None

    # 6. CLI output includes payment_reminders_sent counter.
    assert cli_mod._int_counter({"payment_reminders_sent": 3}, "payment_reminders_sent") == 3


def test_upi_mandate_self_heals_stale_uat_plan_and_customer_ids_20270102(
    in_memory_db, monkeypatch
):
    """Switching UAT -> Production leaves UAT provider_plan_id & provider_customer_id cached.
    Verify create_upi_mandate_subscription_checkout self-heals BOTH on Pine Labs rejection
    ('Plan not available...' HTTP 400 and 'Customer not found' HTTP 500), overwrites DB rows,
    and succeeds cleanly without failing the user."""

    from sqlalchemy import select

    from caseops_api.services import saas_wallet_and_invoicing as wallet_mod
    from caseops_api.services.pine_labs import (
        PineLabsCustomerResult,
        PineLabsSubscriptionPlanResult,
        PineLabsSubscriptionResult,
    )
    from caseops_api.services.saas_billing_core import ensure_billing_account

    session = in_memory_db.session
    company = in_memory_db.company
    account = ensure_billing_account(session, company)
    price = session.scalar(
        select(BillingPlanPrice).where(
            BillingPlanPrice.plan_version_id == in_memory_db.subscription.plan_version_id,
            BillingPlanPrice.interval == "month",
        )
    )
    assert price is not None

    # Seed stale UAT IDs into account and price rows.
    account.provider_customer_id = "uat-cust-stale-1"
    price.provider_plan_id = "uat-plan-stale-1"
    price.provider_plan_reference = "co-solo-pro-m-stale"
    session.add_all([account, price])
    session.commit()

    _configure_live_pinelabs(monkeypatch)

    seen_calls: list[tuple[str, str, str]] = []
    created_cust_refs: list[str] = []
    created_plan_refs: list[str] = []

    def _fake_create_customer(self, **kwargs):
        created_cust_refs.append(kwargs["merchant_customer_reference"])
        return PineLabsCustomerResult(
            customer_id="prod-cust-fresh-1", status="ACTIVE", raw_payload={}
        )

    def _fake_create_plan(self, **kwargs):
        created_plan_refs.append(kwargs["merchant_plan_reference"])
        return PineLabsSubscriptionPlanResult(
            plan_id="prod-plan-fresh-1", status="ACTIVE", raw_payload={}
        )

    def _fake_create_sub(self, **kwargs):
        seen_calls.append(
            (kwargs["plan_id"], kwargs["customer_id"], kwargs["merchant_subscription_reference"])
        )
        if kwargs["plan_id"] == "uat-plan-stale-1":
            raise HTTPException(
                status_code=502,
                detail=(
                    "Pine Labs gateway error during create_subscription (HTTP 400) "
                    "(Plan not available for the Merchant for the plan id.)."
                ),
            )
        if kwargs["customer_id"] == "uat-cust-stale-1":
            raise HTTPException(
                status_code=502,
                detail=(
                    "Pine Labs gateway error during create_subscription (HTTP 500) "
                    "(Customer not found)."
                ),
            )
        return PineLabsSubscriptionResult(
            subscription_id="prod-sub-live-1",
            order_id="prod-ord-live-1",
            redirect_url="https://checkout.pinelabsonline.com/mandate/prod-sub-live-1",
            status="CREATED",
            mandate_status=BillingMandateStatus.PENDING,
            raw_payload={"subscription_id": "prod-sub-live-1"},
        )

    monkeypatch.setattr(PineLabsGatewayClient, "create_customer", _fake_create_customer)
    monkeypatch.setattr(PineLabsGatewayClient, "create_subscription_plan", _fake_create_plan)
    monkeypatch.setattr(PineLabsGatewayClient, "create_subscription", _fake_create_sub)

    resp = wallet_mod.create_upi_mandate_subscription_checkout(
        session,
        context=in_memory_db.context,
        plan_code="solo_pro",
        interval="month",
    )
    assert resp.status == BillingCheckoutStatus.PAYMENT_PENDING
    assert resp.provider_checkout_url == (
        "https://checkout.pinelabsonline.com/mandate/prod-sub-live-1"
    )
    assert len(seen_calls) == 3
    assert seen_calls[0][:2] == ("uat-plan-stale-1", "uat-cust-stale-1")
    assert seen_calls[1][:2] == ("prod-plan-fresh-1", "uat-cust-stale-1")
    assert seen_calls[2][:2] == ("prod-plan-fresh-1", "prod-cust-fresh-1")
    assert len({ref for _, _, ref in seen_calls}) == 3
    assert created_plan_refs[0].startswith("co-prod-")
    assert created_cust_refs[0].startswith("co-prod-")

    # Verify DB rows were overwritten with fresh Production IDs so next call has zero retries.
    session.refresh(account)
    session.refresh(price)
    assert account.provider_customer_id == "prod-cust-fresh-1"
    assert price.provider_plan_id == "prod-plan-fresh-1"
    assert (price.provider_plan_reference or "").startswith("co-prod-")

    # Non-stale provider failure still raises immediately without retrying.
    monkeypatch.setattr(
        PineLabsGatewayClient,
        "create_subscription",
        lambda self, **kwargs: (_ for _ in ()).throw(
            HTTPException(status_code=502, detail="Pine Labs gateway timeout")
        ),
    )
    with pytest.raises(HTTPException) as exc_non_stale:
        wallet_mod.create_upi_mandate_subscription_checkout(
            session,
            context=in_memory_db.context,
            plan_code="solo_pro",
            interval="month",
        )
    assert exc_non_stale.value.status_code == 502




