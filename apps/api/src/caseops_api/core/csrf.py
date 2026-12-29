"""EG-001 (2026-04-23) — double-submit CSRF middleware.

Pairs with the ``caseops_csrf`` cookie issued from
``core.cookies.issue_session_cookies``. The web client reads the
cookie value (it is *not* HttpOnly) and echoes it as the
``X-CSRF-Token`` header on every state-changing request. The
middleware compares the two in constant time.

Why this guards what it does:

- A cross-origin attacker can cause the browser to *send* the
  ``caseops_csrf`` cookie (even with ``SameSite=Lax``, top-level
  navigation triggers it). They cannot *read* the cookie value
  because cross-origin script access is blocked, so they cannot set
  the matching header. The double-submit pattern fails closed.
- The bearer-auth path (Authorization: Bearer ...) is exempt — the
  attacker would need the bearer token, which is itself the secret.
  This keeps SDKs, automation, and the E2E suite working without
  knowing about CSRF.
- Auth bootstrap endpoints (/login, /refresh, /bootstrap/company)
  are exempt because the cookie does not exist yet on the first
  request.

Failure mode: 403 with a problem-detail body. Keep the response shape
identical to the rest of the API so the web client surfaces an
actionable toast via the existing ``apiErrorMessage`` helper.
"""

from __future__ import annotations

import hmac

from starlette.datastructures import MutableHeaders
from starlette.requests import Request
from starlette.responses import JSONResponse
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from caseops_api.core.console_auth import (
    CONSOLE_CSRF_COOKIE,
    CONSOLE_CSRF_HEADER,
    CONSOLE_SESSION_COOKIE,
)
from caseops_api.core.cookies import (
    CSRF_COOKIE,
    CSRF_HEADER,
    PORTAL_CSRF_COOKIE,
    PORTAL_CSRF_HEADER,
    PORTAL_SESSION_COOKIE,
    SESSION_COOKIE,
)
from caseops_api.core.native_auth import NATIVE_ACCESS_PREFIX
from caseops_api.core.problem_details import problem_json

# State-changing methods. GET / HEAD / OPTIONS / TRACE are exempt by
# RFC and by browser convention.
_PROTECTED_METHODS = frozenset({"POST", "PUT", "PATCH", "DELETE"})

# Routes exempt from CSRF: pre-auth endpoints (no cookie yet) and
# server-to-server webhooks (signed by their own provider secret).
# Match by exact path, by prefix, or by suffix.
_EXEMPT_PATHS = frozenset(
    {
        "/api/platform-console/auth/login",
        "/api/platform-console/auth/invitations/complete",
        "/api/platform-console/auth/invitations/inspect",
        "/api/platform-console/auth/invitations/resend",
        "/api/platform-console/auth/password-reset/start",
        "/api/platform-console/auth/password-reset/complete",
        "/api/auth/login",
        "/api/auth/refresh",
        # These routes accept only a code/refresh secret, never cookie authority.
        "/api/auth/native/token",
        "/api/auth/native/refresh",
        "/api/auth/native/logout",
        "/api/auth/account-setup/complete",
        "/api/auth/password-reset/start",
        "/api/auth/password-reset/status",
        "/api/auth/password-reset/complete",
        "/api/auth/password-reset/complete-challenge",
        "/api/bootstrap/company",
        # Server-to-server readiness writer authenticates the exact body with a
        # dedicated HMAC key and never accepts browser/app session authority.
        "/api/internal/machine-readiness/evidence",
        # Dedicated exact-body HMAC; browser/app JWTs cannot authorize this worker.
        "/api/internal/portfolio-exports/run",
        "/api/billing/trials",
        "/api/billing/trials/otp/send",
        "/api/billing/trials/otp/verify",
        "/api/billing/enrollments/demo-request",
        # Provider-signed webhooks. Each carries its own integrity check
        # (Pine Labs signature, Gmail Pub/Sub verification token, inbound
        # email HMAC); CSRF would only break them. EH-SGR-06: these used to
        # be matched by the suffix ``/webhook``, which exempted ANY future
        # route whose path happened to end that way - including one with no
        # provider signature at all. A new webhook is exempted by adding its
        # exact path here, next to a note of what authenticates it.
        "/api/payments/pine-labs/webhook",
        # Pine Labs Hosted Checkout / Payment Link / Subscription browser return
        # callback can arrive as a cross-origin POST form redirect. It never uses
        # session cookie authority and never marks payment settled from request
        # parameters — it verifies optional return signature, triggers server-side
        # provider sync, and redirects strictly to public_app_url.
        "/api/payments/pine-labs/return",
        "/api/mailbox/gmail/webhook",
        "/api/mailbox/inbound/webhook",
    }
)
_EXEMPT_PREFIXES = (
    # Catches any path under /api/webhooks/* if added in the future.
    "/api/webhooks/",
    # Codex H1 (2026-04-24): narrowed from /api/portal/ to
    # /api/portal/auth/. The portal sign-in surface (request-link,
    # verify-link, logout) has no cookie yet (request-link / verify
    # both run pre-auth) or is harmless (logout). EVERY OTHER
    # /api/portal/* mutation now goes through the portal CSRF gate
    # in ``_portal_csrf_check`` below — which checks the paired
    # caseops_portal_csrf cookie + X-Portal-CSRF-Token header.
    "/api/portal/auth/",
    # Zero-seat corporate business-unit intake portal: pre-auth requester
    # submission validated by company slug + verified requester domain/token;
    # never accepts browser session cookie authority.
    "/api/shared-spaces/business-intake/",
)


