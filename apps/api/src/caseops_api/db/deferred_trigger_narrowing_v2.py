"""Narrowed PostgreSQL trigger scope (v2) for deferred read-through projections.

Migration 20261027_0008 installed unfiltered ``readthrough_source_v1`` triggers on
``matter_hearings`` and ``matters`` (``AFTER INSERT OR UPDATE OR DELETE``), and
migration 20261027_0005 installed ``counsel_user_insert_v1`` (``AFTER INSERT ON
public.users``).

1. ``matter_hearings`` is never joined by ``caseops_readthrough_rebuild_v1`` (and
   deleting a hearing clears ``hearing_packs.hearing_id`` via ``ON DELETE SET
   NULL``, which already fires ``hearing_packs.readthrough_source_v1``). Dropping
   ``readthrough_source_v1`` on ``public.matter_hearings`` eliminates wasted
   dirty-scope writes and full five-table readthrough rebuilds on every hearing
   write.
2. ``caseops_readthrough_rebuild_v1`` reads only ``matters.id`` and
   ``matters.company_id``; child rows in ``recommendations`` and ``hearing_packs``
   cannot exist before their parent ``matters`` row because of foreign keys, and
   they fire their own source triggers when inserted. Narrowing
   ``readthrough_source_v1`` on ``public.matters`` to
   ``AFTER DELETE OR UPDATE OF id, company_id`` skips dirty-scope writes and
   rebuilds on ``INSERT`` and on routine matter updates (``title``, ``status``,
   ``updated_at``, etc.) while preserving delete and tenant/id move maintenance.
3. ``company_memberships.user_id -> users.id`` is an immediate ``ON DELETE
   CASCADE`` foreign key, so no committed membership can reference a newly
   inserted ``users`` row. Dropping ``counsel_user_insert_v1`` eliminates
   cluster-wide EXCLUSIVE ``DER1`` ``(1145393713, 0)`` lock acquisition on every
   ``INSERT INTO users`` while keeping ``counsel_user_update_v1`` and
   ``counsel_user_delete_v1`` intact so renames and deletes remain serialized
   against concurrent first-membership + counsel-assignment commits.

The frozen v1 schema modules (``task_queue_page_schema_v1.py``,
``matter_readthrough_page_schema_v1.py``) and ``deferred_finalize_v2.py`` remain
untouched for closed migrations 20261027_0006, 20261027_0008, and 20261208_0001.
"""

from __future__ import annotations

READTHROUGH_MATTERS_TRIGGER_SQL = (
    "CREATE TRIGGER readthrough_source_v1 "
    "AFTER DELETE OR UPDATE OF id, company_id ON public.matters "
    "FOR EACH ROW EXECUTE FUNCTION public.caseops_readthrough_mark_v1()"
)


def postgres_statements(*, include_readthrough: bool = True) -> list[str]:
    statements: list[str] = [
        "DROP TRIGGER IF EXISTS counsel_user_insert_v1 ON public.users",
    ]
    if include_readthrough:
        statements.extend(
            [
                "DROP TRIGGER IF EXISTS readthrough_source_v1 ON public.matter_hearings",
                "DROP TRIGGER IF EXISTS readthrough_source_v1 ON public.matters",
                READTHROUGH_MATTERS_TRIGGER_SQL,
            ]
        )
    return statements


def install(connection, *, include_readthrough: bool = True) -> None:
    if connection.dialect.name == "sqlite":
        return
    if connection.dialect.name != "postgresql":
        raise RuntimeError("Deferred trigger narrowing requires a reviewed database dialect.")
    for statement in postgres_statements(include_readthrough=include_readthrough):
        connection.exec_driver_sql(statement, execution_options={"no_parameters": True})


def install_model_schema(metadata, connection, **kw) -> None:
    if connection.dialect.name != "postgresql":
        return
    created = {table.name for table in kw.get("tables", ())}
    if "users" not in created and "matters" not in created:
        return
    has_readthrough = bool(
        connection.exec_driver_sql(
            "SELECT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n "
            "ON n.oid = p.pronamespace WHERE n.nspname = 'public' "
            "AND p.proname = 'caseops_readthrough_mark_v1')"
        ).scalar()
    )
    install(connection, include_readthrough=has_readthrough)
