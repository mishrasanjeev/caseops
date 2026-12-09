"""Regression tests for Wave 3B: pure-ASGI CSRFMiddleware, DB session concurrency
hardening, collapsed audit change filter, event-loop hygiene, and Cloud Run
API_CONCURRENCY=4 pool-headroom invariants.
"""

from __future__ import annotations

import ast
import asyncio
import inspect
import re
import threading
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

import anyio
import pytest
from fastapi import BackgroundTasks, FastAPI, Request
from fastapi.responses import StreamingResponse
from fastapi.testclient import TestClient
from sqlalchemy import and_, create_engine, func, literal, not_, or_, select
from sqlalchemy.dialects import postgresql, sqlite
from sqlalchemy.orm import Session
from starlette.middleware.base import BaseHTTPMiddleware

from caseops_api.api.routes import matters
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
from caseops_api.core.csrf import CSRFMiddleware
from caseops_api.core.native_auth import NATIVE_ACCESS_PREFIX
from caseops_api.core.problem_details import PROBLEM_CONTENT_TYPE
from caseops_api.core.request_context import REQUEST_ID_HEADER, RequestContextMiddleware
from caseops_api.core.settings import Settings, get_settings
from caseops_api.db import session as db_session_module
from caseops_api.db.models import AuditEvent
from caseops_api.db.session import (
    _ENGINE_CACHE_LOCK,
    _READ_FUNCTIONS,
    _proven_read_statement,
    clear_engine_cache,
    get_db_session,
    get_engine,
    get_session_factory,
)
from caseops_api.main import app as main_app
from caseops_api.services import ip_portfolio_dispatch
from caseops_api.services import workspace_assistant_matter_modules as matter_modules
from tests.test_auth_company import auth_headers, bootstrap_company

REPO_ROOT = Path(__file__).resolve().parents[3]
API_DIR = REPO_ROOT / "apps" / "api" / "src" / "caseops_api" / "api"
_ROUTE_METHODS = frozenset(
    {"get", "post", "put", "patch", "delete", "options", "head", "api_route"}
)

# Reviewed lightweight in-memory routes that intentionally remain ``async def``
# without ``await`` (no DB session, no openpyxl/PDF/blocking I/O). Any new
# ``async def`` route without ``await`` fails CI unless declared plain ``def``
# or explicitly reviewed here.
_REVIEWED_NO_AWAIT_ASYNC_ROUTES: frozenset[tuple[str, str]] = frozenset(
    {
        ("routes/auth.py", "logout"),
        ("routes/authorities.py", "get_authority_sources"),
        ("routes/companies.py", "current_company_profile"),
        ("routes/companies.py", "current_company_capabilities"),
        ("routes/drafting.py", "get_template_recommendations"),
        ("routes/drafting.py", "get_court_format_profiles"),
        ("routes/drafting.py", "get_drafting_template"),
        ("routes/drafting.py", "get_drafting_template_suggestions"),
        ("routes/health.py", "healthcheck"),
        ("routes/health.py", "rate_identity_readiness"),
        ("routes/health.py", "build_identity"),
        ("routes/ip_operations.py", "get_shared_work_foundation_contract"),
        ("routes/ip_operations.py", "get_record_access_foundation_contract"),
        ("routes/ip_operations.py", "get_ip_renewal_foundation_contract"),
        ("routes/ip_operations.py", "get_ip_document_foundation_contract"),
        ("routes/ip_operations.py", "post_ip_document_naming_preview"),
        ("routes/ip_operations.py", "get_ip_report_foundation_contract"),
        ("routes/meta.py", "metadata"),
        ("routes/notifications.py", "whatsapp_webhook_verify"),
        ("routes/payments.py", "get_payment_config"),
        ("routes/product_guide.py", "get_product_guide_catalog"),
        ("routes/source_actions.py", "inspect_source"),
        ("routes/source_actions.py", "open_source"),
    }
)


# ------------------------------------------------ 1. Zero BaseHTTPMiddleware


