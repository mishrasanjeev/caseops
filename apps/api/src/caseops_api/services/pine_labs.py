from __future__ import annotations

import base64
import binascii
import hashlib
import hmac
import json
import logging
import re
import uuid
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from threading import Lock
from typing import Any

import httpx
from fastapi import HTTPException, status

from caseops_api.core.settings import get_settings
from caseops_api.services.http_retries import request_with_retries

logger = logging.getLogger(__name__)


@dataclass
class PineLabsCreatePaymentLinkResult:
    provider_order_id: str | None
    payment_url: str | None
    provider_reference: str | None
    status: str
    raw_payload: dict[str, object]
    provider_link_id: str | None = None
    checkout_token: str | None = None


@dataclass
class PineLabsPaymentStatusResult:
    provider_order_id: str | None
    provider_reference: str | None
    status: str
    amount_received_minor: int
    raw_payload: dict[str, object]
    payment_mode: str | None = None
    payment_method_summary: str | None = None
    acquirer_rrn: str | None = None
    provider_payment_id: str | None = None
    provider_subscription_id: str | None = None
    event_type: str | None = None


@dataclass
class PineLabsCustomerResult:
    customer_id: str
    status: str
    raw_payload: dict[str, object]


@dataclass
class PineLabsSubscriptionPlanResult:
    plan_id: str
    status: str
    raw_payload: dict[str, object]


@dataclass
class PineLabsSubscriptionResult:
    subscription_id: str
    order_id: str | None
    redirect_url: str | None
    status: str
    mandate_status: str
    raw_payload: dict[str, object]


@dataclass
class PineLabsPresentationResult:
    presentation_id: str | None
    status: str
    raw_payload: dict[str, object]


@dataclass
class PineLabsRefundResult:
    refund_id: str | None
    order_id: str
    status: str
    amount_minor: int
    raw_payload: dict[str, object]


@dataclass
class PineLabsSettlementBatch:
    utr_number: str
    settled_date: str | None
    bank_name: str | None
    total_amount_minor: int
    actual_transaction_amount_minor: int
    total_deduction_amount_minor: int
    total_transactions_count: int
    transactions: list[dict[str, Any]] = field(default_factory=list)
    raw_payload: dict[str, object] = field(default_factory=dict)


def _normalize_status(status_value: str | None) -> str:
    normalized = (status_value or "").strip().lower()
    normalized = normalized.replace(".", "_")
    normalized_event = normalized
    if normalized in {"created", "initiated"}:
        return "created"
    if normalized_event in {
        "order_authorized",
        "order_processed",
        "payment_captured",
        "payment_link_paid",
        "subscription_activated",
        "subscription_charged",
        "subscription_completed",
    }:
        return "paid"
    if normalized in {"pending", "processing", "in_progress", "attempted", "active_pending"}:
        return "pending"
    if normalized_event in {
        "payment_pending",
        "subscription_pending",
        "subscription_updated",
        "presentation_pending",
    }:
        return "pending"
    if normalized in {"partial", "partially_paid"}:
        return "partially_paid"
    if normalized in {"paid", "success", "captured", "completed", "authorized", "processed"}:
        return "paid"
    if normalized_event in {
        "refund_processed",
        "payment_refund_success",
        "fully_refunded",
        "partially_refunded",
    }:
        return "refunded"
    if normalized in {"failed", "declined"}:
        return "failed"
    if normalized_event in {
        "order_failed",
        "payment_failed",
        "payment_auto_reversed",
        "payment_drop",
        "refund_failed",
        "payment_refund_failed",
        "presentation_failed",
        "subscription_halted",
        "subscription_revoke_failed",
        "subscription_update_failed",
    }:
        return "failed"
    if normalized in {"cancelled", "canceled"}:
        return "cancelled"
    if normalized_event in {"order_cancelled", "payment_cancelled", "subscription_cancelled"}:
        return "cancelled"
    if normalized in {"expired"}:
        return "expired"
    return "unknown"


def normalize_mandate_status(status_value: str | None) -> str:
    normalized = (status_value or "").strip().lower().replace(".", "_")
    if normalized in {"active", "subscription_activated", "subscription_resumed", "trial"}:
        return "active"
    if normalized in {
        "created",
        "pending",
        "initiated",
        "subscription_created",
        "subscription_pending",
    }:
        return "pending"
    if normalized in {"paused", "subscription_paused"}:
        return "paused"
    if normalized in {"halted", "subscription_halted", "failed", "debit_failed"}:
        return "halted"
    if normalized in {"cancelled", "canceled", "revoked", "subscription_cancelled"}:
        return "cancelled"
    if normalized in {"expired", "completed", "subscription_completed", "subscription_expired"}:
        return "expired"
    return "pending"


def _extract_first(payload: dict[str, object], *keys: str) -> str | None:
    for key in keys:
        value = payload.get(key)
        if value is None:
            continue
        if isinstance(value, (dict, list)):
            continue
        resolved = str(value).strip()
        if resolved:
            return resolved
    return None


def _coerce_minor_value(value: object) -> int | None:
    if value is None or isinstance(value, bool):
        return None
    if isinstance(value, dict):
        nested = value.get("value")
        if nested is None:
            nested = value.get("amount")
        return _coerce_minor_value(nested)
    if isinstance(value, int):
        return value
    if isinstance(value, float):
        return round(value)
    text_value = str(value).strip()
    if not text_value:
        return None
    try:
        if "." in text_value:
            return round(float(text_value) * 100)
        return int(text_value)
    except ValueError:
        return None


def _extract_amount_minor(payload: dict[str, object]) -> int:
    for key in (
        "amount_received_minor",
        "paid_amount_minor",
        "amount_paid",
        "payment_amount",
        "order_amount",
        "amount_minor",
        "amount",
    ):
        resolved = _coerce_minor_value(payload.get(key))
        if resolved is not None and resolved > 0:
            return resolved
    payments = payload.get("payments")
    if isinstance(payments, list):
        for item in payments:
            if not isinstance(item, dict):
                continue
            resolved = _coerce_minor_value(item.get("payment_amount") or item.get("amount"))
            if resolved is not None and resolved > 0:
                return resolved
    return 0


