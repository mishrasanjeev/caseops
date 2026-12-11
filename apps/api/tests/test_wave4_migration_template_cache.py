"""Wave 4A contract tests for the keyed SQLite application-fixture template cache.

Verifies:
1. Keyed ``(alembic_fingerprint, "head")`` SQLite application template matches
   a fresh uncached ``alembic.command.upgrade(..., "head")`` build across full
   ``sqlite_master`` DDL and SQLAlchemy ``inspect()`` reflection, with WAL
   truncated and zero lingering sidecar files.
2. Cache hits and strict cross-test isolation: mutating DB #1 copied from the
   template leaves the cached template and DB #2 completely clean (0 rows).
3. Schema-fingerprint invalidation: editing a migration script changes
   ``compute_alembic_fingerprint(...)`` and a new fingerprint routes to a
   distinct keyed cache entry instead of serving a stale template.
4. ``CASEOPS_DISABLE_MIGRATION_CACHE=1`` opt-out bypasses the keyed cache.
5. Explicit ``AGENTS.md:L1740-L1742`` guardrail: dedicated migration rehearsals
   (``alembic.command.upgrade``, ``fixtures_historical_migrations.historical_database``,
   and ``test_platform_console_migration.fresh_engine``) are NEVER monkeypatched,
   intercepted, or replaced with a clone by default.
"""

from __future__ import annotations

import ast
import inspect as pyinspect
import os
import sqlite3
from contextlib import closing
from pathlib import Path
from uuid import uuid4

import pytest
from alembic.config import Config
from sqlalchemy import create_engine, event, inspect, text
from sqlalchemy.engine import Engine

from alembic import command
from caseops_api.core.security import hash_password
from caseops_api.core.settings import get_settings
from caseops_api.db.session import clear_engine_cache
from tests import conftest as test_conftest
from tests import fixtures_historical_migrations as historical_fixtures
from tests import migration_template_cache as mtc
from tests import test_platform_console_migration as console_migration
from tests.test_platform_console_migration import fresh_engine, migration_config

API_ROOT = Path(__file__).resolve().parents[1]


def _normalize_sqlite_table_ddl(sql: str | None) -> str | None:
    """Normalize Alembic batch_alter_table's nondeterministic constraint-set order."""
    if not sql:
        return sql
    lines = sql.splitlines()
    if len(lines) <= 2:
        return sql
    header, body, footer = lines[0], lines[1:-1], lines[-1]
    columns: list[str] = []
    constraints: list[str] = []
    for raw_line in body:
        cleaned = raw_line.strip().rstrip(",")
        upper = cleaned.upper()
        if upper.startswith(("PRIMARY KEY", "CONSTRAINT ", "FOREIGN KEY", "UNIQUE ", "CHECK ")):
            constraints.append(cleaned)
        else:
            columns.append(cleaned)
    return "\n".join([header, *columns, *sorted(constraints), footer])


def _sqlite_schema_catalog(db_path: Path) -> dict[str, object]:
    with closing(sqlite3.connect(str(db_path))) as conn:
        raw_master = conn.execute(
            "SELECT type, name, tbl_name, sql FROM sqlite_master "
            "WHERE name NOT LIKE 'sqlite_%' "
            "ORDER BY type, tbl_name, name"
        ).fetchall()
        master_rows = [
            (
                obj_type,
                name,
                tbl_name,
                _normalize_sqlite_table_ddl(sql) if obj_type == "table" else sql,
            )
            for obj_type, name, tbl_name, sql in raw_master
        ]
        version_rows = conn.execute(
            "SELECT version_num FROM alembic_version ORDER BY version_num"
        ).fetchall()
        company_count = conn.execute("SELECT count(*) FROM companies").fetchone()[0]
        user_count = conn.execute("SELECT count(*) FROM users").fetchone()[0]

    engine = create_engine(f"sqlite+pysqlite:///{db_path.as_posix()}")
    try:
        insp = inspect(engine)
        table_names = sorted(insp.get_table_names())
        reflected = {
            table: {
                "columns": [
                    (c["name"], str(c["type"]), c["nullable"], c.get("default"))
                    for c in insp.get_columns(table)
                ],
                "pk": insp.get_pk_constraint(table),
                "fks": sorted(
                    (
                        fk.get("name") or "",
                        tuple(fk["constrained_columns"]),
                        fk["referred_table"],
                        tuple(fk["referred_columns"]),
                        tuple(sorted((fk.get("options") or {}).items())),
                    )
                    for fk in insp.get_foreign_keys(table)
                ),
                "uniques": sorted(
                    (u.get("name") or "", tuple(u["column_names"]))
                    for u in insp.get_unique_constraints(table)
                ),
                "checks": sorted(
                    (c.get("name") or "", c.get("sqltext") or "")
                    for c in insp.get_check_constraints(table)
                ),
                "indexes": sorted(
                    (i.get("name") or "", tuple(i["column_names"]), bool(i.get("unique")))
                    for i in insp.get_indexes(table)
                ),
            }
            for table in table_names
        }
    finally:
        engine.dispose()

    return {
        "sqlite_master": master_rows,
        "reflected": reflected,
        "alembic_version": version_rows,
        "companies": company_count,
        "users": user_count,
    }


