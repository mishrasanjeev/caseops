"""Keyed per-revision migration template cache for SQLite and PostgreSQL tests.

Eliminates redundant full-history Alembic replays (268+ revisions per test)
while preserving strict isolation, schema equivalence, and every test-safety
invariant:

SQLite per-revision cache
-------------------------
* Keyed by ``(alembic_fingerprint, target_revision)`` inside a session-scoped
  cache directory (shared across ``pytest-xdist`` workers via ``FileLock``).
* Intercepts ``alembic.command.upgrade`` ONLY when ALL safety preconditions
  hold:
  - ``CASEOPS_DISABLE_MIGRATION_CACHE != "1"``
  - ``CASEOPS_TEST_OBSERVING_MIGRATION_SQL != "1"``
  - ``sql is False`` and ``tag is None``
  - No caller-injected connection in ``config.attributes``
  - No external class-level SQLAlchemy ``Engine`` / ``Pool`` listeners
  - ``sqlalchemy.engine_from_config`` is not monkeypatched
  - ``script_location`` resolves to canonical ``apps/api/alembic``
  - ``config.get_main_option("sqlalchemy.url")``, ``CASEOPS_DATABASE_URL``
    (when set), and ``get_settings().database_url`` all resolve to the exact
    same file-backed SQLite path (never ``:memory:``, never PostgreSQL, never
    mismatched URLs)
  - Target revision resolves to a canonical revision in the DAG (never
    unknown, relative, or ``base``)
  - Target SQLite DB is brand-new / has 0 user tables (no ``alembic_version``)
* Incremental DAG ancestor stepping: finds the highest cached strict ancestor
  in Alembic's revision DAG (safely handling merge revisions), stages a copy,
  replays ONLY the delta ``ancestor -> target``, checkpoints WAL cleanly with
  ``PRAGMA wal_checkpoint(TRUNCATE)``, verifies ``alembic_version``, publishes
  atomically via ``os.replace``, and copies into the caller's target DB.

PostgreSQL per-revision template cache
--------------------------------------
* Historical template cache for ``fixtures_historical_migrations.historical_database``:
  uses immutable ``caseops_historical_tpl_<hex32>`` templates with full DAG
  ancestor stepping (``CREATE DATABASE <new_tpl> TEMPLATE <ancestor_tpl>``) and
  clones each test's isolated ``caseops_historical_<hex32>`` database from it.
* HTTP milestone template cache for ``test_platform_console_migration.fresh_engine``:
  creates frozen ``caseops_http_template_<hex32>`` templates strictly via
  ``fixtures_postgres_client.temporary_http_database`` so the ownership journal
  and ``caseops_http_(?:template_)?[0-9a-f]{32}`` contract stay 100% intact.
* All PostgreSQL template databases are dropped via
  ``DROP DATABASE ... WITH (FORCE)`` at session teardown and ``atexit``.
"""

from __future__ import annotations

import atexit
import hashlib
import os
import re
import shutil
import sqlite3
import threading
from collections.abc import Iterable
from contextlib import ExitStack, closing, contextmanager
from dataclasses import dataclass
from pathlib import Path
from uuid import uuid4

import pytest
import sqlalchemy
from alembic.config import Config
from alembic.script import ScriptDirectory
from filelock import FileLock
from sqlalchemy import create_engine, text
from sqlalchemy.engine import URL, Engine, make_url
from sqlalchemy.pool import NullPool, Pool

from alembic import command
from caseops_api.core.settings import get_settings

# Ensure CaseOps' permanent class-level Engine listeners are registered BEFORE
# snapshotting the baseline listener set below.
from caseops_api.db import session as _caseops_session_module  # noqa: F401
from caseops_api.db.session import clear_engine_cache

API_ROOT = Path(__file__).resolve().parents[1]
CANONICAL_ALEMBIC_DIR = (API_ROOT / "alembic").resolve()
CANONICAL_ALEMBIC_INI = (API_ROOT / "alembic.ini").resolve()

# Earliest revision used across all dual-dialect ``fresh_engine("postgres", ...)``
# migration tests (213 of 268+ revisions sit at or before this milestone).
DEFAULT_PG_FRESH_ENGINE_MILESTONE = "20261019_0001"

