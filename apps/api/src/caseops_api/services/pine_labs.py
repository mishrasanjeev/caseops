from __future__ import annotations

import base64
import binascii
import contextlib
import hashlib
import hmac
import json
import logging
import re
import uuid
from dataclasses import dataclass, field
from datetime import UTC, date, datetime, timedelta
from decimal import ROUND_HALF_UP, Decimal, InvalidOperation
from threading import Lock
from typing import Any
from urllib.parse import quote, urlsplit

import httpx
from fastapi import HTTPException, status

from caseops_api.core.settings import Settings, get_settings
from caseops_api.services.http_retries import request_with_retries

logger = logging.getLogger(__name__)

DEFAULT_PRODUCTION_API_BASE_URL = "https://api.pluralpay.in"
DEFAULT_SANDBOX_API_BASE_URL = "https://pluraluat.v2.pinepg.in"
_SAFE_GATEWAY_ID_RE = re.compile(r"^[A-Za-z0-9_-]{1,128}$")
_SAFE_GATEWAY_PATH_RE = re.compile(r"^/[A-Za-z0-9/_-]+$")


def _safe_gateway_id(value: str, *, field_name: str = "identifier") -> str:
    """Reject path traversal, query injection, or non-token chars in Pine Labs path IDs."""

    cleaned = str(value or "").strip()
    if not _SAFE_GATEWAY_ID_RE.fullmatch(cleaned):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Invalid Pine Labs {field_name}.",
        )
    return quote(cleaned, safe="")


def resolve_pine_labs_api_base_url(settings: Settings | None = None) -> str | None:
    """Resolve the active Pine Labs Plural V2 API base URL.

    Explicit `CASEOPS_PINE_LABS_API_BASE_URL` wins; otherwise infer the canonical
    Pine Labs Online V2 base URL from `CASEOPS_PINE_LABS_ENV` (`production` ->
    `https://api.pluralpay.in`, `uat`/`sandbox` -> `https://pluraluat.v2.pinepg.in`).
    """

    active = settings or get_settings()
    explicit = (getattr(active, "pine_labs_api_base_url", None) or "").strip()
    if explicit:
        return explicit.rstrip("/")
    env_value = (getattr(active, "pine_labs_env", None) or "").strip().lower()
    if env_value in {"production", "prod", "live"}:
        return DEFAULT_PRODUCTION_API_BASE_URL
    if env_value in {"uat", "sandbox", "staging"}:
        return DEFAULT_SANDBOX_API_BASE_URL
    return None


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
    total_mdr_minor: int = 0
    total_gst_minor: int = 0
    transactions: list[dict[str, Any]] = field(default_factory=list)
    raw_payload: dict[str, object] = field(default_factory=dict)


