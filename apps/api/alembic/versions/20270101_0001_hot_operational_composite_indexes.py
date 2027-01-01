"""Add hot operational composite indexes and prune newly redundant single-column indexes.

Revision ID: 20270101_0001
Revises: 20261228_0002
DATA-GOVERNANCE-MAP: updated
Map: docs/ip-implementation/DATA_GOVERNANCE_MAP.yaml.

Adds 28 tenant-scoped and matter-scoped composite B-tree indexes covering the
highest-frequency Today cockpit, Calendar, Hearings, Tasks, Deadlines, Drafts,
Invoices, Notices, Documents, Case Tracking, Compliance, Legal Alerts, Billing,
and Notification Delivery worker queries, and drops the 13 newly left-prefix
redundant single-column indexes only after their covering composite indexes are
verified ``indisvalid AND indisready`` on PostgreSQL:

- ``matters``: ``ix_matters_company_updated_id``,
  ``ix_matters_company_active_next_hearing``
- ``matter_hearings``: ``ix_matter_hearings_company_hearing_on``,
  ``ix_matter_hearings_company_status_hearing_on``,
  ``ix_matter_hearings_matter_hearing_on`` (prunes ``ix_matter_hearings_company_id``)
- ``matter_tasks``: ``ix_matter_tasks_company_status_due``,
  ``ix_matter_tasks_company_due``, ``ix_matter_tasks_matter_status_due``
  (prunes ``ix_matter_tasks_company_id``)
- ``matter_deadlines``: ``ix_matter_deadlines_company_status_due``,
  ``ix_matter_deadlines_company_due`` (prunes ``ix_matter_deadlines_company_id``)
- ``drafts``: ``ix_drafts_company_status_updated``, ``ix_drafts_company_updated``
- ``matter_invoices``: ``ix_matter_invoices_company_status_due``
- ``company_notices``: ``ix_company_notices_company_created``,
  ``ix_company_notices_company_status_reply_due``
  (prunes ``ix_company_notices_company_id``)
- ``matter_attachments``: ``ix_matter_attachments_matter_created_id``
  (prunes ``ix_matter_attachments_matter_id``)
- ``matter_court_orders``: ``ix_matter_court_orders_matter_order_date``
  (prunes ``ix_matter_court_orders_matter_id``)
- ``tracked_cases``: ``ix_tracked_cases_company_next_hearing``,
  ``ix_tracked_cases_company_norm_cnr``,
  ``ix_tracked_cases_company_freshness_refresh``
- ``tracked_case_bookmarks``: ``ix_tracked_case_bookmarks_company_archived_updated``
- ``tracked_case_updates``: ``ix_tracked_case_updates_company_order_date``
  (prunes ``ix_tracked_case_updates_company_id``)
- ``matter_compliance_items``: ``ix_matter_compliance_items_company_status_due``
  (prunes ``ix_matter_compliance_items_company_id``)
- ``legal_update_alerts``: ``ix_legal_update_alerts_company_read_created``
  (prunes ``ix_legal_update_alerts_company_id``)
- ``notification_delivery_intents``:
  ``ix_notification_delivery_intents_status_attempt``
  (prunes ``ix_notification_delivery_intents_status``)
- ``model_runs``: ``ix_model_runs_company_created``
  (prunes ``ix_model_runs_company_id``)
- ``billing_usage_attribution``: ``ix_billing_usage_attribution_company_created``
  (prunes ``ix_billing_usage_attribution_company_id``)
- ``billing_subscriptions``: ``ix_billing_subscriptions_company_created``
  (prunes ``ix_billing_subscriptions_company_id``)

No column, table, stored data class, retention period, provider transmission, or
disposition changes.

MIGRATION-LOCK-RISK: acknowledged. On PostgreSQL all 28 composite index
creations and all 13 redundant single-column index drops execute outside a
transaction block using ``CREATE INDEX CONCURRENTLY IF NOT EXISTS`` and
``DROP INDEX CONCURRENTLY IF EXISTS`` with ``indisvalid AND indisready``
verification before any redundant index is removed, so reads and writes are
never blocked.
MIGRATION-ROLLBACK: restore-forward. Downgrade refuses before any DDL so
concurrent index optimizations are rolled forward rather than dropped in place.
"""

