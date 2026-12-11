"""Narrowed PostgreSQL task-queue triggers and O(1) finalizer GUC fast-path (v2).

Replaces the unfiltered ``caseops_task_queue_{insert,update,delete}`` transition-table
trigger functions (installed by closed migration ``20261027_0006``) and extends the
per-tenant DER1/DER2 ``caseops_finalize_task_queue()`` finalizer (installed by closed
migration ``20261208_0001``) via in-place ``CREATE OR REPLACE FUNCTION``:

1. **Exact eligible-row projected symmetric difference in ``caseops_task_queue_update()``**:
   PostgreSQL forbids ``AFTER UPDATE OF <cols>`` together with ``REFERENCING OLD TABLE
   AS old_tasks NEW TABLE AS new_tasks`` transition tables (``FeatureNotSupported``).
   Instead, ``caseops_task_queue_update()`` keeps the exact statement-level transition
   table trigger (zero ``DROP TRIGGER`` / zero ``ACCESS EXCLUSIVE`` lock upgrade on
   ``public.matter_tasks``) and computes ``(old_proj EXCEPT new_proj) UNION (new_proj
   EXCEPT old_proj)`` over eligible rows and projected columns only. Updates touching
   only non-projected columns (``description``, ``created_by_membership_id``,
   ``completed_at``) or ineligible rows (``status NOT IN ('todo', 'in_progress',
   'blocked')``, ``ip_docket_id IS NOT NULL``, ``cancelled_by_matter_disposal = true``,
   or ``neutralized_* IS NOT NULL``) write zero rows to ``matter_task_queue_dirty``.
2. **Identical eligibility filtering in ``caseops_task_queue_insert()`` and
   ``caseops_task_queue_delete()``**: inserts and deletes of ineligible rows skip
   ``matter_task_queue_dirty`` entirely.
3. **O(1) transaction-local GUC fast-path in ``caseops_finalize_task_queue()``**:
   Because ``trg_task_queue_finalize`` is a ``FOR EACH ROW`` deferred constraint trigger
   on ``matter_task_queue_dirty``, a transaction dirtying ``K`` scopes invokes it ``K``
   times at ``COMMIT``. Source triggers stamp transaction-local
   ``caseops.task_queue_dirty_pending = '1'`` when ``FOUND``; the first finalizer
   invocation refreshes all scopes under the exact DER1/DER2/MTQ1 protocol, deletes all
   dirty rows for ``txid_current()``, and sets ``caseops.task_queue_dirty_pending = '0'``.
   Invocations ``#2..#K`` return immediately in O(1) without querying
   ``matter_task_queue_dirty``. Unset/``NULL`` GUC values (e.g., direct SQL inserts into
   ``matter_task_queue_dirty``) are NOT fast-returned, and subsequent ``matter_tasks``
   writes after ``SET CONSTRAINTS trg_task_queue_finalize IMMEDIATE`` flip the GUC back
   to ``'1'`` so the second commit wave still finalizes.

Preserves the exact 6-function / 5-trigger task-queue PostgreSQL catalog
(``SECURITY INVOKER``, ``SET search_path = pg_catalog, public``, ``VOLATILE``, and
``REVOKE ALL ON FUNCTION ... FROM PUBLIC``). The frozen v1 schema module
(``task_queue_page_schema_v1.py``, SHA-256 locked by ``20261027_0006``) and
``deferred_finalize_v2.py`` (owned by ``20261208_0001``) remain untouched.
"""

from __future__ import annotations

from caseops_api.db.deferred_finalize_v2 import (
    FINALIZE_GATE_NAMESPACE,
    TASK_QUEUE_SCOPE_LOCK_NAMESPACE,
    TENANT_GATE_NAMESPACE,
)

DIRTY_PENDING_GUC = "caseops.task_queue_dirty_pending"

ELIGIBLE_PREDICATE = (
    "company_id IS NOT NULL AND matter_id IS NOT NULL\n"
    "          AND ip_docket_id IS NULL AND status IN ('todo', 'in_progress', 'blocked')\n"
    "          AND cancelled_by_matter_disposal = false AND neutralized_at IS NULL\n"
    "          AND neutralized_by_ip_lifecycle_event_id IS NULL\n"
    "          AND neutralized_by_ip_lifecycle_version IS NULL"
)

