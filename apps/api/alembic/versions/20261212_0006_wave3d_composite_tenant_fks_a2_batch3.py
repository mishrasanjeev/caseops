"""Wave 3D (Wave A-2 Batch 3/3): deferred composite tenant FKs on SET NULL paths.

Revision ID: 20261212_0006
Revises: 20261212_0005
DATA-GOVERNANCE-MAP: updated
Map: docs/ip-implementation/DATA_GOVERNANCE_MAP.yaml.

This migration (Batch 3 of 3) upgrades 51 single-column ``ON DELETE SET NULL`` tenant-to-
tenant foreign keys across 33 child tables (``matter_invoice_payment_attempts`` through
``tracked_case_provider_operations``) referencing 7 parent tables that already carry
``UniqueConstraint(id, company_id)`` (``company_memberships``, ``matter_deadlines``,
``matter_tasks``, ``matters``, ``portal_users``, ``recommendations``, ``teams``):

1. Zero-data-mutation pre-audit: refuses before any DDL if any row has non-null
   ``(<col>, company_id)`` without a matching ``<parent>(id, company_id)``.
2. Retains every existing single-column ``ON DELETE SET NULL`` foreign key and
   adds a companion named composite foreign key
   ``(<col>, company_id) -> <parent>(id, company_id)`` declared with
   ``MATCH SIMPLE DEFERRABLE INITIALLY DEFERRED`` (default ``NO ACTION``),
   matching the ``BulkImportJob`` deferred-pair pattern so cross-tenant writes
   fail at ``COMMIT`` while ``DELETE FROM <parent>`` fires immediate single-col
   ``SET NULL`` (preserving ``company_id``) and whole-firm ``DELETE FROM
   companies`` cascades cleanly across multi-hop children.
   Also creates the missing single-column ``ON DELETE SET NULL`` foreign key on
   ``matters.next_hearing_updated_by_membership_id -> company_memberships.id``
   so deleting a referenced membership cleanly clears the column before the
   deferred composite check executes.
3. Adds 49 composite ``ix_fk_*`` btree support indexes for every migrated
   foreign key not already covered by an existing composite index or unique
   constraint, and removes the 49 single-column non-unique indexes that
   become left-prefix redundant under those composite indexes.

No column, table, stored data class, retention period, provider transmission,
or disposition changes.

MIGRATION-LOCK-RISK: acknowledged. On PostgreSQL, ``SET LOCAL lock_timeout =
'5s'`` and ``SET LOCAL statement_timeout = '60s'`` bound the transactional
foreign-key phase, and only this batch's 36 involved tables (7 parent
tables and 33 child tables) are locked ``ACCESS EXCLUSIVE`` upfront in
topological parent-before-child order to prevent lock-inversion deadlocks. All
49 new composite btree indexes are built concurrently (with
``indisvalid AND indisready`` verified) and all 49 shadowed single-column
indexes are removed concurrently outside the transaction block in
``autocommit_block()``.
MIGRATION-ROLLBACK: restore-forward. Downgrade refuses before any DDL so
database-enforced tenant boundaries and index hygiene cannot be weakened in
place.
"""

from __future__ import annotations

import sqlalchemy as sa

from alembic import op

revision = "20261212_0006"
down_revision = "20261212_0005"
branch_labels = None
depends_on = None