from __future__ import annotations

import sqlalchemy as sa

from alembic import op

revision = "20270101_0001"
down_revision = "20261228_0002"
branch_labels = None
depends_on = None

# Statically resolvable literal DDL for governance index-inventory parsing.
POSTGRES_CONCURRENT_INDEXES: tuple[tuple[str, str], ...] = (
    (
        "ix_matters_company_updated_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS ix_matters_company_updated_id "
        "ON matters (company_id, updated_at, id)",
    ),
    (
        "ix_matters_company_active_next_hearing",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS ix_matters_company_active_next_hearing "
        "ON matters (company_id, is_active, next_hearing_on, matter_code, id)",
    ),
    (
        "ix_matter_hearings_company_hearing_on",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS ix_matter_hearings_company_hearing_on "
        "ON matter_hearings (company_id, hearing_on, id)",
    ),
    (
        "ix_matter_hearings_company_status_hearing_on",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS ix_matter_hearings_company_status_hearing_on "
        "ON matter_hearings (company_id, status, hearing_on, id)",
    ),
    (
        "ix_matter_hearings_matter_hearing_on",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS ix_matter_hearings_matter_hearing_on "
        "ON matter_hearings (matter_id, hearing_on, id)",
    ),
    (
        "ix_matter_tasks_company_status_due",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS ix_matter_tasks_company_status_due "
        "ON matter_tasks (company_id, status, due_on, id)",
    ),
    (
        "ix_matter_tasks_company_due",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS ix_matter_tasks_company_due "
        "ON matter_tasks (company_id, due_on, id)",
    ),
    (
        "ix_matter_tasks_matter_status_due",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS ix_matter_tasks_matter_status_due "
        "ON matter_tasks (matter_id, status, due_on, id)",
    ),
    (
        "ix_matter_deadlines_company_status_due",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS ix_matter_deadlines_company_status_due "
        "ON matter_deadlines (company_id, status, due_on, id)",
    ),
    (
        "ix_matter_deadlines_company_due",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS ix_matter_deadlines_company_due "
        "ON matter_deadlines (company_id, due_on, id)",
    ),
    (
        "ix_drafts_company_status_updated",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS ix_drafts_company_status_updated "
        "ON drafts (company_id, status, updated_at, id)",
    ),
    (
        "ix_drafts_company_updated",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS ix_drafts_company_updated "
        "ON drafts (company_id, updated_at, id)",
    ),
    (
        "ix_matter_invoices_company_status_due",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS ix_matter_invoices_company_status_due "
        "ON matter_invoices (company_id, status, due_on, id)",
    ),
    (
        "ix_company_notices_company_created",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS ix_company_notices_company_created "
        "ON company_notices (company_id, created_at, id)",
    ),
    (
        "ix_company_notices_company_status_reply_due",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS ix_company_notices_company_status_reply_due "
        "ON company_notices (company_id, status, reply_due_on, id)",
    ),
    (
        "ix_matter_attachments_matter_created_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS ix_matter_attachments_matter_created_id "
        "ON matter_attachments (matter_id, created_at, id)",
    ),
    (
        "ix_matter_court_orders_matter_order_date",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS ix_matter_court_orders_matter_order_date "
        "ON matter_court_orders (matter_id, order_date, id)",
    ),
    (
        "ix_tracked_cases_company_next_hearing",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS ix_tracked_cases_company_next_hearing "
        "ON tracked_cases (company_id, next_hearing_on, id)",
    ),
    (
        "ix_tracked_cases_company_norm_cnr",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS ix_tracked_cases_company_norm_cnr "
        "ON tracked_cases (company_id, normalized_cnr_number)",
    ),
    (
        "ix_tracked_cases_company_freshness_refresh",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS ix_tracked_cases_company_freshness_refresh "
        "ON tracked_cases (company_id, provider_freshness_status, next_provider_refresh_at)",
    ),
    (
        "ix_tracked_case_bookmarks_company_archived_updated",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_tracked_case_bookmarks_company_archived_updated "
        "ON tracked_case_bookmarks (company_id, is_archived, updated_at, id)",
    ),
    (
        "ix_tracked_case_updates_company_order_date",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS ix_tracked_case_updates_company_order_date "
        "ON tracked_case_updates (company_id, order_date, id)",
    ),
    (
        "ix_matter_compliance_items_company_status_due",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS ix_matter_compliance_items_company_status_due "
        "ON matter_compliance_items (company_id, status, due_on, id)",
    ),
    (
        "ix_legal_update_alerts_company_read_created",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS ix_legal_update_alerts_company_read_created "
        "ON legal_update_alerts (company_id, is_read, created_at, id)",
    ),
    (
        "ix_notification_delivery_intents_status_attempt",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_notification_delivery_intents_status_attempt "
        "ON notification_delivery_intents "
        "(status, next_attempt_at, scheduled_for, created_at, id)",
    ),
    (
        "ix_model_runs_company_created",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS ix_model_runs_company_created "
        "ON model_runs (company_id, created_at, id)",
    ),
    (
        "ix_billing_usage_attribution_company_created",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS ix_billing_usage_attribution_company_created "
        "ON billing_usage_attribution (company_id, created_at, id)",
    ),
    (
        "ix_billing_subscriptions_company_created",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS ix_billing_subscriptions_company_created "
        "ON billing_subscriptions (company_id, created_at, id)",
    ),
)