def _configure_sqlite_alembic(db_path: Path, monkeypatch: pytest.MonkeyPatch) -> Config:
    url = f"sqlite+pysqlite:///{db_path.as_posix()}"
    monkeypatch.setenv("CASEOPS_ENV", "local")
    monkeypatch.setenv("CASEOPS_DATABASE_URL", url)
    get_settings.cache_clear()
    clear_engine_cache()
    config = Config(str(API_ROOT / "alembic.ini"))
    config.set_main_option("script_location", str(API_ROOT / "alembic"))
    config.set_main_option("sqlalchemy.url", url)
    return config


def test_app_template_cache_matches_fresh_uncached_head_schema_exactly(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    head_rev = mtc.resolve_canonical_head_revision()
    cache_root = tmp_path / "app-cache"

    # Build keyed app-fixture template at (alembic_fingerprint, "head").
    cached_template = mtc.get_or_build_app_template_db(cache_root)
    assert cached_template.exists()
    assert cached_template.name == f"{head_rev}.db"
    assert cached_template.parent.name == mtc.compute_alembic_fingerprint()[:16]
    assert not any(sidecar.exists() for sidecar in mtc.sqlite_sidecar_paths(cached_template))

    # Build a completely independent fresh SQLite DB via direct alembic.command.upgrade.
    fresh_path = tmp_path / "fresh-head.db"
    monkeypatch.setenv("CASEOPS_DISABLE_MIGRATION_CACHE", "1")
    fresh_cfg = _configure_sqlite_alembic(fresh_path, monkeypatch)
    command.upgrade(fresh_cfg, "head")

    cached_catalog = _sqlite_schema_catalog(cached_template)
    fresh_catalog = _sqlite_schema_catalog(fresh_path)

    assert cached_catalog == fresh_catalog
    assert cached_catalog["alembic_version"] == [(head_rev,)]
    assert cached_catalog["companies"] == 0
    assert cached_catalog["users"] == 0
    assert len(cached_catalog["sqlite_master"]) > 200


def test_app_template_cache_hit_and_cross_test_isolation(
    tmp_path: Path,
    _migrated_template_db: Path,
) -> None:
    # Seed an isolated cache root from the session's already-built head template
    # so we test cache hits and cross-test copy isolation without replaying 268+
    # migrations a second time.
    head_rev = mtc.resolve_canonical_head_revision()
    fp = mtc.compute_alembic_fingerprint()
    cache_root = tmp_path / "isolated-cache"
    keyed_dir = cache_root / fp[:16]
    keyed_dir.mkdir(parents=True, exist_ok=True)
    mtc.copy_app_template_to_target(_migrated_template_db, keyed_dir / f"{head_rev}.db")

    hits_before = mtc.CACHE_STATS["hits"]
    misses_before = mtc.CACHE_STATS["misses"]
    cached_template = mtc.get_or_build_app_template_db(cache_root)
    assert mtc.CACHE_STATS["hits"] == hits_before + 1
    assert mtc.CACHE_STATS["misses"] == misses_before

    # Copy to DB #1 and mutate it by inserting a User row.
    db1_path = tmp_path / "app-test-1.db"
    mtc.copy_app_template_to_target(cached_template, db1_path)
    engine1 = create_engine(f"sqlite+pysqlite:///{db1_path.as_posix()}")
    try:
        with engine1.begin() as conn:
            conn.execute(
                text(
                    "INSERT INTO users "
                    "(id, email, full_name, password_hash, is_active, created_at) "
                    "VALUES (:id, :email, :full_name, :password_hash, 1, '2026-12-12 00:00:00')"
                ),
                {
                    "id": str(uuid4()),
                    "email": "app-test-1@wave4.example",
                    "full_name": "Test 1 User",
                    "password_hash": hash_password("Wave4IsolationPass123!"),
                },
            )
        with engine1.connect() as conn:
            assert conn.scalar(text("SELECT count(*) FROM users")) == 1
    finally:
        engine1.dispose()

    # Copy to DB #2 from the same cached template -> strictly 0 leaked rows.
    db2_path = tmp_path / "app-test-2.db"
    mtc.copy_app_template_to_target(cached_template, db2_path)
    with closing(sqlite3.connect(str(db2_path))) as conn:
        assert conn.execute("SELECT count(*) FROM users").fetchone()[0] == 0
        assert conn.execute("SELECT count(*) FROM companies").fetchone()[0] == 0
    with closing(sqlite3.connect(str(cached_template))) as conn:
        assert conn.execute("SELECT count(*) FROM users").fetchone()[0] == 0


def test_app_template_cache_invalidates_on_fingerprint_change(
    tmp_path: Path,
    _migrated_template_db: Path,
) -> None:
    # 1. Verify compute_alembic_fingerprint changes whenever a migration script changes.
    synth_root = tmp_path / "synth-api"
    alembic_dir = synth_root / "alembic"
    versions_dir = alembic_dir / "versions"
    versions_dir.mkdir(parents=True)
    ini_path = synth_root / "alembic.ini"
    ini_path.write_text("[alembic]\nscript_location = alembic\n", encoding="utf-8")
    (alembic_dir / "env.py").write_text("# env\n", encoding="utf-8")
    rev_file = versions_dir / "20260101_0001_init.py"
    rev_file.write_text("revision = '20260101_0001'\n", encoding="utf-8")

    fp_before = mtc.compute_alembic_fingerprint(
        alembic_dir=alembic_dir,
        alembic_ini=ini_path,
        schema_helpers=(),
    )
    rev_file.write_text("revision = '20260101_0001'\n# updated schema\n", encoding="utf-8")
    st = rev_file.stat()
    os.utime(rev_file, ns=(st.st_atime_ns, st.st_mtime_ns + 1_000_000))
    fp_after = mtc.compute_alembic_fingerprint(
        alembic_dir=alembic_dir,
        alembic_ini=ini_path,
        schema_helpers=(),
    )
    assert fp_before != fp_after

    # 2. Verify two distinct fingerprints map to distinct keyed cache subdirectories.
    head_rev = mtc.resolve_canonical_head_revision()
    cache_root = tmp_path / "fp-cache"
    fp_a = "a" * 64
    fp_b = "b" * 64
    for fp in (fp_a, fp_b):
        keyed = cache_root / fp[:16]
        keyed.mkdir(parents=True, exist_ok=True)
        mtc.copy_app_template_to_target(_migrated_template_db, keyed / f"{head_rev}.db")

    path_a = mtc.get_or_build_app_template_db(cache_root, fingerprint=fp_a)
    path_b = mtc.get_or_build_app_template_db(cache_root, fingerprint=fp_b)
    assert path_a != path_b
    assert path_a.parent.name == fp_a[:16]
    assert path_b.parent.name == fp_b[:16]


def test_disable_migration_cache_env_opt_out_bypasses_keyed_cache(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.delenv("CASEOPS_DISABLE_MIGRATION_CACHE", raising=False)
    assert mtc.is_migration_cache_disabled() is False

    monkeypatch.setenv("CASEOPS_DISABLE_MIGRATION_CACHE", "1")
    assert mtc.is_migration_cache_disabled() is True

    # Verify _migrated_template_db's opt-out branch calls _build_migrated_template_db
    # directly rather than touching get_or_build_app_template_db.
    built_targets: list[Path] = []

    def _fake_build(target: Path) -> None:
        target.write_bytes(b"uncached-probe")
        built_targets.append(target)

    def _forbidden_cache(*_args, **_kwargs) -> Path:
        raise AssertionError("Keyed app template cache must not run when disabled")

    monkeypatch.setattr(test_conftest, "_build_migrated_template_db", _fake_build)
    monkeypatch.setattr(test_conftest, "get_or_build_app_template_db", _forbidden_cache)
    monkeypatch.delenv("PYTEST_XDIST_WORKER", raising=False)

    class _FakeTempPathFactory:
        def mktemp(self, basename: str) -> Path:
            out = tmp_path / basename
            out.mkdir(parents=True, exist_ok=True)
            return out

    result = test_conftest._migrated_template_db.__wrapped__(_FakeTempPathFactory())
    assert result.read_bytes() == b"uncached-probe"
    assert built_targets == [result]


def test_dedicated_migration_rehearsals_are_never_intercepted_or_cloned(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Guardrail for AGENTS.md:L1740-L1742.

    Dedicated migration upgrade and downgrade rehearsals must start independently
    fresh; test-speed work must never monkeypatch ``alembic.command.upgrade`` or
    replace ``historical_database`` / ``fresh_engine`` with a clone.
    """
    # 1. alembic.command.upgrade is the genuine upstream function, never wrapped.
    assert command.upgrade.__module__ == "alembic.command"
    assert command.upgrade.__name__ == "upgrade"

    # 2. Neither conftest.py nor migration_template_cache.py assigns command.upgrade.
    for module in (test_conftest, mtc):
        tree = ast.parse(Path(module.__file__).read_text(encoding="utf-8"))
        for node in ast.walk(tree):
            if isinstance(node, ast.Assign):
                for target in node.targets:
                    if (
                        isinstance(target, ast.Attribute)
                        and target.attr == "upgrade"
                        and isinstance(target.value, ast.Name)
                        and target.value.id == "command"
                    ):
                        pytest.fail(
                            f"{module.__name__} must not monkeypatch alembic.command.upgrade"
                        )

    # 3. fresh_engine("sqlite", tmp_path) starts genuinely empty and executes real DDL.
    observed_sql: list[str] = []

    def _observe_ddl(_conn, _cursor, statement, _params, _ctx, _many) -> None:
        observed_sql.append(str(statement))

    monkeypatch.delenv("CASEOPS_DISABLE_MIGRATION_CACHE", raising=False)
    event.listen(Engine, "before_cursor_execute", _observe_ddl)
    try:
        with fresh_engine("sqlite", tmp_path) as engine:
            assert inspect(engine).get_table_names() == []
            cfg = migration_config(engine, monkeypatch)
            command.upgrade(cfg, "20260416_0001")
            with engine.connect() as conn:
                assert (
                    conn.scalar(text("SELECT version_num FROM alembic_version"))
                    == "20260416_0001"
                )
    finally:
        event.remove(Engine, "before_cursor_execute", _observe_ddl)

    assert any("CREATE TABLE alembic_version" in sql for sql in observed_sql)
    assert any("CREATE TABLE companies" in sql for sql in observed_sql)

    # 4. historical_database and fresh_engine("postgres", ...) never substitute clones.
    hist_src = pyinspect.getsource(historical_fixtures.historical_database)
    assert "TEMPLATE template0" in hist_src
    assert "command.upgrade(config, revision)" in hist_src
    assert "migration_template_cache" not in hist_src
    assert list(pyinspect.signature(historical_fixtures.historical_database).parameters) == [
        "source_engine",
        "revision",
    ]

    fe_src = pyinspect.getsource(console_migration.fresh_engine)
    assert "temporary_http_database(make_url(" in fe_src
    assert "template=" not in fe_src
    assert "migration_template_cache" not in fe_src
    assert list(pyinspect.signature(console_migration.fresh_engine).parameters) == [
        "kind",
        "tmp_path",
    ]
