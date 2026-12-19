from __future__ import annotations

import logging
import logging.config
import os
import shutil
from collections.abc import Generator
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from caseops_api.core.settings import get_settings
from caseops_api.db.session import clear_engine_cache
from caseops_api.main import create_application
from tests.migration_template_cache import (
    copy_app_template_to_target,
    get_or_build_app_template_db,
    is_migration_cache_disabled,
    resolve_app_template_cache_dir,
)
from tests.raiseload_guard import forbid_lazy_loads

pytest_plugins = [
    "tests.fixtures_postgres_client",
    "tests.retained_results",
    # Keeps full garbage collections out of test bodies; see the module.
    "tests.collector_schedule",
]


@pytest.fixture(autouse=True)
def _isolate_ai_money_policy(monkeypatch: pytest.MonkeyPatch) -> None:
    # Offline adapter fixtures must not acquire a real account allowance when
    # the calendar advances. Financial tests explicitly enable their own ledger.
    monkeypatch.setenv("CASEOPS_AI_MONEY_BUDGET_ENABLED", "false")


@pytest.fixture(autouse=True)
def _pin_nice_edition_date(monkeypatch: pytest.MonkeyPatch) -> None:
    # The Nice catalogue served and stamped follows the server date
    # (NCL 13-2027 from 2027-01-01). Pin the date so suites asserting the
    # 2026 edition do not change verdict on New Year; edition-switch tests
    # override it explicitly.
    from datetime import date

    from caseops_api.services import ip_nice_classes

    monkeypatch.setattr(ip_nice_classes, "_server_date", lambda: date(2026, 10, 31))


# Autouse fixture — defense against suite-order leakage.
#
# Monkeypatch restores environment variables at test teardown, but it does
# NOT touch in-process caches. Any test that calls
# ``get_settings.cache_clear()`` after a ``monkeypatch.setenv`` leaves the
# cached Settings object holding the monkeypatched values. The NEXT test
# that reads settings without going through the ``client`` fixture sees
# the stale object and — if it happened to be pointed at the shared prod
# DSN — produces the 5 spurious failures Codex flagged in the
# 2026-04-20 gap audit (full suite 382 / 5, isolated 15 / 0).
#
# Clearing the caches at teardown is cheap (microseconds) and breaks the
# leak at source. Individual tests can still opt into setting up a fresh
# environment inside their body; the autouse wipe just makes sure nobody
# hands a polluted cache to the next test.
@pytest.fixture(autouse=True)
def _reset_settings_and_engine_caches_after_test() -> Generator[None]:
    from caseops_api.services.embeddings import clear_voyage_client_cache
    from caseops_api.services.gcp_metadata import clear_gcp_metadata_token_cache
    from caseops_api.services.llm import clear_openai_client_cache

    yield
    get_settings.cache_clear()
    clear_engine_cache()
    clear_gcp_metadata_token_cache()
    clear_openai_client_cache()
    clear_voyage_client_cache()


@pytest.fixture(scope="session", autouse=True)
def _prime_frozen_schema_coverage_disposition() -> None:
    """Prime coverage.py's trace cache for frozen v1 schema helper files.

    Closed Alembic migrations ``20261027_0006`` and ``20261027_0008`` verify
    and ``exec(compile(source, str(path), "exec"))`` these files under
    synthetic ``__name__`` values outside ``caseops_api.*``. Under
    ``pytest-cov --cov=caseops_api`` (``source_pkgs=["caseops_api"]``), if a
    worker executes those migrations before any in-package function of those
    modules runs, coverage's CTracer permanently caches
    ``should_trace_cache[path] = None`` for the worker and drops real coverage
    from later unit tests. Calling one already-covered pure helper per module
    at session start records the authentic ``caseops_api.db.*`` disposition
    before any migration can run.
    """
    from sqlalchemy import MetaData

    from caseops_api.db import matter_readthrough_page_schema_v1, task_queue_page_schema_v1

    matter_readthrough_page_schema_v1.define_tables(MetaData())
    task_queue_page_schema_v1.sqlite_statements()