_FROZEN_SCHEMA_HELPER_PATHS: tuple[Path, ...] = (
    API_ROOT / "src" / "caseops_api" / "db" / "task_queue_page_schema_v1.py",
    API_ROOT / "src" / "caseops_api" / "db" / "matter_readthrough_page_schema_v1.py",
    API_ROOT / "src" / "caseops_api" / "db" / "deferred_finalize_v2.py",
    API_ROOT / "src" / "caseops_api" / "db" / "deferred_trigger_narrowing_v2.py",
    API_ROOT / "src" / "caseops_api" / "db" / "index_coverage.py",
    API_ROOT / "src" / "caseops_api" / "db" / "version_identity.py",
    API_ROOT / "src" / "caseops_api" / "db" / "connection_safety.py",
)

_ORIGINAL_COMMAND_UPGRADE = command.upgrade
_ORIGINAL_ENGINE_FROM_CONFIG = sqlalchemy.engine_from_config

_WATCHED_CLASS_EVENTS: tuple[tuple[type, str], ...] = (
    (Engine, "before_cursor_execute"),
    (Engine, "after_cursor_execute"),
    (Engine, "before_execute"),
    (Pool, "connect"),
)


def _clslevel_listeners(cls: type, event_name: str) -> tuple[object, ...]:
    dispatch = getattr(cls.dispatch, event_name)
    clslevel = getattr(dispatch, "_clslevel", {})
    return tuple(clslevel.get(cls, ()))


_BASELINE_CLASS_LISTENERS: dict[tuple[type, str], frozenset[object]] = {
    key: frozenset(_clslevel_listeners(*key)) for key in _WATCHED_CLASS_EVENTS
}


@dataclass(frozen=True)
class _RevisionGraph:
    fingerprint: str
    heads: tuple[str, ...]
    head: str | None
    ancestors: dict[str, frozenset[str]]

    @property
    def known(self) -> frozenset[str]:
        return frozenset(self.ancestors)


_GRAPH_LOCK = threading.Lock()
_CACHED_GRAPH: _RevisionGraph | None = None

_SQLITE_CACHE_DIR: Path | None = None
_SQLITE_BUILD_LOCK = threading.Lock()
_INTERCEPTOR_ACTIVE = False

# Observability counters for contract tests and diagnostics.
CACHE_STATS: dict[str, int] = {
    "sqlite_hits": 0,
    "sqlite_misses": 0,
    "sqlite_ancestor_steps": 0,
    "sqlite_bypasses": 0,
    "pg_historical_hits": 0,
    "pg_historical_misses": 0,
    "pg_historical_ancestor_steps": 0,
    "pg_http_hits": 0,
    "pg_http_misses": 0,
}

_PG_LOCK = threading.Lock()
_PG_HISTORICAL_TEMPLATES: dict[tuple[str, str, str], str] = {}
_PG_HISTORICAL_CLEANUP: list[tuple[URL, str]] = []
_PG_HTTP_TEMPLATES: dict[tuple[str, str, str], URL] = {}
_PG_HTTP_EXIT_STACK = ExitStack()


def is_migration_cache_disabled() -> bool:
    return os.environ.get("CASEOPS_DISABLE_MIGRATION_CACHE") == "1"


def compute_alembic_fingerprint() -> str:
    """Fast SHA-256 fingerprint over migration scripts and frozen schema helpers."""
    hasher = hashlib.sha256()
    candidates: list[Path] = []
    if CANONICAL_ALEMBIC_INI.exists():
        candidates.append(CANONICAL_ALEMBIC_INI)
    env_py = CANONICAL_ALEMBIC_DIR / "env.py"
    if env_py.exists():
        candidates.append(env_py)
    versions_dir = CANONICAL_ALEMBIC_DIR / "versions"
    if versions_dir.exists():
        candidates.extend(sorted(versions_dir.glob("*.py")))
    for helper in _FROZEN_SCHEMA_HELPER_PATHS:
        if helper.exists():
            candidates.append(helper)

    for path in sorted({p.resolve() for p in candidates}):
        st = path.stat()
        try:
            rel = path.relative_to(API_ROOT).as_posix()
        except ValueError:
            rel = path.as_posix()
        hasher.update(f"{rel}|{st.st_mtime_ns}|{st.st_size}\n".encode())
    return hasher.hexdigest()