# (table_name, column_name, parent_table, constraint_name)
WAVE3D_BATCH3_COMPOSITE_FKS: tuple[tuple[str, str, str, str], ...] = (
    (
        "matter_invoice_payment_attempts",
        "initiated_by_membership_id",
        "company_memberships",
        "fk_matter_invoice_payment_attempts_initiated_by_company",
    ),
    (
        "matter_invoices",
        "issued_by_membership_id",
        "company_memberships",
        "fk_matter_invoices_issued_by_membership_company",
    ),
    (
        "matter_invoices",
        "submitted_by_portal_user_id",
        "portal_users",
        "fk_matter_invoices_submitted_by_portal_user_company",
    ),
    (
        "matter_next_hearing_history",
        "changed_by_membership_id",
        "company_memberships",
        "fk_matter_next_hearing_history_changed_by_membership_company",
    ),
    (
        "matter_next_hearing_suggestions",
        "decided_by_membership_id",
        "company_memberships",
        "fk_matter_next_hearing_suggestions_decided_by_company",
    ),
    (
        "matter_outside_counsel_assignments",
        "assigned_by_membership_id",
        "company_memberships",
        "fk_matter_outside_counsel_assignments_assigned_by_company",
    ),
    (
        "matter_portal_grants",
        "granted_by_membership_id",
        "company_memberships",
        "fk_matter_portal_grants_granted_by_membership_company",
    ),
    (
        "matter_portal_grants",
        "revoked_by_membership_id",
        "company_memberships",
        "fk_matter_portal_grants_revoked_by_membership_company",
    ),
    (
        "matter_proceeding_signals",
        "generated_deadline_id",
        "matter_deadlines",
        "fk_matter_proceeding_signals_generated_deadline_company",
    ),
    (
        "matter_proceeding_signals",
        "generated_task_id",
        "matter_tasks",
        "fk_matter_proceeding_signals_generated_task_company",
    ),
    (
        "matter_strategy_entries",
        "created_by_membership_id",
        "company_memberships",
        "fk_matter_strategy_entries_created_by_membership_company",
    ),
    (
        "matter_strategy_entries",
        "owner_membership_id",
        "company_memberships",
        "fk_matter_strategy_entries_owner_membership_company",
    ),
    (
        "matter_strategy_entries",
        "source_recommendation_id",
        "recommendations",
        "fk_matter_strategy_entries_source_recommendation_company",
    ),
    (
        "matter_strategy_entries",
        "updated_by_membership_id",
        "company_memberships",
        "fk_matter_strategy_entries_updated_by_membership_company",
    ),
    (
        "matter_tag_assignments",
        "created_by_membership_id",
        "company_memberships",
        "fk_matter_tag_assignments_created_by_membership_company",
    ),
    (
        "matter_tags",
        "created_by_membership_id",
        "company_memberships",
        "fk_matter_tags_created_by_membership_company",
    ),
    (
        "matter_tasks",
        "created_by_membership_id",
        "company_memberships",
        "fk_matter_tasks_created_by_membership_company",
    ),
    (
        "matter_tasks",
        "owner_membership_id",
        "company_memberships",
        "fk_matter_tasks_owner_membership_company",
    ),
    (
        "matters",
        "assignee_membership_id",
        "company_memberships",
        "fk_matters_assignee_membership_company",
    ),
    (
        "matters",
        "next_hearing_updated_by_membership_id",
        "company_memberships",
        "fk_matters_next_hearing_updated_by_membership_company",
    ),
    (
        "matters",
        "responsible_lawyer_membership_id",
        "company_memberships",
        "fk_matters_responsible_lawyer_membership_company",
    ),
    (
        "matters",
        "team_id",
        "teams",
        "fk_matters_team_company",
    ),
    (
        "mock_hearing_sessions",
        "created_by_membership_id",
        "company_memberships",
        "fk_mock_hearing_sessions_created_by_membership_company",
    ),
    (
        "model_runs",
        "actor_membership_id",
        "company_memberships",
        "fk_model_runs_actor_membership_company",
    ),
    (
        "model_runs",
        "matter_id",
        "matters",
        "fk_model_runs_matter_company",
    ),
    (
        "notification_delivery_intents",
        "escalation_membership_id",
        "company_memberships",
        "fk_notification_delivery_intents_escalation_membership_company",
    ),
    (
        "notification_delivery_intents",
        "recipient_membership_id",
        "company_memberships",
        "fk_notification_delivery_intents_recipient_membership_company",
    ),
    (
        "notification_delivery_intents",
        "recipient_portal_user_id",
        "portal_users",
        "fk_notification_delivery_intents_recipient_portal_user_company",
    ),
    (
        "notification_rules",
        "created_by_membership_id",
        "company_memberships",
        "fk_notification_rules_created_by_membership_company",
    ),
    (
        "outside_counsel_spend_records",
        "recorded_by_membership_id",
        "company_memberships",
        "fk_outside_counsel_spend_records_recorded_by_membership_company",
    ),
    (
        "platform_admin_audit_events",
        "actor_membership_id",
        "company_memberships",
        "fk_platform_admin_audit_events_actor_membership_company",
    ),
    (
        "portal_publications",
        "revoked_by_membership_id",
        "company_memberships",
        "fk_portal_publications_revoked_by_membership_company",
    ),
    (
        "portal_users",
        "invited_by_membership_id",
        "company_memberships",
        "fk_portal_users_invited_by_membership_company",
    ),
    (
        "predictive_signal_runs",
        "actor_membership_id",
        "company_memberships",
        "fk_predictive_signal_runs_actor_membership_company",
    ),
    (
        "provider_spend_reservations",
        "actor_membership_id",
        "company_memberships",
        "fk_provider_spend_reservations_actor_membership_company",
    ),
    (
        "recommendations",
        "created_by_membership_id",
        "company_memberships",
        "fk_recommendations_created_by_membership_company",
    ),
    (
        "research_answers",
        "context_matter_id",
        "matters",
        "fk_research_answers_context_matter_company",
    ),
    (
        "research_answers",
        "created_by_membership_id",
        "company_memberships",
        "fk_research_answers_created_by_membership_company",
    ),
    (
        "research_answers",
        "matter_id",
        "matters",
        "fk_research_answers_matter_company",
    ),
    (
        "research_answers",
        "saved_by_membership_id",
        "company_memberships",
        "fk_research_answers_saved_by_membership_company",
    ),
    (
        "source_link_reports",
        "reported_by_membership_id",
        "company_memberships",
        "fk_source_link_reports_reported_by_membership_company",
    ),
    (
        "tenant_contract_playbooks",
        "created_by_membership_id",
        "company_memberships",
        "fk_tenant_contract_playbooks_created_by_membership_company",
    ),
    (
        "tenant_enterprise_identity_configurations",
        "updated_by_membership_id",
        "company_memberships",
        "fk_tenant_enterprise_identity_configurations_updated_by_company",
    ),
    (
        "tenant_google_workspace_configurations",
        "created_by_membership_id",
        "company_memberships",
        "fk_tenant_google_workspace_configurations_created_by_company",
    ),
    (
        "tenant_google_workspace_configurations",
        "updated_by_membership_id",
        "company_memberships",
        "fk_tenant_google_workspace_configurations_updated_by_company",
    ),
    (
        "tenant_microsoft365_configurations",
        "created_by_membership_id",
        "company_memberships",
        "fk_tenant_microsoft365_configurations_created_by_company",
    ),
    (
        "tenant_outlook_configurations",
        "created_by_membership_id",
        "company_memberships",
        "fk_tenant_outlook_configurations_created_by_membership_company",
    ),
    (
        "tenant_outlook_configurations",
        "updated_by_membership_id",
        "company_memberships",
        "fk_tenant_outlook_configurations_updated_by_membership_company",
    ),
    (
        "tenant_security_policies",
        "updated_by_membership_id",
        "company_memberships",
        "fk_tenant_security_policies_updated_by_membership_company",
    ),
    (
        "tracked_case_bookmarks",
        "matter_id",
        "matters",
        "fk_tracked_case_bookmarks_matter_company",
    ),
    (
        "tracked_case_provider_operations",
        "requested_by_membership_id",
        "company_memberships",
        "fk_tracked_case_provider_operations_requested_by_company",
    ),
)