# AQ-005 (2026-04-25): Postgres-backed validation. Tests carrying
# @pytest.mark.postgres need a live Postgres + pgvector. The
# `postgres-validation` CI job (.github/workflows/ci.yml) sets
# CASEOPS_TEST_POSTGRES_URL and a service container provides PG 17 +
# pgvector. Local devs can run too: spin up a sidecar with
#   docker run -d -p 5433:5432 -e POSTGRES_PASSWORD=test \
#     pgvector/pgvector:pg17
# and `export CASEOPS_TEST_POSTGRES_URL=postgresql+psycopg://postgres:test@127.0.0.1:5433/postgres`.
def _postgres_url() -> str | None:
    url = os.environ.get("CASEOPS_TEST_POSTGRES_URL", "").strip()
    return url or None


def pytest_collection_modifyitems(config, items):  # type: ignore[no-untyped-def]
    """Auto-skip @pytest.mark.postgres tests when no PG URL is set."""
    if _postgres_url() is not None:
        return
    skip_pg = pytest.mark.skip(
        reason="CASEOPS_TEST_POSTGRES_URL not set; skipping Postgres-backed tests."
    )
    for item in items:
        if "postgres" in item.keywords:
            item.add_marker(skip_pg)


@pytest.fixture
def pg_engine():
    """SQLAlchemy engine pointed at the per-job Postgres service. Caller
    is expected to drop + recreate any state it needs; we do NOT auto-
    truncate so a single test can keep state across yields if it wants.
    Returns a fresh engine per test (cheap; the service container is
    persistent across the job).
    """
    url = _postgres_url()
    assert url is not None, "@pytest.mark.postgres tests must set CASEOPS_TEST_POSTGRES_URL"
    from sqlalchemy import create_engine
    engine = create_engine(url, future=True)
    yield engine
    engine.dispose()




# Build the migrated schema ONCE per session, then copy it per test.
#
# Every test that uses ``client`` got a fresh SQLite file, and
# ``create_application()`` replayed all 148 Alembic revisions into it. CI's
# --durations output shows the cost: 20-29 seconds of *setup* per test, with
# the test bodies themselves fast. That is what pushes shards past the
# 60-minute cap -- on 2026-08-16 shards 1, 4 and 7 ran ~90 minutes and were
# killed, cancelling the whole run.
#
# The schema is byte-identical for every test, so it is built once and copied.
# Isolation is unchanged: each test still gets its own file, created fresh from
# the template and deleted at teardown. Copying a few hundred KB is milliseconds
# against ~25 seconds of migration replay.
def _build_migrated_template_db(target: Path) -> None:
    from caseops_api.db.migrations import run_migrations

    staged = target.with_name(f"{target.name}.{os.getpid()}.tmp")
    # monkeypatch is function-scoped, so the environment is saved and restored
    # by hand here rather than leaking session-wide.
    guarded = (
        "CASEOPS_ENV",
        "CASEOPS_DATABASE_URL",
        "CASEOPS_AUTH_SECRET",
        "CASEOPS_AUTO_MIGRATE",
    )
    previous = {key: os.environ.get(key) for key in guarded}
    os.environ["CASEOPS_ENV"] = "local"
    os.environ["CASEOPS_DATABASE_URL"] = f"sqlite+pysqlite:///{staged.as_posix()}"
    os.environ["CASEOPS_AUTH_SECRET"] = "test-secret-should-be-at-least-32-bytes"
    os.environ["CASEOPS_AUTO_MIGRATE"] = "true"
    get_settings.cache_clear()
    clear_engine_cache()
    try:
        run_migrations()
    finally:
        clear_engine_cache()
        for key, value in previous.items():
            if value is None:
                os.environ.pop(key, None)
            else:
                os.environ[key] = value
        get_settings.cache_clear()

    if not staged.exists():  # pragma: no cover - defensive
        raise RuntimeError("migrated template database was not created")
    os.replace(staged, target)


@pytest.fixture
def strict_raiseload() -> Generator[None]:
    """Fail immediately if any ORM query triggers an accidental lazy load."""
    with forbid_lazy_loads():
        yield


