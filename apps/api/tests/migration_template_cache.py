"""Keyed SQLite application-fixture template cache for ordinary test suites.

Scoped EXCLUSIVELY to ordinary application fixtures (such as ``conftest.py``'s
``_migrated_template_db`` backing ``client``).

Dedicated migration upgrade and downgrade rehearsals (``alembic.command.upgrade``,
``fixtures_historical_migrations.historical_database``, and
``test_platform_console_migration.fresh_engine``) are NEVER intercepted or
replaced with clones, preserving independent migration evidence per
``AGENTS.md``.

Design highlights
-----------------
* Cache key: ``(alembic_fingerprint, "head")`` (storing ``<head_rev>.db`` inside
  ``<cache_root>/<alembic_fingerprint[:16]>/``), so edits to migration scripts,
  ``alembic/env.py``, ``alembic.ini``, or frozen schema helpers automatically
  invalidate stale templates.
* Cross-worker safety under ``pytest-xdist`` via ``filelock.FileLock`` plus
  in-process ``threading.Lock`` and atomic ``os.replace`` publication.
* Self-contained SQLite files: builds into a staging temp file, runs
  ``PRAGMA wal_checkpoint(TRUNCATE)`` + ``PRAGMA journal_mode=DELETE``,
  verifies ``alembic_version`` and ``companies == 0``, strips any stale
  ``-wal``/``-shm``/``-journal`` sidecars, and atomically publishes.
* Opt-out via ``CASEOPS_DISABLE_MIGRATION_CACHE=1``.
"""

from __future__ import annotations

import hashlib
import os
import shutil
import sqlite3
import threading
from collections.abc import Sequence
from contextlib import closing, contextmanager
from pathlib import Path
from uuid import uuid4

import pytest
from alembic.config import Config
from alembic.script import ScriptDirectory
from filelock import FileLock

from alembic import command
from caseops_api.core.settings import get_settings
from caseops_api.db.session import clear_engine_cache

API_ROOT = Path(__file__).resolve().parents[1]
CANONICAL_ALEMBIC_DIR = (API_ROOT / "alembic").resolve()
CANONICAL_ALEMBIC_INI = (API_ROOT / "alembic.ini").resolve()

_FROZEN_SCHEMA_HELPER_PATHS: tuple[Path, ...] = (
    API_ROOT / "src" / "caseops_api" / "db" / "task_queue_page_schema_v1.py",
    API_ROOT / "src" / "caseops_api" / "db" / "matter_readthrough_page_schema_v1.py",
    API_ROOT / "src" / "caseops_api" / "db" / "deferred_finalize_v2.py",
    API_ROOT / "src" / "caseops_api" / "db" / "deferred_trigger_narrowing_v2.py",
    API_ROOT / "src" / "caseops_api" / "db" / "index_coverage.py",
    API_ROOT / "src" / "caseops_api" / "db" / "version_identity.py",
    API_ROOT / "src" / "caseops_api" / "db" / "connection_safety.py",
)

_BUILD_LOCK = threading.Lock()

# Observability counters for contract tests and diagnostics.
CACHE_STATS: dict[str, int] = {
    "hits": 0,
    "misses": 0,
}


def is_migration_cache_disabled() -> bool:
    return os.environ.get("CASEOPS_DISABLE_MIGRATION_CACHE") == "1"


def compute_alembic_fingerprint(
    *,
    alembic_dir: Path = CANONICAL_ALEMBIC_DIR,
    alembic_ini: Path = CANONICAL_ALEMBIC_INI,
    schema_helpers: Sequence[Path] = _FROZEN_SCHEMA_HELPER_PATHS,
) -> str:
    """Fast SHA-256 fingerprint over migration scripts and frozen schema helpers."""
    hasher = hashlib.sha256()
    candidates: list[Path] = []
    if alembic_ini.exists():
        candidates.append(alembic_ini)
    env_py = alembic_dir / "env.py"
    if env_py.exists():
        candidates.append(env_py)
    versions_dir = alembic_dir / "versions"
    if versions_dir.exists():
        candidates.extend(sorted(versions_dir.glob("*.py")))
    for helper in schema_helpers:
        if helper.exists():
            candidates.append(helper)

    base_root = alembic_dir.resolve().parent
    for path in sorted({p.resolve() for p in candidates}):
        st = path.stat()
        try:
            rel = path.relative_to(base_root).as_posix()
        except ValueError:
            rel = path.as_posix()
        hasher.update(f"{rel}|{st.st_mtime_ns}|{st.st_size}\n".encode())
    return hasher.hexdigest()