def test_app_has_zero_base_http_middleware_subclasses() -> None:
    middleware_classes = [mw.cls for mw in main_app.user_middleware]
    assert CSRFMiddleware in middleware_classes
    assert RequestContextMiddleware in middleware_classes
    offenders = [
        cls.__name__
        for cls in middleware_classes
        if isinstance(cls, type) and issubclass(cls, BaseHTTPMiddleware)
    ]
    assert offenders == [], f"BaseHTTPMiddleware subclasses still installed: {offenders}"


# -------------------------------------------- 2. Pure-ASGI CSRFMiddleware


def _build_csrf_test_app() -> FastAPI:
    application = FastAPI()
    application.add_middleware(CSRFMiddleware)
    application.add_middleware(RequestContextMiddleware)

    @application.get("/api/ping")
    async def _ping():
        return {"ok": True}

    @application.post("/api/mutations/stream")
    async def _stream_mutation(request: Request):
        body = await request.body()

        async def _chunks():
            yield b"ack:"
            yield body

        return StreamingResponse(_chunks(), media_type="text/plain")

    @application.post("/api/portal/matters/1/comments")
    async def _portal_mutation():
        return {"surface": "portal"}

    @application.post("/api/portal/auth/request-link")
    async def _portal_auth():
        return {"surface": "portal-auth"}

    @application.post("/api/platform-console/tenants/1/action")
    async def _console_mutation():
        return {"surface": "console"}

    @application.post("/api/platform-console/auth/login")
    async def _console_login():
        return {"surface": "console-login"}

    @application.post("/api/auth/native/token")
    async def _native_token():
        async def _chunks():
            yield b'{"native":'
            yield b"true}"

        return StreamingResponse(_chunks(), media_type="application/json")

    @application.post("/api/auth/native/protected")
    async def _native_protected():
        return {"native_protected": True}

    return application


def test_csrf_pure_asgi_passes_non_http_scopes_unchanged() -> None:
    seen: list[dict[str, object]] = []

    async def inner_app(scope, receive, send):
        seen.append(dict(scope))

    middleware = CSRFMiddleware(inner_app)

    async def _noop_receive():
        return {"type": "lifespan.startup"}

    async def _noop_send(_message):
        return None

    asyncio.run(middleware({"type": "lifespan"}, _noop_receive, _noop_send))
    asyncio.run(middleware({"type": "websocket", "path": "/ws"}, _noop_receive, _noop_send))
    assert seen == [{"type": "lifespan"}, {"type": "websocket", "path": "/ws"}]


