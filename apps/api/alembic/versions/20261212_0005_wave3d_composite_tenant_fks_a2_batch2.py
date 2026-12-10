"""Wave 3D (Wave A-2 Batch 2/3): deferred composite tenant FKs on SET NULL paths.

Revision ID: 20261212_0005
Revises: 20261212_0004
DATA-GOVERNANCE-MAP: updated
Map: docs/ip-implementation/DATA_GOVERNANCE_MAP.yaml.

This migration (Batch 2 of 3) upgrades 48 single-column ``ON DELETE SET NULL`` tenant-to-
tenant foreign keys across 34 child tables (``employee_bulk_import_rows`` through
``matter_invoice_exports``) referencing 5 parent tables that already carry
``UniqueConstraint(id, company_id)`` (``company_memberships``, ``ip_title_interests``,
``matter_deadlines``, ``matter_tasks``, ``matters``):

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
3. Adds 48 composite ``ix_fk_*`` btree support indexes for every migrated
   foreign key not already covered by an existing composite index or unique
   constraint, and removes the 48 single-column non-unique indexes that
   become left-prefix redundant under those composite indexes.

No column, table, stored data class, retention period, provider transmission,
or disposition changes.

MIGRATION-LOCK-RISK: acknowledged. On PostgreSQL, ``SET LOCAL lock_timeout =
'5s'`` and ``SET LOCAL statement_timeout = '60s'`` bound the transactional
foreign-key phase, and only this batch's 38 involved tables (5 parent
tables and 34 child tables) are locked ``ACCESS EXCLUSIVE`` upfront in
topological parent-before-child order to prevent lock-inversion deadlocks. All
48 new composite btree indexes are built concurrently (with
``indisvalid AND indisready`` verified) and all 48 shadowed single-column
indexes are removed concurrently outside the transaction block in
``autocommit_block()``.
MIGRATION-ROLLBACK: restore-forward. Downgrade refuses before any DDL so
database-enforced tenant boundaries and index hygiene cannot be weakened in
place.
"""

from __future__ import annotations

import sqlalchemy as sa

from alembic import op

revision = "20261212_0005"
down_revision = "20261212_0004"
branch_labels = None
depends_on = None

