"""Add durable tenant-scoped ai_async_jobs queue table for long-running AI and sync flows.

Revision ID: 20261226_0001
Revises: 20261223_0002
DATA-GOVERNANCE-MAP: updated
Map: docs/ip-implementation/DATA_GOVERNANCE_MAP.yaml.

Creates ``ai_async_jobs`` with composite tenant foreign keys, check constraints,
and selective indexes so recommendations (forum, authority, remedy,
next_best_action, litigation_strategy), draft generation, hearing packs,
matter file Q&A, contract intelligence, brief analysis, and heavy official
portal syncs execute durably in ``caseops-ai-jobs`` (600 s timeout) without
blocking HTTP requests past 90 s / 120 s deadlines.

MIGRATION-LOCK-RISK: acknowledged. New table is empty on creation; no existing
table is locked or rewritten.
MIGRATION-ROLLBACK: restore-forward. Downgrade refuses before any DDL so
in-flight and historical async job records are preserved.
"""

from __future__ import annotations

import sqlalchemy as sa

from alembic import op

revision = "20261226_0001"
down_revision = "20261223_0002"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    if "ai_async_jobs" in inspector.get_table_names():
        return

    op.create_table(
        "ai_async_jobs",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("company_id", sa.String(length=36), nullable=False),
        sa.Column("matter_id", sa.String(length=36), nullable=True),
        sa.Column("created_by_membership_id", sa.String(length=36), nullable=True),
        sa.Column("kind", sa.String(length=64), nullable=False),
        sa.Column("resource_id", sa.String(length=64), nullable=True),
        sa.Column("dedupe_key", sa.String(length=64), nullable=False),
        sa.Column(
            "status",
            sa.String(length=24),
            nullable=False,
            server_default="queued",
        ),
        sa.Column(
            "progress_stage",
            sa.String(length=48),
            nullable=False,
            server_default="queued",
        ),
        sa.Column(
            "progress_pct",
            sa.Integer(),
            nullable=False,
            server_default=sa.text("0"),
        ),
        sa.Column(
            "stage_label",
            sa.String(length=240),
            nullable=False,
            server_default="Queued for background processing",
        ),
        sa.Column(
            "request_payload_json",
            sa.Text(),
            nullable=False,
            server_default="{}",
        ),
        sa.Column(
            "no_paid_providers",
            sa.Boolean(),
            nullable=False,
            server_default=sa.false(),
        ),
        sa.Column("result_resource_type", sa.String(length=64), nullable=True),
        sa.Column("result_resource_id", sa.String(length=64), nullable=True),
        sa.Column("result_json", sa.Text(), nullable=True),
        sa.Column("error_http_status", sa.Integer(), nullable=True),
        sa.Column("error_code", sa.String(length=64), nullable=True),
        sa.Column("error_problem_type", sa.String(length=64), nullable=True),
        sa.Column("error_detail", sa.Text(), nullable=True),
        sa.Column(
            "attempt_count",
            sa.Integer(),
            nullable=False,
            server_default=sa.text("0"),
        ),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("started_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("completed_at", sa.DateTime(timezone=True), nullable=True),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("id", "company_id", name="uq_ai_async_jobs_id_company"),
        sa.ForeignKeyConstraint(["company_id"], ["companies.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["matter_id"], ["matters.id"], ondelete="SET NULL"),
        sa.ForeignKeyConstraint(
            ["created_by_membership_id"],
            ["company_memberships.id"],
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(
            ["matter_id", "company_id"],
            ["matters.id", "matters.company_id"],
            name="fk_ai_async_jobs_matter_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        sa.ForeignKeyConstraint(
            ["created_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_ai_async_jobs_creator_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        sa.CheckConstraint(
            "status in ('queued', 'running', 'completed', 'failed', 'cancelled')",
            name="ck_ai_async_jobs_status",
        ),
        sa.CheckConstraint(
            "kind in ("
            "'recommendation_generate', 'draft_generate', 'hearing_pack_generate', "
            "'matter_file_qa', 'contract_clauses_extract', 'contract_obligations_extract', "
            "'contract_playbook_compare', 'brief_analysis', 'matter_summary_regenerate', "
            "'official_cause_list_sync', 'ip_official_feeds_sync', "
            "'legal_update_source_sync', 'bulk_order_import'"
            ")",
            name="ck_ai_async_jobs_kind",
        ),
        sa.CheckConstraint(
            "progress_pct >= 0 AND progress_pct <= 100",
            name="ck_ai_async_jobs_progress_pct",
        ),
    )
    op.create_index(
        "ix_ai_async_jobs_status_created",
        "ai_async_jobs",
        ["status", "created_at"],
        unique=False,
    )
    op.create_index(
        "ix_ai_async_jobs_company_dedupe_status",
        "ai_async_jobs",
        ["company_id", "dedupe_key", "status"],
        unique=False,
    )
    op.create_index(
        "ix_ai_async_jobs_company_kind_created",
        "ai_async_jobs",
        ["company_id", "kind", "created_at"],
        unique=False,
    )
    op.create_index(
        "ix_fk_ai_async_jobs_matter_company",
        "ai_async_jobs",
        ["matter_id", "company_id"],
        unique=False,
    )
    op.create_index(
        "ix_fk_ai_async_jobs_creator_company",
        "ai_async_jobs",
        ["created_by_membership_id", "company_id"],
        unique=False,
    )


def downgrade() -> None:
    raise RuntimeError("ai_async_jobs migration is restore-forward only.")
