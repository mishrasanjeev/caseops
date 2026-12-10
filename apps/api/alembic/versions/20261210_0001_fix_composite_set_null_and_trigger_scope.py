"""Fix composite SET NULL foreign keys on NOT NULL company_id and narrow PG triggers.

Revision ID: 20261210_0001
Revises: 20261209_0001
DATA-GOVERNANCE-MAP: updated
Map: docs/ip-implementation/DATA_GOVERNANCE_MAP.yaml.
Six composite ``(<membership_col>, company_id)`` foreign keys referencing
``company_memberships (id, company_id)`` declared plain ``ondelete="SET NULL"``
even though ``company_id`` is ``NOT NULL``. Plain ``SET NULL`` on a composite
foreign key attempts to clear both ``<membership_col>`` and ``company_id``,
raising a ``NotNullViolation`` on ``company_id`` rather than a clean foreign-key
outcome, and PostgreSQL's column-list ``SET NULL (col)`` syntax does not exist on
SQLite. Following ``20261205_0001``, all six keys change to ``ON DELETE NO ACTION``:
deleting a referenced membership is refused cleanly, while a SQL delete of a whole
firm still cascades cleanly across parent and child tables because ``NO ACTION``
is checked at statement end (with the two two-hop ``ip_docket_records`` child
foreign keys—``fk_ip_tm_version_creator_company`` and
``fk_ip_evidence_candidate_reviewer_company``—marked ``DEFERRABLE INITIALLY
DEFERRED`` so PostgreSQL's breadth-first ``AFTER DELETE`` trigger queue finishes
the hop-2 cascade before checking the constraint).

On PostgreSQL, this migration also narrows three unfiltered derived-projection
triggers while keeping the frozen v1 schema modules and v2 finalizers intact:

1. Drops unused ``readthrough_source_v1`` on ``public.matter_hearings``
   (``caseops_readthrough_rebuild_v1`` never joins ``matter_hearings``, and
   deleting a hearing clears ``hearing_packs.hearing_id`` via ``ON DELETE SET
   NULL``, which already fires ``hearing_packs.readthrough_source_v1``).
2. Narrows ``readthrough_source_v1`` on ``public.matters`` to
   ``AFTER DELETE OR UPDATE OF id, company_id`` so matter inserts and routine
   metadata updates (``title``, ``status``, ``updated_at``, etc.) stop dirtying
   ``matter_readthrough_dirty`` and triggering full five-table rebuilds.
3. Drops ``counsel_user_insert_v1`` on ``public.users`` because
   ``company_memberships.user_id -> users.id`` is an immediate ``ON DELETE
   CASCADE`` foreign key (no committed membership can reference a newly inserted
   user), eliminating cluster-wide EXCLUSIVE ``DER1`` ``(1145393713, 0)`` lock
   acquisition on every ``INSERT INTO users`` while keeping
   ``counsel_user_update_v1`` and ``counsel_user_delete_v1`` intact.

No column, table, index, stored data class, retention period, provider
transmission or disposition changes.

MIGRATION-LOCK-RISK: acknowledged. On PostgreSQL, ``SET LOCAL lock_timeout = '5s'``
and ``SET LOCAL statement_timeout = '60s'`` bound the transaction, and all nine
affected tables are locked ``ACCESS EXCLUSIVE`` upfront in parent-to-child order
matching live request access (``users``, ``company_memberships``, ``matters``,
``matter_hearings``, ``ip_docket_records``, ``ip_trademark_particular_versions``,
``ip_evidence_candidates``, ``report_artifacts``, ``portal_publications``) so no
lock-upgrade or lock-inversion deadlock can occur. Trigger swaps are metadata-only
and all six foreign keys already validate the identical column pairs. Exceeding
either budget fails the migration with nothing changed.
MIGRATION-ROLLBACK: restore-forward. Downgrade refuses before any DDL so no
hardened foreign-key delete action or narrowed trigger scope is reverted to the
broken ``SET NULL`` on ``NOT NULL company_id`` or cluster-wide ``DER1`` insert
lock state.
"""