def _normalize_status(status_value: str | None) -> str:
    normalized = (status_value or "").strip().lower()
    normalized = normalized.replace(".", "_")
    normalized_event = normalized
    if normalized in {"created", "initiated"}:
        return "created"
    if normalized_event in {"order_authorized", "authorized"}:
        return "authorized"
    if normalized_event in {
        "order_processed",
        "payment_captured",
        "payment_link_paid",
        "subscription_activated",
        "subscription_charged",
        "subscription_resumed",
        "subscription_completed",
    }:
        return "paid"
    if normalized_event in {"subscription_paused", "paused"}:
        return "paused"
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
    if normalized in {"paid", "success", "captured", "completed", "processed", "active", "resumed"}:
        return "paid"
    if normalized_event in {"partially_refunded"}:
        return "partially_refunded"
    if normalized_event in {
        "refund_processed",
        "payment_refund_success",
        "fully_refunded",
        "refunded",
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
    if normalized_event in {
        "order_cancelled",
        "order_canceled",
        "payment_cancelled",
        "payment_canceled",
        "payment_link_cancelled",
        "payment_link_canceled",
        "subscription_cancelled",
        "subscription_canceled",
    }:
        return "cancelled"
    if normalized_event in {
        "expired",
        "order_expired",
        "payment_link_expired",
        "subscription_expired",
    }:
        return "expired"
    return "unknown"


def normalize_mandate_status(status_value: str | None) -> str:
    normalized = (status_value or "").strip().lower().replace(".", "_")
    if normalized in {
        "active",
        "resumed",
        "subscription_activated",
        "subscription_resumed",
        "trial",
    }:
        return "active"
    if normalized in {
        "created",
        "pending",
        "initiated",
        "resuming",
        "updating",
        "subscription_created",
        "subscription_pending",
    }:
        return "pending"
    if normalized in {"paused", "subscription_paused"}:
        return "paused"
    if normalized in {
        "halted",
        "subscription_halted",
        "failed",
        "debit_failed",
        "presentation_failed",
    }:
        return "halted"
    if normalized in {"cancelled", "canceled", "cancelling", "revoked", "subscription_cancelled"}:
        return "cancelled"
    if normalized in {
        "expired",
        "completed",
        "inactive",
        "subscription_completed",
        "subscription_expired",
    }:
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
    """Parse monetary fields on Pine Labs Orders/Checkout/Links (minor paise units)."""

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
            paise = (Decimal(text_value) * Decimal("100")).quantize(
                Decimal("1"),
                rounding=ROUND_HALF_UP,
            )
            return int(paise)
        return int(text_value)
    except (InvalidOperation, ValueError):
        return None


def _coerce_rupees_to_minor(value: object) -> int | None:
    """Convert Pine Labs Settlements V1 amounts (reported in rupees) to integer paise.

    Official Plural Settlements V1 (`/api/settlements/v1/list` and `/detail/{utr}`)
    reports monetary fields in INR rupees as JSON numbers (e.g. `2`, `0.96`, `0.04`).
    If a nested `{value, currency}` object is encountered, delegate to `_coerce_minor_value`.
    """

    if value is None or isinstance(value, bool):
        return None
    if isinstance(value, dict):
        return _coerce_minor_value(value)
    text_value = str(value).strip()
    if not text_value:
        return None
    try:
        dec = Decimal(text_value)
    except InvalidOperation:
        return None
    return int((dec * Decimal("100")).quantize(Decimal("1"), rounding=ROUND_HALF_UP))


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
    if payment_obj is not None:
        provider_payment_id = _extract_first(
            payment_obj,
            "id",
            "payment_id",
            "transaction_id",
        )
    else:
        # Never confuse outer order/event `id` with a payment ID when `payments` is empty.
        provider_payment_id = _extract_first(
            payload,
            "payment_id",
            "transaction_id",
        )
    raw_mode = _extract_first(source, "payment_method", "payment_mode", "method")
    mode = raw_mode.upper() if raw_mode else None

    summary: str | None = None
    option = source.get("payment_option")
    if isinstance(option, dict):
        card_data = option.get("card_data")
        upi_data = option.get("upi_details") or option.get("upi_data")
        nb_data = option.get("netbanking_details") or option.get("netbanking_data")
        wallet_data = option.get("wallet_details") or option.get("wallet_data")
        if isinstance(card_data, dict):
            network = _extract_first(card_data, "network_name", "card_type") or "Card"
            last4 = _extract_first(card_data, "last4_digit", "last4")
            summary = f"{network.title()} •••• {last4}" if last4 else network.title()
            mode = mode or "CARD"
        elif isinstance(upi_data, dict):
            txn_mode = _extract_first(upi_data, "txn_mode", "upi_option")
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


def _sanitize_pine_labs_text(
    value: str | None,
    *,
    max_len: int,
    fallback: str = "CaseOps",
) -> str:
    """Strip characters rejected by Pine Labs text validators while keeping readable ASCII."""

    cleaned = re.sub(r"[^A-Za-z0-9 -]+", " ", value or "")
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    return (cleaned or fallback)[:max_len]


def _sanitize_pine_labs_ref(
    value: str | None,
    *,
    max_len: int = 50,
    fallback: str = "co-ref",
) -> str:
    """Normalize merchant references to Pine Labs-safe ASCII [A-Za-z0-9-]."""

    cleaned = re.sub(r"[^A-Za-z0-9-]+", "-", (value or "").replace("_", "-"))
    cleaned = re.sub(r"-{2,}", "-", cleaned).strip("-")
    return (cleaned or fallback)[:max_len]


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
    expected = hmac.new(secret.encode("utf-8"), raw_body, hashlib.sha256).hexdigest().lower()
    return hmac.compare_digest(expected, signature.strip().lower())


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
        with contextlib.suppress(ValueError):
            candidates.append(bytes.fromhex(resolved_secret))
    provided = signature.strip().upper()
    for key_bytes in candidates:
        digest = hmac.new(key_bytes, canonical.encode("utf-8"), hashlib.sha256).hexdigest().upper()
        if hmac.compare_digest(digest, provided):
            return True
    return False


def _signature_values(signature: str | None) -> list[str]:
    """Extract candidate signature values from Standard Webhooks v1 headers.

    Supports rotated space-delimited headers (`v1,<sig1> v1,<sig2>`), comma/semicolon
    lists, and `v1=`/`sha256=` prefixes without stripping trailing Base64 `=` padding.
    """

    if not signature:
        return []
    values: list[str] = []
    # Split on whitespace first (Standard Webhooks v1 rotation format: `v1,sig1 v1,sig2`),
    # then split each chunk on comma/semicolon.
    for chunk in signature.strip().split():
        for token in chunk.replace(";", ",").split(","):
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
    raw = secret.strip()
    candidates: list[bytes] = [raw.encode("utf-8")]
    b64_source = raw[6:] if raw.startswith("whsec_") else raw
    if b64_source != raw:
        b64_raw_bytes = b64_source.encode("utf-8")
        if b64_raw_bytes not in candidates:
            candidates.append(b64_raw_bytes)
    try:
        decoded = base64.b64decode(b64_source, validate=True)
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
    ts_text = str(webhook_timestamp).strip()
    id_text = str(webhook_id).strip()
    if not ts_text or not id_text:
        return False
    try:
        timestamp_seconds = int(ts_text)
        event_time = datetime.fromtimestamp(timestamp_seconds, tz=UTC)
    except (ValueError, OverflowError, OSError):
        return False
    current = now or datetime.now(UTC)
    tolerance = (
        settings.pine_labs_webhook_tolerance_seconds
        if tolerance_seconds is None
        else tolerance_seconds
    )
    if abs((current - event_time).total_seconds()) > tolerance:
        return False

    signed_content = f"{id_text}.{ts_text}.".encode() + raw_body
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
    """Thread-safe OAuth bearer token cache keyed by (base_url, client_id, merchant_id).

    Never holds the mutex across network I/O so concurrent workers are not stalled.
    """

    _lock = Lock()
    _entries: dict[tuple[str, str, str], tuple[str, datetime]] = {}
    _token: str | None = None
    _expires_at: datetime | None = None

    @classmethod
    def get(cls, fetcher, *, cache_key: tuple[str, str, str] = ("", "", "")) -> str:
        now = datetime.now(UTC)
        with cls._lock:
            cached = cls._entries.get(cache_key)
            if cached and cached[1] - now > timedelta(seconds=60):
                return cached[0]
            if cls._token and cls._expires_at and cls._expires_at - now > timedelta(seconds=60):
                return cls._token
        token, expires_at = fetcher()
        with cls._lock:
            cls._entries[cache_key] = (token, expires_at)
        return token

    @classmethod
    def clear(cls, *, cache_key: tuple[str, str, str] | None = None) -> None:
        with cls._lock:
            if cache_key is None:
                cls._entries.clear()
                cls._token = None
                cls._expires_at = None
            else:
                cls._entries.pop(cache_key, None)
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

    _DEFAULT_RETRY_DEBIT_PATH = "/api/v1/mandate/merchant-retry"

    def __init__(self) -> None:
        self.settings = get_settings()

    def _resolve_base_url(self) -> str | None:
        return resolve_pine_labs_api_base_url(self.settings)

    def _token_cache_key(self) -> tuple[str, str, str]:
        return (
            self._resolve_base_url() or "",
            (self.settings.pine_labs_client_id or self.settings.pine_labs_api_key or "").strip(),
            (self.settings.pine_labs_merchant_id or "").strip(),
        )

    @staticmethod
    def _wrap_gateway_http_error(exc: httpx.HTTPError, *, action: str) -> HTTPException:
        if isinstance(exc, httpx.HTTPStatusError) and exc.response is not None:
            status_code = exc.response.status_code
            provider_msg = ""
            try:
                body = exc.response.json()
                if isinstance(body, dict):
                    provider_msg = (
                        _extract_first(
                            body,
                            "error_message",
                            "message",
                            "error_description",
                            "error_code",
                        )
                        or ""
                    )
            except Exception:  # noqa: BLE001
                provider_msg = ""
            logger.warning(
                "Pine Labs %s returned HTTP %s (code=%s)",
                action,
                status_code,
                provider_msg[:120] if provider_msg else "none",
            )
            suffix = f" ({provider_msg[:140]})" if provider_msg else ""
            return HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail=(
                    f"Pine Labs gateway error during {action} "
                    f"(HTTP {status_code}){suffix}. Please try again shortly."
                ),
            )
        logger.warning("Pine Labs %s transport failure: %s", action, type(exc).__name__)
        return HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=(
                f"Pine Labs payment gateway could not be reached during {action}. "
                "Please try again shortly."
            ),
        )

    def _build_url(
        self,
        path: str | None,
        *,
        provider_order_id: str | None = None,
        replacements: dict[str, str] | None = None,
    ) -> str:
        base_url = self._resolve_base_url()
        if not base_url or not path:
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail=(
                    "Online payments aren't available — Pine Labs Pay Link "
                    "isn't configured on this environment. Please contact support."
                ),
            )
        resolved_path = path
        if provider_order_id:
            encoded_id = _safe_gateway_id(provider_order_id, field_name="order_id")
            resolved_path = (
                resolved_path.replace("{payment_link_id}", encoded_id)
                .replace("{provider_order_id}", encoded_id)
                .replace("{order_id}", encoded_id)
            )
        if replacements:
            for placeholder, value in replacements.items():
                encoded_val = _safe_gateway_id(str(value), field_name=str(placeholder))
                resolved_path = resolved_path.replace(f"{{{placeholder}}}", encoded_val)
        normalized_path = "/" + resolved_path.lstrip("/")
        if not _SAFE_GATEWAY_PATH_RE.fullmatch(normalized_path):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Invalid Pine Labs endpoint path.",
            )
        return f"{base_url.rstrip('/')}{normalized_path}"

    def _validated_gateway_url(self, url: str) -> str:
        """Verify request URL stays strictly on the configured Pine Labs API origin and path."""

        base_url = self._resolve_base_url()
        if not base_url:
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="Pine Labs API base URL is not configured.",
            )
        base_parts = urlsplit(base_url)
        target_parts = urlsplit(url)
        if (
            target_parts.scheme != base_parts.scheme
            or target_parts.netloc != base_parts.netloc
            or target_parts.query
            or target_parts.fragment
            or not _SAFE_GATEWAY_PATH_RE.fullmatch(target_parts.path)
        ):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Rejected unsafe Pine Labs request URL.",
            )
        return f"{base_parts.scheme}://{base_parts.netloc}{target_parts.path}"

    def _fetch_bearer_token(self) -> tuple[str, datetime]:
        """POST /api/auth/v1/token -> bearer access_token."""

        client_id = self.settings.pine_labs_client_id or self.settings.pine_labs_api_key
        client_secret = self.settings.pine_labs_client_secret or self.settings.pine_labs_api_secret
        base_url = self._resolve_base_url()
        if not client_id or not client_secret or not base_url:
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail=(
                    "Online payments aren't available — Pine Labs gateway credentials "
                    "are incomplete on this environment."
                ),
            )
        token_url = base_url.rstrip("/") + self._TOKEN_PATH
        body: dict[str, object] = {
            "grant_type": "client_credentials",
            "client_id": client_id,
            "client_secret": client_secret,
        }
        if self.settings.pine_labs_merchant_id:
            body["merchant_id"] = self.settings.pine_labs_merchant_id
        try:
            response = httpx.post(
                token_url,
                json=body,
                headers={
                    "Content-Type": "application/json",
                    "Accept": "application/json",
                    "Request-ID": str(uuid.uuid4()),
                    "Request-Timestamp": (
                        datetime.now(UTC)
                        .isoformat(timespec="milliseconds")
                        .replace("+00:00", "Z")
                    ),
                },
                timeout=self.settings.pine_labs_request_timeout_seconds,
            )
            response.raise_for_status()
            payload = response.json()
        except httpx.HTTPError as exc:
            raise self._wrap_gateway_http_error(exc, action="token_auth") from exc
        except ValueError as exc:
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail="Pine Labs returned a non-JSON response during token authentication.",
            ) from exc
        if not isinstance(payload, dict):
            payload = {}
        token = payload.get("access_token")
        expires_at: datetime | None = None
        expires_at_raw = payload.get("expires_at")
        if isinstance(expires_at_raw, (int, float)) and not isinstance(expires_at_raw, bool):
            try:
                expires_at = datetime.fromtimestamp(float(expires_at_raw), tz=UTC)
            except (ValueError, OverflowError, OSError):
                expires_at = None
        elif isinstance(expires_at_raw, str) and expires_at_raw.strip():
            raw_text = expires_at_raw.strip()
            try:
                if raw_text.isdigit():
                    expires_at = datetime.fromtimestamp(int(raw_text), tz=UTC)
                else:
                    expires_at = datetime.fromisoformat(raw_text.replace("Z", "+00:00"))
                    if expires_at.tzinfo is None:
                        expires_at = expires_at.replace(tzinfo=UTC)
            except (ValueError, OverflowError, OSError):
                expires_at = None
        if expires_at is None:
            expires_in = payload.get("expires_in")
            try:
                seconds = int(expires_in) if expires_in is not None else 1800
            except (TypeError, ValueError):
                seconds = 1800
            expires_at = datetime.now(UTC) + timedelta(seconds=max(120, min(seconds, 86400)))
        if not token or not isinstance(token, str):
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail=(
                    "Online payments are temporarily unavailable — Pine Labs did not "
                    "return a valid access token."
                ),
            )
        return token, expires_at

    def _build_headers(self) -> dict[str, str]:
        token = _BearerTokenCache.get(
            self._fetch_bearer_token,
            cache_key=self._token_cache_key(),
        )
        return {
            "Authorization": f"Bearer {token}",
            "Content-Type": "application/json",
            "Accept": "application/json",
            "Request-ID": str(uuid.uuid4()),
            "Request-Timestamp": (
                datetime.now(UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z")
            ),
        }

    def _send_mutation_json(
        self,
        method: str,
        url: str,
        *,
        payload: dict[str, object] | None = None,
        action: str = "gateway_request",
    ) -> dict[str, object]:
        """Send non-idempotent POST/PATCH/PUT mutations directly without unsafe retries.

        Refreshes OAuth bearer token once on HTTP 401 and safely decodes empty responses.
        """

        safe_url = self._validated_gateway_url(url)
        req_kwargs: dict[str, Any] = {
            "headers": self._build_headers(),
            "timeout": self.settings.pine_labs_request_timeout_seconds,
        }
        if payload is not None:
            req_kwargs["json"] = payload
        try:
            if method == "POST" and payload is not None:
                response = httpx.post(safe_url, **req_kwargs)
            else:
                response = httpx.request(method, safe_url, **req_kwargs)
            if response.status_code == 401:
                _BearerTokenCache.clear(cache_key=self._token_cache_key())
                req_kwargs["headers"] = self._build_headers()
                if method == "POST" and payload is not None:
                    response = httpx.post(safe_url, **req_kwargs)
                else:
                    response = httpx.request(method, safe_url, **req_kwargs)
            response.raise_for_status()
        except httpx.HTTPError as exc:
            raise self._wrap_gateway_http_error(exc, action=action) from exc
        raw_content = getattr(response, "content", None)
        if raw_content == b"":
            return {}
        try:
            data = response.json()
        except ValueError:
            return {}
        return data if isinstance(data, dict) else {"data": data}

    def _post_json(
        self,
        url: str,
        payload: dict[str, object],
        *,
        action: str = "post",
    ) -> dict[str, object]:
        return self._send_mutation_json("POST", url, payload=payload, action=action)

    def _request_json(
        self,
        method: str,
        url: str,
        *,
        payload: dict[str, object] | None = None,
        params: dict[str, object] | None = None,
        action: str = "query",
    ) -> dict[str, object]:
        upper_method = method.upper()
        if upper_method not in {"GET", "HEAD", "OPTIONS"}:
            return self._send_mutation_json(upper_method, url, payload=payload, action=action)
        safe_url = self._validated_gateway_url(url)
        kwargs: dict[str, Any] = {
            "headers": self._build_headers(),
            "timeout": self.settings.pine_labs_request_timeout_seconds,
            "raise_for_status": False,
        }
        if params is not None:
            kwargs["params"] = params
        try:
            response = request_with_retries(upper_method, safe_url, **kwargs)
            if response.status_code == 401:
                _BearerTokenCache.clear(cache_key=self._token_cache_key())
                kwargs["headers"] = self._build_headers()
                response = request_with_retries(upper_method, safe_url, **kwargs)
            response.raise_for_status()
        except httpx.HTTPError as exc:
            raise self._wrap_gateway_http_error(exc, action=action) from exc
        raw_content = getattr(response, "content", None)
        if raw_content == b"":
            return {}
        try:
            data = response.json()
        except ValueError:
            return {}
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
            block["merchant_customer_reference"] = _sanitize_pine_labs_ref(
                merchant_customer_reference, max_len=50
            )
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
        data = self._post_json(self._build_url(path), payload, action="create_checkout_order")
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
        data = self._request_json("GET", url, action="fetch_order_status")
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
            "merchant_payment_link_reference": _sanitize_pine_labs_ref(
                merchant_order_id, max_len=50
            ),
            "pre_auth": "false",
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
        data = self._post_json(self._build_url(path), payload, action="create_payment_link")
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
        return self._send_mutation_json(
            "PATCH",
            url,
            payload=None,
            action="resend_payment_link_notification",
        )

    def cancel_payment_link(self, *, payment_link_id: str) -> dict[str, object]:
        """PUT /api/pay/v1/paymentlink/{payment_link_id}/cancel."""

        url = self._build_url(
            "/api/pay/v1/paymentlink/{payment_link_id}/cancel",
            provider_order_id=payment_link_id,
        )
        return self._send_mutation_json(
            "PUT",
            url,
            payload=None,
            action="cancel_payment_link",
        )

    def fetch_payment_status(
        self,
        *,
        provider_order_id: str,
        resource_type: str | None = None,
    ) -> PineLabsPaymentStatusResult:
        """Fetch live status for a Pine Labs Order, Payment Link, or Subscription."""

        if resource_type == "subscription":
            sub = self.fetch_subscription(subscription_id=provider_order_id)
            mapped_status = _normalize_status(sub.status)
            return PineLabsPaymentStatusResult(
                provider_order_id=sub.order_id or sub.subscription_id,
                provider_reference=None,
                status=mapped_status,
                amount_received_minor=_extract_amount_minor(sub.raw_payload),
                raw_payload=sub.raw_payload,
                provider_subscription_id=sub.subscription_id,
                event_type=f"SUBSCRIPTION_{sub.status.upper()}",
            )

        configured_status_path = (self.settings.pine_labs_payment_status_path or "").strip()
        is_payment_link = resource_type == "payment_link" or provider_order_id.startswith("pl-")
        if is_payment_link:
            if (
                configured_status_path
                and configured_status_path != self._DEFAULT_ORDER_STATUS_PATH
            ):
                path = configured_status_path
            else:
                path = self._DEFAULT_PAYMENT_LINK_STATUS_PATH
        else:
            path = configured_status_path or self._DEFAULT_ORDER_STATUS_PATH
        url = self._build_url(path, provider_order_id=provider_order_id)
        data = self._request_json("GET", url, action="fetch_payment_status")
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
        url = self._build_url(self.settings.pine_labs_customer_path or "/api/v1/customer")
        data = self._post_json(url, payload, action="create_customer")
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
            "merchant_plan_reference": _sanitize_pine_labs_ref(
                merchant_plan_reference, max_len=50
            ),
            "plan_name": _sanitize_pine_labs_text(
                plan_name, max_len=120, fallback="CaseOps Plan"
            ),
            "plan_description": _sanitize_pine_labs_text(
                plan_description, max_len=250, fallback="CaseOps Subscription Plan"
            ),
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
        data = self._post_json(self._build_url(path), payload, action="create_subscription_plan")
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
            "merchant_subscription_reference": _sanitize_pine_labs_ref(
                merchant_subscription_reference, max_len=50
            ),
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
        data = self._post_json(self._build_url(path), payload, action="create_subscription")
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
        data = self._request_json("GET", url, action="fetch_subscription")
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
        allowed_actions = {"pause": "pause", "resume": "resume", "cancel": "cancel"}
        safe_action = allowed_actions.get(action)
        if safe_action is None:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Unsupported subscription action.",
            )
        base_path = (
            self.settings.pine_labs_subscription_path or self._DEFAULT_SUBSCRIPTION_PATH
        ).rstrip("/")
        url = self._build_url(
            f"{base_path}/{{subscription_id}}/{safe_action}",
            replacements={"subscription_id": subscription_id},
        )
        data = self._send_mutation_json(
            "POST",
            url,
            payload=None,
            action=f"{safe_action}_subscription",
        )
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
            self.settings.pine_labs_subscription_presentation_path
            or "/ps/api/v1/public/subscriptions/{subscription_id}/presentations",
            replacements={"subscription_id": subscription_id},
        )
        data = self._post_json(
            url,
            {
                "subscription_id": subscription_id,
                "due_date": due_date.isoformat(timespec="seconds").replace("+00:00", "Z"),
                "amount": {"value": int(amount_minor), "currency": currency},
                "merchant_presentation_reference": _sanitize_pine_labs_ref(
                    merchant_presentation_reference, max_len=50
                ),
            },
            action="create_subscription_presentation",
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

        url = self._build_url(
            self.settings.pine_labs_subscription_notify_path
            or "/ps/api/v1/public/subscriptions/notify"
        )
        data = self._post_json(
            url,
            {
                "subscription_id": subscription_id,
                "due_date": due_date.isoformat(timespec="seconds").replace("+00:00", "Z"),
                "amount": {"value": int(amount_minor), "currency": currency},
                "merchant_presentation_reference": _sanitize_pine_labs_ref(
                    merchant_presentation_reference, max_len=50
                ),
                "is_merchant_retry": is_merchant_retry,
            },
            action="send_subscription_pre_debit_notification",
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

        url = self._build_url(
            self.settings.pine_labs_subscription_execute_path
            or "/ps/api/v1/public/subscriptions/execute"
        )
        data = self._post_json(
            url,
            {
                "presentation_id": presentation_id,
                "merchant_presentation_reference": _sanitize_pine_labs_ref(
                    merchant_presentation_reference, max_len=50
                ),
                "is_merchant_retry": is_merchant_retry,
            },
            action="execute_subscription_debit",
        )
        inner = data.get("data") if isinstance(data.get("data"), dict) else data
        if not isinstance(inner, dict):
            inner = data
        return PineLabsPresentationResult(
            presentation_id=_extract_first(inner, "presentation_id", "id") or presentation_id,
            status=_extract_first(inner, "status") or "PENDING",
            raw_payload=data,
        )

    def retry_subscription_debit(
        self,
        *,
        subscription_id: str,
        presentation_id: str,
        merchant_presentation_reference: str,
    ) -> PineLabsPresentationResult:
        """POST /api/v1/mandate/merchant-retry for failed mandate debit presentations."""

        url = self._build_url(self._DEFAULT_RETRY_DEBIT_PATH)
        data = self._post_json(
            url,
            {
                "subscription_id": subscription_id,
                "presentation_id": presentation_id,
                "merchant_presentation_reference": _sanitize_pine_labs_ref(
                    merchant_presentation_reference, max_len=50
                ),
            },
            action="retry_subscription_debit",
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
            payload["merchant_metadata"] = {"reason": reason.strip()[:200]}
        data = self._post_json(url, payload, action="create_refund")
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

    @staticmethod
    def _format_settlement_date(value: str | date | datetime) -> str:
        if isinstance(value, datetime):
            return value.astimezone(UTC).strftime("%Y-%m-%d")
        if isinstance(value, date):
            return value.strftime("%Y-%m-%d")
        text = value.strip()
        if len(text) >= 10 and text[4] == "-" and text[7] == "-":
            return text[:10]
        return text

    @staticmethod
    def _parse_settlement_date_obj(value: str | date | datetime) -> date:
        if isinstance(value, datetime):
            return value.astimezone(UTC).date()
        if isinstance(value, date):
            return value
        return date.fromisoformat(PineLabsGatewayClient._format_settlement_date(value))

    def list_settlements(
        self,
        *,
        start_date: str | date | datetime,
        end_date: str | date | datetime,
        page: int = 1,
        per_page: int = 10,
    ) -> list[PineLabsSettlementBatch]:
        """GET /api/settlements/v1/list (official max per_page=10, rupee amounts)."""

        path = self.settings.pine_labs_settlement_path or self._DEFAULT_SETTLEMENT_LIST_PATH
        url = self._build_url(path)
        start_str = self._format_settlement_date(start_date)
        end_str = self._format_settlement_date(end_date)
        clamped_per_page = max(1, min(int(per_page), 10))
        data = self._request_json(
            "GET",
            url,
            params={
                "start_date": start_str,
                "end_date": end_str,
                "page": max(1, int(page)),
                "per_page": clamped_per_page,
            },
            action="list_settlements",
        )
        raw_items = data.get("data") if isinstance(data.get("data"), list) else []
        batches: list[PineLabsSettlementBatch] = []
        for item in raw_items:
            if not isinstance(item, dict):
                continue
            utr = _extract_first(item, "utr_number", "utr")
            if not utr:
                continue
            mdr_minor = _coerce_rupees_to_minor(item.get("total_mdr_amount")) or 0
            gst_minor = _coerce_rupees_to_minor(item.get("total_gst_amount")) or 0
            deduction_minor = _coerce_rupees_to_minor(item.get("total_deduction_amount"))
            if deduction_minor is None:
                deduction_minor = mdr_minor + gst_minor
            tx_count_raw = item.get("total_transaction_count")
            if tx_count_raw is None:
                tx_count_raw = item.get("total_transactions_count")
            batches.append(
                PineLabsSettlementBatch(
                    utr_number=utr,
                    settled_date=_extract_first(item, "settled_date", "last_processed_date"),
                    bank_name=_extract_first(item, "bank_name"),
                    total_amount_minor=(
                        _coerce_rupees_to_minor(
                            item.get("total_settled_amount")
                            if item.get("total_settled_amount") is not None
                            else item.get("total_amount")
                        )
                        or 0
                    ),
                    actual_transaction_amount_minor=(
                        _coerce_rupees_to_minor(item.get("actual_transaction_amount")) or 0
                    ),
                    total_deduction_amount_minor=deduction_minor,
                    total_transactions_count=int(tx_count_raw or 0),
                    total_mdr_minor=mdr_minor,
                    total_gst_minor=gst_minor,
                    raw_payload=item,
                )
            )
        return batches

    def list_all_settlements(
        self,
        *,
        start_date: str | date | datetime,
        end_date: str | date | datetime,
        per_page: int = 10,
        max_pages_per_window: int = 100,
    ) -> list[PineLabsSettlementBatch]:
        """Paginate across all pages and <= 60-day windows for Pine Labs Settlements V1."""

        clamped_per_page = max(1, min(int(per_page), 10))
        start_d = self._parse_settlement_date_obj(start_date)
        end_d = self._parse_settlement_date_obj(end_date)
        if end_d < start_d:
            return []

        collected: list[PineLabsSettlementBatch] = []
        seen_utrs: set[str] = set()
        cursor = start_d
        while cursor <= end_d:
            window_end = min(cursor + timedelta(days=59), end_d)
            for page_num in range(1, max_pages_per_window + 1):
                try:
                    page_batches = self.list_settlements(
                        start_date=cursor,
                        end_date=window_end,
                        page=page_num,
                        per_page=clamped_per_page,
                    )
                except TypeError:
                    # Compatibility for unit tests mocking list_settlements(start_date, end_date).
                    page_batches = self.list_settlements(
                        start_date=cursor.isoformat(),
                        end_date=window_end.isoformat(),
                    )
                    for batch in page_batches:
                        if batch.utr_number not in seen_utrs:
                            seen_utrs.add(batch.utr_number)
                            collected.append(batch)
                    break
                for batch in page_batches:
                    if batch.utr_number not in seen_utrs:
                        seen_utrs.add(batch.utr_number)
                        collected.append(batch)
                if len(page_batches) < clamped_per_page:
                    break
            cursor = window_end + timedelta(days=1)
        return collected

    def get_settlement_by_utr(
        self,
        *,
        utr: str,
        page: int = 1,
        per_page: int = 10,
        fetch_all_pages: bool = True,
        max_pages: int = 200,
    ) -> PineLabsSettlementBatch:
        """GET /api/settlements/v1/detail/{utr} (rupee amounts, full pagination by default)."""

        detail_path = (
            self.settings.pine_labs_settlement_detail_path
            or "/api/settlements/v1/detail/{utr}"
        )
        url = self._build_url(detail_path, replacements={"utr": utr})
        clamped_per_page = max(1, min(int(per_page), 10))
        first_page = max(1, int(page))

        def _normalize_settlement_txn(item: dict[str, Any]) -> dict[str, Any]:
            normalized = dict(item)
            raw_amt = (
                item.get("transaction_amount")
                if item.get("transaction_amount") is not None
                else item.get("order_amount")
                if item.get("order_amount") is not None
                else item.get("amount")
            )
            raw_fee = (
                item.get("mdr_amount")
                if item.get("mdr_amount") is not None
                else item.get("platform_fee")
                if item.get("platform_fee") is not None
                else item.get("fee")
            )
            raw_tax = (
                item.get("gst_amount")
                if item.get("gst_amount") is not None
                else item.get("gst_on_fee")
                if item.get("gst_on_fee") is not None
                else item.get("tax_on_fee")
                if item.get("tax_on_fee") is not None
                else item.get("tax")
            )
            raw_net = (
                item.get("settled_amount")
                if item.get("settled_amount") is not None
                else item.get("net_amount")
            )
            amt_minor = _coerce_rupees_to_minor(raw_amt)
            fee_minor = _coerce_rupees_to_minor(raw_fee)
            tax_minor = _coerce_rupees_to_minor(raw_tax)
            net_minor = _coerce_rupees_to_minor(raw_net)
            if amt_minor is not None:
                normalized["transaction_amount_minor"] = amt_minor
            if fee_minor is not None:
                normalized["platform_fee_minor"] = fee_minor
            if tax_minor is not None:
                normalized["gst_on_fee_minor"] = tax_minor
            if net_minor is not None:
                normalized["settled_amount_minor"] = net_minor
            return normalized

        def _fetch_page(
            page_num: int,
        ) -> tuple[dict[str, object], dict[str, object], list[dict[str, Any]], int | None]:
            data = self._request_json(
                "GET",
                url,
                params={"page": page_num, "per_page": clamped_per_page},
                action="get_settlement_by_utr",
            )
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
                [_normalize_settlement_txn(item) for item in raw_txns if isinstance(item, dict)]
                if isinstance(raw_txns, list)
                else []
            )
            pagination = (
                data.get("pagination")
                if isinstance(data.get("pagination"), dict)
                else inner.get("pagination")
            )
            total_pages_val: int | None = None
            if isinstance(pagination, dict) and pagination.get("total_pages") is not None:
                try:
                    total_pages_val = max(1, int(pagination["total_pages"]))
                except (TypeError, ValueError):
                    total_pages_val = None
            return data, inner, txns, total_pages_val

        data, inner, all_txns, total_pages = _fetch_page(first_page)
        if fetch_all_pages:
            expected_total = inner.get("total_transaction_count")
            if expected_total is None:
                expected_total = inner.get("total_transactions_count")
            expected_count = int(expected_total or 0)
            current_page = first_page
            while current_page < first_page + max_pages - 1:
                if total_pages is not None and current_page >= total_pages:
                    break
                if total_pages is None and (
                    len(all_txns) >= expected_count and expected_count > 0
                ):
                    break
                if total_pages is None and len(all_txns) < current_page * clamped_per_page:
                    break
                current_page += 1
                _, _, next_txns, next_total_pages = _fetch_page(current_page)
                if not next_txns:
                    break
                all_txns.extend(next_txns)
                if next_total_pages is not None:
                    total_pages = next_total_pages
                if total_pages is None and len(next_txns) < clamped_per_page:
                    break

        mdr_minor = _coerce_rupees_to_minor(inner.get("total_mdr_amount")) or 0
        gst_minor = _coerce_rupees_to_minor(inner.get("total_gst_amount")) or 0
        deduction_minor = _coerce_rupees_to_minor(inner.get("total_deduction_amount"))
        if deduction_minor is None:
            deduction_minor = mdr_minor + gst_minor
        tx_count_raw = inner.get("total_transaction_count")
        if tx_count_raw is None:
            tx_count_raw = inner.get("total_transactions_count")
        return PineLabsSettlementBatch(
            utr_number=_extract_first(inner, "utr_number", "utr") or utr,
            settled_date=_extract_first(inner, "settled_date", "last_processed_date"),
            bank_name=_extract_first(inner, "bank_name"),
            total_amount_minor=(
                _coerce_rupees_to_minor(
                    inner.get("total_settled_amount")
                    if inner.get("total_settled_amount") is not None
                    else inner.get("total_amount")
                )
                or 0
            ),
            actual_transaction_amount_minor=(
                _coerce_rupees_to_minor(inner.get("actual_transaction_amount")) or 0
            ),
            total_deduction_amount_minor=deduction_minor,
            total_transactions_count=int(tx_count_raw or len(all_txns)),
            total_mdr_minor=mdr_minor,
            total_gst_minor=gst_minor,
            transactions=all_txns,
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
        inner_status_raw = _extract_first(
            inner,
            "payment_link_status",
            "status",
            "order_status",
            "payment_status",
        )
        normalized_event = _normalize_status(event_type) if event_type else "unknown"
        normalized_inner = _normalize_status(inner_status_raw) if inner_status_raw else "unknown"

        # Explicit lifecycle event_type takes precedence over generic inner data.status
        # (e.g. REFUND_PROCESSED with data.status="PROCESSED" MUST resolve to "refunded",
        # not "paid"; SUBSCRIPTION_PAUSED/CANCELLED/FAILED MUST NOT be masked by inner status).
        event_key = (event_type or "").strip().lower().replace(".", "_")
        if event_key in {"refund_processed", "payment_refund_success"}:
            resolved_status = (
                "partially_refunded"
                if normalized_inner == "partially_refunded"
                else "refunded"
            )
        elif normalized_event in {
            "refunded",
            "partially_refunded",
            "paused",
            "cancelled",
            "expired",
            "failed",
        }:
            resolved_status = normalized_event
        elif normalized_inner != "unknown":
            resolved_status = normalized_inner
        else:
            resolved_status = normalized_event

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
            status=resolved_status,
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