PROJECTED_COLUMNS: tuple[str, ...] = (
    "company_id",
    "matter_id",
    "owner_membership_id",
    "id",
    "title",
    "status",
    "priority",
    "due_on",
    "created_at",
    "updated_at",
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


def task_queue_insert_sql() -> str:
    return f"""CREATE OR REPLACE FUNCTION public.caseops_task_queue_insert() RETURNS trigger
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, public AS $queue$
BEGIN
  -- Stamp the GUC inside the query BEFORE row insertion completes so that if
  -- trg_task_queue_finalize is currently IMMEDIATE (via SET CONSTRAINTS IMMEDIATE),
  -- the immediate finalizer sees '1' rather than a stale '0'.
  WITH eligible_scopes AS MATERIALIZED (
    SELECT DISTINCT company_id, matter_id,
           owner_membership_id IS NULL AS owner_is_null,
           coalesce(owner_membership_id, '') AS owner_key
    FROM new_tasks
    WHERE {ELIGIBLE_PREDICATE}
  ),
  mark_pending AS MATERIALIZED (
    SELECT set_config('{DIRTY_PENDING_GUC}', '1', true) AS pending_flag
    WHERE EXISTS (SELECT 1 FROM eligible_scopes)
  )
  INSERT INTO public.matter_task_queue_dirty
    (transaction_id, company_id, matter_id, owner_is_null, owner_key)
  SELECT txid_current(), s.company_id, s.matter_id, s.owner_is_null, s.owner_key
  FROM eligible_scopes AS s
  CROSS JOIN mark_pending
  ON CONFLICT DO NOTHING;
  RETURN NULL;
END;
$queue$"""


def task_queue_update_sql() -> str:
    return f"""CREATE OR REPLACE FUNCTION public.caseops_task_queue_update() RETURNS trigger
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, public AS $queue$
BEGIN
  WITH old_proj AS (
    SELECT company_id, matter_id, owner_membership_id,
           id, title, status, priority, due_on, created_at, updated_at
    FROM old_tasks
    WHERE {ELIGIBLE_PREDICATE}
  ),
  new_proj AS (
    SELECT company_id, matter_id, owner_membership_id,
           id, title, status, priority, due_on, created_at, updated_at
    FROM new_tasks
    WHERE {ELIGIBLE_PREDICATE}
  ),
  diff_rows AS MATERIALIZED (
    (SELECT * FROM old_proj EXCEPT SELECT * FROM new_proj)
    UNION
    (SELECT * FROM new_proj EXCEPT SELECT * FROM old_proj)
  ),
  mark_pending AS MATERIALIZED (
    SELECT set_config('{DIRTY_PENDING_GUC}', '1', true) AS pending_flag
    WHERE EXISTS (SELECT 1 FROM diff_rows)
  )
  INSERT INTO public.matter_task_queue_dirty
    (transaction_id, company_id, matter_id, owner_is_null, owner_key)
  SELECT DISTINCT txid_current(), d.company_id, d.matter_id,
         d.owner_membership_id IS NULL, coalesce(d.owner_membership_id, '')
  FROM diff_rows AS d
  CROSS JOIN mark_pending
  ON CONFLICT DO NOTHING;
  RETURN NULL;
END;
$queue$"""


def task_queue_delete_sql() -> str:
    return f"""CREATE OR REPLACE FUNCTION public.caseops_task_queue_delete() RETURNS trigger
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, public AS $queue$
BEGIN
  WITH eligible_scopes AS MATERIALIZED (
    SELECT DISTINCT company_id, matter_id,
           owner_membership_id IS NULL AS owner_is_null,
           coalesce(owner_membership_id, '') AS owner_key
    FROM old_tasks
    WHERE {ELIGIBLE_PREDICATE}
  ),
  mark_pending AS MATERIALIZED (
    SELECT set_config('{DIRTY_PENDING_GUC}', '1', true) AS pending_flag
    WHERE EXISTS (SELECT 1 FROM eligible_scopes)
  )
  INSERT INTO public.matter_task_queue_dirty
    (transaction_id, company_id, matter_id, owner_is_null, owner_key)
  SELECT txid_current(), s.company_id, s.matter_id, s.owner_is_null, s.owner_key
  FROM eligible_scopes AS s
  CROSS JOIN mark_pending
  ON CONFLICT DO NOTHING;
  RETURN NULL;
END;
$queue$"""


def task_queue_finalize_sql() -> str:
    g_ns = FINALIZE_GATE_NAMESPACE
    t_ns = TENANT_GATE_NAMESPACE
    mtq_ns = TASK_QUEUE_SCOPE_LOCK_NAMESPACE
    return f"""CREATE OR REPLACE FUNCTION public.caseops_finalize_task_queue() RETURNS trigger
    LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, public AS $queue$
    DECLARE scope record; actual_key integer;
    BEGIN
      IF current_setting('{DIRTY_PENDING_GUC}', true) = '0' THEN RETURN NULL; END IF;
      IF NOT EXISTS (SELECT 1 FROM public.matter_task_queue_dirty
                     WHERE transaction_id = txid_current()) THEN
        PERFORM set_config('{DIRTY_PENDING_GUC}', '0', true);
        RETURN NULL;
      END IF;
      -- All three deferred finalizers take SHARED DER1 + sorted per-tenant DER2
      -- (or EXCLUSIVE DER1 when users labels change) at COMMIT, after source/FK writes.
      IF current_setting('caseops.der1_exclusive', true) = '1'
         OR EXISTS (
           SELECT 1 FROM public.counsel_read_page_dirty
           WHERE transaction_id = txid_current() AND record_kind = 'user'
         ) THEN
        PERFORM pg_advisory_xact_lock({g_ns}, 0);
        PERFORM set_config('caseops.der1_exclusive', '1', true);
      ELSE
        PERFORM pg_advisory_xact_lock_shared({g_ns}, 0);
        FOR actual_key IN{_TENANT_DER2_LOCK_SQL}
        LOOP
          PERFORM pg_advisory_xact_lock({t_ns}, actual_key);
        END LOOP;
      END IF;
      FOR actual_key IN SELECT DISTINCT hashtext(jsonb_build_array(
        company_id, matter_id, owner_is_null, owner_key)::text) AS lock_key
      FROM public.matter_task_queue_dirty WHERE transaction_id = txid_current() ORDER BY lock_key
      LOOP
        PERFORM pg_advisory_xact_lock({mtq_ns}, actual_key);
      END LOOP;
      FOR scope IN SELECT company_id, matter_id, owner_is_null, owner_key
      FROM public.matter_task_queue_dirty WHERE transaction_id = txid_current()
      ORDER BY company_id COLLATE "C", matter_id COLLATE "C", owner_is_null, owner_key COLLATE "C"
      LOOP
        PERFORM public.caseops_refresh_task_queue_group(scope.company_id, scope.matter_id,
          CASE WHEN scope.owner_is_null THEN NULL ELSE scope.owner_key END);
      END LOOP;
      DELETE FROM public.matter_task_queue_dirty WHERE transaction_id = txid_current();
      PERFORM set_config('{DIRTY_PENDING_GUC}', '0', true);
      RETURN NULL;
    END;
    $queue$"""


def postgres_statements(*, include_finalizer: bool = True) -> list[str]:
    statements: list[str] = [
        task_queue_insert_sql(),
        task_queue_update_sql(),
        task_queue_delete_sql(),
    ]
    signatures: list[str] = [
        "caseops_task_queue_insert()",
        "caseops_task_queue_update()",
        "caseops_task_queue_delete()",
    ]
    if include_finalizer:
        statements.append(task_queue_finalize_sql())
        signatures.append("caseops_finalize_task_queue()")
    for signature in signatures:
        statements.append(f"REVOKE ALL ON FUNCTION public.{signature} FROM PUBLIC")
    return statements


def apply_postgres_schema(connection, *, include_finalizer: bool = True) -> None:
    if connection.dialect.name == "sqlite":
        return
    if connection.dialect.name != "postgresql":
        raise RuntimeError(
            "Task-queue trigger narrowing requires a reviewed database dialect."
        )
    for statement in postgres_statements(include_finalizer=include_finalizer):
        connection.exec_driver_sql(statement, execution_options={"no_parameters": True})


install = apply_postgres_schema


def install_model_schema(metadata, connection, **kw) -> None:
    if connection.dialect.name != "postgresql":
        return
    created = {table.name for table in kw.get("tables", ())}
    if not ({"matter_tasks", "matter_task_queue_dirty", "matter_task_queue_pages"} & created):
        return
    has_task_queue = bool(
        connection.exec_driver_sql(
            "SELECT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n "
            "ON n.oid = p.pronamespace WHERE n.nspname = 'public' "
            "AND p.proname = 'caseops_task_queue_update')"
        ).scalar()
    )
    if not has_task_queue:
        return
    has_all_dirty_tables = (
        int(
            connection.exec_driver_sql(
                "SELECT count(*) FROM pg_class c JOIN pg_namespace n "
                "ON n.oid = c.relnamespace WHERE n.nspname = 'public' "
                "AND c.relkind = 'r' AND c.relname IN "
                "('counsel_read_page_dirty', 'matter_task_queue_dirty', "
                "'matter_readthrough_dirty')"
            ).scalar()
            or 0
        )
        == 3
    )
    apply_postgres_schema(connection, include_finalizer=has_all_dirty_tables)
