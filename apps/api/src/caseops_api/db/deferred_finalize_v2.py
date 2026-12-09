"""Per-tenant DER1/DER2 deferred finalizers (v2) for PostgreSQL read-through projections.

Replaces the cluster-wide `pg_advisory_xact_lock(1145393713, 0)` mutex introduced by
the frozen v1 schemas (migrations 20261027_0005, 20261027_0006, 20261027_0008) with a
two-level SHARED/EXCLUSIVE + per-tenant advisory lock protocol:

1. Global user-label barrier (`GLOBAL_USER_GATE_NAMESPACE = 1145393713`, key `0`):
   - Transactions that dirty `users` (`counsel_read_page_dirty.record_kind = 'user'`)
     acquire EXCLUSIVE `pg_advisory_xact_lock(1145393713, 0)` and stamp transaction-local
     `caseops.der1_exclusive = '1'`. Because every tenant-scoped finalizer acquires the
     matching SHARED lock, a `User` rename serializes against every concurrent tenant
     commit—including a first-membership + counsel-assignment insert whose membership
     row is not yet visible under MVCC.
   - All tenant-scoped commits (all non-`users` writes) acquire SHARED
     `pg_advisory_xact_lock_shared(1145393713, 0)` FIRST (100% non-blocking across
     concurrent tenants), followed by per-tenant EXCLUSIVE locks below.

2. Per-tenant commit lock (`TENANT_GATE_NAMESPACE = 1145393714`, `hashtext(company_id)`):
   - Tenant-scoped commits compute the union of all `company_id`s across all three dirty
     tables for `txid_current()` and acquire `pg_advisory_xact_lock(1145393714, key)` in
     strictly ascending integer `hashtext(company_id)` order (`ORDER BY tenant_key`).
   - Using a dedicated namespace (`1145393714`) prevents any key collision with
     `(1145393713, 0)` and guarantees no SHARED -> EXCLUSIVE upgrade ever occurs.

Deadlock-freedom proof:
- At deferred COMMIT time, all row triggers have already populated all dirty tables.
- All three finalizers evaluate the identical `caseops.der1_exclusive` / `record_kind =
  'user'` predicate BEFORE taking any lock, so a transaction with a `users` rename
  always takes EXCLUSIVE `(1145393713, 0)` directly and never upgrades from SHARED.
- Tenant-only transactions acquire SHARED `(1145393713, 0)` -> sorted EXCLUSIVE
  `(1145393714, hashtext(company_id))` -> sorted scope locks (`CPG1`, `MTQ1`, `RTP1`).
- Disjoint tenants never block each other (barring a 1-in-2^32 `DER2` hash collision),
  same-tenant commits remain strictly serialized, and first-membership + `User` rename
  commits serialize cleanly in either order with fresh VOLATILE command snapshots.

The frozen v1 schema modules (`task_queue_page_schema_v1.py`,
`matter_readthrough_page_schema_v1.py`) remain byte-identical for closed migrations
20261027_0006 and 20261027_0008.
"""

from __future__ import annotations

FINALIZE_GATE_NAMESPACE = 1145393713  # DER1: key 0 (SHARED tenant / EXCLUSIVE user-label)
TENANT_GATE_NAMESPACE = 1145393714  # DER2: per-tenant hashtext(company_id) at COMMIT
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
    g_ns = FINALIZE_GATE_NAMESPACE
    t_ns = TENANT_GATE_NAMESPACE
    return f"""      IF current_setting('caseops.der1_exclusive', true) = '1'
         OR EXISTS (
           SELECT 1 FROM public.counsel_read_page_dirty
           WHERE transaction_id = txid_current() AND record_kind = 'user'
         ) THEN
        PERFORM pg_advisory_xact_lock({g_ns}, 0);
        PERFORM set_config('caseops.der1_exclusive', '1', true);
      ELSE
        PERFORM pg_advisory_xact_lock_shared({g_ns}, 0);
        FOR {loop_var} IN{_TENANT_DER2_LOCK_SQL}
        LOOP
          PERFORM pg_advisory_xact_lock({t_ns}, {lock_arg});
        END LOOP;
      END IF;"""


def counsel_finalize_sql() -> str:
    gate_sql = _gate_acquire_sql(loop_var="target", lock_arg="target.tenant_key")
    cpg_ns = COUNSEL_SCOPE_LOCK_NAMESPACE
    return f"""CREATE OR REPLACE FUNCTION public.caseops_counsel_finalize_v1() RETURNS trigger
    LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, public AS $$
    DECLARE target record;
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM public.counsel_read_page_dirty
                     WHERE transaction_id = txid_current()) THEN RETURN NULL; END IF;
{gate_sql}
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
      LOOP PERFORM pg_advisory_xact_lock({cpg_ns}, target.lock_key); END LOOP;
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
    gate_sql = _gate_acquire_sql(loop_var="actual_key", lock_arg="actual_key")
    mtq_ns = TASK_QUEUE_SCOPE_LOCK_NAMESPACE
    return f"""CREATE OR REPLACE FUNCTION public.caseops_finalize_task_queue() RETURNS trigger
    LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, public AS $queue$
    DECLARE scope record; actual_key integer;
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM public.matter_task_queue_dirty
                     WHERE transaction_id = txid_current()) THEN RETURN NULL; END IF;
      -- All three deferred finalizers take SHARED DER1 + sorted per-tenant DER2
      -- (or EXCLUSIVE DER1 when users labels change) at COMMIT, after source/FK writes.
{gate_sql}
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
      RETURN NULL;
    END;
    $queue$"""


def readthrough_finalize_sql() -> str:
    gate_sql = _gate_acquire_sql(loop_var="target", lock_arg="target.tenant_key")
    rt_ns = READTHROUGH_SCOPE_LOCK_NAMESPACE
    return f"""CREATE OR REPLACE FUNCTION public.caseops_readthrough_finalize_v1() RETURNS trigger
    LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, public AS $fn$
    DECLARE target record;
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM public.matter_readthrough_dirty
                     WHERE transaction_id = txid_current()) THEN RETURN NULL; END IF;
{gate_sql}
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