def _path_is_exempt(path: str) -> bool:
    if path in _EXEMPT_PATHS:
        return True
    return any(path.startswith(prefix) for prefix in _EXEMPT_PREFIXES)


class CSRFMiddleware:
    """Pure-ASGI middleware rejecting state-changing requests whose
    ``X-CSRF-Token`` header does not match the ``caseops_csrf`` cookie.

    Order matters: install AFTER ``CORSMiddleware`` (so preflight is
    handled before we touch the request) but BEFORE the route
    handlers (so a bad request is rejected before the DB session
    opens).
    """

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        request = Request(scope)
        path = request.url.path
        is_native_auth_path = path.startswith("/api/auth/native/")
        rejection = self._check_request(request, path=path)
        if rejection is not None:
            if is_native_auth_path:
                rejection.headers["Cache-Control"] = "no-store"
                rejection.headers["Pragma"] = "no-cache"
                rejection.headers["Referrer-Policy"] = "no-referrer"
            await rejection(scope, receive, send)
            return

        if not is_native_auth_path:
            await self.app(scope, receive, send)
            return

        async def send_with_native_auth_headers(message: Message) -> None:
            if message["type"] == "http.response.start":
                message.setdefault("headers", [])
                response_headers = MutableHeaders(scope=message)
                response_headers["Cache-Control"] = "no-store"
                response_headers["Pragma"] = "no-cache"
                response_headers["Referrer-Policy"] = "no-referrer"
            await send(message)

        await self.app(scope, receive, send_with_native_auth_headers)

    def _check_request(self, request: Request, *, path: str) -> JSONResponse | None:
        auth_header = request.headers.get("authorization", "")
        if auth_header.lower().startswith("bearer " + NATIVE_ACCESS_PREFIX) and any(
            request.cookies.get(name)
            for name in (SESSION_COOKIE, PORTAL_SESSION_COOKIE, CONSOLE_SESSION_COOKIE)
        ):
            return problem_json(
                401,
                detail="Do not mix native credentials and browser sessions.",
                request=request,
            )
        if request.method not in _PROTECTED_METHODS:
            return None
        if _path_is_exempt(path):
            return None
        if path.startswith("/api/platform-console/"):
            return _check_pair(
                request,
                cookie_name=CONSOLE_CSRF_COOKIE,
                header_name=CONSOLE_CSRF_HEADER,
            )
        # Codex H1: portal mutations use a separate cookie + header
        # pair so the two surfaces don't collide. Portal routes are
        # cookie-only (never Bearer-authenticated), so enforce portal
        # CSRF before any Bearer exemption.
        if path.startswith("/api/portal/"):
            return _check_pair(
                request,
                cookie_name=PORTAL_CSRF_COOKIE,
                header_name=PORTAL_CSRF_HEADER,
            )
        # Bearer-auth callers (SDKs, automation, Playwright/TestClient API calls)
        # carry their own secret; CSRF does not apply to them. Because
        # ``get_current_context`` authenticates strictly Bearer-first with ZERO
        # fallback to ``caseops_session`` whenever a Bearer header is present,
        # a forged cross-site request carrying a live session cookie plus a
        # dummy Bearer header fails closed with 401 instead of authenticating
        # via the cookie.
        if auth_header.startswith("Bearer ") and auth_header[len("Bearer ") :].strip():
            return None

        return _check_pair(
            request,
            cookie_name=CSRF_COOKIE,
            header_name=CSRF_HEADER,
        )


def _check_pair(
    request: Request,
    *,
    cookie_name: str,
    header_name: str,
) -> JSONResponse | None:
    cookie_value = request.cookies.get(cookie_name, "")
    header_value = request.headers.get(header_name, "")
    if not cookie_value or not header_value:
        return _csrf_failure(request, "Missing CSRF token.")
    # Constant-time compare so an attacker cannot infer the cookie
    # value via timing on a probe.
    if not hmac.compare_digest(cookie_value, header_value):
        return _csrf_failure(request, "CSRF token mismatch.")
    return None


def _csrf_failure(request: Request, detail: str) -> JSONResponse:
    return problem_json(
        403,
        detail=detail,
        request=request,
        problem_type="https://caseops.ai/errors/csrf",
    )


__all__ = ["CSRFMiddleware"]
