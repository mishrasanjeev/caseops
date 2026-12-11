"""Attachment setup for the dated document protocol fixtures."""

import json
from uuid import uuid4

import sqlalchemy as sa
from alembic.migration import MigrationContext
from alembic.operations import Operations
from alembic.script import ScriptDirectory
from sqlalchemy import event, inspect, text
from sqlalchemy.orm import Load, sessionmaker
from sqlalchemy.sql.selectable import Select

from caseops_api.db.models import MatterAttachment, utcnow

NATIVE_ATTACHMENT_COLUMN = "native_local_processing_only"
# Matter document removal (20261203_0040) added these; dated protocol schemas
# predate them, so historical loads must not select them either.
REMOVAL_ATTACHMENT_COLUMNS = ("removed_at", "removed_by_membership_id", "removal_reason")
REMOVAL_MIGRATION = "20261203_0040"
# Outside Counsel Enhancement §7 (20261210_0002) added these nullable columns
# to matter_attachments; dated protocol schemas predate them as well.
OUTSIDE_COUNSEL_ATTACHMENT_COLUMNS = (
    "outside_counsel_task_id",
    "outside_counsel_id",
    "oc_review_status",
    "oc_submission_version",
    "oc_submitted_at",
)
HISTORICAL_ATTACHMENT_LOAD = (
    Load(MatterAttachment)
    .defer(MatterAttachment.native_local_processing_only, raiseload=True)
    .defer(MatterAttachment.removed_at, raiseload=True)
    .defer(MatterAttachment.removed_by_membership_id, raiseload=True)
    .defer(MatterAttachment.removal_reason, raiseload=True)
    .defer(MatterAttachment.outside_counsel_task_id, raiseload=True)
    .defer(MatterAttachment.outside_counsel_id, raiseload=True)
    .defer(MatterAttachment.oc_review_status, raiseload=True)
    .defer(MatterAttachment.oc_submission_version, raiseload=True)
    .defer(MatterAttachment.oc_submitted_at, raiseload=True)
)


def ignore_document_removal(monkeypatch):
    """Run today's ORM against a schema from before matter document removal.

    The removal criteria (``db/matter_document_visibility.py``) name
    ``removed_at``, which a dated protocol schema does not have. These protocol
    tests never delete a document, so the criteria would hide nothing; the
    removal guard itself is proven by the document removal tests.
    """
    from caseops_api.db import matter_document_visibility

    monkeypatch.setattr(matter_document_visibility, "_CRITERIA", ())


def seed_historical_attachment(
    session, *, matter_id, uploaded_by_membership_id, original_filename,
    storage_key, content_type, size_bytes, sha256_hex, document_type=None,
):
    """Write the exact pre-provenance columns without using today's ORM defaults."""
    attachment_id = str(uuid4())
    session.flush()
    session.execute(text("""
        INSERT INTO matter_attachments (
            id, matter_id, uploaded_by_membership_id, original_filename,
            storage_key, content_type, size_bytes, sha256_hex, document_type,
            processing_status, extracted_char_count, notice_currency,
            notice_reply_required, notice_reply_sent, notice_document_role, created_at
        ) VALUES (
            :id, :matter_id, :uploader, :filename, :storage_key, :content_type,
            :size_bytes, :sha256_hex, :document_type,
            'pending', 0, 'INR', false, false, 'notice', :created_at
        )
    """), {
        "id": attachment_id, "matter_id": matter_id, "uploader": uploaded_by_membership_id,
        "filename": original_filename, "storage_key": storage_key, "content_type": content_type,
        "size_bytes": size_bytes, "sha256_hex": sha256_hex, "document_type": document_type,
        "created_at": utcnow(),
    })
    return attachment_id


def historical_attachment_sessions(engine):
    """Defer the absent column only in the frozen worker's own Sessions."""
    factory = sessionmaker(bind=engine, expire_on_commit=False)

    def load_historical_attachment(state):
        if not state.is_select or not isinstance(state.statement, Select):
            return
        if any(
            row.get("entity") is MatterAttachment and row.get("expr") is MatterAttachment
            for row in state.statement.column_descriptions
        ):
            state.statement = state.statement.options(HISTORICAL_ATTACHMENT_LOAD)

    event.listen(factory, "do_orm_execute", load_historical_attachment)
    return factory


def project_current_worker_attachment_column(engine, cfg, *, historical_revision):
    """Use the real new columns only for current-worker tests of an older protocol.

    Today's worker reads every current attachment column, so later additive
    migrations are projected: the native-processing flag, the matter document
    removal fields, and the nullable outside-counsel review linkage fields.
    """
    revision_sql = text("SELECT version_num FROM alembic_version")
    scripts = ScriptDirectory.from_config(cfg)
    migration = scripts.get_revision("20261108_0003")
    removal = scripts.get_revision(REMOVAL_MIGRATION)
    with engine.begin() as connection:
        assert connection.dialect.name == "postgresql"
        revision = connection.scalar(revision_sql)
        assert revision == historical_revision
        before = {
            column["name"] for column in inspect(connection).get_columns("matter_attachments")
        }
        assert NATIVE_ATTACHMENT_COLUMN not in before
        assert not before & set(REMOVAL_ATTACHMENT_COLUMNS)
        assert not before & set(OUTSIDE_COUNSEL_ATTACHMENT_COLUMNS)
        with Operations.context(MigrationContext.configure(connection)) as ops:
            migration.module.upgrade()
            removal.module.upgrade()
            ops.add_column(
                "matter_attachments",
                sa.Column("outside_counsel_task_id", sa.String(length=36), nullable=True),
            )
            ops.add_column(
                "matter_attachments",
                sa.Column("outside_counsel_id", sa.String(length=36), nullable=True),
            )
            ops.add_column(
                "matter_attachments",
                sa.Column("oc_review_status", sa.String(length=24), nullable=True),
            )
            ops.add_column(
                "matter_attachments",
                sa.Column("oc_submission_version", sa.Integer(), nullable=True),
            )
            ops.add_column(
                "matter_attachments",
                sa.Column("oc_submitted_at", sa.DateTime(timezone=True), nullable=True),
            )
        after = {
            column["name"]: column
            for column in inspect(connection).get_columns("matter_attachments")
        }
        assert set(after) == before | {
            NATIVE_ATTACHMENT_COLUMN,
            *REMOVAL_ATTACHMENT_COLUMNS,
            *OUTSIDE_COUNSEL_ATTACHMENT_COLUMNS,
        }
        assert after[NATIVE_ATTACHMENT_COLUMN]["nullable"] is False
        assert str(after[NATIVE_ATTACHMENT_COLUMN]["type"]) == "BOOLEAN"
        retained_native = connection.scalar(text(
            "SELECT count(*) FROM matter_attachments WHERE native_local_processing_only"
        ))
        assert retained_native == 0
        retained_revision = connection.scalar(revision_sql)
        assert retained_revision == historical_revision
    print(json.dumps({
        "event": "fixture_current_worker_attachment_schema_projection",
        "historical_revision": historical_revision,
        "projected_migration": migration.revision,
        "projected_removal_migration": removal.revision,
        "projected_outside_counsel_columns": list(OUTSIDE_COUNSEL_ATTACHMENT_COLUMNS),
        "retained_catalogue_test": False,
    }))