@pytest.fixture(scope="session")
def _migrated_template_db(tmp_path_factory: pytest.TempPathFactory) -> Path:
    worker_id = os.environ.get("PYTEST_XDIST_WORKER")
    local_template = tmp_path_factory.mktemp("caseops-schema") / "template.db"
    if not is_migration_cache_disabled():
        # Ordinary application-fixture SQLite cache keyed by
        # ``(alembic_fingerprint, "head")`` with xdist FileLock and WAL
        # truncation. Dedicated migration rehearsals are never intercepted.
        cache_root = resolve_app_template_cache_dir(tmp_path_factory)
        shared_template = get_or_build_app_template_db(cache_root)
        copy_app_template_to_target(shared_template, local_template)
        return local_template

    if not worker_id or worker_id == "master":
        _build_migrated_template_db(local_template)
        return local_template

    # Under pytest-xdist, build the migrated SQLite template once across workers
    # using a file lock in the shared basetemp parent, then copy into each
    # worker's private directory so workers stay fully isolated on disk.
    from filelock import FileLock

    shared_dir = tmp_path_factory.getbasetemp().parent / "caseops-schema-shared"
    shared_dir.mkdir(parents=True, exist_ok=True)
    shared_template = shared_dir / "template.db"
    with FileLock(str(shared_dir / "template.db.lock")):
        if not shared_template.exists():
            _build_migrated_template_db(shared_template)
    shutil.copyfile(shared_template, local_template)
    return local_template


@pytest.fixture
def live_logs(caplog: pytest.LogCaptureFixture, monkeypatch: pytest.MonkeyPatch):
    """``caplog`` that observes every logger, for log-absence (PII/secret) checks.

    ``alembic/env.py`` calls ``logging.config.fileConfig``, whose default
    ``disable_existing_loggers=True`` silences every logger that already exists,
    such as ``caseops_api.*`` module loggers imported at collection, for the rest
    of the session. ``secret not in caplog.text`` is then vacuous. This fixture
    re-enables them for one test only, keeps a migration that runs during the
    test's own setup from disabling them again, and restores both afterwards.
    """
    original = logging.config.fileConfig

    def keep_existing_loggers(fname, defaults=None, disable_existing_loggers=True, encoding=None):
        return original(fname, defaults, disable_existing_loggers=False, encoding=encoding)

    monkeypatch.setattr(logging.config, "fileConfig", keep_existing_loggers)
    for logger in list(logging.Logger.manager.loggerDict.values()):
        if isinstance(logger, logging.Logger) and logger.disabled:
            monkeypatch.setattr(logger, "disabled", False)
    caplog.set_level(logging.INFO)
    return caplog


