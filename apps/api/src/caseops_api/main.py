import logging
from contextlib import asynccontextmanager
from time import perf_counter
from typing import Any

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from caseops_api.api.router import register_api_routes
from caseops_api.core.canonical_redirects import CanonicalSlashRedirectMiddleware
from caseops_api.core.csrf import CSRFMiddleware
from caseops_api.core.observability import configure_logging, configure_tracing
from caseops_api.core.problem_details import (
    CorsHeaderPolicy,
    problem_json,
    register_problem_handlers,
)
from caseops_api.core.rate_identity import RateIdentityMiddleware, validate_rate_identity_settings
from caseops_api.core.rate_limit import RateLimitExceeded, configure_limiter
from caseops_api.core.request_context import RequestContextMiddleware
from caseops_api.core.settings import get_settings, is_non_local_env
from caseops_api.core.startup import wait_for_readiness, warm_database_mappers
from caseops_api.services.reranker import warm_reranker

# Chromium's ceiling. Starlette's 600-second default made a browser repeat the
# preflight for a URL it had already cleared, and on the concurrency-one API an
# OPTIONS request occupies an instance like any read. Every actual response is
# still origin-checked, and mutations still need their CSRF token.
CORS_PREFLIGHT_MAX_AGE_SECONDS = 7_200


def run_migrations() -> None:
    """Lazily import Alembic and run database migrations only when requested."""
    from caseops_api.db import migrations

    migrations.run_migrations()


def warm_runtime() -> object:
    warm_database_mappers()
    return warm_reranker()


@asynccontextmanager
async def lifespan(_: FastAPI):
    started = perf_counter()
    settings = get_settings()
    if settings.auto_migrate:
        run_migrations()
    await wait_for_readiness(warm_runtime)
    logging.getLogger(__name__).info(
        "Startup readiness complete duration_seconds=%.3f", perf_counter() - started
    )
    yield


def create_application() -> FastAPI:
    started = perf_counter()
    settings = get_settings()
    validate_rate_identity_settings(settings)
    # Install JSON logging before building the app so startup diagnostics use
    # the structured formatter. Tracing wraps the app after user middleware is
    # registered so spans cover the full middleware stack.
    configure_logging()
    application = FastAPI(
        title=settings.api_name,
        version=settings.api_version,
        # effective_docs_enabled is env-aware: dev/local default ON,
        # cloud/prod/unknown default OFF unless explicitly enabled.
        # Closes Codex finding #9.
        docs_url="/docs" if settings.effective_docs_enabled else None,
        redoc_url="/redoc" if settings.effective_docs_enabled else None,
        openapi_url="/openapi.json" if settings.effective_docs_enabled else None,
        lifespan=lifespan,
    )
    limiter = configure_limiter()
    application.state.limiter = limiter
    application.add_middleware(CanonicalSlashRedirectMiddleware)
    # EG-001 (2026-04-23): CSRF middleware. The bearer-auth path is
    # exempt — see core/csrf.py for the policy. Order matters:
    # Starlette wraps later-added middleware OUTSIDE earlier ones,
    # so we add CSRF before CORS and request context last. Effective flow:
    # RequestContext → CORS → RateIdentity → CSRF → CanonicalSlashRedirect →
    # app. Per-route ``@limiter.limit`` decorators enforce limits inside their
    # own wrappers (``default_limits=[]``, ``application_limits=[]``,
    # ``headers_enabled=False``), so ``SlowAPIMiddleware`` is not needed.
    # Request context therefore covers preflight, CSRF, and rate-limit
    # responses while CORS still wraps CSRF so a 403 picks up
    # ``Access-Control-Allow-Origin`` on the way out and the browser
    # surfaces it as a real HTTP error rather than a generic CORS
    # block.
    application.add_middleware(CSRFMiddleware)
    # Resolve identity/scheme before CSRF and route limiters, with CORS outside errors.
    application.add_middleware(RateIdentityMiddleware)
    cors_expose_headers = (
        "Content-Disposition",
        "X-CaseOps-Checksum",
        "X-Request-ID",
        # Bug-006: an assistant transcript tells the page its cached turns
        # are stale when sources or access changed since they were read.
        "X-CaseOps-Access-Changed",
    )
    application.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
        expose_headers=list(cors_expose_headers),
        max_age=CORS_PREFLIGHT_MAX_AGE_SECONDS,
    )
    application.add_middleware(RequestContextMiddleware)
    configure_tracing(application)

    @application.exception_handler(RateLimitExceeded)
    async def _rate_limit_handler(
        request: Request, exc: RateLimitExceeded
    ) -> JSONResponse:
        return problem_json(
            429,
            detail=f"Rate limit exceeded: {exc.detail}",
            request=request,
        )

    # RFC 7807 — HTTPException + RequestValidationError get reshaped
    # into application/problem+json with a stable `type` slug so the
    # frontend can render context-aware recovery copy.
    register_problem_handlers(
        application,
        cors_policy=CorsHeaderPolicy(
            allow_origins=tuple(settings.cors_origins),
            allow_credentials=True,
            expose_headers=cors_expose_headers,
        ),
    )

    register_api_routes(application)
    if not is_non_local_env(settings.env):
        from caseops_api.services.document_dispatch import (
            ensure_local_rendition_processors_registered,
        )

        ensure_local_rendition_processors_registered()
    logging.getLogger(__name__).info(
        "Startup application constructed duration_seconds=%.3f routes=%d",
        perf_counter() - started,
        len(application.routes),
    )
    return application


_cached_app: FastAPI | None = None


def __getattr__(name: str) -> Any:
    global _cached_app
    if name == "app":
        if _cached_app is None:
            _cached_app = create_application()
        return _cached_app
    raise AttributeError(f"module {__name__!r} has no attribute {name!r}")


def __dir__() -> list[str]:
    return sorted(set(globals()) | {"app"})