# Historical single-column SET NULL FK present in ORM metadata but missing from DB.
# (table_name, column_name, parent_table, constraint_name)
MISSING_SINGLE_COL_SET_NULL_FKS: tuple[tuple[str, str, str, str], ...] = (
    (
        "matters",
        "next_hearing_updated_by_membership_id",
        "company_memberships",
        "matters_next_hearing_updated_by_membership_id_fkey",
    ),
)

# Statically resolvable literal index definitions for governance index-inventory parsing.
# (table_name, index_name, column_name, pg_ddl)
COMPOSITE_INDEXES_TO_CREATE: tuple[tuple[str, str, str, str], ...] = (
    (
        "matter_invoice_payment_attempts",
        "ix_fk_matter_invoice_payment_attempts_initiated_by_me_8b1a8c97",
        "initiated_by_membership_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_matter_invoice_payment_attempts_initiated_by_me_8b1a8c97 ON "
        "matter_invoice_payment_attempts (initiated_by_membership_id, company_id)",
    ),
    (
        "matter_invoices",
        "ix_fk_matter_invoices_issued_by_membe_351aa357",
        "issued_by_membership_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_matter_invoices_issued_by_membe_351aa357 ON matter_invoices "
        "(issued_by_membership_id, company_id)",
    ),
    (
        "matter_invoices",
        "ix_fk_matter_invoices_submitted_by_po_53d7ce68",
        "submitted_by_portal_user_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_matter_invoices_submitted_by_po_53d7ce68 ON matter_invoices "
        "(submitted_by_portal_user_id, company_id)",
    ),
    (
        "matter_next_hearing_history",
        "ix_fk_matter_next_hearing_history_changed_by_memb_47039a3f",
        "changed_by_membership_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_matter_next_hearing_history_changed_by_memb_47039a3f ON "
        "matter_next_hearing_history (changed_by_membership_id, company_id)",
    ),
    (
        "matter_next_hearing_suggestions",
        "ix_fk_matter_next_hearing_suggestions_decided_by_memb_07393cdb",
        "decided_by_membership_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_matter_next_hearing_suggestions_decided_by_memb_07393cdb ON "
        "matter_next_hearing_suggestions (decided_by_membership_id, company_id)",
    ),
    (
        "matter_outside_counsel_assignments",
        "ix_fk_matter_outside_counsel_assignmen_assigned_by_mem_c152ab79",
        "assigned_by_membership_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_matter_outside_counsel_assignmen_assigned_by_mem_c152ab79 ON "
        "matter_outside_counsel_assignments (assigned_by_membership_id, company_id)",
    ),
    (
        "matter_portal_grants",
        "ix_fk_matter_portal_grants_granted_by_memb_47d2f18f",
        "granted_by_membership_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_matter_portal_grants_granted_by_memb_47d2f18f ON matter_portal_grants "
        "(granted_by_membership_id, company_id)",
    ),
    (
        "matter_portal_grants",
        "ix_fk_matter_portal_grants_revoked_by_memb_03a56dff",
        "revoked_by_membership_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_matter_portal_grants_revoked_by_memb_03a56dff ON matter_portal_grants "
        "(revoked_by_membership_id, company_id)",
    ),
    (
        "matter_proceeding_signals",
        "ix_fk_matter_proceeding_signals_generated_deadl_5fb309aa",
        "generated_deadline_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_matter_proceeding_signals_generated_deadl_5fb309aa ON "
        "matter_proceeding_signals (generated_deadline_id, company_id)",
    ),
    (
        "matter_proceeding_signals",
        "ix_fk_matter_proceeding_signals_generated_task__e0391cdb",
        "generated_task_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_matter_proceeding_signals_generated_task__e0391cdb ON "
        "matter_proceeding_signals (generated_task_id, company_id)",
    ),
    (
        "matter_strategy_entries",
        "ix_fk_matter_strategy_entries_created_by_memb_9ba72d54",
        "created_by_membership_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_matter_strategy_entries_created_by_memb_9ba72d54 ON matter_strategy_entries "
        "(created_by_membership_id, company_id)",
    ),
    (
        "matter_strategy_entries",
        "ix_fk_matter_strategy_entries_owner_membershi_41a42521",
        "owner_membership_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_matter_strategy_entries_owner_membershi_41a42521 ON matter_strategy_entries "
        "(owner_membership_id, company_id)",
    ),
    (
        "matter_strategy_entries",
        "ix_fk_matter_strategy_entries_source_recommen_04818642",
        "source_recommendation_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_matter_strategy_entries_source_recommen_04818642 ON matter_strategy_entries "
        "(source_recommendation_id, company_id)",
    ),
    (
        "matter_strategy_entries",
        "ix_fk_matter_strategy_entries_updated_by_memb_86a21499",
        "updated_by_membership_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_matter_strategy_entries_updated_by_memb_86a21499 ON matter_strategy_entries "
        "(updated_by_membership_id, company_id)",
    ),
    (
        "matter_tag_assignments",
        "ix_fk_matter_tag_assignments_created_by_memb_1312b529",
        "created_by_membership_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_matter_tag_assignments_created_by_memb_1312b529 ON matter_tag_assignments "
        "(created_by_membership_id, company_id)",
    ),
    (
        "matter_tags",
        "ix_fk_matter_tags_created_by_memb_648e3697",
        "created_by_membership_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_matter_tags_created_by_memb_648e3697 ON matter_tags "
        "(created_by_membership_id, company_id)",
    ),
    (
        "matter_tasks",
        "ix_fk_matter_tasks_created_by_memb_5519fde1",
        "created_by_membership_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_matter_tasks_created_by_memb_5519fde1 ON matter_tasks "
        "(created_by_membership_id, company_id)",
    ),
    (
        "matter_tasks",
        "ix_fk_matter_tasks_owner_membershi_3a16c7ff",
        "owner_membership_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_matter_tasks_owner_membershi_3a16c7ff ON matter_tasks (owner_membership_id, "
        "company_id)",
    ),
    (
        "matters",
        "ix_fk_matters_assignee_member_d78e22ba",
        "assignee_membership_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS ix_fk_matters_assignee_member_d78e22ba ON "
        "matters (assignee_membership_id, company_id)",
    ),
    (
        "matters",
        "ix_fk_matters_next_hearing_up_1009cee0",
        "next_hearing_updated_by_membership_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS ix_fk_matters_next_hearing_up_1009cee0 ON "
        "matters (next_hearing_updated_by_membership_id, company_id)",
    ),
    (
        "matters",
        "ix_fk_matters_responsible_law_6c362fd7",
        "responsible_lawyer_membership_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS ix_fk_matters_responsible_law_6c362fd7 ON "
        "matters (responsible_lawyer_membership_id, company_id)",
    ),
    (
        "matters",
        "ix_fk_matters_team_id_company_093e2f4a",
        "team_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS ix_fk_matters_team_id_company_093e2f4a ON "
        "matters (team_id, company_id)",
    ),
    (
        "mock_hearing_sessions",
        "ix_fk_mock_hearing_sessions_created_by_memb_40419b6d",
        "created_by_membership_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_mock_hearing_sessions_created_by_memb_40419b6d ON mock_hearing_sessions "
        "(created_by_membership_id, company_id)",
    ),
    (
        "model_runs",
        "ix_fk_model_runs_actor_membershi_c3a9aa5d",
        "actor_membership_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS ix_fk_model_runs_actor_membershi_c3a9aa5d "
        "ON model_runs (actor_membership_id, company_id)",
    ),
    (
        "model_runs",
        "ix_fk_model_runs_matter_id_compa_bbc02a09",
        "matter_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS ix_fk_model_runs_matter_id_compa_bbc02a09 "
        "ON model_runs (matter_id, company_id)",
    ),
    (
        "notification_delivery_intents",
        "ix_fk_notification_delivery_intents_escalation_memb_880e2db8",
        "escalation_membership_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_notification_delivery_intents_escalation_memb_880e2db8 ON "
        "notification_delivery_intents (escalation_membership_id, company_id)",
    ),
    (
        "notification_delivery_intents",
        "ix_fk_notification_delivery_intents_recipient_membe_c9c14d2b",
        "recipient_membership_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_notification_delivery_intents_recipient_membe_c9c14d2b ON "
        "notification_delivery_intents (recipient_membership_id, company_id)",
    ),
    (
        "notification_delivery_intents",
        "ix_fk_notification_delivery_intents_recipient_porta_aa1bc82c",
        "recipient_portal_user_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_notification_delivery_intents_recipient_porta_aa1bc82c ON "
        "notification_delivery_intents (recipient_portal_user_id, company_id)",
    ),
    (
        "notification_rules",
        "ix_fk_notification_rules_created_by_memb_bd4126c3",
        "created_by_membership_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_notification_rules_created_by_memb_bd4126c3 ON notification_rules "
        "(created_by_membership_id, company_id)",
    ),
    (
        "outside_counsel_spend_records",
        "ix_fk_outside_counsel_spend_records_recorded_by_mem_ce75deb1",
        "recorded_by_membership_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_outside_counsel_spend_records_recorded_by_mem_ce75deb1 ON "
        "outside_counsel_spend_records (recorded_by_membership_id, company_id)",
    ),
    (
        "platform_admin_audit_events",
        "ix_fk_platform_admin_audit_events_actor_membershi_44a14e6d",
        "actor_membership_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_platform_admin_audit_events_actor_membershi_44a14e6d ON "
        "platform_admin_audit_events (actor_membership_id, company_id)",
    ),
    (
        "portal_publications",
        "ix_fk_portal_publications_revoked_by_memb_d39722f7",
        "revoked_by_membership_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_portal_publications_revoked_by_memb_d39722f7 ON portal_publications "
        "(revoked_by_membership_id, company_id)",
    ),
    (
        "portal_users",
        "ix_fk_portal_users_invited_by_memb_c7cf0c0a",
        "invited_by_membership_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_portal_users_invited_by_memb_c7cf0c0a ON portal_users "
        "(invited_by_membership_id, company_id)",
    ),
    (
        "predictive_signal_runs",
        "ix_fk_predictive_signal_runs_actor_membershi_efce2936",
        "actor_membership_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_predictive_signal_runs_actor_membershi_efce2936 ON predictive_signal_runs "
        "(actor_membership_id, company_id)",
    ),
    (
        "provider_spend_reservations",
        "ix_fk_provider_spend_reservations_actor_membershi_688f5660",
        "actor_membership_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_provider_spend_reservations_actor_membershi_688f5660 ON "
        "provider_spend_reservations (actor_membership_id, company_id)",
    ),
    (
        "recommendations",
        "ix_fk_recommendations_created_by_memb_838b228b",
        "created_by_membership_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_recommendations_created_by_memb_838b228b ON recommendations "
        "(created_by_membership_id, company_id)",
    ),
    (
        "research_answers",
        "ix_fk_research_answers_context_matter__97a793cf",
        "context_matter_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_research_answers_context_matter__97a793cf ON research_answers "
        "(context_matter_id, company_id)",
    ),
    (
        "research_answers",
        "ix_fk_research_answers_matter_id_compa_fbed7ebd",
        "matter_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_research_answers_matter_id_compa_fbed7ebd ON research_answers (matter_id, "
        "company_id)",
    ),
    (
        "research_answers",
        "ix_fk_research_answers_saved_by_member_3d38ed17",
        "saved_by_membership_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_research_answers_saved_by_member_3d38ed17 ON research_answers "
        "(saved_by_membership_id, company_id)",
    ),
    (
        "source_link_reports",
        "ix_fk_source_link_reports_reported_by_mem_06ff4f6e",
        "reported_by_membership_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_source_link_reports_reported_by_mem_06ff4f6e ON source_link_reports "
        "(reported_by_membership_id, company_id)",
    ),
    (
        "tenant_contract_playbooks",
        "ix_fk_tenant_contract_playbooks_created_by_memb_28bded93",
        "created_by_membership_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_tenant_contract_playbooks_created_by_memb_28bded93 ON "
        "tenant_contract_playbooks (created_by_membership_id, company_id)",
    ),
    (
        "tenant_enterprise_identity_configurations",
        "ix_fk_tenant_enterprise_identity_confi_updated_by_memb_194db02f",
        "updated_by_membership_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_tenant_enterprise_identity_confi_updated_by_memb_194db02f ON "
        "tenant_enterprise_identity_configurations (updated_by_membership_id, company_id)",
    ),
    (
        "tenant_google_workspace_configurations",
        "ix_fk_tenant_google_workspace_configur_created_by_memb_5e98944d",
        "created_by_membership_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_tenant_google_workspace_configur_created_by_memb_5e98944d ON "
        "tenant_google_workspace_configurations (created_by_membership_id, company_id)",
    ),
    (
        "tenant_google_workspace_configurations",
        "ix_fk_tenant_google_workspace_configur_updated_by_memb_a3e209eb",
        "updated_by_membership_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_tenant_google_workspace_configur_updated_by_memb_a3e209eb ON "
        "tenant_google_workspace_configurations (updated_by_membership_id, company_id)",
    ),
    (
        "tenant_microsoft365_configurations",
        "ix_fk_tenant_microsoft365_configuratio_created_by_memb_3cce969c",
        "created_by_membership_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_tenant_microsoft365_configuratio_created_by_memb_3cce969c ON "
        "tenant_microsoft365_configurations (created_by_membership_id, company_id)",
    ),
    (
        "tenant_outlook_configurations",
        "ix_fk_tenant_outlook_configurations_created_by_memb_8b859fe4",
        "created_by_membership_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_tenant_outlook_configurations_created_by_memb_8b859fe4 ON "
        "tenant_outlook_configurations (created_by_membership_id, company_id)",
    ),
    (
        "tenant_outlook_configurations",
        "ix_fk_tenant_outlook_configurations_updated_by_memb_c3264b6b",
        "updated_by_membership_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_tenant_outlook_configurations_updated_by_memb_c3264b6b ON "
        "tenant_outlook_configurations (updated_by_membership_id, company_id)",
    ),
    (
        "tenant_security_policies",
        "ix_fk_tenant_security_policies_updated_by_memb_48896e3f",
        "updated_by_membership_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_tenant_security_policies_updated_by_memb_48896e3f ON "
        "tenant_security_policies (updated_by_membership_id, company_id)",
    ),
    (
        "tracked_case_provider_operations",
        "ix_fk_tracked_case_provider_operations_requested_by_me_8ba502cc",
        "requested_by_membership_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_tracked_case_provider_operations_requested_by_me_8ba502cc ON "
        "tracked_case_provider_operations (requested_by_membership_id, company_id)",
    ),
)