@pytest.fixture
def client(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    _migrated_template_db: Path,
) -> Generator[TestClient]:
    database_path = tmp_path / "caseops-test.db"
    # Start from the session template instead of replaying every revision.
    shutil.copyfile(_migrated_template_db, database_path)
    storage_path = tmp_path / "documents"
    # EG-003 (2026-04-23) — pin the test process to "local" env.
    # ``services.virus_scan._required_default_for_env`` reads
    # ``CASEOPS_ENV`` straight from ``os.environ`` (not the cached
    # Settings), so without this the strict ``is_non_local_env``
    # allow-list treats a bare test environment as non-local,
    # defaults ``CLAMAV_REQUIRED=True``, and 503s every attachment
    # upload because no scanner is configured.
    monkeypatch.setenv("CASEOPS_ENV", "local")
    monkeypatch.setenv("CASEOPS_DATABASE_URL", f"sqlite+pysqlite:///{database_path.as_posix()}")
    # The copied file is already at head; re-running the migration machinery
    # would reload all 148 revision modules to discover it has nothing to do.
    monkeypatch.setenv("CASEOPS_AUTO_MIGRATE", "false")
    monkeypatch.setenv("CASEOPS_AUTH_SECRET", "test-secret-should-be-at-least-32-bytes")
    monkeypatch.setenv(
        "CASEOPS_MACHINE_READINESS_EVIDENCE_SECRET",
        "test-machine-readiness-evidence-secret-32-bytes",
    )
    monkeypatch.setenv("CASEOPS_PUBLIC_APP_URL", "http://testserver")
    monkeypatch.setenv("CASEOPS_CORS_ORIGINS", '["http://localhost:3000","http://testserver"]')
    monkeypatch.setenv("CASEOPS_DOCUMENT_STORAGE_PATH", storage_path.as_posix())
    monkeypatch.setenv("CASEOPS_PINE_LABS_API_BASE_URL", "https://uat-pinelabs.example")
    monkeypatch.setenv("CASEOPS_PINE_LABS_PAYMENT_LINK_PATH", "/payments")
    monkeypatch.setenv("CASEOPS_PINE_LABS_PAYMENT_STATUS_PATH", "/payments/{provider_order_id}")
    monkeypatch.setenv("CASEOPS_PINE_LABS_MERCHANT_ID", "merchant-uat")
    monkeypatch.setenv("CASEOPS_PINE_LABS_API_KEY", "pine-api-key")
    monkeypatch.setenv("CASEOPS_PINE_LABS_API_SECRET", "pine-api-secret")
    monkeypatch.setenv("CASEOPS_PINE_LABS_WEBHOOK_SECRET", "pine-webhook-secret")
    monkeypatch.setenv("CASEOPS_AUTH_RATE_LIMIT_ENABLED", "false")
    monkeypatch.setenv("CASEOPS_LLM_PROVIDER", "mock")
    monkeypatch.setenv("CASEOPS_LLM_MODEL", "caseops-mock-1")
    monkeypatch.delenv("CASEOPS_LLM_API_KEY", raising=False)
    # Force the deterministic mock embedding provider. Without this the
    # suite inherits .env (typically fastembed), which makes tests depend
    # on model weights being cached on disk and leaks latency into unit
    # runs. The mock provider is normalised and dimension-faithful.
    monkeypatch.setenv("CASEOPS_EMBEDDING_PROVIDER", "mock")
    monkeypatch.setenv("CASEOPS_EMBEDDING_MODEL", "caseops-mock-embed")
    # Empty string (not delenv) so pydantic-settings does not fall back
    # to a real Voyage key sitting in apps/api/.env.
    monkeypatch.setenv("CASEOPS_EMBEDDING_API_KEY", "")
    get_settings.cache_clear()
    clear_engine_cache()

    from caseops_api.core.rate_limit import limiter

    limiter.reset()

    app = create_application()
    with TestClient(app) as test_client:
        # 2026-04-24 (CI breakage from EG-001 cookie-first auth +
        # TestClient cookie persistence). The starlette TestClient
        # persists every Set-Cookie across requests, and
        # ``get_current_context`` prefers the cookie when both a
        # cookie and a Bearer header arrive. Tenant-isolation tests
        # bootstrap two tenants (each setting a session cookie),
        # then issue Bearer-authed cross-tenant calls — expecting
        # the bearer to take effect, but the persisted cookie wins
        # and silently routes the request to whichever tenant
        # bootstrapped LAST. Result: tenant A appears to see tenant
        # B's matters in test_tenant_isolation, and 9 other tests
        # fail similarly.
        #
        # Fix at the conftest layer: any request that carries an
        # explicit ``Authorization: Bearer`` header strips the
        # cookie jar so the bearer alone decides identity. This
        # mirrors REAL CLIENT BEHAVIOR — a CLI / SDK that sends
        # bearer auth never carries the web session cookie. Routes
        # that need the cookie pathway (every test that intentionally
        # doesn't send Authorization) are unaffected.
        original_request = test_client.request

        def request_with_auth_aware_cookies(method, url, **kwargs):
            def _dispatch():
                if (
                    os.environ.get("CASEOPS_STRICT_RAISELOAD_ROUTES") == "1"
                    and isinstance(method, str)
                    and method.upper() == "GET"
                ):
                    with forbid_lazy_loads():
                        return original_request(method, url, **kwargs)
                return original_request(method, url, **kwargs)

            headers = kwargs.get("headers") or {}
            auth_header = (
                headers.get("Authorization")
                or headers.get("authorization")
                or ""
            )
            if isinstance(auth_header, str) and auth_header.startswith(
                "Bearer "
            ):
                # Pop the cookie jar for this single request only.
                saved = list(test_client.cookies.jar)
                test_client.cookies.clear()
                try:
                    return _dispatch()
                finally:
                    for cookie in saved:
                        test_client.cookies.jar.set_cookie(cookie)
            return _dispatch()

        test_client.request = request_with_auth_aware_cookies  # type: ignore[method-assign]
        yield test_client

    get_settings.cache_clear()
    clear_engine_cache()
    limiter.reset()
    if database_path.exists():
        os.remove(database_path)