def _canonical_alembic_config(database_url: str | None = None) -> Config:
    # Avoid setting ``config_file_name`` so building a cached template never
    # invokes ``logging.config.fileConfig(..., disable_existing_loggers=True)``.
    config = Config()
    config.set_main_option("script_location", str(CANONICAL_ALEMBIC_DIR))
    if database_url is not None:
        config.set_main_option("sqlalchemy.url", database_url)
    return config


def _get_revision_graph() -> _RevisionGraph:
    global _CACHED_GRAPH
    fingerprint = compute_alembic_fingerprint()
    with _GRAPH_LOCK:
        if _CACHED_GRAPH is not None and _CACHED_GRAPH.fingerprint == fingerprint:
            return _CACHED_GRAPH
        scripts = ScriptDirectory.from_config(_canonical_alembic_config())
        heads = tuple(scripts.get_heads())
        head = heads[0] if len(heads) == 1 else None
        ancestors: dict[str, frozenset[str]] = {}
        for rev in scripts.walk_revisions():
            rev_id = rev.revision
            ancestors[rev_id] = frozenset(
                ancestor.revision
                for ancestor in scripts.iterate_revisions(rev_id, "base")
                if ancestor.revision != rev_id
            )
        _CACHED_GRAPH = _RevisionGraph(
            fingerprint=fingerprint,
            heads=heads,
            head=head,
            ancestors=ancestors,
        )
        return _CACHED_GRAPH


def resolve_canonical_revision(revision: str) -> str | None:
    if not isinstance(revision, str) or not revision:
        return None
    graph = _get_revision_graph()
    if revision in {"head", "heads"}:
        return graph.head
    if revision in graph.ancestors:
        return revision
    return None


def find_best_ancestor(target_rev: str, available_revs: Iterable[str]) -> str | None:
    graph = _get_revision_graph()
    target_ancestors = graph.ancestors.get(target_rev)
    if not target_ancestors:
        return None
    candidates = [rev for rev in available_revs if rev in target_ancestors]
    if not candidates:
        return None
    return max(candidates, key=lambda rev: len(graph.ancestors[rev]))


def _has_external_engine_or_pool_listeners() -> bool:
    for key in _WATCHED_CLASS_EVENTS:
        baseline = _BASELINE_CLASS_LISTENERS[key]
        current = _clslevel_listeners(*key)
        if any(listener not in baseline for listener in current):
            return True
    return False


def _resolve_script_location(config: Config) -> Path | None:
    raw = config.get_main_option("script_location")
    if not raw:
        return None
    path = Path(raw)
    if path.is_absolute():
        return path.resolve()
    if config.config_file_name:
        candidate = (Path(config.config_file_name).resolve().parent / path).resolve()
        if candidate.exists():
            return candidate
    return (Path.cwd() / path).resolve()


def _resolve_sqlite_file_path(url_str: str | None) -> Path | None:
    if not url_str:
        return None
    try:
        parsed = make_url(url_str)
    except Exception:
        return None
    if parsed.get_backend_name() != "sqlite":
        return None
    db = parsed.database
    if not db or db == ":memory:" or db.startswith("file:"):
        return None
    if parsed.query.get("mode") == "memory" or parsed.query.get("uri") == "true":
        return None
    return Path(db).resolve()


def _sqlite_sidecar_paths(db_path: Path) -> tuple[Path, ...]:
    return tuple(Path(f"{db_path}{suffix}") for suffix in ("-wal", "-shm", "-journal"))


def _remove_file_if_exists(path: Path) -> None:
    try:
        path.unlink()
    except FileNotFoundError:
        pass