def _canonical_alembic_config(database_url: str | None = None) -> Config:
    # Avoid setting ``config_file_name`` so building the app template never
    # calls ``logging.config.fileConfig(..., disable_existing_loggers=True)``.
    config = Config()
    config.set_main_option("script_location", str(CANONICAL_ALEMBIC_DIR))
    if database_url is not None:
        config.set_main_option("sqlalchemy.url", database_url)
    return config


def resolve_canonical_head_revision() -> str:
    """Return the unique canonical Alembic head revision ID."""
    scripts = ScriptDirectory.from_config(_canonical_alembic_config())
    heads = tuple(scripts.get_heads())
    if len(heads) != 1:
        raise RuntimeError(f"Expected a single canonical Alembic head, found: {heads!r}")
    return heads[0]


def sqlite_sidecar_paths(db_path: Path) -> tuple[Path, ...]:
    return tuple(Path(f"{db_path}{suffix}") for suffix in ("-wal", "-shm", "-journal"))


def _remove_file_if_exists(path: Path) -> None:
    try:
        path.unlink()
    except FileNotFoundError:
        pass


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


def resolve_app_template_cache_dir(tmp_path_factory: pytest.TempPathFactory) -> Path:
    """Return the root directory for the keyed SQLite app-fixture template cache.

    Under ``pytest-xdist``, all workers share ``getbasetemp().parent`` protected
    by ``filelock.FileLock`` so the head template is built once per run instead
    of once per worker.
    """
    worker_id = os.environ.get("PYTEST_XDIST_WORKER")
    if not worker_id or worker_id == "master":
        base = tmp_path_factory.mktemp("caseops-app-template-cache")
    else:
        base = tmp_path_factory.getbasetemp().parent / "caseops-app-template-cache-shared"
    base.mkdir(parents=True, exist_ok=True)
    return base


def get_or_build_app_template_db(
    cache_root: Path,
    *,
    fingerprint: str | None = None,
) -> Path:
    """Return a self-contained SQLite ``head`` template keyed by ``(alembic_fingerprint, "head")``.

    Intended solely for ordinary application fixtures (e.g. ``client``).
    """
    resolved_fingerprint = fingerprint or compute_alembic_fingerprint()
    head_rev = resolve_canonical_head_revision()
    keyed_dir = cache_root / resolved_fingerprint[:16]
    keyed_dir.mkdir(parents=True, exist_ok=True)

    final_path = keyed_dir / f"{head_rev}.db"
    if final_path.exists():
        CACHE_STATS["hits"] += 1
        return final_path

    lock = FileLock(str(keyed_dir / f"{head_rev}.lock"))
    with _BUILD_LOCK, lock:
        if final_path.exists():
            CACHE_STATS["hits"] += 1
            return final_path

        CACHE_STATS["misses"] += 1
        staged = keyed_dir / f"{head_rev}.{os.getpid()}.{uuid4().hex[:8]}.tmp"
        try:
            staged_url = f"sqlite+pysqlite:///{staged.as_posix()}"
            staged_config = _canonical_alembic_config(staged_url)
            with _temporary_migration_env(staged_url):
                command.upgrade(staged_config, "head")

            if not staged.exists():  # pragma: no cover - defensive
                raise RuntimeError(f"Staged SQLite app template was not created: {staged}")

            with closing(sqlite3.connect(str(staged), timeout=30.0)) as conn:
                conn.execute("PRAGMA wal_checkpoint(TRUNCATE)")
                conn.execute("PRAGMA journal_mode=DELETE")
                rows = conn.execute("SELECT version_num FROM alembic_version").fetchall()
                if [row[0] for row in rows] != [head_rev]:
                    raise RuntimeError(
                        f"Cached SQLite app template version mismatch for {head_rev}: {rows!r}"
                    )
                company_count = conn.execute("SELECT count(*) FROM companies").fetchone()[0]
                if company_count != 0:
                    raise RuntimeError(
                        f"Cached SQLite app template is not empty (companies={company_count})"
                    )

            for sidecar in sqlite_sidecar_paths(staged):
                _remove_file_if_exists(sidecar)
            os.replace(staged, final_path)
        except Exception:
            _remove_file_if_exists(staged)
            for sidecar in sqlite_sidecar_paths(staged):
                _remove_file_if_exists(sidecar)
            raise

    return final_path


def copy_app_template_to_target(template_path: Path, target_path: Path) -> None:
    """Copy a finalized SQLite application template to an isolated test DB path."""
    target_path.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(template_path, target_path)
    for sidecar in sqlite_sidecar_paths(target_path):
        _remove_file_if_exists(sidecar)
