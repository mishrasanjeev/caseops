"""Migration 20261205_0001: a communication's client must be its own firm's.

The service check (``_named_client_id``) stops the three API entry points.
This key stops every other writer: an import, a maintenance script, a future
service, hand-run SQL. Each claim is made as a direct statement against the
database, on SQLite and (with ``-m postgres``) on PostgreSQL:

- while a cross-firm row exists the upgrade refuses, names the row and changes
  nothing; it never clears the row itself;
- afterwards an insert or an update that points a communication at another
  firm's client is rejected, and so is moving either side to another firm;
- deleting a client that a communication names is refused (NO ACTION; the old
  key cleared the link), while removing the whole firm still works;
- the table keeps its columns, defaults, indexes and the rows that reference
  it, and the downgrade refuses.

On PostgreSQL a forced interleaving proves the migration cannot deadlock with
a request that reads a client and then writes a communication. On SQLite the
table rebuild refuses to run with foreign keys enforced, which would delete
the rows that reference communications. Before the key, a stored cross-firm
row is what production can still hold: the last test runs the current
application against that schema and checks what its readers show.
"""

from __future__ import annotations

import importlib.util
import os
import threading
import time
from datetime import UTC, datetime
from pathlib import Path
from types import SimpleNamespace
from uuid import uuid4

import pytest
from alembic.config import Config
from fastapi.testclient import TestClient
from sqlalchemy import event, inspect, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session
from sqlalchemy.pool import Pool

from alembic import command
from caseops_api.core.settings import get_settings
from caseops_api.db.index_coverage import database_foreign_key_gaps
from caseops_api.db.models import Client, Communication, EmailCalendarCandidate
from caseops_api.db.session import clear_engine_cache
from tests import test_communication_client_tenant_scope_20261205 as tenant_scope
from tests.test_communication_client_tenant_scope_20261205 import (
    CROSS_FIRM_COMMUNICATION_CLIENTS_SQL,
)
from tests.test_platform_console_migration import KINDS, fresh_engine, migration_config
from tests.test_postgres_validation import _seed_company, _seed_matter, _seed_membership

# The reader test below needs the tenant-scope module's two-firm fixture.
firms = tenant_scope.firms

PREVIOUS = "20261208_0001"
REVISION = "20261205_0001"
TABLE = "communications"
CHILD = "email_calendar_candidates"
KEY = "fk_communications_client_company"
INDEX = "ix_communications_company_client"
REFUSAL = (
    "The communication client firm key is restore-forward only; dropping it "
    "would let a communication name another firm's client again."
)
SQLITE_ENFORCED_REFUSAL = (
    "Refusing to rebuild communications on SQLite while foreign keys are "
    "enforced on the migration connection; its child rows would be "
    "deleted or cleared. Run the migration with PRAGMA foreign_keys=OFF."
)
BLOCKED = (
    "1 communication row(s) name a client that belongs to another firm or no "
    f"longer exists; refusing to add {KEY}. This migration changes no data."
)
MIGRATION = (
    Path(__file__).resolve().parents[1]
    / "alembic/versions/20261205_0001_communication_client_firm_key.py"
)


def _migration():
    spec = importlib.util.spec_from_file_location("communication_client_firm_key", MIGRATION)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _alembic_config(url: str) -> Config:
    root = Path(__file__).resolve().parents[1]
    config = Config(str(root / "alembic.ini"))
    config.set_main_option("script_location", str(root / "alembic"))
    config.set_main_option("sqlalchemy.url", url)
    return config


def _enforce_foreign_keys(engine) -> None:
    """Give a bare SQLite engine the application's foreign-key enforcement.

    The application engine turns it on for every connection
    (``db/session.py``); without it SQLite ignores every key and a rejection
    test would prove nothing.
    """
    if engine.dialect.name != "sqlite":
        return

    @event.listens_for(engine, "connect")
    def _on_connect(dbapi_connection, _record) -> None:
        dbapi_connection.execute("PRAGMA foreign_keys=ON")

    engine.dispose()
    with engine.connect() as connection:
        assert connection.exec_driver_sql("PRAGMA foreign_keys").scalar_one() == 1


