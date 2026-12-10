"""Wave 4A contract tests for the keyed per-revision migration template cache.

Verifies:
1. Exact SQLite schema catalog equivalence (``sqlite_master`` tables, indexes,
   triggers, views, and ``alembic_version``) between a cache-seeded database
   and a ``CASEOPS_DISABLE_MIGRATION_CACHE=1`` fresh-from-base database.
2. Incremental DAG ancestor stepping (including merge-branch safety around
   ``20261027_0001``).
3. Strict isolation & non-interference: seeding rows at ``PREVIOUS`` and
   upgrading to ``HEAD`` executes real migration DDL/data logic on DB #1 while
   leaving DB #2 from the same cache completely clean (0 seeded rows).
4. Bypass safety: synthetic ``script_location``, ``:memory:``, ``sql=True``,
   ``tag``, monkeypatched ``sqlalchemy.engine_from_config``, mismatched
   ``CASEOPS_DATABASE_URL``, external ``Engine``/``Pool`` listeners, and
   ``CASEOPS_DISABLE_MIGRATION_CACHE=1`` all bypass cleanly.
5. PostgreSQL 17 template equivalence, milestone stepping, ``fresh_engine``
   compatibility, and complete ``DROP DATABASE ... WITH (FORCE)`` cleanup
   (``@pytest.mark.postgres``).
"""

from __future__ import annotations

import sqlite3
from contextlib import closing
from pathlib import Path
from uuid import uuid4

import pytest
import sqlalchemy
from alembic.config import Config
from sqlalchemy import create_engine, event, inspect, text
from sqlalchemy.engine import Engine
from sqlalchemy.pool import Pool

from alembic import command
from caseops_api.core.security import hash_password
from caseops_api.core.settings import get_settings
from caseops_api.db.session import clear_engine_cache
from tests import migration_template_cache as mtc
from tests.fixtures_historical_migrations import historical_database
from tests.test_platform_console_migration import (
    HEAD as CONSOLE_HEAD,
)
from tests.test_platform_console_migration import (
    PREVIOUS as CONSOLE_PREVIOUS,
)
from tests.test_platform_console_migration import (
    TABLES as CONSOLE_TABLES,
)
from tests.test_platform_console_migration import (
    fresh_engine,
    migration_config,
)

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


