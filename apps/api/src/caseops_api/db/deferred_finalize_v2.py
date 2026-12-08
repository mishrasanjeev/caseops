"""Per-tenant DER1 deferred finalizers (v2) for PostgreSQL read-through projections.

Replaces the cluster-wide `pg_advisory_xact_lock(1145393713, 0)` mutex introduced by
the frozen v1 schemas (migrations 20261027_0005, 20261027_0006, 20261027_0008) with
deterministic per-tenant locking (`pg_advisory_xact_lock(1145393713, hashtext(company_id))`).

Deadlock-freedom proof:
- Every one of the three deferred finalizers computes the union of all `company_id`s
  touched by the current transaction across all three dirty tables (plus
  `company_memberships` for dirty `users` rows) BEFORE acquiring any lock.
- All tenant DER1 keys are acquired in strictly ascending `hashtext(company_id)`
  integer order (`ORDER BY tenant_key`).
- Scope-level locks (`CPG1`, `MTQ1`, `RTP1`) are only acquired AFTER all tenant DER1
  locks for the transaction are held, and are themselves sorted by ascending key.
- Distinct tenants never block each other at COMMIT (barring a 1-in-2^32 hash
  collision), while same-tenant concurrent commits and multi-projection commits
  remain strictly serialized and consistent.

The frozen v1 schema modules (`task_queue_page_schema_v1.py`,
`matter_readthrough_page_schema_v1.py`) remain byte-identical for closed migrations
20261027_0006 and 20261027_0008.
"""

from __future__ import annotations

FINALIZE_GATE_NAMESPACE = 1145393713  # DER1: per-tenant hashtext(company_id) at COMMIT.
COUNSEL_SCOPE_LOCK_NAMESPACE = 1129334577  # CPG1
TASK_QUEUE_SCOPE_LOCK_NAMESPACE = 1297371441  # MTQ1
READTHROUGH_SCOPE_LOCK_NAMESPACE = 1381257265  # RTP1

REQUIRED_DIRTY_TABLES = frozenset(
    {
        "counsel_read_page_dirty",
        "matter_task_queue_dirty",
        "matter_readthrough_dirty",
    }
)

_TENANT_DER1_LOCK_SQL = """
      SELECT DISTINCT hashtext(company_id) AS tenant_key
      FROM (
        SELECT company_id FROM public.counsel_read_page_dirty
          WHERE transaction_id = txid_current() AND record_kind <> 'user' AND company_id <> ''
        UNION
        SELECT m.company_id FROM public.company_memberships m
          JOIN public.counsel_read_page_dirty d
            ON d.transaction_id = txid_current()
           AND d.record_kind = 'user'
           AND d.source_user_id = m.user_id
        UNION
        SELECT company_id FROM public.matter_task_queue_dirty
          WHERE transaction_id = txid_current() AND company_id <> ''
        UNION
        SELECT company_id FROM public.matter_readthrough_dirty
          WHERE transaction_id = txid_current() AND company_id <> ''
      ) tenant_scopes
      WHERE company_id IS NOT NULL AND company_id <> ''
      ORDER BY tenant_key"""


def counsel_finalize_sql() -> str:
    return f"""CREATE OR REPLACE FUNCTION public.caseops_counsel_finalize_v1() RETURNS trigger
    LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, public AS $$
    DECLARE target record;
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM public.counsel_read_page_dirty
                     WHERE transaction_id = txid_current()) THEN RETURN NULL; END IF;
      FOR target IN{_TENANT_DER1_LOCK_SQL}
      LOOP
        PERFORM pg_advisory_xact_lock({FINALIZE_GATE_NAMESPACE}, target.tenant_key);
      END LOOP;
      -- Expansion happens AFTER per-tenant DER1 and uses a fresh VOLATILE command
      -- snapshot. Whichever source/User transaction commits first is visible
      -- to the later finalizer; no first-reference association can be missed.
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
      LOOP PERFORM pg_advisory_xact_lock({COUNSEL_SCOPE_LOCK_NAMESPACE}, target.lock_key); END LOOP;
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
    END $$"""