def _seed(engine) -> SimpleNamespace:
    """Two firms; firm A holds one Matter, three communications and one row
    that references a communication.

    Written on the schema before the key, where the cross-firm row is exactly
    what the unchecked writers could store.
    """
    with Session(engine) as session:
        firm_a = _seed_company(session)
        firm_b = _seed_company(session)
        member = _seed_membership(session, firm_a)
        matter = _seed_matter(session, firm_a)
        own = Client(company_id=firm_a, name="Firm A Client")
        spare = Client(company_id=firm_a, name="Firm A Client Nobody Names")
        foreign = Client(company_id=firm_b, name="Firm B Client")
        session.add_all([own, spare, foreign])
        session.flush()
        rows = {
            label: Communication(
                company_id=firm_a,
                matter_id=matter,
                client_id=client_id,
                channel="note",
                subject=label,
                body="Stored before the key existed.",
                created_by_membership_id=member,
            )
            for label, client_id in (("crossing", foreign.id), ("own", own.id), ("none", None))
        }
        session.add_all(rows.values())
        session.flush()
        # Cascades from communications, so a rebuild with foreign keys on
        # would delete it.
        session.add(
            EmailCalendarCandidate(
                company_id=firm_a,
                matter_id=matter,
                communication_id=rows["own"].id,
                normalized_key="hearing-2026-12-20",
                detected_title="Hearing",
                detected_start_at=datetime(2026, 12, 20, 5, 30, tzinfo=UTC),
                confidence_band="high",
            )
        )
        session.commit()
        return SimpleNamespace(
            firm_a=firm_a,
            firm_b=firm_b,
            matter=matter,
            member=member,
            own=own.id,
            spare=spare.id,
            foreign=foreign.id,
            crossing=rows["crossing"].id,
            own_row=rows["own"].id,
            none_row=rows["none"].id,
        )


def _all(engine, table: str) -> list[tuple]:
    with engine.connect() as connection:
        rows = connection.execute(text(f"SELECT * FROM {table} ORDER BY id"))
        return [tuple(row) for row in rows]


def _data(engine) -> dict[str, list[tuple]]:
    return {table: _all(engine, table) for table in (TABLE, CHILD, "clients")}


def _revision(engine) -> str:
    with engine.connect() as connection:
        return str(connection.scalar(text("SELECT version_num FROM alembic_version")))


def _keys(engine) -> list[tuple[tuple[str, ...], str, tuple[str, ...], str]]:
    return sorted(
        (
            tuple(key["constrained_columns"]),
            key["referred_table"],
            tuple(key["referred_columns"]),
            ((key.get("options") or {}).get("ondelete") or "NO ACTION").upper(),
        )
        for key in inspect(engine).get_foreign_keys(TABLE)
    )


def _indexes(engine) -> dict[str, list[str]]:
    return {
        str(index["name"]): list(index["column_names"])
        for index in inspect(engine).get_indexes(TABLE)
    }


def _columns(engine) -> list[tuple[str, str, bool, str | None]]:
    return [
        (
            column["name"],
            str(column["type"]),
            bool(column["nullable"]),
            None if column.get("default") is None else str(column["default"]),
        )
        for column in inspect(engine).get_columns(TABLE)
    ]


def _insert(engine, *, company_id: str, client_id: str | None, matter_id: str) -> str:
    communication_id = str(uuid4())
    now = datetime.now(UTC)
    with engine.begin() as connection:
        connection.execute(
            text(
                "INSERT INTO communications (id, company_id, matter_id, client_id, direction, "
                "channel, body, status, occurred_at, created_at, updated_at) VALUES (:id, "
                ":company, :matter, :client, 'outbound', 'note', 'Written directly.', "
                "'logged', :ts, :ts, :ts)"
            ),
            {
                "id": communication_id,
                "company": company_id,
                "matter": matter_id,
                "client": client_id,
                "ts": now,
            },
        )
    return communication_id