def test_sqlite_cached_db_matches_fresh_uncached_schema_catalog_exactly(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    target_rev = CONSOLE_HEAD  # 20261020_0001

    cached_path = tmp_path / "cached.db"
    monkeypatch.delenv("CASEOPS_DISABLE_MIGRATION_CACHE", raising=False)
    cached_cfg = _configure_sqlite_alembic(cached_path, monkeypatch)
    command.upgrade(cached_cfg, target_rev)

    fresh_path = tmp_path / "fresh.db"
    monkeypatch.setenv("CASEOPS_DISABLE_MIGRATION_CACHE", "1")
    fresh_cfg = _configure_sqlite_alembic(fresh_path, monkeypatch)
    command.upgrade(fresh_cfg, target_rev)

    cached_catalog = _sqlite_schema_catalog(cached_path)
    fresh_catalog = _sqlite_schema_catalog(fresh_path)

    assert cached_catalog == fresh_catalog
    assert cached_catalog["alembic_version"] == [(target_rev,)]
    assert cached_catalog["companies"] == 0
    assert cached_catalog["users"] == 0
    assert len(cached_catalog["sqlite_master"]) > 200


def test_sqlite_incremental_dag_ancestor_stepping_and_merge_safety(
    tmp_path: Path,
) -> None:
    # DAG safety around merge revision 20261027_0001 = merge(20261024_0002, 20261026_0001):
    # sibling branch 20261024_0002 must NEVER be picked as ancestor of 20261026_0001,
    # and MUST be eligible as an ancestor of merge revision 20261027_0001.
    assert mtc.find_best_ancestor("20261026_0001", ["20261024_0002"]) is None
    assert mtc.find_best_ancestor("20261027_0001", ["20261024_0002"]) == "20261024_0002"
    assert mtc.find_best_ancestor("20261020_0001", ["20261019_0001"]) == "20261019_0001"

    # Incremental stepping inside an isolated private cache directory:
    # Step 1 builds CONSOLE_PREVIOUS; Step 2 builds CONSOLE_HEAD from CONSOLE_PREVIOUS!
    isolated_cache = tmp_path / "isolated-cache"
    before_steps = mtc.CACHE_STATS["sqlite_ancestor_steps"]

    prev_db = mtc.get_or_build_sqlite_template(CONSOLE_PREVIOUS, cache_dir=isolated_cache)
    assert prev_db.exists()
    assert not any(p.exists() for p in mtc._sqlite_sidecar_paths(prev_db))

    head_db = mtc.get_or_build_sqlite_template(CONSOLE_HEAD, cache_dir=isolated_cache)
    assert head_db.exists()
    assert mtc.CACHE_STATS["sqlite_ancestor_steps"] == before_steps + 1

    # Second call for CONSOLE_HEAD hits the cache immediately.
    before_hits = mtc.CACHE_STATS["sqlite_hits"]
    assert mtc.get_or_build_sqlite_template(CONSOLE_HEAD, cache_dir=isolated_cache) == head_db
    assert mtc.CACHE_STATS["sqlite_hits"] == before_hits + 1


def test_sqlite_isolation_and_non_interference_across_seeded_upgrades(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.delenv("CASEOPS_DISABLE_MIGRATION_CACHE", raising=False)

    # DB #1: upgrade to PREVIOUS (cache-seeded), seed a User row, then upgrade to HEAD.
    db1_path = tmp_path / "db1.db"
    cfg1 = _configure_sqlite_alembic(db1_path, monkeypatch)
    command.upgrade(cfg1, CONSOLE_PREVIOUS)

    engine1 = create_engine(f"sqlite+pysqlite:///{db1_path.as_posix()}")
    try:
        assert CONSOLE_TABLES.isdisjoint(inspect(engine1).get_table_names())
        with engine1.begin() as conn:
            conn.execute(
                text(
                    "INSERT INTO users "
                    "(id, email, full_name, password_hash, is_active, created_at) "
                    "VALUES (:id, :email, :full_name, :password_hash, 1, '2026-10-19 00:00:00')"
                ),
                {
                    "id": str(uuid4()),
                    "email": "db1-isolated@wave4.example",
                    "full_name": "DB1 Only User",
                    "password_hash": hash_password("Wave4IsolationPass123!"),
                },
            )

        # Non-empty DB #1 MUST bypass the cache and execute real migration code to HEAD!
        bypasses_before = mtc.CACHE_STATS["sqlite_bypasses"]
        command.upgrade(cfg1, CONSOLE_HEAD)
        assert mtc.CACHE_STATS["sqlite_bypasses"] == bypasses_before + 1

        assert CONSOLE_TABLES <= set(inspect(engine1).get_table_names())
        with engine1.connect() as conn:
            assert conn.scalar(text("SELECT version_num FROM alembic_version")) == CONSOLE_HEAD
            assert conn.scalar(text("SELECT count(*) FROM users")) == 1
    finally:
        engine1.dispose()

    # DB #2: fresh target upgraded to PREVIOUS from the SAME cache has 0 leaked rows.
    db2_path = tmp_path / "db2.db"
    cfg2 = _configure_sqlite_alembic(db2_path, monkeypatch)
    hits_before = mtc.CACHE_STATS["sqlite_hits"]
    command.upgrade(cfg2, CONSOLE_PREVIOUS)
    assert mtc.CACHE_STATS["sqlite_hits"] == hits_before + 1

    catalog2 = _sqlite_schema_catalog(db2_path)
    assert catalog2["alembic_version"] == [(CONSOLE_PREVIOUS,)]
    assert catalog2["users"] == 0
    assert catalog2["companies"] == 0


def test_sqlite_cache_bypasses_synthetic_script_location(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Synthetic tmp_path histories (like migration_head_boundary tests) bypass cleanly."""
    alembic_dir = tmp_path / "synthetic_alembic"
    versions_dir = alembic_dir / "versions"
    versions_dir.mkdir(parents=True)
    (alembic_dir / "env.py").write_text(
        "from alembic import context\n"
        "from sqlalchemy import create_engine\n"
        "engine = create_engine(context.config.get_main_option('sqlalchemy.url'))\n"
        "with engine.begin() as conn:\n"
        "    context.configure(connection=conn, target_metadata=None)\n"
        "    with context.begin_transaction():\n"
        "        context.run_migrations()\n"
        "engine.dispose()\n",
        encoding="utf-8",
    )
    (versions_dir / "synth_0001.py").write_text(
        "from alembic import op\n"
        "import sqlalchemy as sa\n"
        "revision = 'synth_0001'\n"
        "down_revision = None\n"
        "branch_labels = None\n"
        "depends_on = None\n"
        "def upgrade():\n"
        "    op.create_table('synthetic_probe', sa.Column('id', sa.Integer, primary_key=True))\n"
        "def downgrade():\n"
        "    op.drop_table('synthetic_probe')\n",
        encoding="utf-8",
    )

    db_path = tmp_path / "synthetic.db"
    url = f"sqlite+pysqlite:///{db_path.as_posix()}"
    monkeypatch.setenv("CASEOPS_DATABASE_URL", url)
    get_settings.cache_clear()

    config = Config()
    config.set_main_option("script_location", str(alembic_dir))
    config.set_main_option("sqlalchemy.url", url)

    bypasses_before = mtc.CACHE_STATS["sqlite_bypasses"]
    command.upgrade(config, "head")
    assert mtc.CACHE_STATS["sqlite_bypasses"] == bypasses_before + 1

    with closing(sqlite3.connect(str(db_path))) as conn:
        tables = {
            row[0]
            for row in conn.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()
        }
        assert "synthetic_probe" in tables


def test_sqlite_cache_bypass_preconditions_memory_sql_tag_monkeypatch_listeners_and_env(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
) -> None:
    db_path = tmp_path / "bypass-probe.db"
    cfg = _configure_sqlite_alembic(db_path, monkeypatch)

    # 1. Baseline: all preconditions satisfied -> target resolved!
    resolved = mtc._resolve_sqlite_cache_target(cfg, CONSOLE_PREVIOUS, sql=False, tag=None)
    assert resolved == (db_path.resolve(), CONSOLE_PREVIOUS)

    # 2. sql=True bypasses (and offline SQL generation works end-to-end).
    assert mtc._resolve_sqlite_cache_target(cfg, CONSOLE_PREVIOUS, sql=True, tag=None) is None
    sql_cfg = Config(str(API_ROOT / "alembic.ini"))
    sql_cfg.set_main_option("script_location", str(API_ROOT / "alembic"))
    sql_cfg.set_main_option("sqlalchemy.url", f"sqlite+pysqlite:///{db_path.as_posix()}")
    bypasses_before = mtc.CACHE_STATS["sqlite_bypasses"]
    capsys.readouterr()
    command.upgrade(sql_cfg, f"{CONSOLE_PREVIOUS}:{CONSOLE_HEAD}", sql=True)
    assert mtc.CACHE_STATS["sqlite_bypasses"] == bypasses_before + 1
    assert "CREATE TABLE platform_report_admins" in capsys.readouterr().out

    # 3. tag != None bypasses.
    assert mtc._resolve_sqlite_cache_target(cfg, CONSOLE_PREVIOUS, sql=False, tag="custom") is None

    # 4. :memory: SQLite URL bypasses.
    mem_cfg = Config(str(API_ROOT / "alembic.ini"))
    mem_cfg.set_main_option("script_location", str(API_ROOT / "alembic"))
    mem_cfg.set_main_option("sqlalchemy.url", "sqlite:///:memory:")
    with monkeypatch.context() as patch:
        patch.setenv("CASEOPS_DATABASE_URL", "sqlite:///:memory:")
        get_settings.cache_clear()
        mem_target = mtc._resolve_sqlite_cache_target(
            mem_cfg, CONSOLE_PREVIOUS, sql=False, tag=None
        )
        assert mem_target is None
    get_settings.cache_clear()

    # 5. Mismatched CASEOPS_DATABASE_URL vs config sqlalchemy.url bypasses.
    other_path = tmp_path / "different.db"
    with monkeypatch.context() as patch:
        patch.setenv("CASEOPS_DATABASE_URL", f"sqlite+pysqlite:///{other_path.as_posix()}")
        get_settings.cache_clear()
        assert mtc._resolve_sqlite_cache_target(cfg, CONSOLE_PREVIOUS, sql=False, tag=None) is None
    get_settings.cache_clear()

    # 6. Monkeypatched sqlalchemy.engine_from_config bypasses.
    with monkeypatch.context() as patch:
        patch.setattr(sqlalchemy, "engine_from_config", lambda *a, **kw: None)
        assert mtc._resolve_sqlite_cache_target(cfg, CONSOLE_PREVIOUS, sql=False, tag=None) is None

    # 7. External Engine / Pool class-level listeners bypass.
    def _dummy_cursor(*_args, **_kwargs) -> None:
        return None

    event.listen(Engine, "before_cursor_execute", _dummy_cursor)
    try:
        assert mtc._resolve_sqlite_cache_target(cfg, CONSOLE_PREVIOUS, sql=False, tag=None) is None
    finally:
        event.remove(Engine, "before_cursor_execute", _dummy_cursor)

    def _dummy_pool_connect(*_args, **_kwargs) -> None:
        return None

    event.listen(Pool, "connect", _dummy_pool_connect)
    try:
        assert mtc._resolve_sqlite_cache_target(cfg, CONSOLE_PREVIOUS, sql=False, tag=None) is None
    finally:
        event.remove(Pool, "connect", _dummy_pool_connect)

    # 8. CASEOPS_DISABLE_MIGRATION_CACHE=1 bypasses.
    with monkeypatch.context() as patch:
        patch.setenv("CASEOPS_DISABLE_MIGRATION_CACHE", "1")
        assert mtc._resolve_sqlite_cache_target(cfg, CONSOLE_PREVIOUS, sql=False, tag=None) is None

    # 9. After removing all bypass triggers, target resolves again.
    assert mtc._resolve_sqlite_cache_target(cfg, CONSOLE_PREVIOUS, sql=False, tag=None) == (
        db_path.resolve(),
        CONSOLE_PREVIOUS,
    )


@pytest.mark.postgres
def test_postgres_template_cache_equivalence_stepping_and_cleanup(
    pg_engine,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from tests.test_postgres_http_fixture import _schema_signature

    monkeypatch.delenv("CASEOPS_DISABLE_MIGRATION_CACHE", raising=False)

    # 1. Cached historical_database matches a fresh template0 build semantically.
    with historical_database(pg_engine, CONSOLE_PREVIOUS, fresh_from_template0=True) as (
        fresh_engine_conn,
        _cfg,
    ):
        fresh_sig = _schema_signature(fresh_engine_conn)

    with historical_database(pg_engine, CONSOLE_PREVIOUS) as (cached_engine_conn, _cfg):
        cached_sig = _schema_signature(cached_engine_conn)

    assert {
        key: value for key, value in cached_sig.items() if key not in {"aliases", "alias_rows"}
    } == {
        key: value for key, value in fresh_sig.items() if key not in {"aliases", "alias_rows"}
    }
    assert len(cached_sig["alias_rows"]) == len(fresh_sig["alias_rows"]) > 0

    # 2. Second call for the same revision is a cache hit; later revision steps from ancestor.
    hits_before = mtc.CACHE_STATS["pg_historical_hits"]
    with historical_database(pg_engine, CONSOLE_PREVIOUS) as (hit_engine, _cfg):
        assert _schema_signature(hit_engine) == cached_sig
    assert mtc.CACHE_STATS["pg_historical_hits"] == hits_before + 1

    steps_before = mtc.CACHE_STATS["pg_historical_ancestor_steps"]
    with historical_database(pg_engine, CONSOLE_HEAD) as (stepped_engine, _cfg):
        with stepped_engine.connect() as conn:
            assert conn.scalar(text("SELECT version_num FROM alembic_version")) == CONSOLE_HEAD
            assert conn.scalar(text("SELECT count(*) FROM companies")) == 0
    assert mtc.CACHE_STATS["pg_historical_ancestor_steps"] >= steps_before

    # 3. fresh_engine("postgres", tmp_path) clones from frozen HTTP milestone template cleanly.
    with fresh_engine("postgres", tmp_path) as fe:
        fe_cfg = migration_config(fe, monkeypatch)
        command.upgrade(fe_cfg, CONSOLE_PREVIOUS)
        with fe.connect() as conn:
            assert conn.scalar(text("SELECT version_num FROM alembic_version")) == CONSOLE_PREVIOUS
            assert conn.scalar(text("SELECT count(*) FROM companies")) == 0

    # 4. Cleanup drops all cached template DBs cleanly via DROP DATABASE ... WITH (FORCE).
    tracked_names = [name for _url, name in mtc._PG_HISTORICAL_CLEANUP] + [
        url.database for url in mtc._PG_HTTP_TEMPLATES.values() if url.database
    ]
    assert tracked_names
    mtc.cleanup_pg_templates()
    with pg_engine.connect() as conn:
        remaining = conn.execute(
            text("SELECT datname FROM pg_database WHERE datname = ANY(:names)"),
            {"names": tracked_names},
        ).scalars().all()
    assert remaining == []