def _sqlite_db_is_empty(path: Path) -> bool:
    if not path.exists():
        return True
    wal_path = Path(f"{path}-wal")
    if path.stat().st_size == 0 and (not wal_path.exists() or wal_path.stat().st_size == 0):
        return True
    try:
        with closing(sqlite3.connect(str(path), timeout=5.0)) as conn:
            count = conn.execute(
                "SELECT count(*) FROM sqlite_master "
                "WHERE type IN ('table', 'view', 'index', 'trigger') "
                "AND name NOT LIKE 'sqlite_%'"
            ).fetchone()[0]
            return int(count) == 0
    except sqlite3.Error:
        return False


def _copy_sqlite_template_to_target(cached_path: Path, target_path: Path) -> None:
    target_path.parent.mkdir(parents=True, exist_ok=True)
    sidecars = _sqlite_sidecar_paths(target_path)
    has_sidecars = any(sidecar.exists() for sidecar in sidecars)
    is_fresh_file = not target_path.exists() or (
        target_path.stat().st_size == 0 and not has_sidecars
    )
    if is_fresh_file:
        shutil.copyfile(cached_path, target_path)
        for sidecar in sidecars:
            _remove_file_if_exists(sidecar)
        return

    # If the target DB file already exists with WAL/SHM sidecars or an active
    # SQLite connection (for example ``run_migrations()`` inspecting an empty
    # engine before calling ``command.upgrade``), use SQLite's online backup API
    # so open connections remain coherent across both Windows and POSIX.
    with (
        closing(sqlite3.connect(f"file:{cached_path.as_posix()}?mode=ro", uri=True)) as src,
        closing(sqlite3.connect(str(target_path), timeout=30.0)) as dst,
    ):
        src.backup(dst)


@contextmanager
def _temporary_migration_env(database_url: str):
    guarded = (
        "CASEOPS_ENV",
        "CASEOPS_DATABASE_URL",
        "CASEOPS_AUTH_SECRET",
        "CASEOPS_AUTO_MIGRATE",
    )
    previous = {key: os.environ.get(key) for key in guarded}
    os.environ["CASEOPS_ENV"] = "local"
    os.environ["CASEOPS_DATABASE_URL"] = database_url
    os.environ["CASEOPS_AUTH_SECRET"] = "test-secret-should-be-at-least-32-bytes"
    os.environ["CASEOPS_AUTO_MIGRATE"] = "true"
    get_settings.cache_clear()
    clear_engine_cache()
    try:
        yield
    finally:
        clear_engine_cache()
        for key, value in previous.items():
            if value is None:
                os.environ.pop(key, None)
            else:
                os.environ[key] = value
        get_settings.cache_clear()


def init_sqlite_cache_dir(tmp_path_factory: pytest.TempPathFactory) -> Path:
    """Create or locate the session-scoped per-revision SQLite cache directory."""
    global _SQLITE_CACHE_DIR
    fingerprint_prefix = compute_alembic_fingerprint()[:16]
    worker_id = os.environ.get("PYTEST_XDIST_WORKER")
    if not worker_id or worker_id == "master":
        base = tmp_path_factory.mktemp("caseops-rev-cache")
    else:
        base = tmp_path_factory.getbasetemp().parent / "caseops-rev-cache-shared"
    cache_dir = base / fingerprint_prefix
    cache_dir.mkdir(parents=True, exist_ok=True)
    _SQLITE_CACHE_DIR = cache_dir
    return cache_dir


def get_sqlite_cache_dir() -> Path | None:
    return _SQLITE_CACHE_DIR


