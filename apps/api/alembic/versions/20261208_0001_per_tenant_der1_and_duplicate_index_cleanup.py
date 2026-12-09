"""Per-tenant DER1/DER2 commit locks and exact-duplicate index cleanup.

Revision ID: 20261208_0001
Revises: 20261204_0001
DATA-GOVERNANCE-MAP: updated
MIGRATION-LOCK-RISK: acknowledged; CREATE OR REPLACE FUNCTION updates only the
three deferred trigger functions under a 5s lock timeout / 30s statement timeout,
and redundant single/composite btree indexes backed by identical UniqueConstraints
are dropped with DROP INDEX CONCURRENTLY IF EXISTS outside a transaction block.
MIGRATION-ROLLBACK: restore-forward; downgrade refuses before any DDL so no
retained schema lineage, trigger definition, or index state is altered on rollback.
"""

from __future__ import annotations

import sqlalchemy as sa

from alembic import op

revision = "20261208_0001"
down_revision = "20261204_0001"
branch_labels = None
depends_on = None

# Each dropped index is an exact duplicate of an existing UniqueConstraint index on
# the identical table and column list; uniqueness and FK index coverage remain intact.
DUPLICATE_INDEXES_TO_DROP: tuple[tuple[str, str], ...] = (
    ("billing_accounts", "ix_billing_accounts_company_id"),
    ("billing_coupons", "ix_billing_coupons_code"),
    ("billing_credit_notes", "ix_billing_credit_notes_credit_note_number"),
    ("billing_overage_policies", "ix_billing_overage_policies_company_id"),
    ("billing_payment_orders", "ix_billing_payment_orders_merchant_reference"),
    ("companies", "ix_companies_slug"),
    ("company_document_brandings", "ix_company_document_brandings_company_id"),
    ("draft_versions", "ix_draft_versions_draft_rev"),
    ("ip_control_review_signatures", "ix_ip_control_signature_review"),
    ("ip_cost_item_corrections", "ix_ip_cost_item_corrections_source_cost_item_id"),
    ("ip_cost_item_corrections", "ix_ip_cost_item_corrections_replacement_cost_item_id"),
    ("ip_deadlines", "ix_ip_deadlines_matter_deadline_id"),
    ("ip_registry_snapshots", "ix_ip_registry_snapshots_attempt_id"),
    ("ip_workspace_configurations", "ix_ip_workspace_configurations_company_id"),
    ("matter_invoice_line_items", "ix_matter_invoice_line_items_time_entry_id"),
    ("platform_admin_memberships", "ix_platform_admin_memberships_user_id"),
    (
        "predictive_outcome_aggregate_snapshots",
        "ix_predictive_outcome_aggregate_snapshots_scope_key",
    ),
    (
        "tenant_enterprise_identity_configurations",
        "ix_tenant_enterprise_identity_configurations_company_id",
    ),
    ("tenant_google_workspace_configurations", "ix_tgws_config_company"),
    ("tenant_microsoft365_configurations", "ix_tenant_microsoft365_configurations_company_id"),
    ("tenant_notification_preferences", "ix_tenant_notification_preferences_company_id"),
    ("tenant_security_policies", "ix_tenant_security_policies_company_id"),
    ("tracked_case_provider_snapshots", "ix_tracked_case_provider_snapshots_operation_id"),
    ("user_mfa_settings", "ix_user_mfa_settings_user_id"),
    ("users", "ix_users_email"),
)

_TENANT_DER2_LOCK_SQL = """
          SELECT DISTINCT hashtext(company_id) AS tenant_key
          FROM (
            SELECT company_id FROM public.counsel_read_page_dirty
              WHERE transaction_id = txid_current() AND record_kind <> 'user' AND company_id <> ''
            UNION
            SELECT company_id FROM public.matter_task_queue_dirty
              WHERE transaction_id = txid_current() AND company_id <> ''
            UNION
            SELECT company_id FROM public.matter_readthrough_dirty
              WHERE transaction_id = txid_current() AND company_id <> ''
          ) tenant_scopes
          WHERE company_id IS NOT NULL AND company_id <> ''
          ORDER BY tenant_key"""