# 49 non-unique single-column indexes that become strict left prefixes of
# the 49 new composite (col, company_id) indexes above.
SHADOWED_SINGLE_COL_INDEXES_TO_DROP: tuple[tuple[str, str], ...] = (
    (
        "matter_invoice_payment_attempts",
        "ix_matter_invoice_payment_attempts_initiated_by_membership_id",
    ),
    ("matter_invoices", "ix_matter_invoices_issued_by_membership_id"),
    ("matter_invoices", "ix_matter_invoices_submitted_by_portal_user_id"),
    ("matter_next_hearing_history", "ix_matter_next_hearing_history_changed_by_membership_id"),
    (
        "matter_next_hearing_suggestions",
        "ix_matter_next_hearing_suggestions_decided_by_membership_id",
    ),
    (
        "matter_outside_counsel_assignments",
        "ix_matter_outside_counsel_assignments_assigned_by_membership_id",
    ),
    ("matter_portal_grants", "ix_matter_portal_grants_granted_by_membership_id"),
    ("matter_portal_grants", "ix_matter_portal_grants_revoked_by_membership_id"),
    ("matter_proceeding_signals", "ix_matter_proceeding_signals_generated_deadline_id"),
    ("matter_proceeding_signals", "ix_matter_proceeding_signals_generated_task_id"),
    ("matter_strategy_entries", "ix_matter_strategy_entries_created_by_membership_id"),
    ("matter_strategy_entries", "ix_matter_strategy_entries_owner_membership_id"),
    ("matter_strategy_entries", "ix_matter_strategy_entries_source_recommendation_id"),
    ("matter_strategy_entries", "ix_matter_strategy_entries_updated_by_membership_id"),
    ("matter_tag_assignments", "ix_matter_tag_assignments_created_by_membership_id"),
    ("matter_tags", "ix_matter_tags_created_by_membership_id"),
    ("matter_tasks", "ix_matter_tasks_created_by_membership_id"),
    ("matter_tasks", "ix_matter_tasks_owner_membership_id"),
    ("matters", "ix_matters_assignee_membership_id"),
    ("matters", "ix_matters_next_hearing_updated_by_membership_id"),
    ("matters", "ix_matters_responsible_lawyer_membership_id"),
    ("matters", "ix_matters_team_id"),
    ("mock_hearing_sessions", "ix_mock_hearing_sessions_created_by_membership_id"),
    ("model_runs", "ix_model_runs_actor_membership_id"),
    ("model_runs", "ix_model_runs_matter_id"),
    ("notification_delivery_intents", "ix_notification_delivery_intents_escalation_membership_id"),
    ("notification_delivery_intents", "ix_notification_delivery_intents_recipient_membership_id"),
    ("notification_delivery_intents", "ix_notification_delivery_intents_recipient_portal_user_id"),
    ("notification_rules", "ix_notification_rules_created_by_membership_id"),
    ("outside_counsel_spend_records", "ix_outside_counsel_spend_records_recorded_by_membership_id"),
    ("platform_admin_audit_events", "ix_platform_admin_audit_events_actor_membership_id"),
    ("portal_publications", "ix_portal_publications_revoked_by_membership_id"),
    ("portal_users", "ix_portal_users_invited_by_membership_id"),
    ("predictive_signal_runs", "ix_predictive_signal_runs_actor_membership_id"),
    ("provider_spend_reservations", "ix_provider_spend_reservations_actor_membership_id"),
    ("recommendations", "ix_recommendations_created_by_membership_id"),
    ("research_answers", "ix_research_answers_context_matter_id"),
    ("research_answers", "ix_research_answers_matter_id"),
    ("research_answers", "ix_research_answers_saved_by_membership_id"),
    ("source_link_reports", "ix_source_link_reports_reported_by_membership_id"),
    ("tenant_contract_playbooks", "ix_tenant_contract_playbooks_created_by_membership_id"),
    (
        "tenant_enterprise_identity_configurations",
        "ix_tenant_enterprise_identity_configurations_updated_by_membership_id",
    ),
    ("tenant_google_workspace_configurations", "ix_tgws_config_created_by"),
    ("tenant_google_workspace_configurations", "ix_tgws_config_updated_by"),
    (
        "tenant_microsoft365_configurations",
        "ix_tenant_microsoft365_configurations_created_by_membership_id",
    ),
    ("tenant_outlook_configurations", "ix_tenant_outlook_configurations_created_by_membership_id"),
    ("tenant_outlook_configurations", "ix_tenant_outlook_configurations_updated_by_membership_id"),
    ("tenant_security_policies", "ix_tenant_security_policies_updated_by_membership_id"),
    (
        "tracked_case_provider_operations",
        "ix_tracked_case_provider_operations_requested_by_membership_id",
    ),
)

