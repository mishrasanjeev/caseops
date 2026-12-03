"""Migration 20261202_0001 lets an assistant conversation be deleted by its owner.

Bug-006 (Ram, 2026-12-02): deleting a conversation removes it from its owner's
workspace (status ``deleted``) and destroys nothing. The upgrade only widens the
status CHECK constraint: every retained conversation keeps its row (SQLite
rebuilds the table), the database admits ``deleted`` and still refuses any
other status, and the downgrade refuses before any DDL so a deleted
conversation can never be resurrected or refused by a narrower constraint.
"""

from datetime import UTC, datetime, timedelta
from uuid import uuid4

import pytest
from sqlalchemy import MetaData, Table, inspect, select, text
from sqlalchemy.exc import IntegrityError

from alembic import command
from tests.test_platform_console_migration import KINDS, fresh_engine, migration_config
from tests.test_postgres_validation import _seed_company, _seed_membership

PREVIOUS = "20261129_0001"
REVISION = "20261202_0001"
STAMP = datetime(2026, 12, 2, tzinfo=UTC)
REFUSAL = (
    "Assistant conversation deletion is restore-forward only; narrowing the status "
    "constraint would refuse or resurrect conversations their owners deleted."
)


def _rows(engine):
    with engine.connect() as connection:
        sessions = Table("assistant_sessions", MetaData(), autoload_with=connection)
        return connection.execute(select(sessions).order_by(sessions.c.title)).all()


def _shape(engine):
    schema = inspect(engine)
    return {
        "columns": [
            {**column, "type": str(column["type"])}
            for column in schema.get_columns("assistant_sessions")
        ],
        "indexes": sorted(schema.get_indexes("assistant_sessions"), key=lambda i: i["name"]),
        "foreign_keys": sorted(
            schema.get_foreign_keys("assistant_sessions"), key=lambda f: f["name"] or ""
        ),
    }


def _insert(engine, *, company_id: str, membership_id: str, title: str, status: str) -> None:
    with engine.begin() as connection:
        connection.execute(
            text(
                "INSERT INTO assistant_sessions (id, company_id, created_by_membership_id, title, "
                "status, version, policy_version, policy_snapshot_json, retention_expires_at, "
                "archived_at, created_at, updated_at) VALUES (:id, :company, :member, :title, "
                ":status, 1, 1, '{}', :retain, NULL, :ts, :ts)"
            ),
            {
                "id": str(uuid4()),
                "company": company_id,
                "member": membership_id,
                "title": title,
                "status": status,
                "retain": STAMP + timedelta(days=45),
                "ts": STAMP,
            },
        )


@pytest.mark.parametrize("kind", KINDS)
def test_deleted_status_keeps_rows_is_admitted_and_downgrade_refuses(
    kind, tmp_path, monkeypatch,
):
    with fresh_engine(kind, tmp_path) as engine:
        config = migration_config(engine, monkeypatch)
        command.upgrade(config, PREVIOUS)
        with engine.begin() as connection:
            from sqlalchemy.orm import Session

            with Session(bind=connection) as session:
                company_id = _seed_company(session)
                membership_id = _seed_membership(session, company_id)
                session.flush()
        for title, status in (("Retained active", "active"), ("Retained archived", "archived")):
            _insert(engine, company_id=company_id, membership_id=membership_id, title=title,
                    status=status)
        # The defect's boundary: before the upgrade the database refuses 'deleted'.
        with pytest.raises(IntegrityError):
            _insert(engine, company_id=company_id, membership_id=membership_id,
                    title="Too early", status="deleted")
        before_rows, before_shape = _rows(engine), _shape(engine)
        assert [row.status for row in before_rows] == ["active", "archived"]

        command.upgrade(config, REVISION)
        assert _rows(engine) == before_rows
        assert _shape(engine) == before_shape
        _insert(engine, company_id=company_id, membership_id=membership_id,
                title="Removed by owner", status="deleted")
        with pytest.raises(IntegrityError):
            _insert(engine, company_id=company_id, membership_id=membership_id,
                    title="Invented status", status="destroyed")

        after_rows = _rows(engine)
        with pytest.raises(RuntimeError) as refused:
            command.downgrade(config, PREVIOUS)
        assert str(refused.value) == REFUSAL
        assert _rows(engine) == after_rows
        with engine.connect() as connection:
            assert connection.scalar(text("SELECT version_num FROM alembic_version")) == REVISION