# (table_name, column_name, parent_table, constraint_name)
WAVE3D_BATCH2_COMPOSITE_FKS: tuple[tuple[str, str, str, str], ...] = (
    (
        "employee_bulk_import_rows",
        "created_membership_id",
        "company_memberships",
        "fk_employee_bulk_import_rows_created_membership_company",
    ),
    (
        "employee_profiles",
        "manager_membership_id",
        "company_memberships",
        "fk_employee_profiles_manager_membership_company",
    ),
    (
        "ethical_walls",
        "created_by_membership_id",
        "company_memberships",
        "fk_ethical_walls_created_by_membership_company",
    ),
    (
        "ethical_walls",
        "revoked_by_membership_id",
        "company_memberships",
        "fk_ethical_walls_revoked_by_membership_company",
    ),
    (
        "hearing_reminders",
        "recipient_membership_id",
        "company_memberships",
        "fk_hearing_reminders_recipient_membership_company",
    ),
    (
        "inbound_email_aliases",
        "created_by_membership_id",
        "company_memberships",
        "fk_inbound_email_aliases_created_by_membership_company",
    ),
    (
        "inbound_email_events",
        "linked_matter_id",
        "matters",
        "fk_inbound_email_events_linked_matter_company",
    ),
    (
        "inbound_email_events",
        "matched_matter_id",
        "matters",
        "fk_inbound_email_events_matched_matter_company",
    ),
    (
        "ip_cost_items",
        "reconciled_by_membership_id",
        "company_memberships",
        "fk_ip_cost_items_reconciled_by_membership_company",
    ),
    (
        "ip_deadline_incidents",
        "correction_deadline_id",
        "matter_deadlines",
        "fk_ip_deadline_incidents_correction_deadline_company",
    ),
    (
        "ip_deadline_incidents",
        "matter_deadline_id",
        "matter_deadlines",
        "fk_ip_deadline_incidents_matter_deadline_company",
    ),
    (
        "ip_deadlines",
        "confirmed_by_membership_id",
        "company_memberships",
        "fk_ip_deadlines_confirmed_by_membership_company",
    ),
    (
        "ip_deadlines",
        "created_by_membership_id",
        "company_memberships",
        "fk_ip_deadlines_created_by_membership_company",
    ),
    (
        "ip_related_right_obligations",
        "matter_deadline_id",
        "matter_deadlines",
        "fk_ip_related_right_obligations_matter_deadline_company",
    ),
    (
        "ip_related_right_obligations",
        "title_interest_id",
        "ip_title_interests",
        "fk_ip_related_right_obligations_title_interest_company",
    ),
    (
        "ip_responsibility_assignments",
        "created_by_membership_id",
        "company_memberships",
        "fk_ip_responsibility_assignments_created_by_membership_company",
    ),
    (
        "judgment_alert_rules",
        "created_by_membership_id",
        "company_memberships",
        "fk_judgment_alert_rules_created_by_membership_company",
    ),
    (
        "legal_knowledge_graph_runs",
        "created_by_membership_id",
        "company_memberships",
        "fk_legal_knowledge_graph_runs_created_by_membership_company",
    ),
    (
        "legal_update_alerts",
        "matter_id",
        "matters",
        "fk_legal_update_alerts_matter_company",
    ),
    (
        "legal_update_watchlists",
        "created_by_membership_id",
        "company_memberships",
        "fk_legal_update_watchlists_created_by_membership_company",
    ),
    (
        "legal_update_watchlists",
        "matter_id",
        "matters",
        "fk_legal_update_watchlists_matter_company",
    ),
    (
        "legal_working_calendars",
        "created_by_membership_id",
        "company_memberships",
        "fk_legal_working_calendars_created_by_membership_company",
    ),
    (
        "litigation_intelligence_review_actions",
        "actor_membership_id",
        "company_memberships",
        "fk_litigation_intelligence_review_actions_actor_company",
    ),
    (
        "mailbox_attachment_candidates",
        "matter_id",
        "matters",
        "fk_mailbox_attachment_candidates_matter_company",
    ),
    (
        "mailbox_message_imports",
        "matter_id",
        "matters",
        "fk_mailbox_message_imports_matter_company",
    ),
    (
        "matter_access_grants",
        "granted_by_membership_id",
        "company_memberships",
        "fk_matter_access_grants_granted_by_membership_company",
    ),
    (
        "matter_access_grants",
        "revoked_by_membership_id",
        "company_memberships",
        "fk_matter_access_grants_revoked_by_membership_company",
    ),
    (
        "matter_attachment_annotations",
        "created_by_membership_id",
        "company_memberships",
        "fk_matter_attachment_annotations_created_by_membership_company",
    ),
    (
        "matter_attachment_renditions",
        "requested_by_membership_id",
        "company_memberships",
        "fk_matter_attachment_renditions_requested_by_membership_company",
    ),
    (
        "matter_attachment_renditions",
        "reviewed_by_membership_id",
        "company_memberships",
        "fk_matter_attachment_renditions_reviewed_by_membership_company",
    ),
    (
        "matter_bulk_import_jobs",
        "created_by_membership_id",
        "company_memberships",
        "fk_matter_bulk_import_jobs_created_by_membership_company",
    ),
    (
        "matter_bulk_import_rows",
        "created_matter_id",
        "matters",
        "fk_matter_bulk_import_rows_created_matter_company",
    ),
    (
        "matter_bulk_update_operations",
        "uploader_membership_id",
        "company_memberships",
        "fk_matter_bulk_update_operations_uploader_membership_company",
    ),
    (
        "matter_compliance_extraction_runs",
        "created_by_membership_id",
        "company_memberships",
        "fk_matter_compliance_extraction_runs_created_by_company",
    ),
    (
        "matter_compliance_items",
        "generated_deadline_id",
        "matter_deadlines",
        "fk_matter_compliance_items_generated_deadline_company",
    ),
    (
        "matter_compliance_items",
        "generated_task_id",
        "matter_tasks",
        "fk_matter_compliance_items_generated_task_company",
    ),
    (
        "matter_compliance_items",
        "reviewed_by_membership_id",
        "company_memberships",
        "fk_matter_compliance_items_reviewed_by_membership_company",
    ),
    (
        "matter_conflict_checks",
        "ran_by_membership_id",
        "company_memberships",
        "fk_matter_conflict_checks_ran_by_membership_company",
    ),
    (
        "matter_conflict_checks",
        "resolved_by_membership_id",
        "company_memberships",
        "fk_matter_conflict_checks_resolved_by_membership_company",
    ),
    (
        "matter_court_sync_jobs",
        "requested_by_membership_id",
        "company_memberships",
        "fk_matter_court_sync_jobs_requested_by_membership_company",
    ),
    (
        "matter_deadlines",
        "assignee_membership_id",
        "company_memberships",
        "fk_matter_deadlines_assignee_membership_company",
    ),
    (
        "matter_deadlines",
        "created_by_membership_id",
        "company_memberships",
        "fk_matter_deadlines_created_by_membership_company",
    ),
    (
        "matter_file_qa_entries",
        "actor_membership_id",
        "company_memberships",
        "fk_matter_file_qa_entries_actor_membership_company",
    ),
    (
        "matter_hearings",
        "responsible_membership_id",
        "company_memberships",
        "fk_matter_hearings_responsible_membership_company",
    ),
    (
        "matter_intake_requests",
        "assigned_to_membership_id",
        "company_memberships",
        "fk_matter_intake_requests_assigned_to_membership_company",
    ),
    (
        "matter_intake_requests",
        "linked_matter_id",
        "matters",
        "fk_matter_intake_requests_linked_matter_company",
    ),
    (
        "matter_intake_requests",
        "submitted_by_membership_id",
        "company_memberships",
        "fk_matter_intake_requests_submitted_by_membership_company",
    ),
    (
        "matter_invoice_exports",
        "generated_by_membership_id",
        "company_memberships",
        "fk_matter_invoice_exports_generated_by_membership_company",
    ),
)

