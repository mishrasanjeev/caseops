"""Regression tests for Wave 2 Track 2.3 backend cold-start optimizations.

Covers:
1. Flattened route registration (zero nested ``router.include_router`` chains).
2. Lazy imports for ``alembic``, ``openpyxl``, and cloud-excluded
   ``document_rendition_pipeline``, plus lazy PEP 562 ``caseops_api.main.app``.
3. ``--factory`` Dockerfile entrypoint without double app construction.
4. Lightweight frozen ``CorsHeaderPolicy`` on unhandled 500s (no duplicate
   ``CORSMiddleware`` instance) with backward-compatible duck typing.
5. Single-source ``is_private_response_path`` shared by ``request_context`` and
   ``problem_details``.
6. ``configure_tracing(application)`` invoked after all ``add_middleware`` calls.
7. Bounded ``writer.wait_closed()`` in ``core/startup._ping_scanner``.
8. ``anyio.from_thread.run`` dispatch in ``services/document_dispatch`` inside
   AnyIO worker threads with ``asyncio.run`` fallback outside AnyIO.
"""

from __future__ import annotations

import ast
import asyncio
import json
import logging
import os
import re
import secrets
import subprocess
import sys
from pathlib import Path
from types import SimpleNamespace

import anyio
import pytest
from fastapi import BackgroundTasks, FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import Session

from caseops_api import main as app_main
from caseops_api.core import problem_details, request_context, startup
from caseops_api.core.problem_details import CorsHeaderPolicy, register_problem_handlers
from caseops_api.core.request_context import RequestContextMiddleware, is_private_response_path
from caseops_api.services import document_dispatch

logger = logging.getLogger(__name__)
API_ROOT = Path(__file__).resolve().parents[1]
ROUTES_DIR = API_ROOT / "src" / "caseops_api" / "api" / "routes"


def test_subprocess_cold_start_skips_heavy_imports_and_eager_app_construction() -> None:
    """Importing ``caseops_api.main`` in cloud mode must stay lazy and fast."""
    probe = """
import json, sys, time
from fastapi.routing import APIRoute

t0 = time.perf_counter()
import caseops_api.main as app_main
t1 = time.perf_counter()

after_import = {
    "cached_app_is_none": app_main._cached_app is None,
    "alembic_loaded": any(m == "alembic" or m.startswith("alembic.") for m in sys.modules),
    "openpyxl_loaded": any(m == "openpyxl" or m.startswith("openpyxl.") for m in sys.modules),
    "rendition_loaded": "caseops_api.services.document_rendition_pipeline" in sys.modules,
}

constructed = []
original_init = APIRoute.__init__

def record(self, *args, **kwargs):
    original_init(self, *args, **kwargs)
    constructed.append(self)

APIRoute.__init__ = record
try:
    application = app_main.create_application()
finally:
    APIRoute.__init__ = original_init
t2 = time.perf_counter()

routes = [r for r in application.routes if isinstance(r, APIRoute)]
after_factory = {
    "cached_app_is_none": app_main._cached_app is None,
    "alembic_loaded": any(m == "alembic" or m.startswith("alembic.") for m in sys.modules),
    "openpyxl_loaded": any(m == "openpyxl" or m.startswith("openpyxl.") for m in sys.modules),
    "rendition_loaded": "caseops_api.services.document_rendition_pipeline" in sys.modules,
    "route_count": len(routes),
    "constructed_matches_routes": constructed == routes,
    "has_native_auth": any(r.path == "/api/auth/native/compatibility" for r in routes),
    "has_specialist_workflows": any(
        r.path == "/api/ip/specialist/records/{record_id}/workflows" for r in routes
    ),
    "has_patents": any(r.path == "/api/ip/patents/applications" for r in routes),
    "has_patent_proceedings": any(
        r.path == "/api/ip/patents/applications/{application_id}/proceedings" for r in routes
    ),
}

lazy_app_first = app_main.app
lazy_app_second = app_main.app
after_lazy_attr = {
    "cached_same_instance": lazy_app_first is lazy_app_second,
    "distinct_from_factory": lazy_app_first is not application,
    "in_dir": "app" in dir(app_main),
}

print(json.dumps({
    "import_seconds": round(t1 - t0, 4),
    "factory_seconds": round(t2 - t1, 4),
    "total_seconds": round(t2 - t0, 4),
    "after_import": after_import,
    "after_factory": after_factory,
    "after_lazy_attr": after_lazy_attr,
}))
"""
    existing_pythonpath = os.environ.get("PYTHONPATH", "")
    src_path = str(API_ROOT / "src")
    pythonpath = (
        f"{src_path}{os.pathsep}{existing_pythonpath}" if existing_pythonpath else src_path
    )
    env = {
        **os.environ,
        "PYTHONPATH": pythonpath,
        "CASEOPS_ENV": "cloud",
        "CASEOPS_AUTH_SECRET": secrets.token_hex(32),
        "CASEOPS_AUTO_MIGRATE": "false",
        "PYTHONUTF8": "1",
    }
    result = subprocess.run(
        [sys.executable, "-c", probe],
        capture_output=True,
        text=True,
        env=env,
        timeout=300,
    )
    assert result.returncode == 0, result.stderr[-2000:]
    payload = json.loads(result.stdout.strip().splitlines()[-1])
    logger.info(
        "Wave 2 cold-start probe: import=%.3fs factory=%.3fs total=%.3fs routes=%d",
        payload["import_seconds"],
        payload["factory_seconds"],
        payload["total_seconds"],
        payload["after_factory"]["route_count"],
    )

    assert payload["after_import"] == {
        "cached_app_is_none": True,
        "alembic_loaded": False,
        "openpyxl_loaded": False,
        "rendition_loaded": False,
    }
    assert payload["after_factory"]["cached_app_is_none"] is True
    assert payload["after_factory"]["alembic_loaded"] is False
    assert payload["after_factory"]["openpyxl_loaded"] is False
    assert payload["after_factory"]["rendition_loaded"] is False
    assert payload["after_factory"]["constructed_matches_routes"] is True
    assert payload["after_factory"]["route_count"] > 800
    assert payload["after_factory"]["has_native_auth"] is True
    assert payload["after_factory"]["has_specialist_workflows"] is True
    assert payload["after_factory"]["has_patents"] is True
    assert payload["after_factory"]["has_patent_proceedings"] is True
    assert payload["after_lazy_attr"] == {
        "cached_same_instance": True,
        "distinct_from_factory": True,
        "in_dir": True,
    }