def _gate_acquire_sql(*, loop_var: str, lock_arg: str) -> str:
    return f"""      IF current_setting('caseops.der1_exclusive', true) = '1'
         OR EXISTS (
           SELECT 1 FROM public.counsel_read_page_dirty
           WHERE transaction_id = txid_current() AND record_kind = 'user'
         ) THEN
        PERFORM pg_advisory_xact_lock(1145393713, 0);
        PERFORM set_config('caseops.der1_exclusive', '1', true);
      ELSE
        PERFORM pg_advisory_xact_lock_shared(1145393713, 0);
        FOR {loop_var} IN{_TENANT_DER2_LOCK_SQL}
        LOOP
          PERFORM pg_advisory_xact_lock(1145393714, {lock_arg});
        END LOOP;
      END IF;"""


_COUNSEL_GATE_SQL = _gate_acquire_sql(loop_var="target", lock_arg="target.tenant_key")
_TASK_QUEUE_GATE_SQL = _gate_acquire_sql(loop_var="actual_key", lock_arg="actual_key")
_READTHROUGH_GATE_SQL = _gate_acquire_sql(loop_var="target", lock_arg="target.tenant_key")

_POSTGRES_FINALIZER_STATEMENTS: tuple[str, ...] = (
    f"""CREATE OR REPLACE FUNCTION public.caseops_counsel_finalize_v1() RETURNS trigger
    LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, public AS $$
    DECLARE target record;
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM public.counsel_read_page_dirty
                     WHERE transaction_id = txid_current()) THEN RETURN NULL; END IF;
{_COUNSEL_GATE_SQL}
      -- Expansion happens AFTER the DER1/DER2 gate and uses a fresh VOLATILE command
      -- snapshot. Whichever first-membership/source or User transaction commits first
      -- is visible to the later finalizer; no association can be missed.
      INSERT INTO public.counsel_read_page_dirty
        (transaction_id, record_kind, company_id, matter_id, source_user_id)
      SELECT DISTINCT txid_current(), changed.k, changed.c, changed.m, '' FROM (
        SELECT 'assignment' AS k, s.company_id AS c, s.matter_id AS m
        FROM public.matter_outside_counsel_assignments s
        JOIN public.company_memberships a
          ON a.id = s.assigned_by_membership_id AND a.company_id = s.company_id
        JOIN public.counsel_read_page_dirty d
          ON d.transaction_id = txid_current()
         AND d.record_kind = 'user'
         AND d.source_user_id = a.user_id
        UNION ALL
        SELECT 'spend', s.company_id, s.matter_id
        FROM public.outside_counsel_spend_records s
        JOIN public.company_memberships a
          ON a.id = s.recorded_by_membership_id AND a.company_id = s.company_id
        JOIN public.counsel_read_page_dirty d
          ON d.transaction_id = txid_current()
         AND d.record_kind = 'user'
         AND d.source_user_id = a.user_id
      ) changed ON CONFLICT DO NOTHING;
      FOR target IN
        SELECT DISTINCT hashtext(company_id || ':' || matter_id) AS lock_key
        FROM public.counsel_read_page_dirty
        WHERE transaction_id = txid_current() AND record_kind <> 'user' ORDER BY lock_key
      LOOP PERFORM pg_advisory_xact_lock(1129334577, target.lock_key); END LOOP;
      FOR target IN SELECT * FROM public.counsel_read_page_dirty
        WHERE transaction_id = txid_current()
        ORDER BY record_kind COLLATE "C", company_id COLLATE "C",
          matter_id COLLATE "C", source_user_id COLLATE "C"
      LOOP
        IF target.record_kind <> 'user' THEN
          PERFORM public.caseops_counsel_rebuild_v1(
            target.company_id, target.matter_id, target.record_kind);
        END IF;
      END LOOP;
      DELETE FROM public.counsel_read_page_dirty WHERE transaction_id = txid_current();
      RETURN NULL;
    END $$""",
    f"""CREATE OR REPLACE FUNCTION public.caseops_finalize_task_queue() RETURNS trigger
    LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, public AS $queue$
    DECLARE scope record; actual_key integer;
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM public.matter_task_queue_dirty
                     WHERE transaction_id = txid_current()) THEN RETURN NULL; END IF;
      -- All three deferred finalizers take SHARED DER1 + sorted per-tenant DER2
      -- (or EXCLUSIVE DER1 when users labels change) at COMMIT, after source/FK writes.
{_TASK_QUEUE_GATE_SQL}
      FOR actual_key IN SELECT DISTINCT hashtext(jsonb_build_array(
        company_id, matter_id, owner_is_null, owner_key)::text) AS lock_key
      FROM public.matter_task_queue_dirty WHERE transaction_id = txid_current() ORDER BY lock_key
      LOOP
        PERFORM pg_advisory_xact_lock(1297371441, actual_key);
      END LOOP;
      FOR scope IN SELECT company_id, matter_id, owner_is_null, owner_key
      FROM public.matter_task_queue_dirty WHERE transaction_id = txid_current()
      ORDER BY company_id COLLATE "C", matter_id COLLATE "C", owner_is_null, owner_key COLLATE "C"
      LOOP
        PERFORM public.caseops_refresh_task_queue_group(scope.company_id, scope.matter_id,
          CASE WHEN scope.owner_is_null THEN NULL ELSE scope.owner_key END);
      END LOOP;
      DELETE FROM public.matter_task_queue_dirty WHERE transaction_id = txid_current();
      RETURN NULL;
    END;
    $queue$""",
    f"""CREATE OR REPLACE FUNCTION public.caseops_readthrough_finalize_v1() RETURNS trigger
    LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, public AS $fn$
    DECLARE target record;
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM public.matter_readthrough_dirty
                     WHERE transaction_id = txid_current()) THEN RETURN NULL; END IF;
{_READTHROUGH_GATE_SQL}
      FOR target IN SELECT DISTINCT hashtext(company_id || ':' || matter_id) lock_key
        FROM public.matter_readthrough_dirty WHERE transaction_id = txid_current() ORDER BY lock_key
      LOOP PERFORM pg_advisory_xact_lock(1381257265, target.lock_key); END LOOP;
      FOR target IN SELECT company_id, matter_id FROM public.matter_readthrough_dirty
        WHERE transaction_id = txid_current() ORDER BY company_id COLLATE "C", matter_id COLLATE "C"
      LOOP
        PERFORM public.caseops_readthrough_rebuild_v1(target.company_id, target.matter_id);
      END LOOP;
      DELETE FROM public.matter_readthrough_dirty WHERE transaction_id = txid_current();
      RETURN NULL;
    END $fn$""",
    "REVOKE ALL ON FUNCTION public.caseops_counsel_finalize_v1() FROM PUBLIC",
    "REVOKE ALL ON FUNCTION public.caseops_finalize_task_queue() FROM PUBLIC",
    "REVOKE ALL ON FUNCTION public.caseops_readthrough_finalize_v1() FROM PUBLIC",
)