# PostgreSQL 63-byte truncated name of
# ix_tenant_enterprise_identity_configurations_updated_by_membership_id (69 chars).
_POSTGRES_TRUNCATED_SHADOWED_INDEXES_TO_DROP: tuple[tuple[str, str], ...] = (
    (
        "tenant_enterprise_identity_configurations",
        "ix_tenant_enterprise_identity_configurations_updated_by_865e",
    ),
)

# All 36 tables in Batch 3 (parents + children) in topological
# parent-before-child order for deadlock-free upfront PostgreSQL locking.
_POSTGRES_LOCK_TABLES: tuple[str, ...] = (
    "company_memberships",
    "teams",
    "matter_tags",
    "matters",
    "notification_rules",
    "platform_admin_audit_events",
    "portal_users",
    "provider_spend_reservations",
    "source_link_reports",
    "tenant_contract_playbooks",
    "tenant_enterprise_identity_configurations",
    "tenant_google_workspace_configurations",
    "tenant_microsoft365_configurations",
    "tenant_outlook_configurations",
    "tenant_security_policies",
    "tracked_case_provider_operations",
    "matter_invoices",
    "matter_outside_counsel_assignments",
    "matter_tag_assignments",
    "predictive_signal_runs",
    "tracked_case_bookmarks",
    "matter_invoice_payment_attempts",
    "matter_next_hearing_history",
    "matter_portal_grants",
    "outside_counsel_spend_records",
    "model_runs",
    "recommendations",
    "research_answers",
    "matter_strategy_entries",
    "matter_deadlines",
    "matter_next_hearing_suggestions",
    "matter_tasks",
    "notification_delivery_intents",
    "portal_publications",
    "matter_proceeding_signals",
    "mock_hearing_sessions",
)

