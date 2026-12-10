"""Pure-ASGI middleware that sets request-scoped context vars.

Must run BEFORE route handlers so every log line and every DB query
inside the request can pick up ``request_id`` from ``contextvars``.
We propagate it back to the caller as the ``X-Request-ID`` header so
distributed traces can correlate across services.

The tenant / user / membership / matter fields are set later by the
auth dependency + route bodies — this middleware only plants the
``request_id`` seed and clears everything on response.
"""

from __future__ import annotations

import time
from contextvars import ContextVar

from starlette.datastructures import Headers, MutableHeaders
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from caseops_api.core.automated_test_context import (
    NO_PAID_PROVIDERS_HEADER,
    PROVIDER_REPLAY_HEADER,
    reset_automated_test_request,
    reset_provider_replay_request,
    set_automated_test_request,
    set_provider_replay_request,
)
from caseops_api.core.observability import (
    clear_context,
    ensure_request_id,
    set_request_id,
)

REQUEST_ID_HEADER = "X-Request-ID"
# Time an interactive request keeps after a provider answer for validation,
# persistence and serialization (recommendations use the same 20 s).
REQUEST_PERSISTENCE_MARGIN_SECONDS = 20.0

_PRIVATE_RESPONSE_PATHS = frozenset(
    {
        "/api/platform-console",
        "/api/recipient-inbox",
        "/api/matter-work-queue",
        "/api/matter-readthrough",
    }
)
_PRIVATE_RESPONSE_PREFIXES = (
    "/api/platform-console/",
    "/api/recipient-inbox/",
    "/api/matter-work-queue/",
    "/api/matter-readthrough/",
)

_request_fallback_deadline: ContextVar[float | None] = ContextVar(
    "caseops_request_fallback_deadline", default=None
)


def request_fallback_deadline() -> float | None:
    """Latest ``time.perf_counter()`` by which a provider fallback must finish.

    Set at request start from the platform request timeout minus the
    persistence margin, so a fallback never starts after the platform has
    already answered 504. ``None`` outside HTTP requests (jobs, CLIs).
    """
    return _request_fallback_deadline.get()


def _start_request_fallback_deadline():
    from caseops_api.core.settings import get_settings

    timeout = get_settings().api_request_timeout_seconds
    return _request_fallback_deadline.set(
        time.perf_counter() + timeout - REQUEST_PERSISTENCE_MARGIN_SECONDS
    )


def _request_path(scope: Scope) -> str:
    root_path = scope.get("root_path", "")
    path = scope.get("path", "")
    if root_path and not path.startswith(root_path):
        return f"{root_path}{path}"
    return path


def is_private_response_path(path: str) -> bool:
    return path in _PRIVATE_RESPONSE_PATHS or path.startswith(_PRIVATE_RESPONSE_PREFIXES)


class RequestContextMiddleware:
    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        headers = Headers(scope=scope)
        rid = ensure_request_id(headers.get(REQUEST_ID_HEADER))
        # Keep the correlation id on the scope state as well as in the context
        # variable. Starlette's outer ServerErrorMiddleware invokes a generic
        # exception handler after this middleware has cleared contextvars, so
        # the RFC 7807 response still needs a stable link to the request/logs.
        scope.setdefault("state", {})["request_id"] = rid
        set_request_id(rid)
        paid_provider_token = set_automated_test_request(
            headers.get(NO_PAID_PROVIDERS_HEADER)
        )
        replay_token = set_provider_replay_request(headers.get(PROVIDER_REPLAY_HEADER))
        deadline_token = _start_request_fallback_deadline()
        is_private_path = is_private_response_path(_request_path(scope))

        async def send_with_request_context(message: Message) -> None:
            if message["type"] == "http.response.start":
                message.setdefault("headers", [])
                response_headers = MutableHeaders(scope=message)
                response_headers[REQUEST_ID_HEADER] = rid
                if is_private_path:
                    response_headers["Cache-Control"] = "private, no-store"
                    response_headers["Referrer-Policy"] = "no-referrer"
            await send(message)

        try:
            await self.app(scope, receive, send_with_request_context)
        finally:
            _request_fallback_deadline.reset(deadline_token)
            # Even if the handler raises, drop the identifiers so the
            # next request starts clean. FastAPI reuses threads across
            # requests under uvicorn workers.
            reset_provider_replay_request(replay_token)
            reset_automated_test_request(paid_provider_token)
            clear_context()


__all__ = [
    "REQUEST_ID_HEADER",
    "REQUEST_PERSISTENCE_MARGIN_SECONDS",
    "RequestContextMiddleware",
    "is_private_response_path",
    "request_fallback_deadline",
]