from __future__ import annotations

import sqlalchemy as sa

from alembic import op

revision = "20261210_0001"
down_revision = "20261209_0001"
branch_labels = None
depends_on = None

# (table_name, ((fk_name, member_col, deferred_for_two_hop_cascade), ...))
# Tables two hops below companies (companies -> ip_docket_records -> child) use
# DEFERRABLE INITIALLY DEFERRED so PostgreSQL's BFS AFTER-DELETE trigger queue
# completes the hop-2 cascade before checking the NO ACTION constraint during a
# whole-firm DELETE FROM companies, while standalone membership deletes are still
# refused with ForeignKeyViolation (SQLSTATE 23503).
COMPOSITE_FK_UPDATES: tuple[tuple[str, tuple[tuple[str, str, bool], ...]], ...] = (
    (
        "ip_docket_records",
        (("fk_ip_docket_creator_company", "created_by_membership_id", False),),
    ),
    (
        "ip_trademark_particular_versions",
        (("fk_ip_tm_version_creator_company", "created_by_membership_id", True),),
    ),
    (
        "ip_evidence_candidates",
        (("fk_ip_evidence_candidate_reviewer_company", "reviewed_by_membership_id", True),),
    ),
    (
        "report_artifacts",
        (
            ("fk_report_artifact_generator_company", "generated_by_membership_id", False),
            ("fk_report_artifact_approver_company", "approved_by_membership_id", False),
        ),
    ),
    (
        "portal_publications",
        (("fk_portal_publication_approver_company", "approved_by_membership_id", False),),
    ),
)

_POSTGRES_LOCK_TABLES: tuple[str, ...] = (
    "users",
    "company_memberships",
    "matters",
    "matter_hearings",
    "ip_docket_records",
    "ip_trademark_particular_versions",
    "ip_evidence_candidates",
    "report_artifacts",
    "portal_publications",
)

_POSTGRES_TRIGGER_NARROWING_STATEMENTS: tuple[str, ...] = (
    "DROP TRIGGER IF EXISTS counsel_user_insert_v1 ON public.users",
    "DROP TRIGGER IF EXISTS readthrough_source_v1 ON public.matter_hearings",
    "DROP TRIGGER IF EXISTS readthrough_source_v1 ON public.matters",
    (
        "CREATE TRIGGER readthrough_source_v1 "
        "AFTER DELETE OR UPDATE OF id, company_id ON public.matters "
        "FOR EACH ROW EXECUTE FUNCTION public.caseops_readthrough_mark_v1()"
    ),
)


def _fk_matches_target(
    foreign_keys: list[dict],
    fk_name: str,
    member_col: str,
    *,
    deferred: bool,
) -> bool:
    for foreign_key in foreign_keys:
        if (
            foreign_key.get("name") == fk_name
            and foreign_key.get("referred_table") == "company_memberships"
            and foreign_key.get("constrained_columns") == [member_col, "company_id"]
            and foreign_key.get("referred_columns") == ["id", "company_id"]
        ):
            options = foreign_key.get("options") or {}
            ondelete = (options.get("ondelete") or "NO ACTION").upper()
            if ondelete != "NO ACTION":
                return False
            if deferred:
                return bool(options.get("deferrable")) and (
                    (options.get("initially") or "").upper() == "DEFERRED"
                )
            return not options.get("deferrable")
    return False


def _fk_kwargs(deferred: bool) -> dict[str, object]:
    kwargs: dict[str, object] = {"ondelete": "NO ACTION"}
    if deferred:
        kwargs["deferrable"] = True
        kwargs["initially"] = "DEFERRED"
    return kwargs