def task_queue_finalize_sql() -> str:
    return f"""CREATE OR REPLACE FUNCTION public.caseops_finalize_task_queue() RETURNS trigger
    LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, public AS $queue$
    DECLARE scope record; actual_key integer;
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM public.matter_task_queue_dirty
                     WHERE transaction_id = txid_current()) THEN RETURN NULL; END IF;
      -- All three deferred finalizers take per-tenant DER1 in sorted hash order
      -- at COMMIT, after canonical source/FK/audit writes.
      FOR actual_key IN{_TENANT_DER1_LOCK_SQL}
      LOOP
        PERFORM pg_advisory_xact_lock({FINALIZE_GATE_NAMESPACE}, actual_key);
      END LOOP;
      FOR actual_key IN SELECT DISTINCT hashtext(jsonb_build_array(
        company_id, matter_id, owner_is_null, owner_key)::text) AS lock_key
      FROM public.matter_task_queue_dirty WHERE transaction_id = txid_current() ORDER BY lock_key
      LOOP
        PERFORM pg_advisory_xact_lock({TASK_QUEUE_SCOPE_LOCK_NAMESPACE}, actual_key);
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
    $queue$"""


def readthrough_finalize_sql() -> str:
    rt_ns = READTHROUGH_SCOPE_LOCK_NAMESPACE
    return f"""CREATE OR REPLACE FUNCTION public.caseops_readthrough_finalize_v1() RETURNS trigger
    LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, public AS $fn$
    DECLARE target record;
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM public.matter_readthrough_dirty
                     WHERE transaction_id = txid_current()) THEN RETURN NULL; END IF;
      FOR target IN{_TENANT_DER1_LOCK_SQL}
      LOOP
        PERFORM pg_advisory_xact_lock({FINALIZE_GATE_NAMESPACE}, target.tenant_key);
      END LOOP;
      FOR target IN SELECT DISTINCT hashtext(company_id || ':' || matter_id) lock_key
        FROM public.matter_readthrough_dirty WHERE transaction_id = txid_current() ORDER BY lock_key
      LOOP PERFORM pg_advisory_xact_lock({rt_ns}, target.lock_key); END LOOP;
      FOR target IN SELECT company_id, matter_id FROM public.matter_readthrough_dirty
        WHERE transaction_id = txid_current() ORDER BY company_id COLLATE "C", matter_id COLLATE "C"
      LOOP
        PERFORM public.caseops_readthrough_rebuild_v1(target.company_id, target.matter_id);
      END LOOP;
      DELETE FROM public.matter_readthrough_dirty WHERE transaction_id = txid_current();
      RETURN NULL;
    END $fn$"""


def postgres_statements(*, include_counsel: bool = True) -> list[str]:
    statements: list[str] = []
    signatures: list[str] = []
    if include_counsel:
        statements.append(counsel_finalize_sql())
        signatures.append("caseops_counsel_finalize_v1()")
    statements.append(task_queue_finalize_sql())
    signatures.append("caseops_finalize_task_queue()")
    statements.append(readthrough_finalize_sql())
    signatures.append("caseops_readthrough_finalize_v1()")
    for signature in signatures:
        statements.append(f"REVOKE ALL ON FUNCTION public.{signature} FROM PUBLIC")
    return statements


def install(connection, *, include_counsel: bool = True) -> None:
    if connection.dialect.name == "sqlite":
        return
    if connection.dialect.name != "postgresql":
        raise RuntimeError("Per-tenant DER1 finalizers require a reviewed database dialect.")
    for statement in postgres_statements(include_counsel=include_counsel):
        connection.exec_driver_sql(statement, execution_options={"no_parameters": True})


def install_model_schema(metadata, connection, **kw) -> None:
    if connection.dialect.name != "postgresql":
        return
    created = {table.name for table in kw.get("tables", ())}
    if not REQUIRED_DIRTY_TABLES.issubset(created):
        return
    has_counsel = bool(
        connection.exec_driver_sql(
            "SELECT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n "
            "ON n.oid = p.pronamespace WHERE n.nspname = 'public' "
            "AND p.proname = 'caseops_counsel_rebuild_v1')"
        ).scalar()
    )
    install(connection, include_counsel=has_counsel)