# Statically resolvable literal index definitions for governance index-inventory parsing.
# (table_name, index_name, column_name, pg_ddl)
COMPOSITE_INDEXES_TO_CREATE: tuple[tuple[str, str, str, str], ...] = (
    (
        "employee_bulk_import_rows",
        "ix_fk_employee_bulk_import_rows_created_members_cd8e6ddc",
        "created_membership_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_employee_bulk_import_rows_created_members_cd8e6ddc ON "
        "employee_bulk_import_rows (created_membership_id, company_id)",
    ),
    (
        "employee_profiles",
        "ix_fk_employee_profiles_manager_members_f02c03aa",
        "manager_membership_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_employee_profiles_manager_members_f02c03aa ON employee_profiles "
        "(manager_membership_id, company_id)",
    ),
    (
        "ethical_walls",
        "ix_fk_ethical_walls_created_by_memb_c0ce73e4",
        "created_by_membership_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_ethical_walls_created_by_memb_c0ce73e4 ON ethical_walls "
        "(created_by_membership_id, company_id)",
    ),
    (
        "ethical_walls",
        "ix_fk_ethical_walls_revoked_by_memb_aba7f46e",
        "revoked_by_membership_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_ethical_walls_revoked_by_memb_aba7f46e ON ethical_walls "
        "(revoked_by_membership_id, company_id)",
    ),
    (
        "hearing_reminders",
        "ix_fk_hearing_reminders_recipient_membe_8ec39be1",
        "recipient_membership_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_hearing_reminders_recipient_membe_8ec39be1 ON hearing_reminders "
        "(recipient_membership_id, company_id)",
    ),
    (
        "inbound_email_aliases",
        "ix_fk_inbound_email_aliases_created_by_memb_ee0ff0a5",
        "created_by_membership_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_inbound_email_aliases_created_by_memb_ee0ff0a5 ON inbound_email_aliases "
        "(created_by_membership_id, company_id)",
    ),
    (
        "inbound_email_events",
        "ix_fk_inbound_email_events_linked_matter_i_a352d04a",
        "linked_matter_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_inbound_email_events_linked_matter_i_a352d04a ON inbound_email_events "
        "(linked_matter_id, company_id)",
    ),
    (
        "inbound_email_events",
        "ix_fk_inbound_email_events_matched_matter__324eb21e",
        "matched_matter_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_inbound_email_events_matched_matter__324eb21e ON inbound_email_events "
        "(matched_matter_id, company_id)",
    ),
    (
        "ip_cost_items",
        "ix_fk_ip_cost_items_reconciled_by_m_4ecab073",
        "reconciled_by_membership_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_ip_cost_items_reconciled_by_m_4ecab073 ON ip_cost_items "
        "(reconciled_by_membership_id, company_id)",
    ),
    (
        "ip_deadline_incidents",
        "ix_fk_ip_deadline_incidents_correction_dead_f5e6547e",
        "correction_deadline_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_ip_deadline_incidents_correction_dead_f5e6547e ON ip_deadline_incidents "
        "(correction_deadline_id, company_id)",
    ),
    (
        "ip_deadline_incidents",
        "ix_fk_ip_deadline_incidents_matter_deadline_58f4645b",
        "matter_deadline_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_ip_deadline_incidents_matter_deadline_58f4645b ON ip_deadline_incidents "
        "(matter_deadline_id, company_id)",
    ),
    (
        "ip_deadlines",
        "ix_fk_ip_deadlines_confirmed_by_me_34a0dfc4",
        "confirmed_by_membership_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_ip_deadlines_confirmed_by_me_34a0dfc4 ON ip_deadlines "
        "(confirmed_by_membership_id, company_id)",
    ),
    (
        "ip_deadlines",
        "ix_fk_ip_deadlines_created_by_memb_6498f135",
        "created_by_membership_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_ip_deadlines_created_by_memb_6498f135 ON ip_deadlines "
        "(created_by_membership_id, company_id)",
    ),
    (
        "ip_related_right_obligations",
        "ix_fk_ip_related_right_obligations_matter_deadline_4f0ec1ed",
        "matter_deadline_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_ip_related_right_obligations_matter_deadline_4f0ec1ed ON "
        "ip_related_right_obligations (matter_deadline_id, company_id)",
    ),
    (
        "ip_related_right_obligations",
        "ix_fk_ip_related_right_obligations_title_interest__76b21f45",
        "title_interest_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_ip_related_right_obligations_title_interest__76b21f45 ON "
        "ip_related_right_obligations (title_interest_id, company_id)",
    ),
    (
        "ip_responsibility_assignments",
        "ix_fk_ip_responsibility_assignments_created_by_memb_15da2d8c",
        "created_by_membership_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_ip_responsibility_assignments_created_by_memb_15da2d8c ON "
        "ip_responsibility_assignments (created_by_membership_id, company_id)",
    ),
    (
        "judgment_alert_rules",
        "ix_fk_judgment_alert_rules_created_by_memb_b5527690",
        "created_by_membership_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_judgment_alert_rules_created_by_memb_b5527690 ON judgment_alert_rules "
        "(created_by_membership_id, company_id)",
    ),
    (
        "legal_knowledge_graph_runs",
        "ix_fk_legal_knowledge_graph_runs_created_by_memb_27df4105",
        "created_by_membership_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_legal_knowledge_graph_runs_created_by_memb_27df4105 ON "
        "legal_knowledge_graph_runs (created_by_membership_id, company_id)",
    ),
    (
        "legal_update_alerts",
        "ix_fk_legal_update_alerts_matter_id_compa_bd944197",
        "matter_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_legal_update_alerts_matter_id_compa_bd944197 ON legal_update_alerts "
        "(matter_id, company_id)",
    ),
    (
        "legal_update_watchlists",
        "ix_fk_legal_update_watchlists_created_by_memb_4d2e28c4",
        "created_by_membership_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_legal_update_watchlists_created_by_memb_4d2e28c4 ON legal_update_watchlists "
        "(created_by_membership_id, company_id)",
    ),
    (
        "legal_update_watchlists",
        "ix_fk_legal_update_watchlists_matter_id_compa_c414a743",
        "matter_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_legal_update_watchlists_matter_id_compa_c414a743 ON legal_update_watchlists "
        "(matter_id, company_id)",
    ),
    (
        "legal_working_calendars",
        "ix_fk_legal_working_calendars_created_by_memb_3d1de07c",
        "created_by_membership_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_legal_working_calendars_created_by_memb_3d1de07c ON legal_working_calendars "
        "(created_by_membership_id, company_id)",
    ),
    (
        "litigation_intelligence_review_actions",
        "ix_fk_litigation_intelligence_review_a_actor_membershi_2940ea9b",
        "actor_membership_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_litigation_intelligence_review_a_actor_membershi_2940ea9b ON "
        "litigation_intelligence_review_actions (actor_membership_id, company_id)",
    ),
    (
        "mailbox_attachment_candidates",
        "ix_fk_mailbox_attachment_candidates_matter_id_compa_c8c04a82",
        "matter_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_mailbox_attachment_candidates_matter_id_compa_c8c04a82 ON "
        "mailbox_attachment_candidates (matter_id, company_id)",
    ),
    (
        "mailbox_message_imports",
        "ix_fk_mailbox_message_imports_matter_id_compa_aad7dd97",
        "matter_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_mailbox_message_imports_matter_id_compa_aad7dd97 ON mailbox_message_imports "
        "(matter_id, company_id)",
    ),
    (
        "matter_access_grants",
        "ix_fk_matter_access_grants_granted_by_memb_92855c23",
        "granted_by_membership_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_matter_access_grants_granted_by_memb_92855c23 ON matter_access_grants "
        "(granted_by_membership_id, company_id)",
    ),
    (
        "matter_access_grants",
        "ix_fk_matter_access_grants_revoked_by_memb_86063867",
        "revoked_by_membership_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_matter_access_grants_revoked_by_memb_86063867 ON matter_access_grants "
        "(revoked_by_membership_id, company_id)",
    ),
    (
        "matter_attachment_annotations",
        "ix_fk_matter_attachment_annotations_created_by_memb_2d464d5e",
        "created_by_membership_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_matter_attachment_annotations_created_by_memb_2d464d5e ON "
        "matter_attachment_annotations (created_by_membership_id, company_id)",
    ),
    (
        "matter_attachment_renditions",
        "ix_fk_matter_attachment_renditions_requested_by_me_f6416cfd",
        "requested_by_membership_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_matter_attachment_renditions_requested_by_me_f6416cfd ON "
        "matter_attachment_renditions (requested_by_membership_id, company_id)",
    ),
    (
        "matter_attachment_renditions",
        "ix_fk_matter_attachment_renditions_reviewed_by_mem_0caae7b1",
        "reviewed_by_membership_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_matter_attachment_renditions_reviewed_by_mem_0caae7b1 ON "
        "matter_attachment_renditions (reviewed_by_membership_id, company_id)",
    ),
    (
        "matter_bulk_import_jobs",
        "ix_fk_matter_bulk_import_jobs_created_by_memb_2c3ed650",
        "created_by_membership_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_matter_bulk_import_jobs_created_by_memb_2c3ed650 ON matter_bulk_import_jobs "
        "(created_by_membership_id, company_id)",
    ),
    (
        "matter_bulk_import_rows",
        "ix_fk_matter_bulk_import_rows_created_matter__c390fb88",
        "created_matter_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_matter_bulk_import_rows_created_matter__c390fb88 ON matter_bulk_import_rows "
        "(created_matter_id, company_id)",
    ),
    (
        "matter_bulk_update_operations",
        "ix_fk_matter_bulk_update_operations_uploader_member_bfd53527",
        "uploader_membership_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_matter_bulk_update_operations_uploader_member_bfd53527 ON "
        "matter_bulk_update_operations (uploader_membership_id, company_id)",
    ),
    (
        "matter_compliance_extraction_runs",
        "ix_fk_matter_compliance_extraction_run_created_by_memb_c1d813d7",
        "created_by_membership_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_matter_compliance_extraction_run_created_by_memb_c1d813d7 ON "
        "matter_compliance_extraction_runs (created_by_membership_id, company_id)",
    ),
    (
        "matter_compliance_items",
        "ix_fk_matter_compliance_items_generated_deadl_9a79cc51",
        "generated_deadline_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_matter_compliance_items_generated_deadl_9a79cc51 ON matter_compliance_items "
        "(generated_deadline_id, company_id)",
    ),
    (
        "matter_compliance_items",
        "ix_fk_matter_compliance_items_generated_task__ca8e7a2d",
        "generated_task_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_matter_compliance_items_generated_task__ca8e7a2d ON matter_compliance_items "
        "(generated_task_id, company_id)",
    ),
    (
        "matter_compliance_items",
        "ix_fk_matter_compliance_items_reviewed_by_mem_d79cfbad",
        "reviewed_by_membership_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_matter_compliance_items_reviewed_by_mem_d79cfbad ON matter_compliance_items "
        "(reviewed_by_membership_id, company_id)",
    ),
    (
        "matter_conflict_checks",
        "ix_fk_matter_conflict_checks_ran_by_membersh_72759ec1",
        "ran_by_membership_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_matter_conflict_checks_ran_by_membersh_72759ec1 ON matter_conflict_checks "
        "(ran_by_membership_id, company_id)",
    ),
    (
        "matter_conflict_checks",
        "ix_fk_matter_conflict_checks_resolved_by_mem_10f3c751",
        "resolved_by_membership_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_matter_conflict_checks_resolved_by_mem_10f3c751 ON matter_conflict_checks "
        "(resolved_by_membership_id, company_id)",
    ),
    (
        "matter_court_sync_jobs",
        "ix_fk_matter_court_sync_jobs_requested_by_me_1c352a24",
        "requested_by_membership_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_matter_court_sync_jobs_requested_by_me_1c352a24 ON matter_court_sync_jobs "
        "(requested_by_membership_id, company_id)",
    ),
    (
        "matter_deadlines",
        "ix_fk_matter_deadlines_assignee_member_ca87dffa",
        "assignee_membership_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_matter_deadlines_assignee_member_ca87dffa ON matter_deadlines "
        "(assignee_membership_id, company_id)",
    ),
    (
        "matter_deadlines",
        "ix_fk_matter_deadlines_created_by_memb_9a59cac2",
        "created_by_membership_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_matter_deadlines_created_by_memb_9a59cac2 ON matter_deadlines "
        "(created_by_membership_id, company_id)",
    ),
    (
        "matter_file_qa_entries",
        "ix_fk_matter_file_qa_entries_actor_membershi_b91b971c",
        "actor_membership_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_matter_file_qa_entries_actor_membershi_b91b971c ON matter_file_qa_entries "
        "(actor_membership_id, company_id)",
    ),
    (
        "matter_hearings",
        "ix_fk_matter_hearings_responsible_mem_e56c730c",
        "responsible_membership_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_matter_hearings_responsible_mem_e56c730c ON matter_hearings "
        "(responsible_membership_id, company_id)",
    ),
    (
        "matter_intake_requests",
        "ix_fk_matter_intake_requests_assigned_to_mem_5b35196b",
        "assigned_to_membership_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_matter_intake_requests_assigned_to_mem_5b35196b ON matter_intake_requests "
        "(assigned_to_membership_id, company_id)",
    ),
    (
        "matter_intake_requests",
        "ix_fk_matter_intake_requests_linked_matter_i_112963b1",
        "linked_matter_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_matter_intake_requests_linked_matter_i_112963b1 ON matter_intake_requests "
        "(linked_matter_id, company_id)",
    ),
    (
        "matter_intake_requests",
        "ix_fk_matter_intake_requests_submitted_by_me_6b4e77d0",
        "submitted_by_membership_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_matter_intake_requests_submitted_by_me_6b4e77d0 ON matter_intake_requests "
        "(submitted_by_membership_id, company_id)",
    ),
    (
        "matter_invoice_exports",
        "ix_fk_matter_invoice_exports_generated_by_me_af5926b5",
        "generated_by_membership_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_matter_invoice_exports_generated_by_me_af5926b5 ON matter_invoice_exports "
        "(generated_by_membership_id, company_id)",
    ),
)

