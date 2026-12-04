"""Migration 20261203_0040: retained removal columns on matter_attachments.

Additive and backward compatible (FT-136): every existing document keeps its
row and reads as current; code released before the migration keeps inserting
and reading attachments; the removal member is a SET NULL foreign key with an
index; the downgrade refuses. Runs on SQLite and (with -m postgres) PostgreSQL.
"""

from __future__ import annotations

from datetime import UTC, datetime
from uuid import uuid4

import pytest
from sqlalchemy import MetaData, Table, inspect, select, text
from sqlalchemy.orm import Session

from alembic import command
from tests.test_platform_console_migration import KINDS, fresh_engine, migration_config
from tests.test_postgres_validation import _seed_company, _seed_matter, _seed_membership

PREVIOUS = "20261202_0001"
REVISION = "20261203_0040"
REFUSAL = (
    "Matter document removal is restore-forward only; dropping it would return "
    "deleted documents to every list, search and retrieval."
)
OLD_COLUMNS = (
    "id, matter_id, uploaded_by_membership_id, original_filename, storage_key, "
    "content_type, size_bytes, sha256_hex, native_local_processing_only, "
    "processing_status, extracted_char_count, notice_currency, notice_reply_required, "
    "notice_reply_sent, notice_document_role, created_at"
)


def _insert_old_shape(engine, *, matter_id: str, membership_id: str, name: str) -> str:
    # Exactly the columns code released before this migration writes.
    attachment_id = str(uuid4())
    with engine.begin() as connection:
        connection.execute(
            text(
                f"INSERT INTO matter_attachments ({OLD_COLUMNS}) VALUES (:id, :matter, "
                ":member, :name, :key, 'text/plain', 10, :sha, false, 'indexed', 10, 'INR', "
                "false, false, 'notice', :ts)"
            ),
            {
                "id": attachment_id,
                "matter": matter_id,
                "member": membership_id,
                "name": name,
                "key": f"key-{attachment_id}",
                "sha": "0" * 64,
                "ts": datetime.now(UTC),
            },
        )
    return attachment_id


def _rows(engine):
    with engine.connect() as connection:
        table = Table("matter_attachments", MetaData(), autoload_with=connection)
        old = [table.c[name.strip()] for name in OLD_COLUMNS.split(",")]
        return connection.execute(select(*old).order_by(table.c.original_filename)).all()


@pytest.mark.parametrize("kind", KINDS)
def test_removal_columns_are_additive_backward_compatible_and_restore_forward(
    kind, tmp_path, monkeypatch
):
    with fresh_engine(kind, tmp_path) as engine:
        config = migration_config(engine, monkeypatch)
        command.upgrade(config, PREVIOUS)
        with engine.begin() as connection, Session(bind=connection) as session:
            company_id = _seed_company(session)
            membership_id = _seed_membership(session, company_id)
            matter_id = _seed_matter(session, company_id)
            session.flush()
        _insert_old_shape(engine, matter_id=matter_id, membership_id=membership_id, name="a.txt")
        before = _rows(engine)

        command.upgrade(config, REVISION)
        assert _rows(engine) == before
        schema = inspect(engine)
        columns = {column["name"]: column for column in schema.get_columns("matter_attachments")}
        for name in ("removed_at", "removed_by_membership_id", "removal_reason"):
            assert columns[name]["nullable"] is True, name
        foreign_keys = {
            tuple(fk["constrained_columns"]): fk
            for fk in schema.get_foreign_keys("matter_attachments")
        }
        removed_by = foreign_keys[("removed_by_membership_id",)]
        assert removed_by["referred_table"] == "company_memberships"
        assert (removed_by.get("options") or {}).get("ondelete", "").upper() == "SET NULL"
        indexes = {index["name"]: index for index in schema.get_indexes("matter_attachments")}
        assert indexes["ix_matter_attachments_removed_by_membership_id"]["column_names"] == [
            "removed_by_membership_id"
        ]
        assert "ix_matter_attachments_removed" in indexes
        with engine.connect() as connection:
            assert connection.execute(
                text("SELECT count(*) FROM matter_attachments WHERE removed_at IS NULL")
            ).scalar_one() == 1

        # Old code keeps writing the table it knows.
        _insert_old_shape(engine, matter_id=matter_id, membership_id=membership_id, name="b.txt")
        # Deleting the removing member keeps the removal evidence.
        with engine.begin() as connection:
            connection.execute(
                text(
                    "UPDATE matter_attachments SET removed_at = :ts, "
                    "removed_by_membership_id = :member, removal_reason = 'Wrong matter' "
                    "WHERE original_filename = 'a.txt'"
                ),
                {"ts": datetime.now(UTC), "member": membership_id},
            )
        after = _rows(engine)
        assert len(after) == 2

        with pytest.raises(RuntimeError) as refused:
            command.downgrade(config, PREVIOUS)
        assert str(refused.value) == REFUSAL
        assert _rows(engine) == after
        with engine.connect() as connection:
            assert connection.scalar(text("SELECT version_num FROM alembic_version")) == REVISION