SQLITE_INDEXES: tuple[tuple[str, str, tuple[str, ...]], ...] = (
    ("ix_matters_company_updated_id", "matters", ("company_id", "updated_at", "id")),
    (
        "ix_matters_company_active_next_hearing",
        "matters",
        ("company_id", "is_active", "next_hearing_on", "matter_code", "id"),
    ),
    (
        "ix_matter_hearings_company_hearing_on",
        "matter_hearings",
        ("company_id", "hearing_on", "id"),
    ),
    (
        "ix_matter_hearings_company_status_hearing_on",
        "matter_hearings",
        ("company_id", "status", "hearing_on", "id"),
    ),
    (
        "ix_matter_hearings_matter_hearing_on",
        "matter_hearings",
        ("matter_id", "hearing_on", "id"),
    ),
    (
        "ix_matter_tasks_company_status_due",
        "matter_tasks",
        ("company_id", "status", "due_on", "id"),
    ),
    ("ix_matter_tasks_company_due", "matter_tasks", ("company_id", "due_on", "id")),
    (
        "ix_matter_tasks_matter_status_due",
        "matter_tasks",
        ("matter_id", "status", "due_on", "id"),
    ),
    (
        "ix_matter_deadlines_company_status_due",
        "matter_deadlines",
        ("company_id", "status", "due_on", "id"),
    ),
    ("ix_matter_deadlines_company_due", "matter_deadlines", ("company_id", "due_on", "id")),
    (
        "ix_drafts_company_status_updated",
        "drafts",
        ("company_id", "status", "updated_at", "id"),
    ),
    ("ix_drafts_company_updated", "drafts", ("company_id", "updated_at", "id")),
    (
        "ix_matter_invoices_company_status_due",
        "matter_invoices",
        ("company_id", "status", "due_on", "id"),
    ),
    ("ix_company_notices_company_created", "company_notices", ("company_id", "created_at", "id")),
    (
        "ix_company_notices_company_status_reply_due",
        "company_notices",
        ("company_id", "status", "reply_due_on", "id"),
    ),
    (
        "ix_matter_attachments_matter_created_id",
        "matter_attachments",
        ("matter_id", "created_at", "id"),
    ),
    (
        "ix_matter_court_orders_matter_order_date",
        "matter_court_orders",
        ("matter_id", "order_date", "id"),
    ),
    (
        "ix_tracked_cases_company_next_hearing",
        "tracked_cases",
        ("company_id", "next_hearing_on", "id"),
    ),
    (
        "ix_tracked_cases_company_norm_cnr",
        "tracked_cases",
        ("company_id", "normalized_cnr_number"),
    ),
    (
        "ix_tracked_cases_company_freshness_refresh",
        "tracked_cases",
        ("company_id", "provider_freshness_status", "next_provider_refresh_at"),
    ),
    (
        "ix_tracked_case_bookmarks_company_archived_updated",
        "tracked_case_bookmarks",
        ("company_id", "is_archived", "updated_at", "id"),
    ),
    (
        "ix_tracked_case_updates_company_order_date",
        "tracked_case_updates",
        ("company_id", "order_date", "id"),
    ),
    (
        "ix_matter_compliance_items_company_status_due",
        "matter_compliance_items",
        ("company_id", "status", "due_on", "id"),
    ),
    (
        "ix_legal_update_alerts_company_read_created",
        "legal_update_alerts",
        ("company_id", "is_read", "created_at", "id"),
    ),
    (
        "ix_notification_delivery_intents_status_attempt",
        "notification_delivery_intents",
        ("status", "next_attempt_at", "scheduled_for", "created_at", "id"),
    ),
    ("ix_model_runs_company_created", "model_runs", ("company_id", "created_at", "id")),
    (
        "ix_billing_usage_attribution_company_created",
        "billing_usage_attribution",
        ("company_id", "created_at", "id"),
    ),
    (
        "ix_billing_subscriptions_company_created",
        "billing_subscriptions",
        ("company_id", "created_at", "id"),
    ),
)