def _run(engine, statement: str, **parameters) -> None:
    with engine.begin() as connection:
        connection.execute(text(statement), parameters)


def _clear_crossing(engine, seeded: SimpleNamespace) -> None:
    """The owner's decision, taken outside the migration: clear that link."""
    _run(
        engine,
        "UPDATE communications SET client_id = NULL WHERE id = :id",
        id=seeded.crossing,
    )


def _refused_by_the_key(engine, statement: str, **parameters) -> None:
    """The statement fails on this key, and nothing it tried is kept."""
    before = _data(engine)
    with pytest.raises(IntegrityError) as refused:
        _run(engine, statement, **parameters)
    if engine.dialect.name == "postgresql":
        diagnostics = refused.value.orig.diag
        assert refused.value.orig.sqlstate == "23503", str(refused.value)
        assert diagnostics.constraint_name == KEY, diagnostics.constraint_name
    else:
        assert "FOREIGN KEY constraint failed" in str(refused.value)
    assert _data(engine) == before


@pytest.mark.parametrize("kind", KINDS)
def test_cross_firm_rows_block_the_key_and_the_key_then_blocks_every_writer(
    kind, tmp_path, monkeypatch
):
    with fresh_engine(kind, tmp_path) as engine:
        config = migration_config(engine, monkeypatch)
        command.upgrade(config, PREVIOUS)
        _enforce_foreign_keys(engine)
        seeded = _seed(engine)
        old_keys, old_indexes, old_columns = _keys(engine), _indexes(engine), _columns(engine)
        assert (("client_id",), "clients", ("id",), "SET NULL") in old_keys
        assert INDEX not in old_indexes
        assert dict((name, default) for name, _, _, default in old_columns)["status"]

        # The hand-run audit and the migration's own check see the same row.
        with engine.connect() as connection:
            audited = connection.execute(text(CROSS_FIRM_COMMUNICATION_CLIENTS_SQL)).mappings()
            audited = [dict(row) for row in audited]
            checked = _migration().communications_the_key_rejects(connection)
        assert [row["communication_id"] for row in audited] == [seeded.crossing] == checked
        assert audited[0]["communication_company_id"] == seeded.firm_a
        assert audited[0]["client_company_id"] == seeded.firm_b
        assert audited[0]["client_id"] == seeded.foreign

        # While that row exists the upgrade refuses and leaves everything alone.
        before = _data(engine)
        with pytest.raises(RuntimeError) as blocked:
            command.upgrade(config, REVISION)
        message = str(blocked.value)
        assert message.startswith(BLOCKED), message
        assert "CROSS_FIRM_COMMUNICATION_CLIENTS_SQL" in message
        assert message.endswith(f"Communication ids: {seeded.crossing}."), message
        assert _data(engine) == before
        assert (_keys(engine), _indexes(engine), _columns(engine)) == (
            old_keys,
            old_indexes,
            old_columns,
        )
        assert _revision(engine) == PREVIOUS

        _clear_crossing(engine, seeded)
        before = _data(engine)
        assert before[CHILD], "the referencing row must exist to prove it survives"

        command.upgrade(config, REVISION)
        assert _revision(engine) == REVISION
        assert _data(engine) == before
        assert _columns(engine) == old_columns
        expected_keys = sorted(
            [key for key in old_keys if key[1] != "clients"]
            + [(("client_id", "company_id"), "clients", ("id", "company_id"), "NO ACTION")]
        )
        assert _keys(engine) == expected_keys
        named = [key["name"] for key in inspect(engine).get_foreign_keys(TABLE)]
        assert named.count(KEY) == 1
        indexes = _indexes(engine)
        assert indexes == old_indexes | {INDEX: ["company_id", "client_id"]}
        uniques = {
            unique["name"]: unique["column_names"]
            for unique in inspect(engine).get_unique_constraints(TABLE)
        }
        assert uniques["uq_communications_message_scope"] == [
            "company_id",
            "matter_id",
            "external_message_id",
        ]
        assert database_foreign_key_gaps(inspect(engine), table_names={TABLE, CHILD}) == ()

        # What every writer may still do.
        _insert(engine, company_id=seeded.firm_a, client_id=seeded.own, matter_id=seeded.matter)
        _insert(engine, company_id=seeded.firm_a, client_id=None, matter_id=seeded.matter)
        _run(
            engine,
            "UPDATE communications SET client_id = :client WHERE id = :id",
            client=seeded.own,
            id=seeded.none_row,
        )

        # What no writer may do, whoever it is.
        with pytest.raises(IntegrityError) as crossing_insert:
            _insert(
                engine,
                company_id=seeded.firm_a,
                client_id=seeded.foreign,
                matter_id=seeded.matter,
            )
        if kind == "postgres":
            assert crossing_insert.value.orig.diag.constraint_name == KEY
        with pytest.raises(IntegrityError):
            _insert(
                engine,
                company_id=seeded.firm_a,
                client_id=str(uuid4()),
                matter_id=seeded.matter,
            )
        _refused_by_the_key(
            engine,
            "UPDATE communications SET client_id = :client WHERE id = :id",
            client=seeded.foreign,
            id=seeded.own_row,
        )
        _refused_by_the_key(
            engine,
            "UPDATE communications SET company_id = :company WHERE id = :id",
            company=seeded.firm_b,
            id=seeded.own_row,
        )
        _refused_by_the_key(
            engine,
            "UPDATE clients SET company_id = :company WHERE id = :id",
            company=seeded.firm_b,
            id=seeded.own,
        )
        with engine.connect() as connection:
            assert connection.execute(text(CROSS_FIRM_COMMUNICATION_CLIENTS_SQL)).all() == []

        # Delete behaviour: a named client stays; one nobody names may go.
        _refused_by_the_key(engine, "DELETE FROM clients WHERE id = :id", id=seeded.own)
        _run(engine, "DELETE FROM clients WHERE id = :id", id=seeded.spare)

        with pytest.raises(RuntimeError) as refused:
            command.downgrade(config, PREVIOUS)
        assert str(refused.value) == REFUSAL
        assert _revision(engine) == REVISION
        assert _keys(engine) == expected_keys and _indexes(engine) == indexes

        # Removing the whole firm still takes its clients and communications.
        _run(engine, "DELETE FROM companies WHERE id = :id", id=seeded.firm_a)
        with engine.connect() as connection:
            assert connection.scalar(text("SELECT count(*) FROM communications")) == 0
            assert connection.scalar(text(f"SELECT count(*) FROM {CHILD}")) == 0
            assert connection.execute(text("SELECT id FROM clients")).scalars().all() == [
                seeded.foreign
            ]