_REPORTED_IDS = 10

_INDEX_HEALTH = sa.text(
    "SELECT i.indisvalid AND i.indisready "
    "FROM pg_index AS i "
    "JOIN pg_class AS c ON c.oid = i.indexrelid "
    "JOIN pg_namespace AS n ON n.oid = c.relnamespace "
    "WHERE n.nspname = current_schema() AND c.relname = :name"
)

_PG_DEFERRED_COMPOSITE_FK_EXISTS = sa.text(
    """
    SELECT 1
    FROM pg_constraint AS con
    JOIN pg_class AS tbl ON tbl.oid = con.conrelid
    JOIN pg_namespace AS ns ON ns.oid = tbl.relnamespace
    JOIN pg_class AS ref_tbl ON ref_tbl.oid = con.confrelid
    JOIN pg_attribute AS c1
      ON c1.attrelid = tbl.oid AND c1.attnum = con.conkey[1]
    JOIN pg_attribute AS c2
      ON c2.attrelid = tbl.oid AND c2.attnum = con.conkey[2]
    JOIN pg_attribute AS r1
      ON r1.attrelid = ref_tbl.oid AND r1.attnum = con.confkey[1]
    JOIN pg_attribute AS r2
      ON r2.attrelid = ref_tbl.oid AND r2.attnum = con.confkey[2]
    WHERE ns.nspname = current_schema()
      AND tbl.relname = :table_name
      AND ref_tbl.relname = :parent_table
      AND con.contype = 'f'
      AND array_length(con.conkey, 1) = 2
      AND c1.attname = :column_name
      AND c2.attname = 'company_id'
      AND r1.attname = 'id'
      AND r2.attname = 'company_id'
      AND con.condeferrable = true
      AND con.condeferred = true
      AND CAST(con.confdeltype AS text) = 'a'
    LIMIT 1
    """
)

