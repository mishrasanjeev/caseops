"""Wave 4C: narrow task-queue PG triggers/finalizer and retire counsel_read_page_members.

Revision ID: 20261212_0002
Revises: 20261212_0001
DATA-GOVERNANCE-MAP: updated
Map: docs/ip-implementation/DATA_GOVERNANCE_MAP.yaml.

1. On PostgreSQL, replaces ``caseops_task_queue_{insert,update,delete}`` and
   ``caseops_finalize_task_queue`` in place via ``CREATE OR REPLACE FUNCTION``
   (keeping the exact 6-function / 5-trigger task-queue catalog, ``SECURITY INVOKER``,
   ``SET search_path = pg_catalog, public``, ``VOLATILE``, and ``REVOKE ALL ... FROM
   PUBLIC`` with zero ``DROP TRIGGER`` or lock upgrade on ``public.matter_tasks``):
   - ``caseops_task_queue_update()`` computes the exact eligible-row projected
     symmetric difference across ``old_tasks``/``new_tasks``, skipping dirty writes
     when only non-projected columns (``description``, ``created_by_membership_id``,
     ``completed_at``) change or when rows are ineligible.
   - ``caseops_task_queue_insert()`` and ``caseops_task_queue_delete()`` apply the
     identical eligibility predicate and set transaction-local GUC
     ``caseops.task_queue_dirty_pending = '1'`` when ``FOUND``.
   - ``caseops_finalize_task_queue()`` preserves the per-tenant DER1/DER2/MTQ1
     locking protocol while adding an O(1) transaction-local GUC fast-path
     (fast-returning only when ``current_setting('caseops.task_queue_dirty_pending',
     true) = '0'``, preserving direct SQL dirty inserts where the GUC is unset/NULL
     and ``SET CONSTRAINTS ... IMMEDIATE`` followed by more task writes).
2. Cleanly retires the unused ``counsel_read_page_members`` derived table across both
   PostgreSQL and SQLite:
   - On PostgreSQL, locks ``public.counsel_read_page_members`` in ``ACCESS EXCLUSIVE``
     mode, fails closed if ``count(*) != 0`` (the table has never been populated on
     PostgreSQL), and drops the table.
   - On SQLite, drops all eight legacy SQLite triggers referencing
     ``counsel_read_page_members`` before dropping the table; the canonical SQLite
     counsel reader reads source tables directly and is unchanged.

No canonical tenant data class, retention period, provider transmission, export,
purge, or disposition authority is expanded.

MIGRATION-LOCK-RISK: acknowledged. On PostgreSQL, ``SET LOCAL lock_timeout = '5s'``
and ``SET LOCAL statement_timeout = '60s'`` bound the transaction. Replacing the four
task-queue PL/pgSQL functions via ``CREATE OR REPLACE FUNCTION`` acquires no table
lock on ``public.matter_tasks``. Only the unused zero-row derived table
``public.counsel_read_page_members`` is locked ``ACCESS EXCLUSIVE`` to verify
``count(*) == 0`` atomically before ``DROP TABLE``. Exceeding either timeout aborts
the transaction cleanly with zero schema mutation.
MIGRATION-ROLLBACK: restore-forward. Downgrade refuses before any DDL so narrowed
task-queue trigger functions and legacy table retirement cannot be reverted in place.
"""

from __future__ import annotations

import sqlalchemy as sa

from alembic import op
from caseops_api.db import task_queue_trigger_narrowing_v2

revision = "20261212_0002"
down_revision = "20261212_0001"
branch_labels = None
depends_on = None

RETIRED_TABLE = "counsel_read_page_members"

SQLITE_COUNSEL_MEMBER_TRIGGERS: tuple[str, ...] = (
    "counsel_assignment_source_insert_v1",
    "counsel_assignment_source_update_v1",
    "counsel_assignment_source_delete_v1",
    "counsel_spend_source_insert_v1",
    "counsel_spend_source_update_v1",
    "counsel_spend_source_delete_v1",
    "counsel_assignment_label_update_v1",
    "counsel_spend_label_update_v1",
)


def upgrade() -> None:
    bind = op.get_bind()
    dialect = bind.dialect.name
    if dialect not in {"postgresql", "sqlite"}:
        raise RuntimeError(
            "Unsupported dialect for Wave 4C trigger narrowing and legacy table retirement."
        )

    if dialect == "postgresql":
        op.execute("SET LOCAL lock_timeout = '5s'")
        op.execute("SET LOCAL statement_timeout = '60s'")
        task_queue_trigger_narrowing_v2.apply_postgres_schema(bind)
        inspector = sa.inspect(bind)
        if inspector.has_table(RETIRED_TABLE):
            bind.exec_driver_sql(f"LOCK TABLE public.{RETIRED_TABLE} IN ACCESS EXCLUSIVE MODE")
            row_count = int(
                bind.exec_driver_sql(f"SELECT count(*) FROM public.{RETIRED_TABLE}").scalar() or 0
            )
            if row_count != 0:
                raise RuntimeError(
                    f"Refusing to drop non-empty public.{RETIRED_TABLE} "
                    f"({row_count} row(s) present); expected 0 rows on PostgreSQL."
                )
            op.drop_table(RETIRED_TABLE)
        return

    for trigger_name in SQLITE_COUNSEL_MEMBER_TRIGGERS:
        bind.exec_driver_sql(f"DROP TRIGGER IF EXISTS {trigger_name}")
    if sa.inspect(bind).has_table(RETIRED_TABLE):
        op.drop_table(RETIRED_TABLE)


def downgrade() -> None:
    raise RuntimeError(
        "Wave 4C task-queue trigger narrowing and counsel_read_page_members "
        "retirement are restore-forward only."
    )