def test_the_sqlite_rebuild_refuses_to_run_with_foreign_keys_enforced(tmp_path, monkeypatch):
    """The table rebuild drops ``communications``; with foreign keys on, that
    drop would cascade into the rows that reference it."""
    with fresh_engine("sqlite", tmp_path) as engine:
        config = migration_config(engine, monkeypatch)
        command.upgrade(config, PREVIOUS)
        _enforce_foreign_keys(engine)
        seeded = _seed(engine)
        _clear_crossing(engine, seeded)
        before, old_keys = _data(engine), _keys(engine)

        def enforce(dbapi_connection, _record) -> None:
            dbapi_connection.execute("PRAGMA foreign_keys=ON")

        # Every pool, so the migration's own connection enforces them too.
        event.listen(Pool, "connect", enforce)
        try:
            with pytest.raises(RuntimeError) as refused:
                command.upgrade(config, REVISION)
        finally:
            event.remove(Pool, "connect", enforce)
        assert str(refused.value) == SQLITE_ENFORCED_REFUSAL
        assert (_data(engine), _keys(engine), _revision(engine)) == (before, old_keys, PREVIOUS)

        command.upgrade(config, REVISION)
        assert _revision(engine) == REVISION
        assert _data(engine) == before


@pytest.mark.postgres
def test_a_request_that_read_clients_and_then_writes_a_communication_does_not_deadlock(
    tmp_path, monkeypatch
):
    """Forced interleaving of the release migration with a live request.

    The request does what the send path does: read the client, then insert the
    communication. It holds its read of ``clients`` while the migration starts.
    The migration must wait for it without holding anything the request needs
    next, so the request's insert completes and the migration follows. A
    migration that locks ``communications`` first and ``clients`` only later
    (to drop the old key) deadlocks here, and PostgreSQL aborts one side.
    """
    with fresh_engine("postgres", tmp_path) as engine:
        config = migration_config(engine, monkeypatch)
        command.upgrade(config, PREVIOUS)
        seeded = _seed(engine)
        _clear_crossing(engine, seeded)

        outcome: dict[str, object] = {}

        def migrate() -> None:
            try:
                command.upgrade(config, REVISION)
                outcome["migration"] = "upgraded"
            except Exception as error:
                # Reported by the final assertion. Anything that is not an
                # Exception leaves ``outcome`` empty, which it rejects too.
                outcome["migration"] = error

        request = engine.connect()
        transaction = request.begin()
        worker = threading.Thread(target=migrate, name="firm-key-migration")
        try:
            request.exec_driver_sql("SET LOCAL lock_timeout = '20s'")
            request_pid = request.exec_driver_sql("SELECT pg_backend_pid()").scalar_one()
            assert request.execute(
                text("SELECT company_id FROM clients WHERE id = :id"), {"id": seeded.own}
            ).scalar_one() == seeded.firm_a

            worker.start()
            blocked_on = None
            with engine.connect().execution_options(isolation_level="AUTOCOMMIT") as observer:
                deadline = time.monotonic() + 30
                while blocked_on is None and time.monotonic() < deadline:
                    blocked_on = observer.execute(
                        text(
                            "SELECT l.relation::regclass::text FROM pg_locks AS l "
                            "WHERE NOT l.granted AND l.locktype = 'relation' "
                            "AND :request = ANY(pg_blocking_pids(l.pid))"
                        ),
                        {"request": request_pid},
                    ).scalar()
                    if blocked_on is None:
                        assert worker.is_alive(), outcome
                        time.sleep(0.02)
            assert blocked_on == "clients", (blocked_on, outcome)

            written = str(uuid4())
            now = datetime.now(UTC)
            request.execute(
                text(
                    "INSERT INTO communications (id, company_id, matter_id, client_id, "
                    "direction, channel, body, status, occurred_at, created_at, updated_at) "
                    "VALUES (:id, :company, :matter, :client, 'outbound', 'email', "
                    "'Sent while the release migrated.', 'sent', :ts, :ts, :ts)"
                ),
                {
                    "id": written,
                    "company": seeded.firm_a,
                    "matter": seeded.matter,
                    "client": seeded.own,
                    "ts": now,
                },
            )
            transaction.commit()
        finally:
            if transaction.is_active:
                transaction.rollback()
            request.close()
            if worker.is_alive() or worker.ident is not None:
                worker.join(timeout=120)
        assert not worker.is_alive()
        assert outcome == {"migration": "upgraded"}, outcome
        assert _revision(engine) == REVISION
        with engine.connect() as connection:
            assert connection.execute(
                text("SELECT company_id, client_id FROM communications WHERE id = :id"),
                {"id": written},
            ).one() == (seeded.firm_a, seeded.own)
        assert (("client_id", "company_id"), "clients", ("id", "company_id")) in {
            key[:3] for key in _keys(engine)
        }