def get_or_build_sqlite_template(
    revision: str,
    *,
    cache_dir: Path | None = None,
) -> Path:
    """Return a self-contained cached SQLite DB at ``revision`` (building incrementally on miss)."""
    target_rev = resolve_canonical_revision(revision)
    if target_rev is None:
        raise ValueError(f"Unsupported or unknown canonical Alembic revision: {revision!r}")

    active_dir = cache_dir or _SQLITE_CACHE_DIR
    if active_dir is None:
        raise RuntimeError("SQLite migration template cache directory is not initialized")

    active_dir.mkdir(parents=True, exist_ok=True)
    final_path = active_dir / f"{target_rev}.db"
    if final_path.exists():
        CACHE_STATS["sqlite_hits"] += 1
        return final_path

    lock = FileLock(str(active_dir / f"{target_rev}.lock"))
    with _SQLITE_BUILD_LOCK, lock:
        if final_path.exists():
            CACHE_STATS["sqlite_hits"] += 1
            return final_path

        CACHE_STATS["sqlite_misses"] += 1
        graph = _get_revision_graph()
        available = [
            path.stem for path in active_dir.glob("*.db") if path.stem in graph.ancestors
        ]
        anc_rev = find_best_ancestor(target_rev, available)

        staged = active_dir / f"{target_rev}.{os.getpid()}.{uuid4().hex[:8]}.tmp"
        try:
            if anc_rev is not None:
                CACHE_STATS["sqlite_ancestor_steps"] += 1
                shutil.copyfile(active_dir / f"{anc_rev}.db", staged)

            staged_url = f"sqlite+pysqlite:///{staged.as_posix()}"
            staged_config = _canonical_alembic_config(staged_url)
            with _temporary_migration_env(staged_url):
                _ORIGINAL_COMMAND_UPGRADE(staged_config, target_rev)

            if not staged.exists():  # pragma: no cover - defensive
                raise RuntimeError(f"Staged SQLite migration template was not created: {staged}")

            with closing(sqlite3.connect(str(staged), timeout=30.0)) as conn:
                conn.execute("PRAGMA wal_checkpoint(TRUNCATE)")
                conn.execute("PRAGMA journal_mode=DELETE")
                rows = conn.execute("SELECT version_num FROM alembic_version").fetchall()
                if [row[0] for row in rows] != [target_rev]:
                    raise RuntimeError(
                        f"Cached SQLite template version mismatch for {target_rev}: {rows!r}"
                    )

            for sidecar in _sqlite_sidecar_paths(staged):
                _remove_file_if_exists(sidecar)
            os.replace(staged, final_path)
        except Exception:
            _remove_file_if_exists(staged)
            for sidecar in _sqlite_sidecar_paths(staged):
                _remove_file_if_exists(sidecar)
            raise

    return final_path


def _resolve_sqlite_cache_target(
    config: Config,
    revision: str,
    *,
    sql: bool,
    tag: str | None,
) -> tuple[Path, str] | None:
    if _SQLITE_CACHE_DIR is None:
        return None
    if is_migration_cache_disabled():
        return None
    if os.environ.get("CASEOPS_TEST_OBSERVING_MIGRATION_SQL") == "1":
        return None
    if sql is not False or tag is not None:
        return None
    if config.attributes.get("connection") is not None:
        return None
    if sqlalchemy.engine_from_config is not _ORIGINAL_ENGINE_FROM_CONFIG:
        return None
    if _has_external_engine_or_pool_listeners():
        return None

    script_dir = _resolve_script_location(config)
    if script_dir != CANONICAL_ALEMBIC_DIR:
        return None

    config_path = _resolve_sqlite_file_path(config.get_main_option("sqlalchemy.url"))
    if config_path is None:
        return None

    env_url = os.environ.get("CASEOPS_DATABASE_URL")
    if env_url is not None:
        env_path = _resolve_sqlite_file_path(env_url)
        if env_path is None or env_path != config_path:
            return None

    # ``alembic/env.py`` always overwrites ``sqlalchemy.url`` from ``get_settings()``.
    # Only intercept when Settings agrees on the exact same SQLite file path.
    settings_path = _resolve_sqlite_file_path(get_settings().database_url)
    if settings_path is None or settings_path != config_path:
        return None

    resolved_rev = resolve_canonical_revision(revision)
    if resolved_rev is None:
        return None

    if not _sqlite_db_is_empty(config_path):
        return None

    return config_path, resolved_rev


def _cached_command_upgrade(
    config: Config,
    revision: str,
    sql: bool = False,
    tag: str | None = None,
) -> None:
    target = _resolve_sqlite_cache_target(config, revision, sql=sql, tag=tag)
    if target is None:
        CACHE_STATS["sqlite_bypasses"] += 1
        _ORIGINAL_COMMAND_UPGRADE(config, revision, sql=sql, tag=tag)
        return

    target_db_path, resolved_rev = target
    cached_db = get_or_build_sqlite_template(resolved_rev)
    _copy_sqlite_template_to_target(cached_db, target_db_path)