def _extract_payment_details(
    payload: dict[str, object],
) -> tuple[str | None, str | None, str | None, str | None]:
    """Extract (payment_mode, masked_summary, acquirer_rrn, provider_payment_id)."""

    payment_obj: dict[str, object] | None = None
    payments = payload.get("payments")
    if isinstance(payments, list):
        for candidate in payments:
            if isinstance(candidate, dict):
                payment_obj = candidate
                if _normalize_status(_extract_first(candidate, "status")) == "paid":
                    break
    source = payment_obj or payload
    provider_payment_id = _extract_first(
        source,
        "id",
        "payment_id",
        "transaction_id",
    )
    raw_mode = _extract_first(source, "payment_method", "payment_mode", "method")
    mode = raw_mode.upper() if raw_mode else None

    summary: str | None = None
    option = source.get("payment_option")
    if isinstance(option, dict):
        card_data = option.get("card_data")
        upi_data = option.get("upi_details")
        nb_data = option.get("netbanking_details")
        wallet_data = option.get("wallet_details")
        if isinstance(card_data, dict):
            network = _extract_first(card_data, "network_name", "card_type") or "Card"
            last4 = _extract_first(card_data, "last4_digit", "last4")
            summary = f"{network.title()} •••• {last4}" if last4 else network.title()
            mode = mode or "CARD"
        elif isinstance(upi_data, dict):
            txn_mode = _extract_first(upi_data, "txn_mode")
            summary = f"UPI ({txn_mode.title()})" if txn_mode else "UPI"
            mode = mode or "UPI"
        elif isinstance(nb_data, dict):
            summary = "NetBanking"
            mode = mode or "NETBANKING"
        elif isinstance(wallet_data, dict):
            wallet_name = _extract_first(wallet_data, "wallet_name")
            summary = f"Wallet ({wallet_name.title()})" if wallet_name else "Wallet"
            mode = mode or "WALLET"

    if not summary and mode:
        summary = "UPI AutoPay" if "MANDATE" in mode or "AUTOPAY" in mode else mode

    acquirer_rrn: str | None = None
    acquirer = source.get("acquirer_data")
    if isinstance(acquirer, dict):
        acquirer_rrn = _extract_first(acquirer, "rrn", "acquirer_reference", "approval_code")
    if not acquirer_rrn:
        acquirer_rrn = _extract_first(
            source, "acquirer_rrn", "rrn", "utr", "utr_number", "acquirer_reference"
        )
    return mode, summary, acquirer_rrn, provider_payment_id


def _split_customer_name(full_name: str | None) -> tuple[str, str]:
    cleaned = re.sub(r"\s+", " ", (full_name or "").strip())
    if not cleaned:
        return "CaseOps", "Customer"
    parts = cleaned.split(" ", 1)
    first = parts[0][:50] or "CaseOps"
    last = parts[1][:50] if len(parts) > 1 and parts[1].strip() else "Customer"
    return first, last


def _normalize_mobile_digits(phone: str | None) -> tuple[str, str] | None:
    if not phone:
        return None
    digits = re.sub(r"\D+", "", phone)
    if len(digits) == 12 and digits.startswith("91"):
        return "91", digits[2:]
    if len(digits) >= 10:
        return "91", digits[-10:]
    return None


class WebhookSecretNotConfigured(RuntimeError):
    """Raised when the Pine Labs webhook secret has not been configured."""


def verify_pine_labs_signature(*, raw_body: bytes, signature: str | None) -> bool:
    secret = get_settings().pine_labs_webhook_secret
    if not secret:
        raise WebhookSecretNotConfigured(
            "Pine Labs webhook secret is not configured; refusing to accept webhooks.",
        )
    if not signature:
        return False
    expected = hmac.new(secret.encode("utf-8"), raw_body, hashlib.sha256).hexdigest()
    return hmac.compare_digest(expected, signature.strip())


def verify_pine_labs_return_signature(
    *,
    params: dict[str, str],
    signature: str | None,
    secret: str | None = None,
) -> bool:
    """Verify Pine Labs Online callback/return URL HMAC-SHA256 signature."""

    resolved_secret = (
        secret or get_settings().pine_labs_webhook_secret or get_settings().pine_labs_client_secret
    )
    if not resolved_secret or not signature:
        return False
    canonical = "&".join(
        f"{key}={params[key]}"
        for key in sorted(params.keys())
        if key.lower() != "signature" and params[key] is not None and str(params[key]) != ""
    )
    secret_bytes = resolved_secret.encode("utf-8")
    candidates = [secret_bytes]
    if len(resolved_secret) % 2 == 0 and re.fullmatch(r"[0-9a-fA-F]+", resolved_secret):
        try:
            candidates.append(bytes.fromhex(resolved_secret))
        except ValueError:
            pass
    provided = signature.strip().upper()
    for key_bytes in candidates:
        digest = hmac.new(key_bytes, canonical.encode("utf-8"), hashlib.sha256).hexdigest().upper()
        if hmac.compare_digest(digest, provided):
            return True
    return False


def _signature_values(signature: str | None) -> list[str]:
    if not signature:
        return []
    values: list[str] = []
    for token in signature.replace(";", ",").split(","):
        cleaned = token.strip()
        if not cleaned or cleaned.lower() == "v1":
            continue
        if "=" in cleaned:
            prefix, remainder = cleaned.split("=", 1)
            if (
                prefix.strip().lower() in {"v1", "sig", "signature", "sha256", "hmac"}
                and remainder.strip()
            ):
                cleaned = remainder.strip()
        if cleaned and cleaned not in values:
            values.append(cleaned)
    stripped = signature.strip()
    if stripped and stripped not in values:
        values.append(stripped)
    return values