# 48 non-unique single-column indexes that become strict left prefixes of
# the 48 new composite (col, company_id) indexes above.
SHADOWED_SINGLE_COL_INDEXES_TO_DROP: tuple[tuple[str, str], ...] = (
    ("employee_bulk_import_rows", "ix_employee_bulk_import_rows_created_membership_id"),
    ("employee_profiles", "ix_employee_profiles_manager_membership_id"),
    ("ethical_walls", "ix_ethical_walls_created_by_membership_id"),
    ("ethical_walls", "ix_ethical_walls_revoked_by_membership_id"),
    ("hearing_reminders", "ix_hearing_reminders_recipient_membership_id"),
    ("inbound_email_aliases", "ix_inbound_email_aliases_created_by_membership_id"),
    ("inbound_email_events", "ix_inbound_email_events_linked_matter_id"),
    ("inbound_email_events", "ix_inbound_email_events_matched_matter_id"),
    ("ip_cost_items", "ix_ip_cost_items_reconciled_by_membership_id"),
    ("ip_deadline_incidents", "ix_ip_deadline_incidents_correction_deadline_id"),
    ("ip_deadline_incidents", "ix_ip_deadline_incidents_matter_deadline_id"),
    ("ip_deadlines", "ix_ip_deadlines_confirmed_by_membership_id"),
    ("ip_deadlines", "ix_ip_deadlines_created_by_membership_id"),
    ("ip_related_right_obligations", "ix_ip_related_right_obligations_matter_deadline_id"),
    ("ip_related_right_obligations", "ix_ip_related_right_obligations_title_interest_id"),
    ("ip_responsibility_assignments", "ix_ip_responsibility_assignments_created_by_membership_id"),
    ("judgment_alert_rules", "ix_judgment_alert_rules_created_by_membership_id"),
    ("legal_knowledge_graph_runs", "ix_legal_knowledge_graph_runs_created_by_membership_id"),
    ("legal_update_alerts", "ix_legal_update_alerts_matter_id"),
    ("legal_update_watchlists", "ix_legal_update_watchlists_created_by_membership_id"),
    ("legal_update_watchlists", "ix_legal_update_watchlists_matter_id"),
    ("legal_working_calendars", "ix_legal_working_calendars_created_by_membership_id"),
    (
        "litigation_intelligence_review_actions",
        "ix_litigation_intelligence_review_actions_actor_membership_id",
    ),
    ("mailbox_attachment_candidates", "ix_mailbox_attachment_candidates_matter_id"),
    ("mailbox_message_imports", "ix_mailbox_message_imports_matter_id"),
    ("matter_access_grants", "ix_matter_access_grants_granted_by_membership_id"),
    ("matter_access_grants", "ix_matter_access_grants_revoked_by_membership_id"),
    ("matter_attachment_annotations", "ix_matter_attachment_annotations_created_by_membership_id"),
    ("matter_attachment_renditions", "ix_matter_attachment_renditions_requested_by_membership_id"),
    ("matter_attachment_renditions", "ix_matter_attachment_renditions_reviewed_by_membership_id"),
    ("matter_bulk_import_jobs", "ix_matter_bulk_import_jobs_created_by_membership_id"),
    ("matter_bulk_import_rows", "ix_matter_bulk_import_rows_created_matter_id"),
    ("matter_bulk_update_operations", "ix_matter_bulk_update_operations_uploader_membership_id"),
    (
        "matter_compliance_extraction_runs",
        "ix_matter_compliance_extraction_runs_created_by_membership_id",
    ),
    ("matter_compliance_items", "ix_matter_compliance_items_generated_deadline_id"),
    ("matter_compliance_items", "ix_matter_compliance_items_generated_task_id"),
    ("matter_compliance_items", "ix_matter_compliance_items_reviewed_by_membership_id"),
    ("matter_conflict_checks", "ix_matter_conflict_checks_ran_by_membership_id"),
    ("matter_conflict_checks", "ix_matter_conflict_checks_resolved_by_membership_id"),
    ("matter_court_sync_jobs", "ix_matter_court_sync_jobs_requested_by_membership_id"),
    ("matter_deadlines", "ix_matter_deadlines_assignee_membership_id"),
    ("matter_deadlines", "ix_matter_deadlines_created_by_membership_id"),
    ("matter_file_qa_entries", "ix_matter_file_qa_entries_actor_membership_id"),
    ("matter_hearings", "ix_matter_hearings_responsible_membership_id"),
    ("matter_intake_requests", "ix_matter_intake_requests_assigned_to"),
    ("matter_intake_requests", "ix_matter_intake_requests_linked_matter"),
    ("matter_intake_requests", "ix_matter_intake_requests_submitted_by"),
    ("matter_invoice_exports", "ix_matter_invoice_exports_generated_by_membership_id"),
)