_PG_SINGLE_COL_FK_EXISTS = sa.text(
    """
    SELECT 1
    FROM pg_constraint AS con
    JOIN pg_class AS tbl ON tbl.oid = con.conrelid
    JOIN pg_namespace AS ns ON ns.oid = tbl.relnamespace
    JOIN pg_class AS ref_tbl ON ref_tbl.oid = con.confrelid
    JOIN pg_attribute AS c1
      ON c1.attrelid = tbl.oid AND c1.attnum = con.conkey[1]
    JOIN pg_attribute AS r1
      ON r1.attrelid = ref_tbl.oid AND r1.attnum = con.confkey[1]
    WHERE ns.nspname = current_schema()
      AND tbl.relname = :table_name
      AND ref_tbl.relname = :parent_table
      AND con.contype = 'f'
      AND array_length(con.conkey, 1) = 1
      AND c1.attname = :column_name
      AND r1.attname = 'id'
    LIMIT 1
    """
)


def audit_wave3d_batch3_cross_tenant_rows(bind) -> list[tuple[str, str, str, list[str]]]:
    """Return any rows whose (col, company_id) lacks a matching parent(id, company_id)."""
    preparer = bind.dialect.identifier_preparer
    violations: list[tuple[str, str, str, list[str]]] = []
    for table_name, column_name, parent_table, _fk_name in WAVE3D_BATCH3_COMPOSITE_FKS:
        quoted_table = preparer.quote(table_name)
        quoted_col = preparer.quote(column_name)
        quoted_parent = preparer.quote(parent_table)
        bad_ids = [
            str(row_id)
            for row_id in bind.scalars(
                sa.text(
                    f"SELECT child.id "
                    f"FROM {quoted_table} AS child "
                    f"LEFT JOIN {quoted_parent} AS parent "
                    f"  ON parent.id = child.{quoted_col} "
                    f" AND parent.company_id = child.company_id "
                    f"WHERE child.{quoted_col} IS NOT NULL "
                    f"  AND child.company_id IS NOT NULL "
                    f"  AND parent.id IS NULL "
                    f"ORDER BY child.id "
                    f"LIMIT :limit"
                ),
                {"limit": _REPORTED_IDS + 1},
            )
        ]
        if bad_ids:
            violations.append((table_name, column_name, parent_table, bad_ids))
    return violations


def _assert_zero_cross_tenant_rows(bind) -> None:
    violations = audit_wave3d_batch3_cross_tenant_rows(bind)
    if not violations:
        return
    details = []
    for table_name, column_name, parent_table, bad_ids in violations:
        shown = ", ".join(bad_ids[:_REPORTED_IDS])
        suffix = " (+more)" if len(bad_ids) > _REPORTED_IDS else ""
        details.append(f"{table_name}.{column_name} -> {parent_table}: [{shown}{suffix}]")
    raise RuntimeError(
        "Refusing Wave 3D (Batch 3) composite tenant FK migration: found cross-tenant "
        "or orphan rows that violate tenant-scoped foreign keys (this migration mutates no "
        "data): " + "; ".join(details)
    )


def _sqlite_has_target_composite_fk(
    foreign_keys: list[dict],
    *,
    column_name: str,
    parent_table: str,
) -> bool:
    for fk in foreign_keys:
        if (
            fk.get("referred_table") == parent_table
            and fk.get("constrained_columns") == [column_name, "company_id"]
            and fk.get("referred_columns") == ["id", "company_id"]
        ):
            actual_ondelete = ((fk.get("options") or {}).get("ondelete") or "NO ACTION").upper()
            if actual_ondelete == "NO ACTION":
                return True
    return False