def test_csrf_pure_asgi_streaming_portal_console_bearer_and_native_headers() -> None:
    app = _build_csrf_test_app()

    with TestClient(app) as client:
        # 1. Safe GET passes through without CSRF.
        resp = client.get("/api/ping", headers={REQUEST_ID_HEADER: "csrf-asgi-get"})
        assert resp.status_code == 200
        assert resp.headers[REQUEST_ID_HEADER] == "csrf-asgi-get"
        assert "Pragma" not in resp.headers

        # 2. Regular cookie mutation: missing/mismatched rejected with RFC 7807 403.
        missing = client.post(
            "/api/mutations/stream",
            content=b"payload",
            headers={
                "Cookie": f"{CSRF_COOKIE}=tok-123",
                REQUEST_ID_HEADER: "csrf-asgi-miss",
            },
        )
        assert missing.status_code == 403
        assert missing.headers["content-type"].startswith(PROBLEM_CONTENT_TYPE)
        assert missing.json()["type"] == "https://caseops.ai/errors/csrf"
        assert missing.json()["detail"] == "Missing CSRF token."
        assert missing.json()["request_id"] == "csrf-asgi-miss"

        mismatch = client.post(
            "/api/mutations/stream",
            content=b"payload",
            headers={
                "Cookie": f"{CSRF_COOKIE}=tok-123",
                CSRF_HEADER: "wrong-token",
            },
        )
        assert mismatch.status_code == 403
        assert mismatch.json()["detail"] == "CSRF token mismatch."

        # 3. Matching CSRF cookie + header streams request and response cleanly.
        matched = client.post(
            "/api/mutations/stream",
            content=b"stream-body",
            headers={
                "Cookie": f"{CSRF_COOKIE}=tok-123",
                CSRF_HEADER: "tok-123",
            },
        )
        assert matched.status_code == 200
        assert matched.text == "ack:stream-body"

        # 4. Non-portal Bearer bypasses CSRF only when non-empty.
        bearer_ok = client.post(
            "/api/mutations/stream",
            content=b"bearer-body",
            headers={"Authorization": "Bearer valid-jwt-token"},
        )
        assert bearer_ok.status_code == 200
        assert bearer_ok.text == "ack:bearer-body"

        bearer_blank = client.post(
            "/api/mutations/stream",
            content=b"blank-bearer",
            headers={"Authorization": "Bearer    "},
        )
        assert bearer_blank.status_code == 403

        # 5. Portal enforces portal CSRF BEFORE any Bearer exemption.
        portal_forged = client.post(
            "/api/portal/matters/1/comments",
            headers={
                "Authorization": "Bearer dummy-bearer",
                "Cookie": f"{PORTAL_CSRF_COOKIE}=p-tok",
            },
        )
        assert portal_forged.status_code == 403
        assert portal_forged.json()["type"] == "https://caseops.ai/errors/csrf"

        portal_ok = client.post(
            "/api/portal/matters/1/comments",
            headers={
                "Cookie": f"{PORTAL_CSRF_COOKIE}=p-tok",
                PORTAL_CSRF_HEADER: "p-tok",
            },
        )
        assert portal_ok.status_code == 200
        assert portal_ok.json() == {"surface": "portal"}

        # Portal auth prefix remains exempt.
        assert client.post("/api/portal/auth/request-link").status_code == 200

        # 6. Platform console enforces console CSRF BEFORE any Bearer exemption.
        console_forged = client.post(
            "/api/platform-console/tenants/1/action",
            headers={
                "Authorization": "Bearer dummy-bearer",
                "Cookie": f"{CONSOLE_CSRF_COOKIE}=c-tok",
            },
        )
        assert console_forged.status_code == 403
        assert console_forged.json()["type"] == "https://caseops.ai/errors/csrf"

        console_ok = client.post(
            "/api/platform-console/tenants/1/action",
            headers={
                "Cookie": f"{CONSOLE_CSRF_COOKIE}=c-tok",
                CONSOLE_CSRF_HEADER: "c-tok",
            },
        )
        assert console_ok.status_code == 200
        assert console_ok.json() == {"surface": "console"}

        # Platform console login remains exempt.
        assert client.post("/api/platform-console/auth/login").status_code == 200

        # 7. Native Bearer mixed with ANY browser session cookie fails 401 (even on GET).
        for cookie_name in (SESSION_COOKIE, PORTAL_SESSION_COOKIE, CONSOLE_SESSION_COOKIE):
            mixed = client.get(
                "/api/ping",
                headers={
                    "Authorization": f"Bearer {NATIVE_ACCESS_PREFIX}sample-token",
                    "Cookie": f"{cookie_name}=live-browser-session",
                },
            )
            assert mixed.status_code == 401, cookie_name
            assert "Do not mix native credentials" in mixed.json()["detail"]

        # 8. /api/auth/native/* sets no-store/no-cache/no-referrer on BOTH pass-through
        #    (including streaming!) and rejection responses.
        native_ok = client.post("/api/auth/native/token")
        assert native_ok.status_code == 200
        assert native_ok.json() == {"native": True}
        assert native_ok.headers["Cache-Control"] == "no-store"
        assert native_ok.headers["Pragma"] == "no-cache"
        assert native_ok.headers["Referrer-Policy"] == "no-referrer"

        native_rejected = client.post(
            "/api/auth/native/protected",
            headers={"Cookie": f"{SESSION_COOKIE}=browser-session"},
        )
        assert native_rejected.status_code == 403
        assert native_rejected.headers["Cache-Control"] == "no-store"
        assert native_rejected.headers["Pragma"] == "no-cache"
        assert native_rejected.headers["Referrer-Policy"] == "no-referrer"

        native_mixed = client.post(
            "/api/auth/native/token",
            headers={
                "Authorization": f"Bearer {NATIVE_ACCESS_PREFIX}sample",
                "Cookie": f"{SESSION_COOKIE}=browser-session",
            },
        )
        assert native_mixed.status_code == 401
        assert native_mixed.headers["Cache-Control"] == "no-store"
        assert native_mixed.headers["Pragma"] == "no-cache"
        assert native_mixed.headers["Referrer-Policy"] == "no-referrer"