def install_sqlite_upgrade_interceptor() -> None:
    global _INTERCEPTOR_ACTIVE
    if _INTERCEPTOR_ACTIVE:
        return
    command.upgrade = _cached_command_upgrade
    _INTERCEPTOR_ACTIVE = True


def uninstall_sqlite_upgrade_interceptor() -> None:
    global _INTERCEPTOR_ACTIVE
    if not _INTERCEPTOR_ACTIVE:
        return
    if command.upgrade is _cached_command_upgrade:
        command.upgrade = _ORIGINAL_COMMAND_UPGRADE
    _INTERCEPTOR_ACTIVE = False


# ---------------------------------------------------------------------------
# PostgreSQL per-revision template cache (historical + HTTP milestone)
# ---------------------------------------------------------------------------


def _pg_server_key(url: URL) -> str:
    return url.set(database="__server__").render_as_string(hide_password=False)


def _assert_pg_template_clean(engine: Engine, expected_revision: str) -> None:
    with engine.connect() as connection:
        version_num = connection.scalar(text("SELECT version_num FROM alembic_version"))
        if version_num != expected_revision:
            raise RuntimeError(
                f"PG template revision mismatch: expected {expected_revision}, got {version_num!r}"
            )
        has_companies = connection.scalar(text("SELECT to_regclass('public.companies')"))
        if has_companies is not None:
            company_count = connection.scalar(text("SELECT count(*) FROM companies"))
            if company_count != 0:
                raise RuntimeError(
                    f"PG template {engine.url.database} is not clean (companies={company_count})"
                )


def get_or_build_pg_historical_template(source_url: URL, revision: str) -> str:
    """Return a frozen ``caseops_historical_tpl_<hex32>`` database at ``revision``.

    Uses incremental DAG ancestor stepping from the highest already-built
    historical template on the same PostgreSQL cluster.
    """
    assert revision != "head"
    assert source_url.get_backend_name() == "postgresql"
    resolved_rev = resolve_canonical_revision(revision)
    if resolved_rev is None:
        raise ValueError(f"Unknown canonical Alembic revision for PG template: {revision!r}")

    fingerprint = compute_alembic_fingerprint()
    server_key = _pg_server_key(source_url)
    cache_key = (fingerprint, server_key, resolved_rev)

    with _PG_LOCK:
        existing = _PG_HISTORICAL_TEMPLATES.get(cache_key)
        if existing is not None:
            CACHE_STATS["pg_historical_hits"] += 1
            return existing

        CACHE_STATS["pg_historical_misses"] += 1
        available = {
            rev: db_name
            for (k_fp, k_server, rev), db_name in _PG_HISTORICAL_TEMPLATES.items()
            if k_fp == fingerprint and k_server == server_key
        }
        anc_rev = find_best_ancestor(resolved_rev, available.keys())
        base_template = available[anc_rev] if anc_rev is not None else "template0"
        if anc_rev is not None:
            CACHE_STATS["pg_historical_ancestor_steps"] += 1

        tpl_name = "caseops_historical_tpl_" + uuid4().hex
        assert re.fullmatch(r"caseops_historical_tpl_[0-9a-f]{32}", tpl_name)
        assert tpl_name != source_url.database

        admin = create_engine(source_url, isolation_level="AUTOCOMMIT", poolclass=NullPool)
        quote = admin.dialect.identifier_preparer.quote
        created = False
        tpl_engine: Engine | None = None
        try:
            with admin.connect() as connection:
                connection.exec_driver_sql(
                    f"CREATE DATABASE {quote(tpl_name)} TEMPLATE {quote(base_template)}"
                )
            created = True
            tpl_url = source_url.set(database=tpl_name)
            tpl_url_str = tpl_url.render_as_string(hide_password=False)
            tpl_engine = create_engine(tpl_url, poolclass=NullPool)
            config = _canonical_alembic_config(tpl_url_str)
            with _temporary_migration_env(tpl_url_str):
                _ORIGINAL_COMMAND_UPGRADE(config, resolved_rev)
            _assert_pg_template_clean(tpl_engine, resolved_rev)
            tpl_engine.dispose()
            tpl_engine = None
            with admin.connect() as connection:
                connection.exec_driver_sql(
                    f"ALTER DATABASE {quote(tpl_name)} ALLOW_CONNECTIONS false"
                )
            _PG_HISTORICAL_CLEANUP.append((source_url, tpl_name))
            _PG_HISTORICAL_TEMPLATES[cache_key] = tpl_name
            return tpl_name
        except Exception:
            if tpl_engine is not None:
                tpl_engine.dispose()
            if created:
                try:
                    with admin.connect() as connection:
                        connection.exec_driver_sql(f"DROP DATABASE {quote(tpl_name)} WITH (FORCE)")
                except Exception:
                    pass
            raise
        finally:
            if tpl_engine is not None:
                tpl_engine.dispose()
            admin.dispose()