@pytest.fixture(scope="module")
def _migrated_template_db(tmp_path_factory: pytest.TempPathFactory) -> Path:
    """For this module, the application's database one revision before the key.

    Overrides the session template from ``conftest.py`` for the reader test
    below, the only test here that asks for ``client``: the current
    application runs against the schema production has until this migration
    succeeds, which can still hold a cross-firm row.
    """
    template = tmp_path_factory.mktemp("caseops-schema-before-firm-key") / "template.db"
    url = f"sqlite+pysqlite:///{template.as_posix()}"
    guarded = {
        "CASEOPS_ENV": "local",
        "CASEOPS_DATABASE_URL": url,
        "CASEOPS_AUTH_SECRET": "test-secret-should-be-at-least-32-bytes",
        "CASEOPS_AUTO_MIGRATE": "false",
    }
    previous = {key: os.environ.get(key) for key in guarded}
    os.environ.update(guarded)
    get_settings.cache_clear()
    clear_engine_cache()
    try:
        command.upgrade(_alembic_config(url), PREVIOUS)
        # Migration 20261221_0001 added nullable matter/hearing columns after
        # PREVIOUS; project only those nullable columns so today's app can run
        # against the pre-firm-key communications schema without altering
        # communications or alembic_version.
        from sqlalchemy import create_engine as _create_engine

        tmp_engine = _create_engine(url)
        try:
            with tmp_engine.begin() as conn:
                conn.execute(text("ALTER TABLE matters ADD COLUMN item_number VARCHAR(80)"))
                conn.execute(
                    text("ALTER TABLE matter_hearings ADD COLUMN court_number VARCHAR(80)")
                )
                conn.execute(text("ALTER TABLE matter_hearings ADD COLUMN item_number VARCHAR(80)"))
                conn.execute(text("ALTER TABLE matter_hearings ADD COLUMN cause_list_notes TEXT"))
                # Migration 20261228_0001 added additive Pine Labs billing/wallet
                # and UPI AutoPay mandate columns queried during entitlement checks.
                conn.execute(text("ALTER TABLE billing_accounts ADD COLUMN pan VARCHAR(20)"))
                conn.execute(
                    text("ALTER TABLE billing_accounts ADD COLUMN billing_state VARCHAR(80)")
                )
                conn.execute(
                    text("ALTER TABLE billing_accounts ADD COLUMN billing_state_code VARCHAR(4)")
                )
                conn.execute(
                    text(
                        "ALTER TABLE billing_accounts ADD COLUMN provider_customer_id VARCHAR(255)"
                    )
                )
                conn.execute(
                    text(
                        "ALTER TABLE billing_accounts ADD COLUMN wallet_balance_minor INTEGER "
                        "NOT NULL DEFAULT 0"
                    )
                )
                conn.execute(
                    text(
                        "ALTER TABLE billing_accounts ADD COLUMN billing_mode VARCHAR(32) "
                        "NOT NULL DEFAULT 'subscription'"
                    )
                )
                conn.execute(
                    text(
                        "ALTER TABLE billing_accounts ADD COLUMN low_balance_alert_minor INTEGER "
                        "NOT NULL DEFAULT 25000"
                    )
                )
                conn.execute(
                    text("ALTER TABLE billing_subscriptions ADD COLUMN mandate_status VARCHAR(32)")
                )
                conn.execute(
                    text(
                        "ALTER TABLE billing_subscriptions ADD COLUMN mandate_payment_mode "
                        "VARCHAR(32)"
                    )
                )
                conn.execute(
                    text(
                        "ALTER TABLE billing_subscriptions ADD COLUMN mandate_max_amount_minor "
                        "INTEGER"
                    )
                )
                conn.execute(
                    text(
                        "ALTER TABLE billing_subscriptions ADD COLUMN mandate_next_debit_at "
                        "DATETIME"
                    )
                )
                conn.execute(
                    text(
                        "ALTER TABLE billing_subscriptions ADD COLUMN mandate_last_debited_at "
                        "DATETIME"
                    )
                )
        finally:
            tmp_engine.dispose()
    finally:
        clear_engine_cache()
        for key, value in previous.items():
            if value is None:
                os.environ.pop(key, None)
            else:
                os.environ[key] = value
        get_settings.cache_clear()
    return template


