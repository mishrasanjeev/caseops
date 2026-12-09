from __future__ import annotations

import hashlib

from slowapi import Limiter
from slowapi.errors import RateLimitExceeded
from starlette.requests import Request

from caseops_api.core.cookies import SESSION_COOKIE
from caseops_api.core.native_auth import NATIVE_ACCESS_PREFIX, decode_native_access_token
from caseops_api.core.rate_identity import request_rate_identity
from caseops_api.core.security import TokenValidationError, decode_access_token
from caseops_api.core.settings import get_settings


def proxy_aware_remote_address(request: Request) -> str:
    """Use purpose-verified identity or the unmodified socket peer, never XFF."""
    return request_rate_identity(request).client_ip


limiter = Limiter(
    key_func=proxy_aware_remote_address,
    default_limits=[],
    strategy="fixed-window",
)


def configure_limiter() -> Limiter:
    settings = get_settings()
    limiter.enabled = settings.auth_rate_limit_enabled
    return limiter


def login_rate_limit() -> str:
    return f"{get_settings().auth_rate_limit_login_per_minute}/minute"


def bootstrap_rate_limit() -> str:
    return f"{get_settings().auth_rate_limit_bootstrap_per_hour}/hour"


def _verified_token_bucket_key(token: str) -> str | None:
    """Derive an opaque per-tenant/membership bucket key from a verified token.

    Verifying the token signature prevents unauthenticated callers from
    minting unbounded arbitrary buckets with forged cookies or headers, while
    keying on ``company_id:membership_id`` keeps browser cookie sessions,
    Bearer sessions, and refreshed tokens pinned to one deterministic bucket
    without storing raw credentials or identifiers in limiter keys/logs.
    """
    try:
        if token.startswith(NATIVE_ACCESS_PREFIX):
            claims = decode_native_access_token(token)
        else:
            claims = decode_access_token(token)
    except TokenValidationError:
        return None
    identity = f"{claims['company_id']}:{claims['membership_id']}"
    return "tk:" + hashlib.sha256(identity.encode("utf-8")).hexdigest()[:16]


def tenant_aware_key(request: Request) -> str:
    """EG-004 (2026-04-23): rate-limit AI routes per session, not per
    proxy-IP. The peer IP is the Cloud Run front-end (or an office NAT)
    so every tenant/browser user would otherwise share one bucket.

    Precedence mirrors ``api.dependencies.get_current_context``:
    1. ``Authorization: Bearer <token>`` (SDKs, native clients, automation;
       never falls back to ``caseops_session`` when present)
    2. ``caseops_session`` cookie (browser sessions)
    3. Fallback to peer IP for unauthenticated or invalid-token requests.

    We hash the verified identity so limiter storage never holds raw
    credentials or tenant/user IDs.
    """
    auth = request.headers.get("authorization", "")
    if auth.lower().startswith("bearer "):
        token = auth[len("Bearer "):].strip()
        if token:
            key = _verified_token_bucket_key(token)
            if key is not None:
                return key
        return "ip:" + proxy_aware_remote_address(request)

    cookie_token = request.cookies.get(SESSION_COOKIE)
    if cookie_token:
        key = _verified_token_bucket_key(cookie_token)
        if key is not None:
            return key
    return "ip:" + proxy_aware_remote_address(request)


def portal_request_link_rate_limit() -> str:
    """Phase C-1 hardening (2026-04-24). Defends the magic-link
    request endpoint against email-enumeration timing attacks AND
    against simple flood: ten requests per minute per peer-IP is
    plenty for a real portal user fat-fingering their email a few
    times, but stops a script harvesting addresses."""
    return f"{get_settings().auth_rate_limit_login_per_minute}/minute"


def ai_route_rate_limit() -> str:
    """Per-session limit on expensive AI generation routes (drafting
    generate, hearing-pack assemble, recommendations, matter
    summary regenerate, drafting preview). Tunable via
    CASEOPS_AI_ROUTE_RATE_LIMIT_PER_MINUTE; default 30/minute is
    generous for a partner reviewing a matter and far below what
    runaway abuse would attempt.
    """
    return f"{get_settings().ai_route_rate_limit_per_minute}/minute"


DOCUMENT_VERIFICATION_PER_MINUTE = 30


def document_verification_rate_limit() -> str:
    """ENH-001: the public billing-document verification lookup. A person
    checking printed invoices needs a few lookups a minute; a script trying to
    guess tokens is cut off long before 2**256 makes any difference."""
    return f"{DOCUMENT_VERIFICATION_PER_MINUTE}/minute"


__all__ = [
    "RateLimitExceeded",
    "ai_route_rate_limit",
    "bootstrap_rate_limit",
    "document_verification_rate_limit",
    "configure_limiter",
    "limiter",
    "login_rate_limit",
    "tenant_aware_key",
]