def upgrade() -> None:
    bind = op.get_bind()
    dialect = bind.dialect.name
    if dialect not in {"postgresql", "sqlite"}:
        raise RuntimeError(
            "Unsupported dialect for Wave 3D (Batch 3) composite tenant FK migration."
        )

    if dialect == "postgresql":
        op.execute("SET LOCAL lock_timeout = '5s'")
        op.execute("SET LOCAL statement_timeout = '60s'")

        schema = bind.scalar(sa.text("SELECT current_schema()"))
        if not schema:
            raise RuntimeError("Active PostgreSQL schema is unavailable.")
        preparer = bind.dialect.identifier_preparer
        quoted_schema = preparer.quote(schema)

        locked = ", ".join(
            f"{quoted_schema}.{preparer.quote(table_name)}"
            for table_name in _POSTGRES_LOCK_TABLES
        )
        bind.exec_driver_sql(f"LOCK TABLE {locked} IN ACCESS EXCLUSIVE MODE")

        _assert_zero_cross_tenant_rows(bind)

        for table_name, column_name, parent_table, constraint_name in (
            MISSING_SINGLE_COL_SET_NULL_FKS
        ):
            has_single = bind.scalar(
                _PG_SINGLE_COL_FK_EXISTS,
                {
                    "table_name": table_name,
                    "parent_table": parent_table,
                    "column_name": column_name,
                },
            )
            if not has_single:
                op.create_foreign_key(
                    constraint_name,
                    table_name,
                    parent_table,
                    [column_name],
                    ["id"],
                    ondelete="SET NULL",
                )

        for table_name, column_name, parent_table, constraint_name in WAVE3D_BATCH3_COMPOSITE_FKS:
            has_comp = bind.scalar(
                _PG_DEFERRED_COMPOSITE_FK_EXISTS,
                {
                    "table_name": table_name,
                    "parent_table": parent_table,
                    "column_name": column_name,
                },
            )
            if not has_comp:
                op.create_foreign_key(
                    constraint_name,
                    table_name,
                    parent_table,
                    [column_name, "company_id"],
                    ["id", "company_id"],
                    match="SIMPLE",
                    deferrable=True,
                    initially="DEFERRED",
                )

        with op.get_context().autocommit_block():
            for _table_name, index_name, _column_name, pg_ddl in COMPOSITE_INDEXES_TO_CREATE:
                if bind.scalar(_INDEX_HEALTH, {"name": index_name}) is False:
                    quoted_index = preparer.quote(index_name)
                    bind.exec_driver_sql(
                        f"DROP INDEX CONCURRENTLY IF EXISTS {quoted_schema}.{quoted_index}"
                    )
                op.execute(pg_ddl)
                if bind.scalar(_INDEX_HEALTH, {"name": index_name}) is not True:
                    raise RuntimeError(
                        f"PostgreSQL composite FK support index is not ready: {index_name}"
                    )

            for _table_name, index_name in (
                *SHADOWED_SINGLE_COL_INDEXES_TO_DROP,
                *_POSTGRES_TRUNCATED_SHADOWED_INDEXES_TO_DROP,
            ):
                quoted_index = preparer.quote(index_name)
                bind.exec_driver_sql(
                    f"DROP INDEX CONCURRENTLY IF EXISTS {quoted_schema}.{quoted_index}"
                )
        return

    # SQLite path: refuse if foreign_keys is ON, pre-audit rows before any DDL,
    # drop shadowed single-col indexes, batch-rebuild each table preserving triggers,
    # and create all composite FK support indexes.
    if bind.exec_driver_sql("PRAGMA foreign_keys").scalar():
        raise RuntimeError(
            "Refusing to rebuild Wave 3D (Batch 3) tables on SQLite while foreign keys are "
            "enforced on the migration connection; referencing child rows would be deleted or "
            "cleared. Run the migration with PRAGMA foreign_keys=OFF."
        )

    _assert_zero_cross_tenant_rows(bind)

    preparer = bind.dialect.identifier_preparer
    for _table_name, index_name in SHADOWED_SINGLE_COL_INDEXES_TO_DROP:
        quoted_index = preparer.quote(index_name)
        bind.exec_driver_sql(f"DROP INDEX IF EXISTS {quoted_index}")

    inspector = sa.inspect(bind)
    specs_by_table: dict[str, list[tuple[str, str, str]]] = {}
    for table_name, column_name, parent_table, constraint_name in WAVE3D_BATCH3_COMPOSITE_FKS:
        specs_by_table.setdefault(table_name, []).append(
            (column_name, parent_table, constraint_name)
        )

    missing_single_by_table: dict[str, list[tuple[str, str, str]]] = {}
    for table_name, column_name, parent_table, constraint_name in MISSING_SINGLE_COL_SET_NULL_FKS:
        missing_single_by_table.setdefault(table_name, []).append(
            (column_name, parent_table, constraint_name)
        )

    for table_name, table_specs in specs_by_table.items():
        foreign_keys = inspector.get_foreign_keys(table_name)
        to_create: list[tuple[str, str, str]] = []
        for column_name, parent_table, constraint_name in table_specs:
            if not _sqlite_has_target_composite_fk(
                foreign_keys,
                column_name=column_name,
                parent_table=parent_table,
            ):
                to_create.append((column_name, parent_table, constraint_name))

        single_to_create: list[tuple[str, str, str]] = []
        for column_name, parent_table, constraint_name in missing_single_by_table.get(
            table_name, ()
        ):
            has_single = any(
                fk.get("referred_table") == parent_table
                and fk.get("constrained_columns") == [column_name]
                and fk.get("referred_columns") == ["id"]
                for fk in foreign_keys
            )
            if not has_single:
                single_to_create.append((column_name, parent_table, constraint_name))
        if not to_create and not single_to_create:
            continue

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
            quoted_trigger = preparer.quote(trigger_name)
            bind.exec_driver_sql(f"DROP TRIGGER IF EXISTS {quoted_trigger}")

        with op.batch_alter_table(table_name) as batch:
            for column_name, parent_table, constraint_name in single_to_create:
                batch.create_foreign_key(
                    constraint_name,
                    parent_table,
                    [column_name],
                    ["id"],
                    ondelete="SET NULL",
                )
            for column_name, parent_table, constraint_name in to_create:
                batch.create_foreign_key(
                    constraint_name,
                    parent_table,
                    [column_name, "company_id"],
                    ["id", "company_id"],
                    match="SIMPLE",
                    deferrable=True,
                    initially="DEFERRED",
                )

        for _trigger_name, trigger_sql in dependent_triggers:
            bind.exec_driver_sql(trigger_sql, execution_options={"no_parameters": True})

    inspector = sa.inspect(bind)
    existing_indexes_by_table = {
        table_name: {idx["name"] for idx in inspector.get_indexes(table_name)}
        for table_name in specs_by_table
    }
    for table_name, index_name, column_name, _pg_ddl in COMPOSITE_INDEXES_TO_CREATE:
        if index_name not in existing_indexes_by_table[table_name]:
            op.create_index(index_name, table_name, [column_name, "company_id"])


def downgrade() -> None:
    raise RuntimeError(
        "Wave 3D (Batch 3) composite tenant foreign keys are restore-forward only."
    )