def upgrade() -> None:
    bind = op.get_bind()
    dialect = bind.dialect.name
    if dialect not in {"postgresql", "sqlite"}:
        raise RuntimeError(
            "Unsupported dialect for composite foreign-key and trigger-scope migration."
        )

    if dialect == "postgresql":
        op.execute("SET LOCAL lock_timeout = '5s'")
        op.execute("SET LOCAL statement_timeout = '60s'")
        locked = ", ".join(f"public.{table_name}" for table_name in _POSTGRES_LOCK_TABLES)
        bind.exec_driver_sql(f"LOCK TABLE {locked} IN ACCESS EXCLUSIVE MODE")

        inspector = sa.inspect(bind)
        for table_name, fk_specs in COMPOSITE_FK_UPDATES:
            foreign_keys = inspector.get_foreign_keys(table_name)
            for fk_name, member_col, deferred in fk_specs:
                if _fk_matches_target(foreign_keys, fk_name, member_col, deferred=deferred):
                    continue
                quoted_table = bind.dialect.identifier_preparer.quote(table_name)
                quoted_fk = bind.dialect.identifier_preparer.quote(fk_name)
                bind.exec_driver_sql(
                    f"ALTER TABLE public.{quoted_table} DROP CONSTRAINT IF EXISTS {quoted_fk}"
                )
                op.create_foreign_key(
                    fk_name,
                    table_name,
                    "company_memberships",
                    [member_col, "company_id"],
                    ["id", "company_id"],
                    **_fk_kwargs(deferred),
                )

        for statement in _POSTGRES_TRIGGER_NARROWING_STATEMENTS:
            bind.exec_driver_sql(statement, execution_options={"no_parameters": True})
        return

    if bind.exec_driver_sql("PRAGMA foreign_keys").scalar():
        raise RuntimeError(
            "Refusing to rebuild tables with composite membership foreign keys on SQLite "
            "while foreign keys are enforced on the migration connection; referencing child "
            "rows would be deleted or cleared. Run the migration with PRAGMA foreign_keys=OFF."
        )

    inspector = sa.inspect(bind)
    for table_name, fk_specs in COMPOSITE_FK_UPDATES:
        foreign_keys = inspector.get_foreign_keys(table_name)
        existing_names = {foreign_key.get("name") for foreign_key in foreign_keys}
        pending = [
            (fk_name, member_col, deferred)
            for fk_name, member_col, deferred in fk_specs
            if not _fk_matches_target(foreign_keys, fk_name, member_col, deferred=deferred)
        ]
        if not pending:
            continue
        # SQLite >= 3.26 validates every schema trigger on ALTER TABLE RENAME TO
        # (and DROP TABLE removes triggers attached to the table itself). Capture
        # any trigger attached to or referencing this table so it is restored
        # verbatim after batch_alter_table finishes.
        dependent_triggers = bind.execute(
            sa.text(
                "SELECT name, sql FROM sqlite_master "
                "WHERE type = 'trigger' AND sql IS NOT NULL "
                "AND (tbl_name = :table_name OR lower(sql) LIKE :pattern) "
                "ORDER BY name"
            ),
            {"table_name": table_name, "pattern": f"%{table_name.lower()}%"},
        ).all()
        for trigger_name, _trigger_sql in dependent_triggers:
            quoted_trigger = bind.dialect.identifier_preparer.quote(trigger_name)
            bind.exec_driver_sql(f"DROP TRIGGER IF EXISTS {quoted_trigger}")
        with op.batch_alter_table(table_name) as batch:
            for fk_name, member_col, deferred in pending:
                if fk_name in existing_names:
                    batch.drop_constraint(fk_name, type_="foreignkey")
                batch.create_foreign_key(
                    fk_name,
                    "company_memberships",
                    [member_col, "company_id"],
                    ["id", "company_id"],
                    **_fk_kwargs(deferred),
                )
        for _trigger_name, trigger_sql in dependent_triggers:
            bind.exec_driver_sql(trigger_sql, execution_options={"no_parameters": True})


def downgrade() -> None:
    raise RuntimeError(
        "Composite membership foreign-key delete hardening and deferred trigger "
        "narrowing are restore-forward only."
    )
