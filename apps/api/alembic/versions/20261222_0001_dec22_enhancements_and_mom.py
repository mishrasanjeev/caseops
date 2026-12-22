"""Add Dec 22 2026 additive tables for bulk order imports, active alerts, VC registry, official cause lists, and portfolio report columns.

Revision ID: 20261222_0001
Revises: 20261221_0001
DATA-GOVERNANCE-MAP: updated (adds 8 additive empty tables:
tracked_case_bulk_import_jobs, tracked_case_bulk_import_items,
workspace_alert_states, workspace_alert_party_aliases, court_vc_endpoints,
official_cause_list_snapshots, official_cause_list_entries, and
matter_portfolio_report_preferences).
MIGRATION-ROLLBACK: restore-forward - strictly additive empty tables with
composite tenant foreign keys and covering indexes; roll forward or restore
from backup instead of dropping schema in place.
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "20261222_0001"
down_revision = "20261221_0001"
branch_labels = None
depends_on = None


def _set_postgres_timeouts() -> None:
    if op.get_bind().dialect.name == "postgresql":
        op.execute(sa.text("SET LOCAL lock_timeout = '5s'"))
        op.execute(sa.text("SET LOCAL statement_timeout = '10min'"))


def upgrade() -> None:
    _set_postgres_timeouts()
    bind = op.get_bind()
    inspector = sa.inspect(bind)

    if not inspector.has_table("tracked_case_bulk_import_jobs"):
        op.create_table(
            "tracked_case_bulk_import_jobs",
            sa.Column("id", sa.String(length=36), nullable=False),
            sa.Column("company_id", sa.String(length=36), nullable=False),
            sa.Column("bookmark_id", sa.String(length=36), nullable=True),
            sa.Column("tracked_case_id", sa.String(length=36), nullable=False),
            sa.Column("matter_id", sa.String(length=36), nullable=False),
            sa.Column("initiated_by_membership_id", sa.String(length=36), nullable=True),
            sa.Column("status", sa.String(length=40), server_default="queued", nullable=False),
            sa.Column("total_files", sa.Integer(), server_default="0", nullable=False),
            sa.Column("processed_files", sa.Integer(), server_default="0", nullable=False),
            sa.Column("imported_files", sa.Integer(), server_default="0", nullable=False),
            sa.Column("duplicate_files", sa.Integer(), server_default="0", nullable=False),
            sa.Column("failed_files", sa.Integer(), server_default="0", nullable=False),
            sa.Column("review_required_files", sa.Integer(), server_default="0", nullable=False),
            sa.Column("error_summary", sa.Text(), nullable=True),
            sa.Column("started_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("completed_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
            sa.ForeignKeyConstraint(["company_id"], ["companies.id"], ondelete="CASCADE"),
            sa.ForeignKeyConstraint(
                ["bookmark_id"], ["tracked_case_bookmarks.id"], ondelete="SET NULL"
            ),
            sa.ForeignKeyConstraint(
                ["tracked_case_id"], ["tracked_cases.id"], ondelete="CASCADE"
            ),
            sa.ForeignKeyConstraint(["matter_id"], ["matters.id"], ondelete="CASCADE"),
            sa.ForeignKeyConstraint(
                ["initiated_by_membership_id"], ["company_memberships.id"], ondelete="SET NULL"
            ),
            sa.ForeignKeyConstraint(
                ["tracked_case_id", "company_id"],
                ["tracked_cases.id", "tracked_cases.company_id"],
                name="fk_tc_bulk_import_jobs_tracked_case_company",
                match="SIMPLE",
                initially="DEFERRED",
                deferrable=True,
            ),
            sa.ForeignKeyConstraint(
                ["matter_id", "company_id"],
                ["matters.id", "matters.company_id"],
                name="fk_tc_bulk_import_jobs_matter_company",
                match="SIMPLE",
                initially="DEFERRED",
                deferrable=True,
            ),
            sa.ForeignKeyConstraint(
                ["initiated_by_membership_id", "company_id"],
                ["company_memberships.id", "company_memberships.company_id"],
                name="fk_tc_bulk_import_jobs_actor_company",
                match="SIMPLE",
                initially="DEFERRED",
                deferrable=True,
            ),
            sa.PrimaryKeyConstraint("id"),
            sa.UniqueConstraint("id", "company_id", name="uq_tc_bulk_import_jobs_id_company"),
        )
        # MIGRATION-LOCK-RISK: acknowledged: new empty tracked_case_bulk_import_jobs table (0 rows)
        op.create_index(
            "ix_tc_bulk_import_jobs_company_bookmark",
            "tracked_case_bulk_import_jobs",
            ["company_id", "bookmark_id", "created_at"],
            unique=False,
        )
        # MIGRATION-LOCK-RISK: acknowledged: new empty tracked_case_bulk_import_jobs table (0 rows)
        op.create_index(
            "ix_tc_bulk_import_jobs_company_matter",
            "tracked_case_bulk_import_jobs",
            ["company_id", "matter_id", "created_at"],
            unique=False,
        )
        # MIGRATION-LOCK-RISK: acknowledged: new empty tracked_case_bulk_import_jobs table (0 rows)
        op.create_index(
            "ix_tc_bulk_import_jobs_bookmark",
            "tracked_case_bulk_import_jobs",
            ["bookmark_id"],
            unique=False,
        )
        # MIGRATION-LOCK-RISK: acknowledged: new empty tracked_case_bulk_import_jobs table (0 rows)
        op.create_index(
            "ix_fk_tc_bulk_import_jobs_tracked_case_company",
            "tracked_case_bulk_import_jobs",
            ["tracked_case_id", "company_id"],
            unique=False,
        )
        # MIGRATION-LOCK-RISK: acknowledged: new empty tracked_case_bulk_import_jobs table (0 rows)
        op.create_index(
            "ix_fk_tc_bulk_import_jobs_matter_company",
            "tracked_case_bulk_import_jobs",
            ["matter_id", "company_id"],
            unique=False,
        )
        # MIGRATION-LOCK-RISK: acknowledged: new empty tracked_case_bulk_import_jobs table (0 rows)
        op.create_index(
            "ix_fk_tc_bulk_import_jobs_actor_company",
            "tracked_case_bulk_import_jobs",
            ["initiated_by_membership_id", "company_id"],
            unique=False,
        )

    if not inspector.has_table("tracked_case_bulk_import_items"):
        op.create_table(
            "tracked_case_bulk_import_items",
            sa.Column("id", sa.String(length=36), nullable=False),
            sa.Column("company_id", sa.String(length=36), nullable=False),
            sa.Column("job_id", sa.String(length=36), nullable=False),
            sa.Column("matter_id", sa.String(length=36), nullable=False),
            sa.Column("tracked_case_update_id", sa.String(length=36), nullable=True),
            sa.Column("source_record_key", sa.String(length=240), nullable=False),
            sa.Column("dedup_key", sa.String(length=320), nullable=False),
            sa.Column("provider_name", sa.String(length=80), nullable=False),
            sa.Column("source_order_id", sa.String(length=240), nullable=True),
            sa.Column("source_url", sa.String(length=1024), nullable=True),
            sa.Column("source_title", sa.String(length=300), nullable=False),
            sa.Column("source_order_date", sa.Date(), nullable=True),
            sa.Column(
                "date_review_required",
                sa.Boolean(),
                server_default=sa.false(),
                nullable=False,
            ),
            sa.Column("status", sa.String(length=40), server_default="pending", nullable=False),
            sa.Column("attachment_id", sa.String(length=36), nullable=True),
            sa.Column("linked_court_order_id", sa.String(length=36), nullable=True),
            sa.Column("linked_hearing_id", sa.String(length=36), nullable=True),
            sa.Column("sequence_index", sa.Integer(), nullable=True),
            sa.Column("file_sha256", sa.String(length=64), nullable=True),
            sa.Column("provider_status_code", sa.Integer(), nullable=True),
            sa.Column("error_message", sa.Text(), nullable=True),
            sa.Column("retrieved_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
            sa.ForeignKeyConstraint(["company_id"], ["companies.id"], ondelete="CASCADE"),
            sa.ForeignKeyConstraint(
                ["job_id"], ["tracked_case_bulk_import_jobs.id"], ondelete="CASCADE"
            ),
            sa.ForeignKeyConstraint(["matter_id"], ["matters.id"], ondelete="CASCADE"),
            sa.ForeignKeyConstraint(
                ["tracked_case_update_id"], ["tracked_case_updates.id"], ondelete="SET NULL"
            ),
            sa.ForeignKeyConstraint(
                ["attachment_id"], ["matter_attachments.id"], ondelete="SET NULL"
            ),
            sa.ForeignKeyConstraint(
                ["linked_court_order_id"], ["matter_court_orders.id"], ondelete="SET NULL"
            ),
            sa.ForeignKeyConstraint(
                ["linked_hearing_id"], ["matter_hearings.id"], ondelete="SET NULL"
            ),
            sa.ForeignKeyConstraint(
                ["job_id", "company_id"],
                ["tracked_case_bulk_import_jobs.id", "tracked_case_bulk_import_jobs.company_id"],
                name="fk_tc_bulk_import_items_job_company",
                match="SIMPLE",
                initially="DEFERRED",
                deferrable=True,
            ),
            sa.ForeignKeyConstraint(
                ["matter_id", "company_id"],
                ["matters.id", "matters.company_id"],
                name="fk_tc_bulk_import_items_matter_company",
                match="SIMPLE",
                initially="DEFERRED",
                deferrable=True,
            ),
            sa.ForeignKeyConstraint(
                ["linked_hearing_id", "company_id"],
                ["matter_hearings.id", "matter_hearings.company_id"],
                name="fk_tc_bulk_import_items_hearing_company",
                match="SIMPLE",
                initially="DEFERRED",
                deferrable=True,
            ),
            sa.PrimaryKeyConstraint("id"),
            sa.UniqueConstraint("id", "company_id", name="uq_tc_bulk_import_items_id_company"),
        )
        # MIGRATION-LOCK-RISK: acknowledged: new empty tracked_case_bulk_import_items table (0 rows)
        op.create_index(
            "ix_tc_bulk_import_items_job",
            "tracked_case_bulk_import_items",
            ["job_id", "created_at"],
            unique=False,
        )
        # MIGRATION-LOCK-RISK: acknowledged: new empty tracked_case_bulk_import_items table (0 rows)
        op.create_index(
            "ix_tc_bulk_import_items_dedup",
            "tracked_case_bulk_import_items",
            ["company_id", "matter_id", "dedup_key"],
            unique=False,
        )
        # MIGRATION-LOCK-RISK: acknowledged: new empty tracked_case_bulk_import_items table (0 rows)
        op.create_index(
            "ix_tc_bulk_import_items_sha256",
            "tracked_case_bulk_import_items",
            ["company_id", "matter_id", "file_sha256"],
            unique=False,
        )
        # MIGRATION-LOCK-RISK: acknowledged: new empty tracked_case_bulk_import_items table (0 rows)
        op.create_index(
            "ix_tc_bulk_import_items_update",
            "tracked_case_bulk_import_items",
            ["tracked_case_update_id"],
            unique=False,
        )
        # MIGRATION-LOCK-RISK: acknowledged: new empty tracked_case_bulk_import_items table (0 rows)
        op.create_index(
            "ix_tc_bulk_import_items_attachment",
            "tracked_case_bulk_import_items",
            ["attachment_id"],
            unique=False,
        )
        # MIGRATION-LOCK-RISK: acknowledged: new empty tracked_case_bulk_import_items table (0 rows)
        op.create_index(
            "ix_tc_bulk_import_items_court_order",
            "tracked_case_bulk_import_items",
            ["linked_court_order_id"],
            unique=False,
        )
        # MIGRATION-LOCK-RISK: acknowledged: new empty tracked_case_bulk_import_items table (0 rows)
        op.create_index(
            "ix_fk_tc_bulk_import_items_job_company",
            "tracked_case_bulk_import_items",
            ["job_id", "company_id"],
            unique=False,
        )
        # MIGRATION-LOCK-RISK: acknowledged: new empty tracked_case_bulk_import_items table (0 rows)
        op.create_index(
            "ix_fk_tc_bulk_import_items_matter_company",
            "tracked_case_bulk_import_items",
            ["matter_id", "company_id"],
            unique=False,
        )
        # MIGRATION-LOCK-RISK: acknowledged: new empty tracked_case_bulk_import_items table (0 rows)
        op.create_index(
            "ix_fk_tc_bulk_import_items_hearing_company",
            "tracked_case_bulk_import_items",
            ["linked_hearing_id", "company_id"],
            unique=False,
        )

    if not inspector.has_table("workspace_alert_states"):
        op.create_table(
            "workspace_alert_states",
            sa.Column("id", sa.String(length=36), nullable=False),
            sa.Column("company_id", sa.String(length=36), nullable=False),
            sa.Column("alert_key", sa.String(length=240), nullable=False),
            sa.Column("event_type", sa.String(length=60), nullable=False),
            sa.Column("matter_id", sa.String(length=36), nullable=True),
            sa.Column("tracked_case_id", sa.String(length=36), nullable=True),
            sa.Column("title", sa.String(length=300), nullable=False),
            sa.Column("summary", sa.Text(), nullable=True),
            sa.Column("matched_party", sa.String(length=255), nullable=True),
            sa.Column(
                "match_confidence",
                sa.String(length=32),
                server_default="confirmed",
                nullable=False,
            ),
            sa.Column("match_reason", sa.String(length=400), nullable=True),
            sa.Column("court_name", sa.String(length=255), nullable=True),
            sa.Column("forum_state", sa.String(length=120), nullable=True),
            sa.Column("case_number", sa.String(length=160), nullable=True),
            sa.Column("cnr_number", sa.String(length=64), nullable=True),
            sa.Column("source_name", sa.String(length=120), nullable=True),
            sa.Column("source_url", sa.String(length=1024), nullable=True),
            sa.Column("order_pdf_url", sa.String(length=1024), nullable=True),
            sa.Column("event_date", sa.Date(), nullable=True),
            sa.Column("last_checked_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("is_read", sa.Boolean(), server_default=sa.false(), nullable=False),
            sa.Column("acknowledged_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("acknowledged_by_membership_id", sa.String(length=36), nullable=True),
            sa.Column("dismissed_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("dismissed_by_membership_id", sa.String(length=36), nullable=True),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
            sa.ForeignKeyConstraint(["company_id"], ["companies.id"], ondelete="CASCADE"),
            sa.ForeignKeyConstraint(["matter_id"], ["matters.id"], ondelete="SET NULL"),
            sa.ForeignKeyConstraint(
                ["tracked_case_id"], ["tracked_cases.id"], ondelete="SET NULL"
            ),
            sa.ForeignKeyConstraint(
                ["acknowledged_by_membership_id"], ["company_memberships.id"], ondelete="SET NULL"
            ),
            sa.ForeignKeyConstraint(
                ["dismissed_by_membership_id"], ["company_memberships.id"], ondelete="SET NULL"
            ),
            sa.ForeignKeyConstraint(
                ["matter_id", "company_id"],
                ["matters.id", "matters.company_id"],
                name="fk_workspace_alert_states_matter_company",
                match="SIMPLE",
                initially="DEFERRED",
                deferrable=True,
            ),
            sa.ForeignKeyConstraint(
                ["tracked_case_id", "company_id"],
                ["tracked_cases.id", "tracked_cases.company_id"],
                name="fk_workspace_alert_states_tracked_case_company",
                match="SIMPLE",
                initially="DEFERRED",
                deferrable=True,
            ),
            sa.ForeignKeyConstraint(
                ["acknowledged_by_membership_id", "company_id"],
                ["company_memberships.id", "company_memberships.company_id"],
                name="fk_workspace_alert_states_ack_company",
                match="SIMPLE",
                initially="DEFERRED",
                deferrable=True,
            ),
            sa.ForeignKeyConstraint(
                ["dismissed_by_membership_id", "company_id"],
                ["company_memberships.id", "company_memberships.company_id"],
                name="fk_workspace_alert_states_dismiss_company",
                match="SIMPLE",
                initially="DEFERRED",
                deferrable=True,
            ),
            sa.PrimaryKeyConstraint("id"),
            sa.UniqueConstraint("id", "company_id", name="uq_workspace_alert_states_id_company"),
            sa.UniqueConstraint(
                "company_id", "alert_key", name="uq_workspace_alert_states_company_key"
            ),
        )
        # MIGRATION-LOCK-RISK: acknowledged: new empty workspace_alert_states table (0 rows)
        op.create_index(
            "ix_workspace_alert_states_company_updated",
            "workspace_alert_states",
            ["company_id", "updated_at"],
            unique=False,
        )
        # MIGRATION-LOCK-RISK: acknowledged: new empty workspace_alert_states table (0 rows)
        op.create_index(
            "ix_fk_workspace_alert_states_matter_company",
            "workspace_alert_states",
            ["matter_id", "company_id"],
            unique=False,
        )
        # MIGRATION-LOCK-RISK: acknowledged: new empty workspace_alert_states table (0 rows)
        op.create_index(
            "ix_fk_workspace_alert_states_tracked_case_company",
            "workspace_alert_states",
            ["tracked_case_id", "company_id"],
            unique=False,
        )
        # MIGRATION-LOCK-RISK: acknowledged: new empty workspace_alert_states table (0 rows)
        op.create_index(
            "ix_fk_workspace_alert_states_ack_company",
            "workspace_alert_states",
            ["acknowledged_by_membership_id", "company_id"],
            unique=False,
        )
        # MIGRATION-LOCK-RISK: acknowledged: new empty workspace_alert_states table (0 rows)
        op.create_index(
            "ix_fk_workspace_alert_states_dismiss_company",
            "workspace_alert_states",
            ["dismissed_by_membership_id", "company_id"],
            unique=False,
        )

    if not inspector.has_table("workspace_alert_party_aliases"):
        op.create_table(
            "workspace_alert_party_aliases",
            sa.Column("id", sa.String(length=36), nullable=False),
            sa.Column("company_id", sa.String(length=36), nullable=False),
            sa.Column("matter_id", sa.String(length=36), nullable=True),
            sa.Column("rule_kind", sa.String(length=32), server_default="alias", nullable=False),
            sa.Column("canonical_party", sa.String(length=255), nullable=False),
            sa.Column("alias_name", sa.String(length=255), nullable=False),
            sa.Column("normalized_alias", sa.String(length=255), nullable=False),
            sa.Column("created_by_membership_id", sa.String(length=36), nullable=True),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.ForeignKeyConstraint(["company_id"], ["companies.id"], ondelete="CASCADE"),
            sa.ForeignKeyConstraint(["matter_id"], ["matters.id"], ondelete="SET NULL"),
            sa.ForeignKeyConstraint(
                ["created_by_membership_id"], ["company_memberships.id"], ondelete="SET NULL"
            ),
            sa.ForeignKeyConstraint(
                ["matter_id", "company_id"],
                ["matters.id", "matters.company_id"],
                name="fk_workspace_alert_party_aliases_matter_company",
                match="SIMPLE",
                initially="DEFERRED",
                deferrable=True,
            ),
            sa.ForeignKeyConstraint(
                ["created_by_membership_id", "company_id"],
                ["company_memberships.id", "company_memberships.company_id"],
                name="fk_workspace_alert_party_aliases_actor_company",
                match="SIMPLE",
                initially="DEFERRED",
                deferrable=True,
            ),
            sa.PrimaryKeyConstraint("id"),
            sa.UniqueConstraint(
                "id", "company_id", name="uq_workspace_alert_party_aliases_id_company"
            ),
            sa.UniqueConstraint(
                "company_id",
                "normalized_alias",
                "rule_kind",
                name="uq_workspace_alert_party_aliases_company_norm_kind",
            ),
        )
        # MIGRATION-LOCK-RISK: acknowledged: new empty workspace_alert_party_aliases table (0 rows)
        op.create_index(
            "ix_workspace_alert_party_aliases_company_kind",
            "workspace_alert_party_aliases",
            ["company_id", "rule_kind"],
            unique=False,
        )
        # MIGRATION-LOCK-RISK: acknowledged: new empty workspace_alert_party_aliases table (0 rows)
        op.create_index(
            "ix_fk_workspace_alert_party_aliases_matter_company",
            "workspace_alert_party_aliases",
            ["matter_id", "company_id"],
            unique=False,
        )
        # MIGRATION-LOCK-RISK: acknowledged: new empty workspace_alert_party_aliases table (0 rows)
        op.create_index(
            "ix_fk_workspace_alert_party_aliases_actor_company",
            "workspace_alert_party_aliases",
            ["created_by_membership_id", "company_id"],
            unique=False,
        )

    if not inspector.has_table("court_vc_endpoints"):
        op.create_table(
            "court_vc_endpoints",
            sa.Column("id", sa.String(length=36), nullable=False),
            sa.Column("company_id", sa.String(length=36), nullable=True),
            sa.Column("forum_catalog_entry_id", sa.String(length=120), nullable=True),
            sa.Column("court_name", sa.String(length=255), nullable=False),
            sa.Column("normalized_court_name", sa.String(length=255), nullable=False),
            sa.Column("bench_name", sa.String(length=255), nullable=True),
            sa.Column("courtroom_number", sa.String(length=80), nullable=True),
            sa.Column("platform_name", sa.String(length=80), nullable=False),
            sa.Column("meeting_url", sa.String(length=2048), nullable=True),
            sa.Column("meeting_id", sa.String(length=120), nullable=True),
            sa.Column("access_instructions", sa.Text(), nullable=True),
            sa.Column("is_portal_only", sa.Boolean(), server_default=sa.false(), nullable=False),
            sa.Column("source_name", sa.String(length=160), nullable=False),
            sa.Column("source_url", sa.String(length=2048), nullable=True),
            sa.Column("source_published_on", sa.Date(), nullable=True),
            sa.Column("last_verified_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column(
                "verification_status",
                sa.String(length=40),
                server_default="manual_unverified",
                nullable=False,
            ),
            sa.Column("effective_from", sa.Date(), nullable=True),
            sa.Column("effective_to", sa.Date(), nullable=True),
            sa.Column("is_active", sa.Boolean(), server_default=sa.true(), nullable=False),
            sa.Column("superseded_by_id", sa.String(length=36), nullable=True),
            sa.Column("created_by_membership_id", sa.String(length=36), nullable=True),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
            sa.ForeignKeyConstraint(["company_id"], ["companies.id"], ondelete="CASCADE"),
            sa.ForeignKeyConstraint(
                ["forum_catalog_entry_id"], ["forum_catalog_entries.id"], ondelete="SET NULL"
            ),
            sa.ForeignKeyConstraint(
                ["superseded_by_id"], ["court_vc_endpoints.id"], ondelete="SET NULL"
            ),
            sa.ForeignKeyConstraint(
                ["created_by_membership_id"], ["company_memberships.id"], ondelete="SET NULL"
            ),
            sa.ForeignKeyConstraint(
                ["created_by_membership_id", "company_id"],
                ["company_memberships.id", "company_memberships.company_id"],
                name="fk_court_vc_endpoints_actor_company",
                match="SIMPLE",
                initially="DEFERRED",
                deferrable=True,
            ),
            sa.PrimaryKeyConstraint("id"),
        )
        # MIGRATION-LOCK-RISK: acknowledged: new empty court_vc_endpoints table (0 rows)
        op.create_index(
            "ix_court_vc_endpoints_lookup",
            "court_vc_endpoints",
            ["normalized_court_name", "bench_name", "courtroom_number", "is_active"],
            unique=False,
        )
        # MIGRATION-LOCK-RISK: acknowledged: new empty court_vc_endpoints table (0 rows)
        op.create_index(
            "ix_court_vc_endpoints_company_active",
            "court_vc_endpoints",
            ["company_id", "is_active"],
            unique=False,
        )
        # MIGRATION-LOCK-RISK: acknowledged: new empty court_vc_endpoints table (0 rows)
        op.create_index(
            "ix_court_vc_endpoints_forum_catalog",
            "court_vc_endpoints",
            ["forum_catalog_entry_id"],
            unique=False,
        )
        # MIGRATION-LOCK-RISK: acknowledged: new empty court_vc_endpoints table (0 rows)
        op.create_index(
            "ix_court_vc_endpoints_superseded_by",
            "court_vc_endpoints",
            ["superseded_by_id"],
            unique=False,
        )
        # MIGRATION-LOCK-RISK: acknowledged: new empty court_vc_endpoints table (0 rows)
        op.create_index(
            "ix_fk_court_vc_endpoints_actor_company",
            "court_vc_endpoints",
            ["created_by_membership_id", "company_id"],
            unique=False,
        )

    if not inspector.has_table("official_cause_list_snapshots"):
        op.create_table(
            "official_cause_list_snapshots",
            sa.Column("id", sa.String(length=36), nullable=False),
            sa.Column("company_id", sa.String(length=36), nullable=False),
            sa.Column("court_name", sa.String(length=255), nullable=False),
            sa.Column("normalized_court_name", sa.String(length=255), nullable=False),
            sa.Column("bench_name", sa.String(length=255), nullable=True),
            sa.Column("listing_date", sa.Date(), nullable=False),
            sa.Column("list_type", sa.String(length=40), server_default="daily", nullable=False),
            sa.Column("version_number", sa.Integer(), server_default="1", nullable=False),
            sa.Column("is_latest", sa.Boolean(), server_default=sa.true(), nullable=False),
            sa.Column("source_name", sa.String(length=160), nullable=False),
            sa.Column("source_url", sa.String(length=2048), nullable=True),
            sa.Column("source_title", sa.String(length=300), nullable=True),
            sa.Column("published_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("retrieved_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column(
                "connector_status", sa.String(length=40), server_default="matched", nullable=False
            ),
            sa.Column("status_detail", sa.Text(), nullable=True),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.ForeignKeyConstraint(["company_id"], ["companies.id"], ondelete="CASCADE"),
            sa.PrimaryKeyConstraint("id"),
            sa.UniqueConstraint("id", "company_id", name="uq_official_cl_snapshots_id_company"),
        )
        # MIGRATION-LOCK-RISK: acknowledged: new empty official_cause_list_snapshots table (0 rows)
        op.create_index(
            "ix_official_cl_snapshots_lookup",
            "official_cause_list_snapshots",
            ["company_id", "normalized_court_name", "listing_date", "is_latest"],
            unique=False,
        )

    if not inspector.has_table("official_cause_list_entries"):
        op.create_table(
            "official_cause_list_entries",
            sa.Column("id", sa.String(length=36), nullable=False),
            sa.Column("company_id", sa.String(length=36), nullable=False),
            sa.Column("snapshot_id", sa.String(length=36), nullable=False),
            sa.Column("matter_id", sa.String(length=36), nullable=True),
            sa.Column("hearing_id", sa.String(length=36), nullable=True),
            sa.Column("listing_date", sa.Date(), nullable=False),
            sa.Column("cnr_number", sa.String(length=64), nullable=True),
            sa.Column("case_type", sa.String(length=80), nullable=True),
            sa.Column("case_number", sa.String(length=160), nullable=True),
            sa.Column("case_year", sa.Integer(), nullable=True),
            sa.Column("case_title", sa.String(length=360), nullable=True),
            sa.Column("item_number", sa.String(length=80), nullable=True),
            sa.Column("court_number", sa.String(length=120), nullable=True),
            sa.Column("judge_name", sa.String(length=255), nullable=True),
            sa.Column(
                "match_status", sa.String(length=40), server_default="no_match", nullable=False
            ),
            sa.Column("match_reason", sa.String(length=400), nullable=True),
            sa.Column("manual_override_json", sa.Text(), nullable=True),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
            sa.ForeignKeyConstraint(["company_id"], ["companies.id"], ondelete="CASCADE"),
            sa.ForeignKeyConstraint(
                ["snapshot_id"], ["official_cause_list_snapshots.id"], ondelete="CASCADE"
            ),
            sa.ForeignKeyConstraint(["matter_id"], ["matters.id"], ondelete="SET NULL"),
            sa.ForeignKeyConstraint(["hearing_id"], ["matter_hearings.id"], ondelete="SET NULL"),
            sa.ForeignKeyConstraint(
                ["snapshot_id", "company_id"],
                ["official_cause_list_snapshots.id", "official_cause_list_snapshots.company_id"],
                name="fk_official_cl_entries_snapshot_company",
                match="SIMPLE",
                initially="DEFERRED",
                deferrable=True,
            ),
            sa.ForeignKeyConstraint(
                ["matter_id", "company_id"],
                ["matters.id", "matters.company_id"],
                name="fk_official_cl_entries_matter_company",
                match="SIMPLE",
                initially="DEFERRED",
                deferrable=True,
            ),
            sa.ForeignKeyConstraint(
                ["hearing_id", "company_id"],
                ["matter_hearings.id", "matter_hearings.company_id"],
                name="fk_official_cl_entries_hearing_company",
                match="SIMPLE",
                initially="DEFERRED",
                deferrable=True,
            ),
            sa.PrimaryKeyConstraint("id"),
            sa.UniqueConstraint("id", "company_id", name="uq_official_cl_entries_id_company"),
        )
        # MIGRATION-LOCK-RISK: acknowledged: new empty official_cause_list_entries table (0 rows)
        op.create_index(
            "ix_official_cl_entries_company_matter",
            "official_cause_list_entries",
            ["company_id", "matter_id", "listing_date"],
            unique=False,
        )
        # MIGRATION-LOCK-RISK: acknowledged: new empty official_cause_list_entries table (0 rows)
        op.create_index(
            "ix_fk_official_cl_entries_snapshot_company",
            "official_cause_list_entries",
            ["snapshot_id", "company_id"],
            unique=False,
        )
        # MIGRATION-LOCK-RISK: acknowledged: new empty official_cause_list_entries table (0 rows)
        op.create_index(
            "ix_fk_official_cl_entries_matter_company",
            "official_cause_list_entries",
            ["matter_id", "company_id"],
            unique=False,
        )
        # MIGRATION-LOCK-RISK: acknowledged: new empty official_cause_list_entries table (0 rows)
        op.create_index(
            "ix_fk_official_cl_entries_hearing_company",
            "official_cause_list_entries",
            ["hearing_id", "company_id"],
            unique=False,
        )

    if not inspector.has_table("matter_portfolio_report_preferences"):
        op.create_table(
            "matter_portfolio_report_preferences",
            sa.Column("id", sa.String(length=36), nullable=False),
            sa.Column("company_id", sa.String(length=36), nullable=False),
            sa.Column("membership_id", sa.String(length=36), nullable=False),
            sa.Column("selected_columns_json", sa.Text(), nullable=False),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
            sa.ForeignKeyConstraint(["company_id"], ["companies.id"], ondelete="CASCADE"),
            sa.ForeignKeyConstraint(
                ["membership_id"], ["company_memberships.id"], ondelete="CASCADE"
            ),
            sa.ForeignKeyConstraint(
                ["membership_id", "company_id"],
                ["company_memberships.id", "company_memberships.company_id"],
                name="fk_matter_portfolio_report_prefs_member_company",
                match="SIMPLE",
                initially="DEFERRED",
                deferrable=True,
            ),
            sa.PrimaryKeyConstraint("id"),
            sa.UniqueConstraint(
                "id", "company_id", name="uq_matter_portfolio_report_prefs_id_company"
            ),
            sa.UniqueConstraint(
                "company_id",
                "membership_id",
                name="uq_matter_portfolio_report_prefs_company_member",
            ),
        )
        # MIGRATION-LOCK-RISK: acknowledged: new empty matter_portfolio_report_preferences table (0 rows)
        op.create_index(
            "ix_fk_matter_portfolio_report_prefs_member_company",
            "matter_portfolio_report_preferences",
            ["membership_id", "company_id"],
            unique=False,
        )


def downgrade() -> None:
    raise RuntimeError("This migration is restore-forward only.")