def test_no_nested_include_router_calls_remain_in_route_modules() -> None:
    """Every feature router must mount directly in ``api/router.py``."""
    nested: list[str] = []
    for path in sorted(ROUTES_DIR.glob("*.py")):
        tree = ast.parse(path.read_text(encoding="utf-8"))
        for node in ast.walk(tree):
            if (
                isinstance(node, ast.Call)
                and isinstance(node.func, ast.Attribute)
                and node.func.attr == "include_router"
            ):
                nested.append(f"{path.name}:{node.lineno}")
    assert nested == []


def test_dockerfile_uses_uvicorn_factory_entrypoint() -> None:
    dockerfile = (API_ROOT / "Dockerfile").read_text(encoding="utf-8")
    assert (
        'CMD ["sh", "-c", "exec uvicorn caseops_api.main:create_application --factory '
        '--no-proxy-headers --host 0.0.0.0 --port ${PORT} --app-dir src"]'
    ) in dockerfile


def test_main_unknown_attribute_raises_attribute_error() -> None:
    with pytest.raises(AttributeError):
        _ = app_main._does_not_exist_wave2


def test_configure_tracing_runs_after_all_add_middleware_calls(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    events: list[str] = []
    original_add_middleware = FastAPI.add_middleware

    def record_middleware(self: FastAPI, middleware_class, *args, **kwargs):
        events.append(f"middleware:{middleware_class.__name__}")
        return original_add_middleware(self, middleware_class, *args, **kwargs)

    def record_tracing(application: FastAPI) -> None:
        events.append("configure_tracing")

    monkeypatch.setattr(FastAPI, "add_middleware", record_middleware)
    monkeypatch.setattr(app_main, "configure_tracing", record_tracing)
    app_main.create_application()

    assert "configure_tracing" in events
    tracing_idx = events.index("configure_tracing")
    middleware_indices = [idx for idx, item in enumerate(events) if item.startswith("middleware:")]
    assert middleware_indices
    assert tracing_idx > max(middleware_indices)
    assert events[tracing_idx - 1] == "middleware:RequestContextMiddleware"


def test_create_application_does_not_instantiate_duplicate_cors_middleware(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    captured: list[object] = []
    original_register = app_main.register_problem_handlers

    def spy_register(application: FastAPI, *, cors_policy=None) -> None:
        captured.append(cors_policy)
        original_register(application, cors_policy=cors_policy)

    monkeypatch.setattr(app_main, "register_problem_handlers", spy_register)
    app_main.create_application()

    assert len(captured) == 1
    assert isinstance(captured[0], CorsHeaderPolicy)
    assert not isinstance(captured[0], CORSMiddleware)


@pytest.mark.parametrize(
    "origin,expected_allowed",
    [
        ("http://localhost:3000", True),
        ("https://evil.example", False),
        (None, False),
    ],
)
def test_cors_header_policy_on_unhandled_500_allowed_and_disallowed(
    origin: str | None, expected_allowed: bool
) -> None:
    application = FastAPI()
    policy = CorsHeaderPolicy(
        allow_origins=("http://localhost:3000",),
        allow_credentials=True,
        expose_headers=("X-Request-ID", "Content-Disposition"),
    )
    application.add_middleware(RequestContextMiddleware)
    register_problem_handlers(application, cors_policy=policy)

    @application.get("/api/boom")
    def boom():
        raise RuntimeError("do not leak")

    headers = {"X-Request-ID": "wave2-cors-500-check"}
    if origin is not None:
        headers["Origin"] = origin

    with TestClient(application, raise_server_exceptions=False) as client:
        response = client.get("/api/boom", headers=headers)

    assert response.status_code == 500
    assert "do not leak" not in response.text
    if expected_allowed:
        assert response.headers["access-control-allow-origin"] == origin
        assert response.headers["access-control-allow-credentials"] == "true"
        assert "X-Request-ID" in response.headers["access-control-expose-headers"]
        assert "Origin" in response.headers["vary"]
    else:
        assert "access-control-allow-origin" not in response.headers
        assert "access-control-allow-credentials" not in response.headers
        assert "access-control-expose-headers" not in response.headers


def test_cors_header_policy_wildcard_regex_and_legacy_cors_middleware_duck_typing() -> None:
    wildcard_no_creds = CorsHeaderPolicy(allow_origins=("*",), allow_credentials=False)
    app_wc = FastAPI()
    register_problem_handlers(app_wc, cors_policy=wildcard_no_creds)

    @app_wc.get("/boom")
    def _boom_wc():
        raise RuntimeError("boom")

    with TestClient(app_wc, raise_server_exceptions=False) as client:
        resp = client.get("/boom", headers={"Origin": "https://any.example"})
        assert resp.status_code == 500
        assert resp.headers["access-control-allow-origin"] == "*"
        assert "access-control-allow-credentials" not in resp.headers

    regex_policy = CorsHeaderPolicy(
        allow_origin_regex=re.compile(r"https://[a-z]+\.caseops\.ai"),
        allow_credentials=True,
        expose_headers=("X-Request-ID",),
    )
    assert regex_policy.is_allowed_origin("https://app.caseops.ai") is True
    assert regex_policy.is_allowed_origin("https://app.evil.example") is False

    # Backward-compatible duck typing: callers passing a Starlette CORSMiddleware still work.
    app_legacy = FastAPI()
    legacy_cors = CORSMiddleware(
        app_legacy,
        allow_origins=["http://localhost:3000"],
        allow_credentials=True,
        expose_headers=["X-Request-ID"],
    )
    register_problem_handlers(app_legacy, cors_policy=legacy_cors)

    @app_legacy.get("/boom")
    def _boom_legacy():
        raise RuntimeError("boom")

    with TestClient(app_legacy, raise_server_exceptions=False) as client:
        resp = client.get("/boom", headers={"Origin": "http://localhost:3000"})
        assert resp.status_code == 500
        assert resp.headers["access-control-allow-origin"] == "http://localhost:3000"
        assert "Origin" in resp.headers["vary"]


def test_is_private_response_path_exported_and_deduplicated() -> None:
    assert "is_private_response_path" in request_context.__all__
    for path in (
        "/api/platform-console",
        "/api/platform-console/tenants",
        "/api/recipient-inbox",
        "/api/recipient-inbox/items",
        "/api/matter-work-queue",
        "/api/matter-work-queue/summary",
        "/api/matter-readthrough",
        "/api/matter-readthrough/123",
    ):
        assert is_private_response_path(path) is True
    for path in (
        "/api/health",
        "/api/platform-console-other",
        "/api/matters",
    ):
        assert is_private_response_path(path) is False

    problem_source = Path(problem_details.__file__).read_text(encoding="utf-8")
    assert "/api/platform-console" not in problem_source
    assert "is_private_response_path" in problem_source

    application = FastAPI()
    register_problem_handlers(application)

    @application.get("/api/platform-console/crash")
    def _private_crash():
        raise RuntimeError("boom")

    with TestClient(application, raise_server_exceptions=False) as client:
        response = client.get("/api/platform-console/crash")
        assert response.status_code == 500
        assert response.headers["cache-control"] == "private, no-store"
        assert response.headers["referrer-policy"] == "no-referrer"


@pytest.mark.asyncio
@pytest.mark.parametrize("wait_error", [None, OSError("reset"), TimeoutError()])
async def test_ping_scanner_awaits_bounded_wait_closed_and_suppresses_errors(
    monkeypatch: pytest.MonkeyPatch, wait_error: BaseException | None
) -> None:
    events: list[str] = []

    class FakeReader:
        async def readuntil(self, separator: bytes) -> bytes:
            assert separator == b"\0"
            return b"PONG\0"

    class FakeWriter:
        def write(self, data: bytes) -> None:
            assert data == b"zPING\0"

        async def drain(self) -> None:
            events.append("drain")

        def close(self) -> None:
            events.append("close")

        async def wait_closed(self) -> None:
            events.append("wait_closed")
            if wait_error is not None:
                raise wait_error

    async def fake_open_connection(host: str, port: int, *, limit: int):
        return FakeReader(), FakeWriter()

    monkeypatch.setattr(asyncio, "open_connection", fake_open_connection)
    monkeypatch.setattr(startup, "SCANNER_ATTEMPT_SECONDS", 0.2)

    await startup._ping_scanner("127.0.0.1", 3310)
    assert events == ["drain", "close", "wait_closed"]


@pytest.mark.asyncio
async def test_document_dispatch_uses_anyio_from_thread_inside_worker_thread(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    main_loop = asyncio.get_running_loop()
    observed_loops: list[asyncio.AbstractEventLoop] = []
    from_thread_called = False
    original_from_thread_run = anyio.from_thread.run

    def spy_from_thread_run(func, *args, **kwargs):
        nonlocal from_thread_called
        from_thread_called = True
        return original_from_thread_run(func, *args, **kwargs)

    async def fake_wake(*, project: str, region: str, job: str) -> bool:
        observed_loops.append(asyncio.get_running_loop())
        assert (project, region, job) == (
            "perfect-period-305406",
            "asia-south1",
            "caseops-document-processing",
        )
        return True

    fake_settings = SimpleNamespace(
        env="cloud",
        document_processing_dispatch_mode="cloud_run_job",
        gcp_project_id="perfect-period-305406",
        document_processing_run_region="asia-south1",
        document_processing_run_job="caseops-document-processing",
    )
    monkeypatch.setattr(document_dispatch, "get_settings", lambda: fake_settings)
    monkeypatch.setattr(document_dispatch, "_wake_cloud_run_queue", fake_wake)
    monkeypatch.setattr(document_dispatch.anyio.from_thread, "run", spy_from_thread_run)
    monkeypatch.setattr(
        document_dispatch.asyncio,
        "run",
        lambda *_args, **_kwargs: pytest.fail("asyncio.run must not be used inside AnyIO thread"),
    )

    def run_in_worker() -> None:
        with Session(create_engine("sqlite://")) as session:
            document_dispatch.dispatch_document_processing_job(
                session=session,
                background_tasks=BackgroundTasks(),
                job_id="job-anyio",
            )

    await anyio.to_thread.run_sync(run_in_worker)
    assert from_thread_called is True
    assert observed_loops == [main_loop]


def test_document_dispatch_falls_back_to_asyncio_run_outside_anyio(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    calls: list[dict[str, str]] = []

    async def fake_wake(*, project: str, region: str, job: str) -> bool:
        calls.append({"project": project, "region": region, "job": job})
        return True

    fake_settings = SimpleNamespace(
        env="cloud",
        document_processing_dispatch_mode="cloud_run_job",
        gcp_project_id="perfect-period-305406",
        document_processing_run_region="asia-south1",
        document_processing_run_job="caseops-document-processing",
    )
    monkeypatch.setattr(document_dispatch, "get_settings", lambda: fake_settings)
    monkeypatch.setattr(document_dispatch, "_wake_cloud_run_queue", fake_wake)

    with Session(create_engine("sqlite://")) as session:
        document_dispatch.dispatch_document_processing_job(
            session=session,
            background_tasks=BackgroundTasks(),
            job_id="job-sync-fallback",
        )

    assert calls == [
        {
            "project": "perfect-period-305406",
            "region": "asia-south1",
            "job": "caseops-document-processing",
        }
    ]