def upgrade() -> None:
    bind = op.get_bind()
    dialect = bind.dialect.name
    if dialect not in {"postgresql", "sqlite"}:
        raise RuntimeError("Unsupported dialect for DER1 and duplicate-index migration.")

    if dialect == "postgresql":
        op.execute("SET LOCAL lock_timeout = '5s'")
        op.execute("SET LOCAL statement_timeout = '30s'")
        for statement in _POSTGRES_FINALIZER_STATEMENTS:
            bind.exec_driver_sql(statement, execution_options={"no_parameters": True})
        schema = bind.scalar(sa.text("SELECT current_schema()"))
        if not schema:
            raise RuntimeError("Active PostgreSQL schema is unavailable.")
        with op.get_context().autocommit_block():
            for _table_name, index_name in DUPLICATE_INDEXES_TO_DROP:
                quoted_schema = bind.dialect.identifier_preparer.quote(schema)
                quoted_index = bind.dialect.identifier_preparer.quote(index_name)
                bind.exec_driver_sql(
                    f"DROP INDEX CONCURRENTLY IF EXISTS {quoted_schema}.{quoted_index}"
                )
    else:
        for _table_name, index_name in DUPLICATE_INDEXES_TO_DROP:
            quoted_index = bind.dialect.identifier_preparer.quote(index_name)
            bind.exec_driver_sql(f"DROP INDEX IF EXISTS {quoted_index}")


def downgrade() -> None:
    raise RuntimeError(
        "Per-tenant DER1 commit locks and duplicate-index cleanup are restore-forward only."
    )