def get_or_build_pg_http_template(source_url: URL, revision: str) -> URL:
    """Return a frozen ``caseops_http_template_<hex32>`` URL at ``revision``.

    Built strictly via ``fixtures_postgres_client.temporary_http_database`` so
    every ``CREATE DATABASE`` obeys the ownership journal and naming regex.
    """
    from tests.fixtures_postgres_client import temporary_http_database

    assert source_url.get_backend_name() == "postgresql"
    resolved_rev = resolve_canonical_revision(revision)
    if resolved_rev is None:
        raise ValueError(f"Unknown canonical Alembic revision for PG HTTP template: {revision!r}")

    fingerprint = compute_alembic_fingerprint()
    server_key = _pg_server_key(source_url)
    cache_key = (fingerprint, server_key, resolved_rev)

    with _PG_LOCK:
        existing = _PG_HTTP_TEMPLATES.get(cache_key)
        if existing is not None:
            CACHE_STATS["pg_http_hits"] += 1
            return existing

        CACHE_STATS["pg_http_misses"] += 1
        local_stack = ExitStack()
        try:
            template_engine = local_stack.enter_context(temporary_http_database(source_url))
            tpl_url = template_engine.url
            tpl_url_str = tpl_url.render_as_string(hide_password=False)
            config = _canonical_alembic_config(tpl_url_str)
            with _temporary_migration_env(tpl_url_str):
                _ORIGINAL_COMMAND_UPGRADE(config, resolved_rev)
            _assert_pg_template_clean(template_engine, resolved_rev)
            template_engine.dispose()

            admin = create_engine(source_url, isolation_level="AUTOCOMMIT", poolclass=NullPool)
            try:
                quoted = admin.dialect.identifier_preparer.quote(tpl_url.database or "")
                with admin.connect() as connection:
                    connection.exec_driver_sql(f"ALTER DATABASE {quoted} ALLOW_CONNECTIONS false")
            finally:
                admin.dispose()

            _PG_HTTP_EXIT_STACK.push(local_stack.pop_all())
            _PG_HTTP_TEMPLATES[cache_key] = tpl_url
            return tpl_url
        except Exception:
            local_stack.close()
            raise


def cleanup_pg_templates() -> None:
    """Drop all cached PostgreSQL template databases via ``DROP DATABASE ... WITH (FORCE)``."""
    with _PG_LOCK:
        try:
            _PG_HTTP_EXIT_STACK.close()
        finally:
            _PG_HTTP_TEMPLATES.clear()

        entries = list(reversed(_PG_HISTORICAL_CLEANUP))
        _PG_HISTORICAL_CLEANUP.clear()
        _PG_HISTORICAL_TEMPLATES.clear()

        for admin_url, tpl_name in entries:
            if not re.fullmatch(r"caseops_historical_tpl_[0-9a-f]{32}", tpl_name):
                continue
            admin = create_engine(admin_url, isolation_level="AUTOCOMMIT", poolclass=NullPool)
            try:
                quoted = admin.dialect.identifier_preparer.quote(tpl_name)
                with admin.connect() as connection:
                    connection.exec_driver_sql(
                        f"DROP DATABASE IF EXISTS {quoted} WITH (FORCE)"
                    )
            except Exception:
                pass
            finally:
                admin.dispose()


atexit.register(cleanup_pg_templates)