def _webhook_secret_candidates(secret: str) -> list[bytes]:
    candidates = [secret.encode("utf-8")]
    try:
        decoded = base64.b64decode(secret, validate=True)
    except (binascii.Error, ValueError):
        decoded = b""
    if decoded and decoded not in candidates:
        candidates.append(decoded)
    return candidates


def verify_pine_labs_plural_signature(
    *,
    raw_body: bytes,
    webhook_id: str | None,
    webhook_timestamp: str | None,
    signature: str | None,
    secret: str | None = None,
    tolerance_seconds: int | None = None,
    now: datetime | None = None,
) -> bool:
    settings = get_settings()
    resolved_secret = secret or settings.pine_labs_webhook_secret
    if not resolved_secret:
        raise WebhookSecretNotConfigured(
            "Pine Labs webhook secret is not configured; refusing to accept webhooks.",
        )
    if not webhook_id or not webhook_timestamp or not signature:
        return False
    try:
        timestamp_seconds = int(str(webhook_timestamp).strip())
    except ValueError:
        return False
    current = now or datetime.now(UTC)
    event_time = datetime.fromtimestamp(timestamp_seconds, tz=UTC)
    tolerance = tolerance_seconds or settings.pine_labs_webhook_tolerance_seconds
    if abs((current - event_time).total_seconds()) > tolerance:
        return False

    signed_content = f"{webhook_id}.{webhook_timestamp}.".encode() + raw_body
    supplied_values = _signature_values(signature)
    for candidate_secret in _webhook_secret_candidates(resolved_secret):
        expected = base64.b64encode(
            hmac.new(candidate_secret, signed_content, hashlib.sha256).digest()
        ).decode("ascii")
        if any(hmac.compare_digest(expected, value) for value in supplied_values):
            return True
    return False


SENSITIVE_PAYLOAD_KEYS = frozenset(
    {
        "card_number",
        "card_cvv",
        "cvv",
        "cvv2",
        "email",
        "email_id",
        "upi_vpa",
        "vpa",
        "customer_email",
        "customer_phone",
        "customer_name",
        "phone",
        "phone_number",
        "mobile",
        "mobile_number",
        "contact_number",
        "personal_id",
        "pan",
        "aadhaar",
        "aadhar",
        "otp",
        "cvc",
        "client_secret",
        "api_key",
        "api_secret",
        "access_token",
        "refresh_token",
        "token",
        "authorization",
        "bearer",
        "webhook_secret",
        "merchant_secret",
        "secret",
        "signature",
        "webhook_signature",
        "account_number",
        "bank_acc_number",
    },
)
REDACTION_MASK = "[redacted]"


def redact_provider_payload(payload: dict[str, object]) -> dict[str, object]:
    def _redact(value: object) -> object:
        if isinstance(value, dict):
            return {
                key: (REDACTION_MASK if key.lower() in SENSITIVE_PAYLOAD_KEYS else _redact(inner))
                for key, inner in value.items()
            }
        if isinstance(value, list):
            return [_redact(item) for item in value]
        return value

    redacted = _redact(payload)
    assert isinstance(redacted, dict)
    return redacted


class _BearerTokenCache:
    """Thread-safe OAuth bearer token cache for Pine Labs Online v2."""

    _lock = Lock()
    _token: str | None = None
    _expires_at: datetime | None = None

    @classmethod
    def get(cls, fetcher) -> str:
        with cls._lock:
            now = datetime.now(UTC)
            if cls._token and cls._expires_at and cls._expires_at - now > timedelta(seconds=60):
                return cls._token
            token, expires_at = fetcher()
            cls._token = token
            cls._expires_at = expires_at
            return token

    @classmethod
    def clear(cls) -> None:
        with cls._lock:
            cls._token = None
            cls._expires_at = None