def test_before_the_key_a_stored_cross_firm_row_is_found_and_its_readers_show_nothing_else(
    client: TestClient, firms: SimpleNamespace,
) -> None:
    """The state the unchecked writers could leave behind, on its own schema.

    The audit query must find exactly that row. No reader resolves
    ``client_id`` to a client record: firm A's list and timeline return the id
    firm A supplied and nothing of firm B's client, and firm B's client
    profile shows nothing of firm A's row. The same database then stops the
    migration, which changes nothing.
    """
    from caseops_api.db.session import get_session_factory

    own = tenant_scope._create_client(client, firms.headers_a, "Firm A Client")
    with get_session_factory()() as session:
        assert session.scalar(text("SELECT version_num FROM alembic_version")) == PREVIOUS
        rows = [
            Communication(
                company_id=firms.company_a,
                matter_id=firms.matter,
                client_id=client_id,
                channel="note",
                subject=subject,
                body="Stored before the writers checked the client.",
            )
            for client_id, subject in (
                (firms.foreign_client, "points across firms"),
                (own, "own client"),
                (None, "no client"),
            )
        ]
        session.add_all(rows)
        session.commit()
        crossing = rows[0].id
        found = session.execute(text(CROSS_FIRM_COMMUNICATION_CLIENTS_SQL)).mappings().all()

    assert [dict(row) | {"created_at": None} for row in found] == [
        {
            "communication_id": crossing,
            "communication_company_id": firms.company_a,
            "matter_id": firms.matter,
            "client_id": firms.foreign_client,
            "client_company_id": firms.company_b,
            "created_by_membership_id": None,
            "created_at": None,
        }
    ]

    listing = client.get(firms.path, headers=firms.headers_a)
    timeline = client.get(f"{firms.path}/timeline", headers=firms.headers_a)
    assert listing.status_code == timeline.status_code == 200
    assert len(listing.json()["communications"]) == 3
    for response in (listing, timeline):
        assert tenant_scope.FOREIGN_CLIENT_NAME not in response.text
        assert tenant_scope.FOREIGN_CLIENT_EMAIL not in response.text
    # Firm A cannot turn the id into a record, and firm B's own client page
    # and Matter surface show nothing of firm A's communication.
    assert client.get(
        f"/api/clients/{firms.foreign_client}", headers=firms.headers_a,
    ).status_code == 404
    assert client.get(firms.path, headers=firms.headers_b).status_code == 404
    profile = client.get(f"/api/clients/{firms.foreign_client}", headers=firms.headers_b)
    assert profile.status_code == 200, profile.text
    assert "points across firms" not in profile.text
    assert crossing not in profile.text

    with get_session_factory()() as session:
        before = session.execute(
            text("SELECT id, client_id FROM communications ORDER BY id")
        ).all()
    with pytest.raises(RuntimeError) as blocked:
        command.upgrade(_alembic_config(get_settings().database_url), REVISION)
    assert str(blocked.value).startswith(BLOCKED), str(blocked.value)
    assert str(blocked.value).endswith(f"Communication ids: {crossing}.")
    with get_session_factory()() as session:
        assert session.scalar(text("SELECT version_num FROM alembic_version")) == PREVIOUS
        assert session.execute(
            text("SELECT id, client_id FROM communications ORDER BY id")
        ).all() == before