REDUNDANT_INDEXES_TO_DROP: tuple[tuple[str, str], ...] = (
    ("matter_hearings", "ix_matter_hearings_company_id"),
    ("matter_tasks", "ix_matter_tasks_company_id"),
    ("matter_deadlines", "ix_matter_deadlines_company_id"),
    ("company_notices", "ix_company_notices_company_id"),
    ("matter_attachments", "ix_matter_attachments_matter_id"),
    ("matter_court_orders", "ix_matter_court_orders_matter_id"),
    ("tracked_case_updates", "ix_tracked_case_updates_company_id"),
    ("matter_compliance_items", "ix_matter_compliance_items_company_id"),
    ("legal_update_alerts", "ix_legal_update_alerts_company_id"),
    ("notification_delivery_intents", "ix_notification_delivery_intents_status"),
    ("model_runs", "ix_model_runs_company_id"),
    ("billing_usage_attribution", "ix_billing_usage_attribution_company_id"),
    ("billing_subscriptions", "ix_billing_subscriptions_company_id"),
)

_INDEX_HEALTH = sa.text(
    "SELECT i.indisvalid AND i.indisready "
    "FROM pg_index AS i "
    "JOIN pg_class AS c ON c.oid = i.indexrelid "
    "JOIN pg_namespace AS n ON n.oid = c.relnamespace "
    "WHERE n.nspname = current_schema() AND c.relname = :name"
)


def upgrade() -> None:
    bind = op.get_bind()
    dialect = bind.dialect.name
    if dialect not in {"postgresql", "sqlite"}:
        raise RuntimeError("Unsupported dialect for hot operational composite index migration.")

    if dialect == "postgresql":
        schema = bind.scalar(sa.text("SELECT current_schema()"))
        if not schema:
            raise RuntimeError("Active PostgreSQL schema is unavailable.")
        quoted_schema = bind.dialect.identifier_preparer.quote(schema)
        with op.get_context().autocommit_block():
            for index_name, ddl in POSTGRES_CONCURRENT_INDEXES:
                if bind.scalar(_INDEX_HEALTH, {"name": index_name}) is False:
                    quoted_index = bind.dialect.identifier_preparer.quote(index_name)
                    bind.exec_driver_sql(
                        f"DROP INDEX CONCURRENTLY IF EXISTS {quoted_schema}.{quoted_index}"
                    )
                op.execute(ddl)
                if bind.scalar(_INDEX_HEALTH, {"name": index_name}) is not True:
                    raise RuntimeError(f"PostgreSQL composite index is not ready: {index_name}")
            for _table_name, index_name in REDUNDANT_INDEXES_TO_DROP:
                quoted_index = bind.dialect.identifier_preparer.quote(index_name)
                bind.exec_driver_sql(
                    f"DROP INDEX CONCURRENTLY IF EXISTS {quoted_schema}.{quoted_index}"
                )
        return

    for index_name, table_name, columns in SQLITE_INDEXES:
        op.create_index(
            index_name,
            table_name,
            list(columns),
            unique=False,
            if_not_exists=True,
        )
    for table_name, index_name in REDUNDANT_INDEXES_TO_DROP:
        op.drop_index(index_name, table_name=table_name, if_exists=True)


def downgrade() -> None:
    raise RuntimeError("Hot operational composite indexes are restore-forward only.")