# ------------------------------------ 3. DB session lock & threadpool offload


def test_engine_cache_lock_prevents_duplicate_engine_creation_under_concurrency(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    assert isinstance(_ENGINE_CACHE_LOCK, type(threading.Lock()))
    clear_engine_cache()
    monkeypatch.setenv("CASEOPS_DATABASE_URL", "postgresql+psycopg://u:p@host:5432/caseops")
    get_settings.cache_clear()

    created: list[object] = []
    start_barrier = threading.Barrier(8)

    class _StubEngine:
        def dispose(self) -> None:
            return None

    def _slow_create_engine(_url, **_kwargs):
        engine = _StubEngine()
        created.append(engine)
        return engine

    try:
        with patch("caseops_api.db.session.create_engine", _slow_create_engine):
            def _worker():
                start_barrier.wait(timeout=5)
                return get_engine(), get_session_factory()

            with ThreadPoolExecutor(max_workers=8) as pool:
                results = list(pool.map(lambda _: _worker(), range(8)))

        assert len(created) == 1
        engines = {eng for eng, _ in results}
        factories = {fac for _, fac in results}
        assert len(engines) == 1
        assert len(factories) == 1
    finally:
        clear_engine_cache()
        get_settings.cache_clear()


def test_get_db_session_offloads_postgres_close_and_keeps_sqlite_close_on_loop(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # 1. PostgreSQL (non-SQLite) session.close() runs in worker threadpool, even on cancel.
    close_threads: list[int] = []
    loop_threads: list[int] = []

    class _FakePgSession:
        def get_bind(self):
            return SimpleNamespace(dialect=SimpleNamespace(name="postgresql"))

        def close(self) -> None:
            close_threads.append(threading.get_ident())

    monkeypatch.setattr(
        db_session_module, "get_session_factory", lambda: (lambda: _FakePgSession())
    )

    async def _run_pg_normal() -> None:
        loop_threads.append(threading.get_ident())
        dep = get_db_session()
        sess = await anext(dep)
        assert isinstance(sess, _FakePgSession)
        await dep.aclose()

    anyio.run(_run_pg_normal)
    assert len(close_threads) == 1
    assert close_threads[0] != loop_threads[0]

    # Shielded teardown: cancelling the task group still closes the PG session off-loop.
    close_threads.clear()
    loop_threads.clear()

    async def _run_pg_cancelled() -> None:
        loop_threads.append(threading.get_ident())

        async def _handler() -> None:
            dep = get_db_session()
            await anext(dep)
            try:
                await anyio.sleep(10)
            finally:
                await dep.aclose()

        async with anyio.create_task_group() as tg:
            tg.start_soon(_handler)
            await anyio.sleep(0.01)
            tg.cancel_scope.cancel()

    anyio.run(_run_pg_cancelled)
    assert len(close_threads) == 1
    assert close_threads[0] != loop_threads[0]

    # 2. SQLite session.close() stays synchronous on the event-loop thread.
    sqlite_close_threads: list[int] = []
    sqlite_loop_threads: list[int] = []
    sqlite_url = f"sqlite:///{(tmp_path / 'teardown.db').as_posix()}"
    real_engine = create_engine(sqlite_url, connect_args={"check_same_thread": False})
    try:
        class _TrackingSqliteSession(Session):
            def close(self) -> None:
                sqlite_close_threads.append(threading.get_ident())
                super().close()

        monkeypatch.setattr(
            db_session_module,
            "get_session_factory",
            lambda: (lambda: _TrackingSqliteSession(real_engine)),
        )

        async def _run_sqlite() -> None:
            sqlite_loop_threads.append(threading.get_ident())
            dep = get_db_session()
            await anext(dep)
            await dep.aclose()

        anyio.run(_run_sqlite)
        assert sqlite_close_threads == sqlite_loop_threads
    finally:
        real_engine.dispose()


def test_dispatch_portfolio_export_offloads_postgres_rollback_off_event_loop(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("CASEOPS_ENV", "local")
    monkeypatch.setenv("CASEOPS_PORTFOLIO_EXPORT_DISPATCH_MODE", "local_background")
    get_settings.cache_clear()

    xact_check_threads: list[int] = []
    rollback_threads: list[int] = []
    loop_threads: list[int] = []

    class _FakePgConnection:
        dialect = SimpleNamespace(name="postgresql")

        def scalar(self, _stmt) -> bool:
            xact_check_threads.append(threading.get_ident())
            return True

    class _FakePgSession:
        new = ()
        dirty = ()
        deleted = ()

        def get_bind(self):
            return SimpleNamespace(dialect=SimpleNamespace(name="postgresql"))

        def in_nested_transaction(self) -> bool:
            return False

        def in_transaction(self) -> bool:
            return True

        def connection(self) -> _FakePgConnection:
            return _FakePgConnection()

        def rollback(self) -> None:
            rollback_threads.append(threading.get_ident())

    async def _run() -> bool:
        loop_threads.append(threading.get_ident())
        return await ip_portfolio_dispatch.dispatch_portfolio_export(
            session=_FakePgSession(),  # type: ignore[arg-type]
            background_tasks=BackgroundTasks(),
            job_id="job-offload-check",
        )

    assert anyio.run(_run) is True
    assert len(xact_check_threads) == 1
    assert len(rollback_threads) == 1
    assert xact_check_threads[0] != loop_threads[0]
    assert rollback_threads[0] != loop_threads[0]


# ------------------------------------ 4. Collapsed _audit_change_filter()


def _legacy_audit_change_filter():
    words = literal(".") + func.lower(AuditEvent.action) + literal(".")
    return and_(
        or_(
            *(
                AuditEvent.action.endswith(f".{verb}", autoescape=True)
                for verb in matter_modules._AUDIT_CHANGE_VERBS
            ),
            *(
                AuditEvent.action.endswith(f"_{suffix}", autoescape=True)
                for suffix in matter_modules._AUDIT_CHANGE_SUFFIXES
            ),
        ),
        *(
            not_(
                or_(
                    *(
                        words.contains(f"{left}{word}{right}", autoescape=True)
                        for left in "._"
                        for right in "._"
                    )
                )
            )
            for word in matter_modules._AUDIT_EXCLUDED_WORDS
        ),
    )


def test_audit_change_filter_collapses_like_predicates_and_stays_read_proven() -> None:
    assert "replace" in _READ_FUNCTIONS
    stmt = select(AuditEvent.id).where(matter_modules._audit_change_filter())
    assert _proven_read_statement(stmt) is True
    # Qualified replace() must still be rejected by read-provenance checks.
    assert _proven_read_statement(select(func.pg_catalog.replace("a", "a", "b"))) is False

    legacy_stmt = select(AuditEvent.id).where(_legacy_audit_change_filter())
    for dialect in (sqlite.dialect(), postgresql.dialect()):
        new_sql = str(stmt.compile(dialect=dialect))
        legacy_sql = str(legacy_stmt.compile(dialect=dialect))
        assert legacy_sql.upper().count(" LIKE ") == 124
        assert new_sql.upper().count(" LIKE ") == 52


def test_audit_change_filter_is_semantically_identical_to_legacy_filter(
    client: TestClient,
) -> None:
    boot = bootstrap_company(client)
    company_id = str(boot["company"]["id"])

    candidate_actions = (
        # Shared dot & underscore verbs
        "matter.created",
        "matter_created",
        "matter.updated",
        "matter_updated",
        "matter.deleted",
        "matter_deleted",
        "party.added",
        "party_added",
        "party.removed",
        "party_removed",
        "notice.linked",
        "notice_linked",
        "task.assigned",
        "task_assigned",
        "task.unassigned",
        "task_unassigned",
        "invoice.issued",
        "invoice_issued",
        "invoice.voided",
        "invoice_voided",
        "attachment.uploaded",
        "attachment_uploaded",
        "draft.reviewed",
        "draft_reviewed",
        # Dot-only verbs (underscore variant must NOT match!)
        "matter.archived",
        "matter_archived",
        "matter.unarchived",
        "matter_unarchived",
        "matter.restored",
        "matter_restored",
        "notice.unlinked",
        "notice_unlinked",
        "recommendation.decided",
        "recommendation_decided",
        "proposal.accepted",
        "proposal_accepted",
        "proposal.rejected",
        "proposal_rejected",
        "draft.approved",
        "draft_approved",
        "draft.submitted",
        "draft_submitted",
        "intelligent_review.finalized",
        "intelligent_review_finalized",
        "note.edited",
        "note_edited",
        "task.completed",
        "task_completed",
        "document.replaced",
        "document_replaced",
        "research_answer.saved_to_matter",
        "research_answer.saved.to.matter",
        "research_answer_saved_to_matter",
        "invoice.marked_paid",
        "invoice.marked.paid",
        "matter.status_changed",
        "matter.status.changed",
        "matter.reopened",
        "matter_reopened",
        "matter.closed",
        "matter_closed",
        # Underscore-only suffixes (dot variant must NOT match!)
        "matter_changed",
        "matter.changed",
        "matter_transitioned",
        "matter.transitioned",
        # Excluded words across all 4 delimiter combinations (., _)
        "matter.view.updated",
        "matter.view_updated",
        "matter_view.updated",
        "matter_view_updated",
        "legal_knowledge_graph.viewed",
        "matter.views_updated",
        "matter.export.created",
        "matter_exported_created",
        "matter.exports_added",
        "document.download.completed",
        "document_downloaded_updated",
        "matter.preview.updated",
        "matter_previewed_created",
        "workspace_assistant.assistant.updated",
        "workspace_assistant.citation_open_succeeded",
        "matter.open.updated",
        "matter.opened_created",
        "draft.generate.completed",
        "draft.generated_created",
        "matter.ai.updated",
        "matter_llm_created",
        "matter.feedback.added",
        "matter.search.updated",
        "matter_searched_created",
        # Whole-word lookalikes that MUST be kept
        "matter.overview_updated",
        "matter.reopen_created",
        "matter.air_updated",
        "matter.detail_updated",
        "research.note_created",
        "matter.review.completed",
        # Case sensitivity & special/edge strings
        "Matter.AI.Created",
        "matter.VIEW.updated",
        "created",
        "updated",
        "matter.100%_updated",
        "matter.no_change_here",
        "",
    )

    with get_session_factory()() as session:
        rows = [
            AuditEvent(
                company_id=company_id,
                actor_type="user",
                actor_label="Equivalence Check",
                action=action,
                target_type="matter",
                result="success",
                created_at=datetime(2026, 12, 8, 12, 0, tzinfo=UTC),
            )
            for action in candidate_actions
        ]
        session.add_all(rows)
        session.commit()

        new_matched = set(
            session.scalars(
                select(AuditEvent.action).where(
                    AuditEvent.company_id == company_id,
                    matter_modules._audit_change_filter(),
                )
            ).all()
        )
        legacy_matched = set(
            session.scalars(
                select(AuditEvent.action).where(
                    AuditEvent.company_id == company_id,
                    _legacy_audit_change_filter(),
                )
            ).all()
        )

    assert new_matched == legacy_matched
    # Spot-check non-vacuity and critical boundary cases.
    assert "matter.created" in new_matched
    assert "matter_created" in new_matched
    assert "matter.archived" in new_matched
    assert "matter_archived" not in new_matched
    assert "matter_transitioned" in new_matched
    assert "matter.transitioned" not in new_matched
    assert "research_answer.saved_to_matter" in new_matched
    assert "research_answer.saved.to.matter" not in new_matched
    assert "intelligent_review.finalized" in new_matched
    assert "matter.reopened" in new_matched
    assert "matter.overview_updated" in new_matched
    assert "matter.view_updated" not in new_matched
    assert "matter.AI.Created" not in new_matched
    assert "Matter.AI.Created" not in new_matched


# ---------------------- 5. Sync bulk-update template & no-await AST contract


def test_matter_bulk_update_template_route_is_sync_and_downloads_templates(
    client: TestClient,
) -> None:
    assert not inspect.iscoroutinefunction(matters.download_matter_bulk_update_template)
    token = str(bootstrap_company(client)["access_token"])

    csv_resp = client.get(
        "/api/matters/bulk-update/template",
        headers=auth_headers(token),
        params={"format": "csv"},
    )
    assert csv_resp.status_code == 200, csv_resp.text
    assert ".csv" in csv_resp.headers["content-disposition"]
    assert csv_resp.content

    xlsx_resp = client.get(
        "/api/matters/bulk-update/template",
        headers=auth_headers(token),
        params={"format": "xlsx"},
    )
    assert xlsx_resp.status_code == 200, xlsx_resp.text
    assert ".xlsx" in xlsx_resp.headers["content-disposition"]
    assert xlsx_resp.content[:2] == b"PK"


def test_no_unreviewed_async_route_lacks_await() -> None:
    found: set[tuple[str, str]] = set()
    for path in sorted(API_DIR.rglob("*.py")):
        module = path.relative_to(API_DIR).as_posix()
        tree = ast.parse(path.read_text(encoding="utf-8"), filename=str(path))
        for node in ast.walk(tree):
            if not isinstance(node, ast.AsyncFunctionDef):
                continue
            is_route = any(
                isinstance(dec, ast.Call)
                and isinstance(dec.func, ast.Attribute)
                and dec.func.attr in _ROUTE_METHODS
                for dec in node.decorator_list
            )
            if not is_route:
                continue
            has_await = any(
                isinstance(child, (ast.Await, ast.AsyncFor, ast.AsyncWith))
                for child in ast.walk(node)
            )
            if not has_await:
                found.add((module, node.name))

    unexpected = sorted(found - _REVIEWED_NO_AWAIT_ASYNC_ROUTES)
    stale = sorted(_REVIEWED_NO_AWAIT_ASYNC_ROUTES - found)
    assert not unexpected, (
        "New async def route(s) have no await; declare them plain def so FastAPI "
        f"runs them off the event loop: {unexpected}"
    )
    assert not stale, f"Stale entries in _REVIEWED_NO_AWAIT_ASYNC_ROUTES: {stale}"


# ------------------ 6. Cloud Run concurrency & DB pool-headroom invariants


def _extract_deploy_int(script: str, name: str) -> int:
    match = re.search(rf'^{name}="(?:\$\{{{name}:-)?(\d+)\}}?"$|^{name}=(\d+)$', script, re.M)
    assert match is not None, f"Missing integer constant {name} in scripts/deploy-prod.sh"
    return int(match.group(1) or match.group(2))


def test_deploy_prod_concurrency_and_db_pool_headroom_invariants(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    script = (REPO_ROOT / "scripts" / "deploy-prod.sh").read_text(encoding="utf-8")

    concurrency = _extract_deploy_int(script, "API_CONCURRENCY")
    max_instances = _extract_deploy_int(script, "API_MAX_INSTANCES")
    min_instances = _extract_deploy_int(script, "API_MIN_INSTANCES")
    pool_size = _extract_deploy_int(script, "API_DB_POOL_SIZE")
    max_overflow = _extract_deploy_int(script, "API_DB_MAX_OVERFLOW")

    per_instance_pool = pool_size + max_overflow
    max_db_connections = max_instances * per_instance_pool

    # Exact Option A values.
    assert (concurrency, max_instances, min_instances, pool_size, max_overflow) == (
        4,
        12,
        4,
        3,
        3,
    )
    # Zero intra-instance pool starvation (1.5x dual-session headroom).
    assert per_instance_pool >= concurrency
    # Hard ceiling under Cloud SQL max_connections=100 (reserving ~25 for jobs + system).
    assert max_db_connections <= 75
    # Stay safely within ClamAV sidecar MaxThreads=10.
    assert concurrency <= 10
    # Warm slot capacity >= 16.
    assert min_instances * concurrency >= 16

    # Python Settings defaults must stay untouched (5 / 10).
    for env_var in ("CASEOPS_DB_POOL_SIZE", "CASEOPS_DB_MAX_OVERFLOW"):
        monkeypatch.delenv(env_var, raising=False)
    defaults = Settings(_env_file=None)
    assert defaults.db_pool_size == 5
    assert defaults.db_max_overflow == 10