# All 38 tables in Batch 2 (parents + children) in topological
# parent-before-child order for deadlock-free upfront PostgreSQL locking.
_POSTGRES_LOCK_TABLES: tuple[str, ...] = (
    "company_memberships",
    "employee_profiles",
    "judgment_alert_rules",
    "legal_working_calendars",
    "matter_bulk_import_jobs",
    "matter_bulk_update_operations",
    "matters",
    "employee_bulk_import_rows",
    "inbound_email_aliases",
    "legal_knowledge_graph_runs",
    "litigation_intelligence_review_actions",
    "matter_bulk_import_rows",
    "matter_conflict_checks",
    "matter_intake_requests",
    "ethical_walls",
    "inbound_email_events",
    "ip_cost_items",
    "legal_update_watchlists",
    "mailbox_message_imports",
    "matter_access_grants",
    "matter_court_sync_jobs",
    "matter_invoice_exports",
    "matter_file_qa_entries",
    "legal_update_alerts",
    "ip_title_interests",
    "matter_deadlines",
    "matter_hearings",
    "matter_tasks",
    "hearing_reminders",
    "ip_deadline_incidents",
    "ip_deadlines",
    "ip_related_right_obligations",
    "ip_responsibility_assignments",
    "mailbox_attachment_candidates",
    "matter_attachment_annotations",
    "matter_attachment_renditions",
    "matter_compliance_extraction_runs",
    "matter_compliance_items",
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


def audit_wave3d_batch2_cross_tenant_rows(bind) -> list[tuple[str, str, str, list[str]]]:
    """Return any rows whose (col, company_id) lacks a matching parent(id, company_id)."""
    preparer = bind.dialect.identifier_preparer
    violations: list[tuple[str, str, str, list[str]]] = []
    for table_name, column_name, parent_table, _fk_name in WAVE3D_BATCH2_COMPOSITE_FKS:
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
    violations = audit_wave3d_batch2_cross_tenant_rows(bind)
    if not violations:
        return
    details = []
    for table_name, column_name, parent_table, bad_ids in violations:
        shown = ", ".join(bad_ids[:_REPORTED_IDS])
        suffix = " (+more)" if len(bad_ids) > _REPORTED_IDS else ""
        details.append(f"{table_name}.{column_name} -> {parent_table}: [{shown}{suffix}]")
    raise RuntimeError(
        "Refusing Wave 3D (Batch 2) composite tenant FK migration: found cross-tenant "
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
            "Unsupported dialect for Wave 3D (Batch 2) composite tenant FK migration."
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

        for table_name, column_name, parent_table, constraint_name in WAVE3D_BATCH2_COMPOSITE_FKS:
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

            for _table_name, index_name in SHADOWED_SINGLE_COL_INDEXES_TO_DROP:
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
            "Refusing to rebuild Wave 3D (Batch 2) tables on SQLite while foreign keys are "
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
    for table_name, column_name, parent_table, constraint_name in WAVE3D_BATCH2_COMPOSITE_FKS:
        specs_by_table.setdefault(table_name, []).append(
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
        if not to_create:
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
        "Wave 3D (Batch 2) composite tenant foreign keys are restore-forward only."
    )