class PineLabsGatewayClient:
    """Pine Labs Online (Plural V2) REST API client.

    Covers:
    - OAuth 2.0 client_credentials token management
    - Hosted Infinity Checkout (POST /api/checkout/v1/orders) for Cards, UPI, NetBanking, Wallets
    - Payment Links (POST /api/pay/v1/paymentlink + status/notify/cancel) for pending invoices
    - Orders status & verification (GET /api/pay/v1/orders/{order_id})
    - Customers (POST /api/v1/customer)
    - Subscriptions & UPI AutoPay Mandates (/ps/api/v1/public/plans, /subscriptions, /presentations)
    - Refunds (POST /api/pay/v1/refunds/{order_id})
    - Settlements reconciliation (GET /api/settlements/v1/list & /detail/{utr})
    """

    _TOKEN_PATH = "/api/auth/v1/token"
    _DEFAULT_CHECKOUT_ORDER_PATH = "/api/checkout/v1/orders"
    _DEFAULT_ORDER_STATUS_PATH = "/api/pay/v1/orders/{order_id}"
    _DEFAULT_PAYMENT_LINK_PATH = "/api/pay/v1/paymentlink"
    _DEFAULT_PAYMENT_LINK_STATUS_PATH = "/api/pay/v1/paymentlink/{payment_link_id}"
    _DEFAULT_SUBSCRIPTION_PLAN_PATH = "/ps/api/v1/public/plans"
    _DEFAULT_SUBSCRIPTION_PATH = "/ps/api/v1/public/subscriptions"
    _DEFAULT_SUBSCRIPTION_STATUS_PATH = "/ps/api/v1/public/subscriptions/{subscription_id}"
    _DEFAULT_REFUND_PATH = "/api/pay/v1/refunds/{order_id}"
    _DEFAULT_SETTLEMENT_LIST_PATH = "/api/settlements/v1/list"

    def __init__(self) -> None:
        self.settings = get_settings()

    def _build_url(
        self,
        path: str | None,
        *,
        provider_order_id: str | None = None,
        replacements: dict[str, str] | None = None,
    ) -> str:
        if not self.settings.pine_labs_api_base_url or not path:
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail=(
                    "Online payments aren't available — Pine Labs Pay Link "
                    "isn't configured on this environment. Please contact support."
                ),
            )
        resolved_path = path
        if provider_order_id:
            resolved_path = (
                resolved_path.replace("{payment_link_id}", provider_order_id)
                .replace("{provider_order_id}", provider_order_id)
                .replace("{order_id}", provider_order_id)
            )
        if replacements:
            for placeholder, value in replacements.items():
                resolved_path = resolved_path.replace(f"{{{placeholder}}}", value)
        return f"{self.settings.pine_labs_api_base_url.rstrip('/')}/{resolved_path.lstrip('/')}"

    def _fetch_bearer_token(self) -> tuple[str, datetime]:
        """POST /api/auth/v1/token -> bearer access_token."""

        client_id = self.settings.pine_labs_client_id or self.settings.pine_labs_api_key
        client_secret = self.settings.pine_labs_client_secret or self.settings.pine_labs_api_secret
        if not client_id or not client_secret or not self.settings.pine_labs_api_base_url:
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail=(
                    "Online payments aren't available — Pine Labs gateway credentials "
                    "are incomplete on this environment."
                ),
            )
        token_url = self.settings.pine_labs_api_base_url.rstrip("/") + self._TOKEN_PATH
        body: dict[str, object] = {
            "grant_type": "client_credentials",
            "client_id": client_id,
            "client_secret": client_secret,
        }
        if self.settings.pine_labs_merchant_id:
            body["merchant_id"] = self.settings.pine_labs_merchant_id
        response = httpx.post(
            token_url,
            json=body,
            headers={
                "Content-Type": "application/json",
                "Accept": "application/json",
                "Request-ID": str(uuid.uuid4()),
                "Request-Timestamp": (
                    datetime.now(UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z")
                ),
            },
            timeout=self.settings.pine_labs_request_timeout_seconds,
        )
        response.raise_for_status()
        payload = response.json()
        token = payload.get("access_token")
        expires_at_raw = payload.get("expires_at") or ""
        try:
            expires_at = datetime.fromisoformat(expires_at_raw.replace("Z", "+00:00"))
            if expires_at.tzinfo is None:
                expires_at = expires_at.replace(tzinfo=UTC)
        except ValueError:
            expires_at = datetime.now(UTC) + timedelta(minutes=30)
        if not token:
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail=(
                    "Online payments are temporarily unavailable — Pine Labs did not "
                    "return a valid access token."
                ),
            )
        return token, expires_at

    def _build_headers(self) -> dict[str, str]:
        token = _BearerTokenCache.get(self._fetch_bearer_token)
        return {
            "Authorization": f"Bearer {token}",
            "Content-Type": "application/json",
            "Accept": "application/json",
            "Request-ID": str(uuid.uuid4()),
            "Request-Timestamp": (
                datetime.now(UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z")
            ),
        }

    def _post_json(self, url: str, payload: dict[str, object]) -> dict[str, object]:
        response = httpx.post(
            url,
            json=payload,
            headers=self._build_headers(),
            timeout=self.settings.pine_labs_request_timeout_seconds,
        )
        if response.status_code == 401:
            _BearerTokenCache.clear()
            response = httpx.post(
                url,
                json=payload,
                headers=self._build_headers(),
                timeout=self.settings.pine_labs_request_timeout_seconds,
            )
        response.raise_for_status()
        data = response.json()
        return data if isinstance(data, dict) else {"data": data}

    def _request_json(
        self,
        method: str,
        url: str,
        *,
        payload: dict[str, object] | None = None,
        params: dict[str, object] | None = None,
    ) -> dict[str, object]:
        kwargs: dict[str, Any] = {
            "headers": self._build_headers(),
            "timeout": self.settings.pine_labs_request_timeout_seconds,
            "raise_for_status": False,
        }
        if payload is not None:
            kwargs["json"] = payload
        if params is not None:
            kwargs["params"] = params
        response = request_with_retries(method, url, **kwargs)
        if response.status_code == 401:
            _BearerTokenCache.clear()
            kwargs["headers"] = self._build_headers()
            response = request_with_retries(method, url, **kwargs)
        response.raise_for_status()
        data = response.json() if response.content else {}
        return data if isinstance(data, dict) else {"data": data}

    def _customer_block(
        self,
        *,
        customer_name: str | None,
        customer_email: str | None,
        customer_phone: str | None,
        customer_id: str | None = None,
        gstin: str | None = None,
        merchant_customer_reference: str | None = None,
        billing_address: dict[str, Any] | None = None,
    ) -> dict[str, object]:
        first_name, last_name = _split_customer_name(customer_name)
        block: dict[str, object] = {
            "first_name": first_name,
            "last_name": last_name,
        }
        if customer_email:
            block["email_id"] = customer_email[:50]
        normalized_phone = _normalize_mobile_digits(customer_phone)
        if normalized_phone:
            block["country_code"], block["mobile_number"] = normalized_phone
        if customer_id:
            block["customer_id"] = customer_id[:50]
        if merchant_customer_reference:
            block["merchant_customer_reference"] = merchant_customer_reference[:50]
        if gstin:
            block["gstin"] = gstin.strip().upper()[:20]
        if billing_address:
            block["billing_address"] = billing_address
        return block

    # ------------------------------------------------- Hosted Checkout Orders

    def create_checkout_order(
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
        failure_url: str | None = None,
        allowed_payment_methods: list[str] | None = None,
        customer_id: str | None = None,
        gstin: str | None = None,
        merchant_metadata: dict[str, str] | None = None,
    ) -> PineLabsCreatePaymentLinkResult:
        """Create a Pine Labs Hosted Checkout session (Cards, UPI, NetBanking, Wallet)."""

        methods = allowed_payment_methods or list(self.settings.pine_labs_allowed_payment_methods)
        customer_block = self._customer_block(
            customer_name=customer_name,
            customer_email=customer_email,
            customer_phone=customer_phone,
            customer_id=customer_id,
            gstin=gstin,
        )
        purchase_details: dict[str, object] = {"customer": customer_block}
        if merchant_metadata:
            purchase_details["merchant_metadata"] = {
                str(k)[:50]: str(v)[:256] for k, v in list(merchant_metadata.items())[:10]
            }
        payload: dict[str, object] = {
            "merchant_order_reference": merchant_order_id[:50],
            "order_amount": {"value": int(amount_minor), "currency": currency},
            "integration_mode": "REDIRECT",
            "pre_auth": False,
            "allowed_payment_methods": methods,
            "notes": (description or "CaseOps Billing")[:200],
            "callback_url": return_url,
            "failure_callback_url": failure_url or return_url,
            "purchase_details": purchase_details,
        }
        path = self.settings.pine_labs_payment_order_path or self._DEFAULT_CHECKOUT_ORDER_PATH
        data = self._post_json(self._build_url(path), payload)
        inner = data.get("data") if isinstance(data.get("data"), dict) else data
        if not isinstance(inner, dict):
            inner = data
        return PineLabsCreatePaymentLinkResult(
            provider_order_id=_extract_first(inner, "order_id", "provider_order_id", "payment_id"),
            payment_url=_extract_first(
                inner,
                "redirect_url",
                "checkout_url",
                "payment_url",
                "payment_link",
            ),
            provider_reference=_extract_first(
                inner,
                "merchant_order_reference",
                "reference_id",
            )
            or merchant_order_id,
            status=_normalize_status(
                _extract_first(inner, "status", "order_status", "payment_status") or "created"
            ),
            raw_payload=data,
            checkout_token=_extract_first(inner, "token", "order_token"),
        )

    def fetch_order_status(self, *, order_id: str) -> PineLabsPaymentStatusResult:
        """GET /api/pay/v1/orders/{order_id}."""

        url = self._build_url(self._DEFAULT_ORDER_STATUS_PATH, provider_order_id=order_id)
        data = self._request_json("GET", url)
        return self._parse_status_response(data)

    # --------------------------------------------------------- Payment Links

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
        allowed_payment_methods: list[str] | None = None,
        gstin: str | None = None,
        merchant_metadata: dict[str, str] | None = None,
    ) -> PineLabsCreatePaymentLinkResult:
        expire_by = (
            (datetime.now(UTC) + timedelta(days=max(1, min(expire_days, 180))))
            .isoformat(timespec="milliseconds")
            .replace("+00:00", "Z")
        )
        customer_block = self._customer_block(
            customer_name=customer_name,
            customer_email=customer_email,
            customer_phone=customer_phone,
            gstin=gstin,
        )
        payload: dict[str, object] = {
            "amount": {"value": int(amount_minor), "currency": currency},
            "description": (description or "")[:250],
            "merchant_payment_link_reference": merchant_order_id[:50],
            "allowed_payment_methods": (
                allowed_payment_methods or list(self.settings.pine_labs_allowed_payment_methods)
            ),
            "callback_url": return_url,
            "failure_callback_url": failure_url or return_url,
            "expire_by": expire_by,
        }
        if customer_block:
            payload["customer"] = customer_block
        if merchant_metadata:
            payload["merchant_metadata"] = {
                str(k)[:50]: str(v)[:256] for k, v in list(merchant_metadata.items())[:10]
            }
        _ = webhook_url  # Configured via Pine Labs dashboard out-of-band.
        path = self.settings.pine_labs_payment_link_path or self._DEFAULT_PAYMENT_LINK_PATH
        data = self._post_json(self._build_url(path), payload)
        inner = data.get("data") if isinstance(data.get("data"), dict) else data
        if not isinstance(inner, dict):
            inner = data
        link_id = _extract_first(inner, "payment_link_id")
        return PineLabsCreatePaymentLinkResult(
            provider_order_id=_extract_first(
                inner,
                "payment_link_id",
                "provider_order_id",
                "order_id",
                "payment_id",
            ),
            provider_link_id=link_id,
            payment_url=_extract_first(
                inner,
                "payment_link",
                "payment_link_url",
                "short_url",
                "payment_url",
                "checkout_url",
                "redirect_url",
            ),
            provider_reference=_extract_first(
                inner,
                "merchant_payment_link_reference",
                "reference_id",
                "provider_reference",
            ),
            status=_normalize_status(
                _extract_first(inner, "status", "payment_link_status", "payment_status"),
            ),
            raw_payload=data,
        )

    def resend_payment_link_notification(self, *, payment_link_id: str) -> dict[str, object]:
        """PATCH /api/pay/v1/paymentlink/{payment_link_id}/notify."""

        url = self._build_url(
            "/api/pay/v1/paymentlink/{payment_link_id}/notify",
            provider_order_id=payment_link_id,
        )
        return self._request_json("PATCH", url, payload={})

    def cancel_payment_link(self, *, payment_link_id: str) -> dict[str, object]:
        """PUT /api/pay/v1/paymentlink/{payment_link_id}/cancel."""

        url = self._build_url(
            "/api/pay/v1/paymentlink/{payment_link_id}/cancel",
            provider_order_id=payment_link_id,
        )
        return self._request_json("PUT", url, payload={})

    def fetch_payment_status(self, *, provider_order_id: str) -> PineLabsPaymentStatusResult:
        if provider_order_id.startswith("pl-"):
            path = (
                self.settings.pine_labs_payment_status_path
                or self._DEFAULT_PAYMENT_LINK_STATUS_PATH
            )
        else:
            path = self.settings.pine_labs_payment_status_path or self._DEFAULT_ORDER_STATUS_PATH
        url = self._build_url(path, provider_order_id=provider_order_id)
        data = self._request_json("GET", url)
        return self._parse_status_response(data)

    # ------------------------------------------ Customers & UPI AutoPay Plans

    def create_customer(
        self,
        *,
        merchant_customer_reference: str,
        customer_name: str | None,
        customer_email: str | None,
        customer_phone: str | None,
        gstin: str | None = None,
        billing_address: dict[str, Any] | None = None,
    ) -> PineLabsCustomerResult:
        """POST /api/v1/customer."""

        payload = self._customer_block(
            customer_name=customer_name,
            customer_email=customer_email,
            customer_phone=customer_phone,
            gstin=gstin,
            merchant_customer_reference=merchant_customer_reference,
            billing_address=billing_address,
        )
        url = self._build_url(self.settings.pine_labs_customer_path)
        data = self._post_json(url, payload)
        inner = data.get("data") if isinstance(data.get("data"), dict) else data
        if not isinstance(inner, dict):
            inner = data
        customer_id = _extract_first(inner, "customer_id", "id")
        if not customer_id:
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail="Pine Labs did not return a customer_id.",
            )
        return PineLabsCustomerResult(
            customer_id=customer_id,
            status=_extract_first(inner, "status") or "ACTIVE",
            raw_payload=data,
        )

    def create_subscription_plan(
        self,
        *,
        merchant_plan_reference: str,
        plan_name: str,
        plan_description: str,
        frequency: str,
        amount_minor: int,
        max_limit_amount_minor: int,
        currency: str = "INR",
        initial_debit_amount_minor: int | None = None,
        trial_period_in_days: int = 0,
        end_date: datetime | None = None,
        merchant_metadata: dict[str, str] | None = None,
    ) -> PineLabsSubscriptionPlanResult:
        """POST /ps/api/v1/public/plans."""

        now = datetime.now(UTC)
        resolved_end = end_date or (now + timedelta(days=365 * 5))
        payload: dict[str, object] = {
            "merchant_plan_reference": merchant_plan_reference[:50],
            "plan_name": plan_name[:120],
            "plan_description": plan_description[:250],
            "frequency": frequency,
            "amount": {"value": int(amount_minor), "currency": currency},
            "max_limit_amount": {"value": int(max_limit_amount_minor), "currency": currency},
            "trial_period_in_days": max(0, int(trial_period_in_days)),
            "start_date": now.isoformat(timespec="seconds").replace("+00:00", "Z"),
            "end_date": resolved_end.isoformat(timespec="seconds").replace("+00:00", "Z"),
            "auto_debit_ot": "false",
        }
        if initial_debit_amount_minor is not None and initial_debit_amount_minor > 0:
            payload["initial_debit_amount"] = {
                "value": int(initial_debit_amount_minor),
                "currency": currency,
            }
        if merchant_metadata:
            payload["merchant_metadata"] = {
                str(k)[:50]: str(v)[:256] for k, v in list(merchant_metadata.items())[:10]
            }
        path = (
            self.settings.pine_labs_subscription_plan_path or self._DEFAULT_SUBSCRIPTION_PLAN_PATH
        )
        data = self._post_json(self._build_url(path), payload)
        inner = data.get("data") if isinstance(data.get("data"), dict) else data
        if not isinstance(inner, dict):
            inner = data
        plan_id = _extract_first(inner, "plan_id", "id")
        if not plan_id:
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail="Pine Labs did not return a subscription plan_id.",
            )
        return PineLabsSubscriptionPlanResult(
            plan_id=plan_id,
            status=_extract_first(inner, "status") or "ACTIVE",
            raw_payload=data,
        )

    def create_subscription(
        self,
        *,
        merchant_subscription_reference: str,
        plan_id: str,
        customer_id: str,
        callback_url: str,
        failure_callback_url: str | None = None,
        start_date: datetime | None = None,
        end_date: datetime | None = None,
        allowed_payment_methods: list[str] | None = None,
        merchant_metadata: dict[str, str] | None = None,
    ) -> PineLabsSubscriptionResult:
        """POST /ps/api/v1/public/subscriptions (UPI AutoPay REDIRECT mandate registration)."""

        now = datetime.now(UTC)
        resolved_start = start_date or (now + timedelta(minutes=2))
        resolved_end = end_date or (resolved_start + timedelta(days=365 * 3))
        payload: dict[str, object] = {
            "merchant_subscription_reference": merchant_subscription_reference[:50],
            "plan_id": plan_id,
            "customer_id": customer_id,
            "enable_notification": True,
            "start_date": resolved_start.isoformat(timespec="seconds").replace("+00:00", "Z"),
            "end_date": resolved_end.isoformat(timespec="seconds").replace("+00:00", "Z"),
            "allowed_payment_methods": allowed_payment_methods or ["UPI"],
            "integration_mode": "REDIRECT",
            "is_tpv_enabled": False,
            "callback_url": callback_url,
            "failure_callback_url": failure_callback_url or callback_url,
        }
        if merchant_metadata:
            payload["merchant_metadata"] = {
                str(k)[:50]: str(v)[:256] for k, v in list(merchant_metadata.items())[:10]
            }
        path = self.settings.pine_labs_subscription_path or self._DEFAULT_SUBSCRIPTION_PATH
        data = self._post_json(self._build_url(path), payload)
        inner = data.get("data") if isinstance(data.get("data"), dict) else data
        if not isinstance(inner, dict):
            inner = data
        subscription_id = _extract_first(inner, "subscription_id", "id")
        if not subscription_id:
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail="Pine Labs did not return a subscription_id.",
            )
        raw_status = _extract_first(inner, "status") or "CREATED"
        return PineLabsSubscriptionResult(
            subscription_id=subscription_id,
            order_id=_extract_first(inner, "order_id"),
            redirect_url=_extract_first(inner, "redirect_url", "checkout_url", "payment_url"),
            status=raw_status,
            mandate_status=normalize_mandate_status(raw_status),
            raw_payload=data,
        )

    def fetch_subscription(self, *, subscription_id: str) -> PineLabsSubscriptionResult:
        """GET /ps/api/v1/public/subscriptions/{subscription_id}."""

        path = (
            self.settings.pine_labs_subscription_status_path
            or self._DEFAULT_SUBSCRIPTION_STATUS_PATH
        )
        url = self._build_url(path, replacements={"subscription_id": subscription_id})
        data = self._request_json("GET", url)
        inner = data.get("data") if isinstance(data.get("data"), dict) else data
        if not isinstance(inner, dict):
            inner = data
        raw_status = _extract_first(inner, "status") or "PENDING"
        return PineLabsSubscriptionResult(
            subscription_id=_extract_first(inner, "subscription_id", "id") or subscription_id,
            order_id=_extract_first(inner, "order_id"),
            redirect_url=_extract_first(inner, "redirect_url"),
            status=raw_status,
            mandate_status=normalize_mandate_status(raw_status),
            raw_payload=data,
        )

    def _mutate_subscription(
        self,
        *,
        subscription_id: str,
        action: str,
    ) -> PineLabsSubscriptionResult:
        base_path = (
            self.settings.pine_labs_subscription_path or self._DEFAULT_SUBSCRIPTION_PATH
        ).rstrip("/")
        url = self._build_url(f"{base_path}/{subscription_id}/{action}")
        data = self._post_json(url, {})
        inner = data.get("data") if isinstance(data.get("data"), dict) else data
        if not isinstance(inner, dict):
            inner = data
        raw_status = _extract_first(inner, "status") or action.upper()
        return PineLabsSubscriptionResult(
            subscription_id=_extract_first(inner, "subscription_id", "id") or subscription_id,
            order_id=_extract_first(inner, "order_id"),
            redirect_url=None,
            status=raw_status,
            mandate_status=normalize_mandate_status(raw_status),
            raw_payload=data,
        )

    def pause_subscription(self, *, subscription_id: str) -> PineLabsSubscriptionResult:
        return self._mutate_subscription(subscription_id=subscription_id, action="pause")

    def resume_subscription(self, *, subscription_id: str) -> PineLabsSubscriptionResult:
        return self._mutate_subscription(subscription_id=subscription_id, action="resume")

    def cancel_subscription(self, *, subscription_id: str) -> PineLabsSubscriptionResult:
        return self._mutate_subscription(subscription_id=subscription_id, action="cancel")

    def create_subscription_presentation(
        self,
        *,
        subscription_id: str,
        merchant_presentation_reference: str,
        amount_minor: int,
        due_date: datetime,
        currency: str = "INR",
    ) -> PineLabsPresentationResult:
        """POST /ps/api/v1/public/subscriptions/{subscription_id}/presentations."""

        url = self._build_url(
            self.settings.pine_labs_subscription_presentation_path,
            replacements={"subscription_id": subscription_id},
        )
        data = self._post_json(
            url,
            {
                "subscription_id": subscription_id,
                "due_date": due_date.isoformat(timespec="seconds").replace("+00:00", "Z"),
                "amount": {"value": int(amount_minor), "currency": currency},
                "merchant_presentation_reference": merchant_presentation_reference[:50],
            },
        )
        inner = data.get("data") if isinstance(data.get("data"), dict) else data
        if not isinstance(inner, dict):
            inner = data
        return PineLabsPresentationResult(
            presentation_id=_extract_first(inner, "presentation_id", "id"),
            status=_extract_first(inner, "status") or "PENDING",
            raw_payload=data,
        )

    def send_subscription_pre_debit_notification(
        self,
        *,
        subscription_id: str,
        merchant_presentation_reference: str,
        amount_minor: int,
        due_date: datetime,
        currency: str = "INR",
        is_merchant_retry: bool = False,
    ) -> PineLabsPresentationResult:
        """POST /ps/api/v1/public/subscriptions/notify (NPCI 24h Pre-Debit Notification)."""

        url = self._build_url(self.settings.pine_labs_subscription_notify_path)
        data = self._post_json(
            url,
            {
                "subscription_id": subscription_id,
                "due_date": due_date.isoformat(timespec="seconds").replace("+00:00", "Z"),
                "amount": {"value": int(amount_minor), "currency": currency},
                "merchant_presentation_reference": merchant_presentation_reference[:50],
                "is_merchant_retry": is_merchant_retry,
            },
        )
        inner = data.get("data") if isinstance(data.get("data"), dict) else data
        if not isinstance(inner, dict):
            inner = data
        return PineLabsPresentationResult(
            presentation_id=_extract_first(inner, "presentation_id", "id"),
            status=_extract_first(inner, "status") or "NOTIFIED",
            raw_payload=data,
        )

    def execute_subscription_debit(
        self,
        *,
        presentation_id: str,
        merchant_presentation_reference: str,
        is_merchant_retry: bool = False,
    ) -> PineLabsPresentationResult:
        """POST /ps/api/v1/public/subscriptions/execute."""

        url = self._build_url(self.settings.pine_labs_subscription_execute_path)
        data = self._post_json(
            url,
            {
                "presentation_id": presentation_id,
                "merchant_presentation_reference": merchant_presentation_reference[:50],
                "is_merchant_retry": is_merchant_retry,
            },
        )
        inner = data.get("data") if isinstance(data.get("data"), dict) else data
        if not isinstance(inner, dict):
            inner = data
        return PineLabsPresentationResult(
            presentation_id=_extract_first(inner, "presentation_id", "id") or presentation_id,
            status=_extract_first(inner, "status") or "PENDING",
            raw_payload=data,
        )

    # ---------------------------------------------------- Refunds & Settlements

    def create_refund(
        self,
        *,
        order_id: str,
        merchant_refund_reference: str,
        amount_minor: int,
        currency: str = "INR",
        reason: str | None = None,
    ) -> PineLabsRefundResult:
        """POST /api/pay/v1/refunds/{order_id}."""

        path = self.settings.pine_labs_refund_path or self._DEFAULT_REFUND_PATH
        url = self._build_url(path, provider_order_id=order_id)
        payload: dict[str, object] = {
            "merchant_order_reference": merchant_refund_reference[:50],
            "order_amount": {"value": int(amount_minor), "currency": currency},
        }
        if reason:
            payload["notes"] = reason[:200]
        data = self._post_json(url, payload)
        inner = data.get("data") if isinstance(data.get("data"), dict) else data
        if not isinstance(inner, dict):
            inner = data
        return PineLabsRefundResult(
            refund_id=_extract_first(inner, "refund_id", "order_id", "id"),
            order_id=order_id,
            status=_normalize_status(_extract_first(inner, "status") or "pending"),
            amount_minor=_extract_amount_minor(inner) or int(amount_minor),
            raw_payload=data,
        )

    def list_settlements(
        self,
        *,
        start_date: str | datetime,
        end_date: str | datetime,
        page: int = 1,
        per_page: int = 10,
    ) -> list[PineLabsSettlementBatch]:
        """GET /api/settlements/v1/list."""

        path = self.settings.pine_labs_settlement_path or self._DEFAULT_SETTLEMENT_LIST_PATH
        url = self._build_url(path)
        start_str = start_date if isinstance(start_date, str) else start_date.isoformat()
        end_str = end_date if isinstance(end_date, str) else end_date.isoformat()
        data = self._request_json(
            "GET",
            url,
            params={
                "start_date": start_str,
                "end_date": end_str,
                "page": page,
                "per_page": max(1, min(per_page, 50)),
            },
        )
        raw_items = data.get("data") if isinstance(data.get("data"), list) else []
        batches: list[PineLabsSettlementBatch] = []
        for item in raw_items:
            if not isinstance(item, dict):
                continue
            utr = _extract_first(item, "utr_number", "utr")
            if not utr:
                continue
            batches.append(
                PineLabsSettlementBatch(
                    utr_number=utr,
                    settled_date=_extract_first(item, "settled_date", "last_processed_date"),
                    bank_name=_extract_first(item, "bank_name"),
                    total_amount_minor=_coerce_minor_value(item.get("total_amount")) or 0,
                    actual_transaction_amount_minor=(
                        _coerce_minor_value(item.get("actual_transaction_amount")) or 0
                    ),
                    total_deduction_amount_minor=(
                        _coerce_minor_value(item.get("total_deduction_amount")) or 0
                    ),
                    total_transactions_count=int(item.get("total_transactions_count") or 0),
                    raw_payload=item,
                )
            )
        return batches

    def get_settlement_by_utr(
        self,
        *,
        utr: str,
        page: int = 1,
        per_page: int = 10,
    ) -> PineLabsSettlementBatch:
        """GET /api/settlements/v1/detail/{utr}."""

        url = self._build_url(
            self.settings.pine_labs_settlement_detail_path,
            replacements={"utr": utr},
        )
        data = self._request_json("GET", url, params={"page": page, "per_page": per_page})
        inner = data.get("data") if isinstance(data.get("data"), dict) else data
        if not isinstance(inner, dict):
            inner = data
        raw_txns = (
            inner.get("transactions")
            or inner.get("transaction_details")
            or inner.get("settlement_details")
            or []
        )
        txns = (
            [item for item in raw_txns if isinstance(item, dict)]
            if isinstance(raw_txns, list)
            else []
        )
        return PineLabsSettlementBatch(
            utr_number=_extract_first(inner, "utr_number", "utr") or utr,
            settled_date=_extract_first(inner, "settled_date", "last_processed_date"),
            bank_name=_extract_first(inner, "bank_name"),
            total_amount_minor=(
                _coerce_minor_value(inner.get("total_settled_amount") or inner.get("total_amount"))
                or 0
            ),
            actual_transaction_amount_minor=(
                _coerce_minor_value(inner.get("actual_transaction_amount")) or 0
            ),
            total_deduction_amount_minor=(
                _coerce_minor_value(
                    inner.get("total_deduction_amount") or inner.get("total_mdr_amount")
                )
                or 0
            ),
            total_transactions_count=int(inner.get("total_transactions_count") or len(txns)),
            transactions=txns,
            raw_payload=data,
        )

    # ---------------------------------------------------- Status & Webhooks

    def _parse_status_response(self, payload: dict[str, object]) -> PineLabsPaymentStatusResult:
        inner = payload.get("data") if isinstance(payload.get("data"), dict) else payload
        if not isinstance(inner, dict):
            inner = payload
        event_type = _extract_first(payload, "event_type", "type") or _extract_first(
            inner, "event_type", "type"
        )
        mode, summary, rrn, provider_payment_id = _extract_payment_details(inner)
        raw_status = (
            _extract_first(
                inner,
                "payment_link_status",
                "status",
                "order_status",
                "payment_status",
                "event_type",
                "type",
            )
            or event_type
        )
        return PineLabsPaymentStatusResult(
            provider_order_id=_extract_first(
                inner,
                "payment_link_id",
                "provider_order_id",
                "order_id",
                "payment_id",
                "merchant_order_id",
                "merchant_payment_link_reference",
                "merchant_order_reference",
                "merchant_reference",
            ),
            provider_reference=_extract_first(
                inner,
                "merchant_payment_link_reference",
                "merchant_order_reference",
                "merchant_subscription_reference",
                "merchant_reference",
                "reference_id",
                "provider_reference",
            ),
            status=_normalize_status(raw_status),
            amount_received_minor=_extract_amount_minor(inner),
            raw_payload=payload,
            payment_mode=mode,
            payment_method_summary=summary,
            acquirer_rrn=rrn,
            provider_payment_id=provider_payment_id,
            provider_subscription_id=_extract_first(
                inner, "subscription_id", "provider_subscription_id", "mandate_id"
            )
            or _extract_first(payload, "subscription_id", "mandate_id"),
            event_type=event_type,
        )

    def parse_webhook_payload(self, payload: dict[str, object]) -> PineLabsPaymentStatusResult:
        return self._parse_status_response(payload)


def dump_provider_payload(payload: dict[str, object]) -> str:
    return json.dumps(payload, separators=(",", ":"), sort_keys=True)
