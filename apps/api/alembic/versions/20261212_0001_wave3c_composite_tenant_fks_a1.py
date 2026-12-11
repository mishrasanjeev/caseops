"""Wave 3C (Wave A-1): composite tenant-scoped foreign keys on non-SET NULL paths.

Revision ID: 20261212_0001
Revises: 20261211_0002
DATA-GOVERNANCE-MAP: updated
Map: docs/ip-implementation/DATA_GOVERNANCE_MAP.yaml.

This migration upgrades all 54 Wave A-1 single-column tenant-to-tenant foreign
keys across 51 child tables (referencing the 5 parent tables that already carry
``UniqueConstraint(id, company_id)``: ``company_memberships``, ``matters``,
``matter_deadlines``, ``matter_hearings``, and ``tracked_cases``) to enforce
same-tenant referential integrity at the database boundary via composite
``(<col>, company_id) -> <parent>(id, company_id)`` foreign keys while
preserving exact ``ON DELETE CASCADE`` / ``ON DELETE RESTRICT`` behavior:

1. Zero-data-mutation pre-audit: refuses before any DDL if any row references a
   parent in another firm or a missing parent when both ``<col>`` and
   ``company_id`` are non-null.
2. On the 49 child tables where ``company_id`` is ``NOT NULL`` (52 foreign
   keys), replaces the single-column foreign key with the tenant-matched
   composite foreign key (48 ``CASCADE``, 4 ``RESTRICT``).
3. On the 2 child tables where ``company_id`` is nullable
   (``predictive_outcome_aggregate_snapshots`` and
   ``predictive_outcome_classifications``), retains the single-column
   ``matter_id -> matters.id`` foreign key alongside the new composite
   ``(matter_id, company_id) -> matters(id, company_id)`` foreign key so
   PostgreSQL ``MATCH SIMPLE`` semantics never weaken parent enforcement when
   ``company_id IS NULL``.
4. Adds the 39 new composite ``ix_fk_*`` btree support indexes for every
   migrated foreign key not already covered by an existing composite index or
   unique constraint, and drops the 35 single-column non-unique indexes that
   become left-prefix redundant under those new composite indexes.

No column, table, stored data class, retention period, provider transmission,
or disposition changes.

MIGRATION-LOCK-RISK: acknowledged. On PostgreSQL, ``SET LOCAL lock_timeout =
'5s'`` and ``SET LOCAL statement_timeout = '60s'`` bound the transactional
foreign-key swap, and all 56 involved tables (5 parent tables and 51 child
tables) are locked ``ACCESS EXCLUSIVE`` upfront in topological parent-to-child
order to prevent lock-inversion deadlocks. All 39 new composite btree indexes
are built concurrently (with ``indisvalid AND indisready`` verified) and all 35
shadowed single-column indexes are removed concurrently outside the transaction
block in ``autocommit_block()``.
MIGRATION-ROLLBACK: restore-forward. Downgrade refuses before any DDL so
database-enforced tenant boundaries and index hygiene cannot be weakened in
place.
"""

from __future__ import annotations

import sqlalchemy as sa

from alembic import op

revision = "20261212_0001"
down_revision = "20261211_0002"
branch_labels = None
depends_on = None

# (table_name, column_name, parent_table, constraint_name, ondelete, keep_single_col_fk)
WAVE3C_COMPOSITE_FKS: tuple[tuple[str, str, str, str, str, bool], ...] = (
    (
        "account_setup_tokens",
        "membership_id",
        "company_memberships",
        "fk_account_setup_tokens_membership_company",
        "CASCADE",
        False,
    ),
    (
        "affidavit_intelligence_runs",
        "matter_id",
        "matters",
        "fk_affidavit_intelligence_runs_matter_company",
        "CASCADE",
        False,
    ),
    (
        "affidavit_questions",
        "matter_id",
        "matters",
        "fk_affidavit_questions_matter_company",
        "CASCADE",
        False,
    ),
    (
        "affidavit_statements",
        "matter_id",
        "matters",
        "fk_affidavit_statements_matter_company",
        "CASCADE",
        False,
    ),
    (
        "billing_document_verifications",
        "matter_id",
        "matters",
        "fk_billing_document_verifications_matter_company",
        "CASCADE",
        False,
    ),
    (
        "calendar_projection_reconciliation_candidates",
        "detected_by_membership_id",
        "company_memberships",
        "fk_cal_proj_recon_cand_detected_by_company",
        "RESTRICT",
        False,
    ),
    (
        "calendar_projection_reconciliation_candidates",
        "decided_by_membership_id",
        "company_memberships",
        "fk_cal_proj_recon_cand_decided_by_company",
        "RESTRICT",
        False,
    ),
    (
        "communications",
        "matter_id",
        "matters",
        "fk_communications_matter_company",
        "CASCADE",
        False,
    ),
    (
        "drafting_data_extraction_fields",
        "matter_id",
        "matters",
        "fk_drafting_data_extraction_fields_matter_company",
        "CASCADE",
        False,
    ),
    (
        "email_calendar_candidates",
        "matter_id",
        "matters",
        "fk_email_calendar_candidates_matter_company",
        "CASCADE",
        False,
    ),
    (
        "employee_profiles",
        "membership_id",
        "company_memberships",
        "fk_employee_profiles_membership_company",
        "CASCADE",
        False,
    ),
    (
        "hearing_reminders",
        "hearing_id",
        "matter_hearings",
        "fk_hearing_reminders_hearing_company",
        "CASCADE",
        False,
    ),
    (
        "in_app_notifications",
        "matter_id",
        "matters",
        "fk_in_app_notifications_matter_company",
        "CASCADE",
        False,
    ),
    (
        "in_app_notifications",
        "recipient_membership_id",
        "company_memberships",
        "fk_in_app_notifications_recipient_company",
        "CASCADE",
        False,
    ),
    (
        "inbound_email_aliases",
        "matter_id",
        "matters",
        "fk_inbound_email_aliases_matter_company",
        "CASCADE",
        False,
    ),
    (
        "ip_deadline_coverages",
        "matter_deadline_id",
        "matter_deadlines",
        "fk_ip_deadline_coverages_matter_deadline_company",
        "RESTRICT",
        False,
    ),
    (
        "ip_deadlines",
        "matter_deadline_id",
        "matter_deadlines",
        "fk_ip_deadlines_matter_deadline_company",
        "RESTRICT",
        False,
    ),
    (
        "legal_knowledge_graph_edges",
        "matter_id",
        "matters",
        "fk_legal_knowledge_graph_edges_matter_company",
        "CASCADE",
        False,
    ),
    (
        "legal_knowledge_graph_nodes",
        "matter_id",
        "matters",
        "fk_legal_knowledge_graph_nodes_matter_company",
        "CASCADE",
        False,
    ),
    (
        "legal_knowledge_graph_runs",
        "matter_id",
        "matters",
        "fk_legal_knowledge_graph_runs_matter_company",
        "CASCADE",
        False,
    ),
    (
        "litigation_intelligence_review_actions",
        "matter_id",
        "matters",
        "fk_litigation_intel_review_actions_matter_company",
        "CASCADE",
        False,
    ),
    (
        "matter_attachment_annotations",
        "matter_id",
        "matters",
        "fk_matter_attachment_annotations_matter_company",
        "CASCADE",
        False,
    ),
    (
        "matter_attachment_renditions",
        "matter_id",
        "matters",
        "fk_matter_attachment_renditions_matter_company",
        "CASCADE",
        False,
    ),
    (
        "matter_billing_rates",
        "membership_id",
        "company_memberships",
        "fk_matter_billing_rates_membership_company",
        "CASCADE",
        False,
    ),
    (
        "matter_compliance_extraction_runs",
        "matter_id",
        "matters",
        "fk_matter_compliance_extraction_runs_matter_company",
        "CASCADE",
        False,
    ),
    (
        "matter_compliance_items",
        "matter_id",
        "matters",
        "fk_matter_compliance_items_matter_company",
        "CASCADE",
        False,
    ),
    (
        "matter_conflict_checks",
        "matter_id",
        "matters",
        "fk_matter_conflict_checks_matter_company",
        "CASCADE",
        False,
    ),
    (
        "matter_court_sync_jobs",
        "matter_id",
        "matters",
        "fk_matter_court_sync_jobs_matter_company",
        "CASCADE",
        False,
    ),
    (
        "matter_file_qa_entries",
        "matter_id",
        "matters",
        "fk_matter_file_qa_entries_matter_company",
        "CASCADE",
        False,
    ),
    (
        "matter_invoice_exports",
        "matter_id",
        "matters",
        "fk_matter_invoice_exports_matter_company",
        "CASCADE",
        False,
    ),
    (
        "matter_invoices",
        "matter_id",
        "matters",
        "fk_matter_invoices_matter_company",
        "CASCADE",
        False,
    ),
    (
        "matter_outside_counsel_assignments",
        "matter_id",
        "matters",
        "fk_matter_outside_counsel_assignments_matter_company",
        "CASCADE",
        False,
    ),
    (
        "matter_proceeding_signals",
        "matter_id",
        "matters",
        "fk_matter_proceeding_signals_matter_company",
        "CASCADE",
        False,
    ),
    (
        "matter_strategy_entries",
        "matter_id",
        "matters",
        "fk_matter_strategy_entries_matter_company",
        "CASCADE",
        False,
    ),
    (
        "matter_tag_assignments",
        "matter_id",
        "matters",
        "fk_matter_tag_assignments_matter_company",
        "CASCADE",
        False,
    ),
    (
        "mock_hearing_questions",
        "matter_id",
        "matters",
        "fk_mock_hearing_questions_matter_company",
        "CASCADE",
        False,
    ),
    (
        "mock_hearing_responses",
        "matter_id",
        "matters",
        "fk_mock_hearing_responses_matter_company",
        "CASCADE",
        False,
    ),
    (
        "mock_hearing_sessions",
        "matter_id",
        "matters",
        "fk_mock_hearing_sessions_matter_company",
        "CASCADE",
        False,
    ),
    (
        "notification_delivery_intents",
        "matter_id",
        "matters",
        "fk_notification_delivery_intents_matter_company",
        "CASCADE",
        False,
    ),
    (
        "outside_counsel_spend_records",
        "matter_id",
        "matters",
        "fk_outside_counsel_spend_records_matter_company",
        "CASCADE",
        False,
    ),
    (
        "predictive_outcome_aggregate_snapshots",
        "matter_id",
        "matters",
        "fk_pred_outcome_agg_snapshots_matter_company",
        "CASCADE",
        True,
    ),
    (
        "predictive_outcome_classifications",
        "matter_id",
        "matters",
        "fk_pred_outcome_classifications_matter_company",
        "CASCADE",
        True,
    ),
    (
        "predictive_signal_evidence",
        "matter_id",
        "matters",
        "fk_predictive_signal_evidence_matter_company",
        "CASCADE",
        False,
    ),
    (
        "predictive_signal_items",
        "matter_id",
        "matters",
        "fk_predictive_signal_items_matter_company",
        "CASCADE",
        False,
    ),
    (
        "predictive_signal_runs",
        "matter_id",
        "matters",
        "fk_predictive_signal_runs_matter_company",
        "CASCADE",
        False,
    ),
    (
        "tracked_case_bookmarks",
        "created_by_membership_id",
        "company_memberships",
        "fk_tracked_case_bookmarks_creator_company",
        "CASCADE",
        False,
    ),
    (
        "tracked_case_bookmarks",
        "tracked_case_id",
        "tracked_cases",
        "fk_tracked_case_bookmarks_tracked_case_company",
        "CASCADE",
        False,
    ),
    (
        "tracked_case_provider_operations",
        "tracked_case_id",
        "tracked_cases",
        "fk_tracked_case_provider_ops_case_company",
        "CASCADE",
        False,
    ),
    (
        "tracked_case_provider_snapshots",
        "tracked_case_id",
        "tracked_cases",
        "fk_tracked_case_provider_snaps_case_company",
        "CASCADE",
        False,
    ),
    (
        "tracked_case_updates",
        "tracked_case_id",
        "tracked_cases",
        "fk_tracked_case_updates_tracked_case_company",
        "CASCADE",
        False,
    ),
    (
        "user_calendar_connections",
        "membership_id",
        "company_memberships",
        "fk_user_calendar_connections_membership_company",
        "CASCADE",
        False,
    ),
    (
        "user_drive_connections",
        "membership_id",
        "company_memberships",
        "fk_user_drive_connections_membership_company",
        "CASCADE",
        False,
    ),
    (
        "user_mailbox_connections",
        "membership_id",
        "company_memberships",
        "fk_user_mailbox_connections_membership_company",
        "CASCADE",
        False,
    ),
    (
        "user_notification_preferences",
        "membership_id",
        "company_memberships",
        "fk_user_notification_prefs_membership_company",
        "CASCADE",
        False,
    ),
)

# Statically resolvable literal index definitions for governance index-inventory parsing.
# (table_name, index_name, column_name, pg_ddl)
COMPOSITE_INDEXES_TO_CREATE: tuple[tuple[str, str, str, str], ...] = (
    (
        "account_setup_tokens",
        "ix_fk_account_setup_tokens_membership_id_c_623530a2",
        "membership_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_account_setup_tokens_membership_id_c_623530a2 "
        "ON account_setup_tokens (membership_id, company_id)",
    ),
    (
        "affidavit_intelligence_runs",
        "ix_fk_affidavit_intelligence_runs_matter_id_compa_0ae20603",
        "matter_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_affidavit_intelligence_runs_matter_id_compa_0ae20603 "
        "ON affidavit_intelligence_runs (matter_id, company_id)",
    ),
    (
        "affidavit_questions",
        "ix_fk_affidavit_questions_matter_id_compa_4186c8c7",
        "matter_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_affidavit_questions_matter_id_compa_4186c8c7 "
        "ON affidavit_questions (matter_id, company_id)",
    ),
    (
        "affidavit_statements",
        "ix_fk_affidavit_statements_matter_id_compa_4f665595",
        "matter_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_affidavit_statements_matter_id_compa_4f665595 "
        "ON affidavit_statements (matter_id, company_id)",
    ),
    (
        "billing_document_verifications",
        "ix_fk_billing_document_verifications_matter_id_compa_6b010dd5",
        "matter_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_billing_document_verifications_matter_id_compa_6b010dd5 "
        "ON billing_document_verifications (matter_id, company_id)",
    ),
    (
        "calendar_projection_reconciliation_candidates",
        "ix_fk_calendar_projection_reconciliati_decided_by_memb_57fc8873",
        "decided_by_membership_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_calendar_projection_reconciliati_decided_by_memb_57fc8873 "
        "ON calendar_projection_reconciliation_candidates "
        "(decided_by_membership_id, company_id)",
    ),
    (
        "calendar_projection_reconciliation_candidates",
        "ix_fk_calendar_projection_reconciliati_detected_by_mem_39255a94",
        "detected_by_membership_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_calendar_projection_reconciliati_detected_by_mem_39255a94 "
        "ON calendar_projection_reconciliation_candidates "
        "(detected_by_membership_id, company_id)",
    ),
    (
        "in_app_notifications",
        "ix_fk_in_app_notifications_matter_id_compa_20029973",
        "matter_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_in_app_notifications_matter_id_compa_20029973 "
        "ON in_app_notifications (matter_id, company_id)",
    ),
    (
        "inbound_email_aliases",
        "ix_fk_inbound_email_aliases_matter_id_compa_60ef6157",
        "matter_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_inbound_email_aliases_matter_id_compa_60ef6157 "
        "ON inbound_email_aliases (matter_id, company_id)",
    ),
    (
        "ip_deadline_coverages",
        "ix_fk_ip_deadline_coverages_matter_deadline_62f9568d",
        "matter_deadline_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_ip_deadline_coverages_matter_deadline_62f9568d "
        "ON ip_deadline_coverages (matter_deadline_id, company_id)",
    ),
    (
        "ip_deadlines",
        "ix_fk_ip_deadlines_matter_deadline_96ede95c",
        "matter_deadline_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_ip_deadlines_matter_deadline_96ede95c "
        "ON ip_deadlines (matter_deadline_id, company_id)",
    ),
    (
        "legal_knowledge_graph_edges",
        "ix_fk_legal_knowledge_graph_edges_matter_id_compa_f8f0245d",
        "matter_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_legal_knowledge_graph_edges_matter_id_compa_f8f0245d "
        "ON legal_knowledge_graph_edges (matter_id, company_id)",
    ),
    (
        "legal_knowledge_graph_nodes",
        "ix_fk_legal_knowledge_graph_nodes_matter_id_compa_f411598d",
        "matter_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_legal_knowledge_graph_nodes_matter_id_compa_f411598d "
        "ON legal_knowledge_graph_nodes (matter_id, company_id)",
    ),
    (
        "litigation_intelligence_review_actions",
        "ix_fk_litigation_intelligence_review_a_matter_id_compa_a0d9bd0c",
        "matter_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_litigation_intelligence_review_a_matter_id_compa_a0d9bd0c "
        "ON litigation_intelligence_review_actions (matter_id, company_id)",
    ),
    (
        "matter_attachment_annotations",
        "ix_fk_matter_attachment_annotations_matter_id_compa_ef3faf2e",
        "matter_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_matter_attachment_annotations_matter_id_compa_ef3faf2e "
        "ON matter_attachment_annotations (matter_id, company_id)",
    ),
    (
        "matter_attachment_renditions",
        "ix_fk_matter_attachment_renditions_matter_id_compa_ba1df287",
        "matter_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_matter_attachment_renditions_matter_id_compa_ba1df287 "
        "ON matter_attachment_renditions (matter_id, company_id)",
    ),
    (
        "matter_billing_rates",
        "ix_fk_matter_billing_rates_membership_id_c_0ce0a571",
        "membership_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_matter_billing_rates_membership_id_c_0ce0a571 "
        "ON matter_billing_rates (membership_id, company_id)",
    ),
    (
        "matter_compliance_extraction_runs",
        "ix_fk_matter_compliance_extraction_run_matter_id_compa_3dc8e374",
        "matter_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_matter_compliance_extraction_run_matter_id_compa_3dc8e374 "
        "ON matter_compliance_extraction_runs (matter_id, company_id)",
    ),
    (
        "matter_compliance_items",
        "ix_fk_matter_compliance_items_matter_id_compa_34dd5f0b",
        "matter_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_matter_compliance_items_matter_id_compa_34dd5f0b "
        "ON matter_compliance_items (matter_id, company_id)",
    ),
    (
        "matter_conflict_checks",
        "ix_fk_matter_conflict_checks_matter_id_compa_8773c4ff",
        "matter_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_matter_conflict_checks_matter_id_compa_8773c4ff "
        "ON matter_conflict_checks (matter_id, company_id)",
    ),
    (
        "matter_court_sync_jobs",
        "ix_fk_matter_court_sync_jobs_matter_id_compa_f10c9023",
        "matter_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_matter_court_sync_jobs_matter_id_compa_f10c9023 "
        "ON matter_court_sync_jobs (matter_id, company_id)",
    ),
    (
        "matter_file_qa_entries",
        "ix_fk_matter_file_qa_entries_matter_id_compa_7fdcf366",
        "matter_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_matter_file_qa_entries_matter_id_compa_7fdcf366 "
        "ON matter_file_qa_entries (matter_id, company_id)",
    ),
    (
        "matter_invoice_exports",
        "ix_fk_matter_invoice_exports_matter_id_compa_aad9bbb9",
        "matter_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_matter_invoice_exports_matter_id_compa_aad9bbb9 "
        "ON matter_invoice_exports (matter_id, company_id)",
    ),
    (
        "matter_invoices",
        "ix_fk_matter_invoices_matter_id_compa_c7390d07",
        "matter_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_matter_invoices_matter_id_compa_c7390d07 "
        "ON matter_invoices (matter_id, company_id)",
    ),
    (
        "matter_strategy_entries",
        "ix_fk_matter_strategy_entries_matter_id_compa_17f8090c",
        "matter_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_matter_strategy_entries_matter_id_compa_17f8090c "
        "ON matter_strategy_entries (matter_id, company_id)",
    ),
    (
        "matter_tag_assignments",
        "ix_fk_matter_tag_assignments_matter_id_compa_a005e573",
        "matter_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_matter_tag_assignments_matter_id_compa_a005e573 "
        "ON matter_tag_assignments (matter_id, company_id)",
    ),
    (
        "mock_hearing_questions",
        "ix_fk_mock_hearing_questions_matter_id_compa_1c752377",
        "matter_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_mock_hearing_questions_matter_id_compa_1c752377 "
        "ON mock_hearing_questions (matter_id, company_id)",
    ),
    (
        "mock_hearing_responses",
        "ix_fk_mock_hearing_responses_matter_id_compa_5da1f6d5",
        "matter_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_mock_hearing_responses_matter_id_compa_5da1f6d5 "
        "ON mock_hearing_responses (matter_id, company_id)",
    ),
    (
        "mock_hearing_sessions",
        "ix_fk_mock_hearing_sessions_matter_id_compa_ea1b5f2a",
        "matter_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_mock_hearing_sessions_matter_id_compa_ea1b5f2a "
        "ON mock_hearing_sessions (matter_id, company_id)",
    ),
    (
        "notification_delivery_intents",
        "ix_fk_notification_delivery_intents_matter_id_compa_4339f59b",
        "matter_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_notification_delivery_intents_matter_id_compa_4339f59b "
        "ON notification_delivery_intents (matter_id, company_id)",
    ),
    (
        "predictive_outcome_aggregate_snapshots",
        "ix_fk_predictive_outcome_aggregate_sna_matter_id_compa_19be8c83",
        "matter_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_predictive_outcome_aggregate_sna_matter_id_compa_19be8c83 "
        "ON predictive_outcome_aggregate_snapshots (matter_id, company_id)",
    ),
    (
        "predictive_outcome_classifications",
        "ix_fk_predictive_outcome_classificatio_matter_id_compa_8ac678b8",
        "matter_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_predictive_outcome_classificatio_matter_id_compa_8ac678b8 "
        "ON predictive_outcome_classifications (matter_id, company_id)",
    ),
    (
        "predictive_signal_evidence",
        "ix_fk_predictive_signal_evidence_matter_id_compa_a978e564",
        "matter_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_predictive_signal_evidence_matter_id_compa_a978e564 "
        "ON predictive_signal_evidence (matter_id, company_id)",
    ),
    (
        "predictive_signal_items",
        "ix_fk_predictive_signal_items_matter_id_compa_74c04752",
        "matter_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_predictive_signal_items_matter_id_compa_74c04752 "
        "ON predictive_signal_items (matter_id, company_id)",
    ),
    (
        "predictive_signal_runs",
        "ix_fk_predictive_signal_runs_matter_id_compa_17ddc1ac",
        "matter_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_predictive_signal_runs_matter_id_compa_17ddc1ac "
        "ON predictive_signal_runs (matter_id, company_id)",
    ),
    (
        "tracked_case_bookmarks",
        "ix_fk_tracked_case_bookmarks_created_by_memb_3749250c",
        "created_by_membership_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_tracked_case_bookmarks_created_by_memb_3749250c "
        "ON tracked_case_bookmarks (created_by_membership_id, company_id)",
    ),
    (
        "tracked_case_provider_operations",
        "ix_fk_tracked_case_provider_operations_tracked_case_id_e0b1320b",
        "tracked_case_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_tracked_case_provider_operations_tracked_case_id_e0b1320b "
        "ON tracked_case_provider_operations (tracked_case_id, company_id)",
    ),
    (
        "tracked_case_provider_snapshots",
        "ix_fk_tracked_case_provider_snapshots_tracked_case_id_dff09323",
        "tracked_case_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_tracked_case_provider_snapshots_tracked_case_id_dff09323 "
        "ON tracked_case_provider_snapshots (tracked_case_id, company_id)",
    ),
    (
        "tracked_case_updates",
        "ix_fk_tracked_case_updates_tracked_case_id_bdf68131",
        "tracked_case_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_tracked_case_updates_tracked_case_id_bdf68131 "
        "ON tracked_case_updates (tracked_case_id, company_id)",
    ),
)

# 35 non-unique single-column indexes that become strict left prefixes of the
# 39 new composite (col, company_id) indexes above.
SHADOWED_SINGLE_COL_INDEXES_TO_DROP: tuple[tuple[str, str], ...] = (
    ("account_setup_tokens", "ix_account_setup_tokens_membership_id"),
    ("affidavit_intelligence_runs", "ix_affidavit_intelligence_runs_matter_id"),
    ("affidavit_questions", "ix_affidavit_questions_matter_id"),
    ("affidavit_statements", "ix_affidavit_statements_matter_id"),
    ("billing_document_verifications", "ix_billing_document_verifications_matter_id"),
    (
        "calendar_projection_reconciliation_candidates",
        "ix_fk_calendar_projection_reconciliati_detected_by_mem_89bc0441",
    ),
    (
        "calendar_projection_reconciliation_candidates",
        "ix_fk_calendar_projection_reconciliati_decided_by_memb_16c3e213",
    ),
    ("in_app_notifications", "ix_in_app_notifications_matter_id"),
    ("inbound_email_aliases", "ix_inbound_email_aliases_matter_id"),
    ("ip_deadline_coverages", "ix_ip_deadline_coverages_matter_deadline_id"),
    ("legal_knowledge_graph_edges", "ix_legal_knowledge_graph_edges_matter_id"),
    ("legal_knowledge_graph_nodes", "ix_legal_knowledge_graph_nodes_matter_id"),
    (
        "litigation_intelligence_review_actions",
        "ix_litigation_intelligence_review_actions_matter_id",
    ),
    ("matter_attachment_annotations", "ix_matter_attachment_annotations_matter_id"),
    ("matter_attachment_renditions", "ix_matter_attachment_renditions_matter_id"),
    ("matter_billing_rates", "ix_matter_billing_rates_membership_id"),
    ("matter_compliance_extraction_runs", "ix_matter_compliance_extraction_runs_matter_id"),
    ("matter_conflict_checks", "ix_matter_conflict_checks_matter_id"),
    ("matter_court_sync_jobs", "ix_matter_court_sync_jobs_matter_id"),
    ("matter_file_qa_entries", "ix_matter_file_qa_entries_matter_id"),
    ("matter_invoice_exports", "ix_matter_invoice_exports_matter_id"),
    ("matter_invoices", "ix_matter_invoices_matter_id"),
    ("matter_strategy_entries", "ix_matter_strategy_entries_matter_id"),
    ("mock_hearing_questions", "ix_mock_hearing_questions_matter_id"),
    ("mock_hearing_responses", "ix_mock_hearing_responses_matter_id"),
    ("mock_hearing_sessions", "ix_mock_hearing_sessions_matter_id"),
    ("notification_delivery_intents", "ix_notification_delivery_intents_matter_id"),
    (
        "predictive_outcome_aggregate_snapshots",
        "ix_predictive_outcome_aggregate_snapshots_matter_id",
    ),
    ("predictive_outcome_classifications", "ix_predictive_outcome_classifications_matter_id"),
    ("predictive_signal_evidence", "ix_predictive_signal_evidence_matter_id"),
    ("predictive_signal_items", "ix_predictive_signal_items_matter_id"),
    ("predictive_signal_runs", "ix_predictive_signal_runs_matter_id"),
    ("tracked_case_bookmarks", "ix_tracked_case_bookmarks_created_by_membership_id"),
    ("tracked_case_provider_operations", "ix_tracked_case_provider_operations_tracked_case_id"),
    ("tracked_case_provider_snapshots", "ix_tracked_case_provider_snapshots_tracked_case_id"),
)

# All 56 tables (5 parent tables + 51 child tables) in topological parent-before-child
# order for deadlock-free upfront PostgreSQL locking.
_POSTGRES_LOCK_TABLES: tuple[str, ...] = (
    "company_memberships",
    "tracked_cases",
    "account_setup_tokens",
    "employee_profiles",
    "matter_billing_rates",
    "matters",
    "tracked_case_provider_operations",
    "user_calendar_connections",
    "user_drive_connections",
    "user_mailbox_connections",
    "user_notification_preferences",
    "billing_document_verifications",
    "communications",
    "in_app_notifications",
    "inbound_email_aliases",
    "legal_knowledge_graph_runs",
    "litigation_intelligence_review_actions",
    "matter_conflict_checks",
    "matter_invoices",
    "matter_outside_counsel_assignments",
    "matter_tag_assignments",
    "predictive_outcome_aggregate_snapshots",
    "predictive_signal_runs",
    "tracked_case_bookmarks",
    "tracked_case_provider_snapshots",
    "legal_knowledge_graph_nodes",
    "matter_court_sync_jobs",
    "matter_invoice_exports",
    "outside_counsel_spend_records",
    "predictive_signal_items",
    "legal_knowledge_graph_edges",
    "predictive_signal_evidence",
    "matter_file_qa_entries",
    "predictive_outcome_classifications",
    "tracked_case_updates",
    "matter_strategy_entries",
    "matter_deadlines",
    "matter_hearings",
    "notification_delivery_intents",
    "calendar_projection_reconciliation_candidates",
    "email_calendar_candidates",
    "hearing_reminders",
    "ip_deadline_coverages",
    "ip_deadlines",
    "affidavit_intelligence_runs",
    "drafting_data_extraction_fields",
    "matter_attachment_annotations",
    "matter_attachment_renditions",
    "affidavit_statements",
    "matter_compliance_extraction_runs",
    "matter_proceeding_signals",
    "mock_hearing_sessions",
    "affidavit_questions",
    "matter_compliance_items",
    "mock_hearing_questions",
    "mock_hearing_responses",
)

_SQLITE_NAMING_CONVENTION = {
    "fk": "fk_%(table_name)s_%(column_0_name)s_%(referred_table_name)s",
}
_REPORTED_IDS = 10

_INDEX_HEALTH = sa.text(
    "SELECT i.indisvalid AND i.indisready "
    "FROM pg_index AS i "
    "JOIN pg_class AS c ON c.oid = i.indexrelid "
    "JOIN pg_namespace AS n ON n.oid = c.relnamespace "
    "WHERE n.nspname = current_schema() AND c.relname = :name"
)

_PG_COMPOSITE_FK_EXISTS = sa.text(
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
      AND CAST(con.confdeltype AS text) = :deltype
    LIMIT 1
    """
)

_PG_SHADOWED_SINGLE_FK_NAMES = sa.text(
    """
    SELECT single_con.conname
    FROM pg_constraint AS single_con
    JOIN pg_class AS tbl ON tbl.oid = single_con.conrelid
    JOIN pg_namespace AS ns ON ns.oid = tbl.relnamespace
    JOIN pg_class AS ref_tbl ON ref_tbl.oid = single_con.confrelid
    JOIN pg_attribute AS col
      ON col.attrelid = tbl.oid AND col.attnum = single_con.conkey[1]
    WHERE ns.nspname = current_schema()
      AND tbl.relname = :table_name
      AND ref_tbl.relname = :parent_table
      AND single_con.contype = 'f'
      AND array_length(single_con.conkey, 1) = 1
      AND col.attname = :column_name
      AND EXISTS (
          SELECT 1
          FROM pg_constraint AS comp_con
          WHERE comp_con.conrelid = single_con.conrelid
            AND comp_con.confrelid = single_con.confrelid
            AND comp_con.contype = 'f'
            AND NOT comp_con.condeferrable
            AND array_length(comp_con.conkey, 1) >= 2
            AND single_con.conkey[1] = ANY(comp_con.conkey)
      )
    ORDER BY single_con.conname
    """
)

_PG_DELTYPE_MAP = {
    "CASCADE": "c",
    "RESTRICT": "r",
    "NO ACTION": "a",
}


def audit_wave3c_cross_tenant_rows(bind) -> list[tuple[str, str, str, list[str]]]:
    """Return any rows whose (col, company_id) lacks a matching parent(id, company_id)."""
    preparer = bind.dialect.identifier_preparer
    violations: list[tuple[str, str, str, list[str]]] = []
    for table_name, column_name, parent_table, _fk_name, _ondelete, _keep in WAVE3C_COMPOSITE_FKS:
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
    violations = audit_wave3c_cross_tenant_rows(bind)
    if not violations:
        return
    details = []
    for table_name, column_name, parent_table, bad_ids in violations:
        shown = ", ".join(bad_ids[:_REPORTED_IDS])
        suffix = " (+more)" if len(bad_ids) > _REPORTED_IDS else ""
        details.append(f"{table_name}.{column_name} -> {parent_table}: [{shown}{suffix}]")
    raise RuntimeError(
        "Refusing Wave 3C composite tenant FK migration: found cross-tenant or orphan "
        "rows that violate tenant-scoped foreign keys (this migration mutates no data): "
        + "; ".join(details)
    )


def _sqlite_has_target_composite_fk(
    foreign_keys: list[dict],
    *,
    column_name: str,
    parent_table: str,
    ondelete: str,
) -> bool:
    for fk in foreign_keys:
        if (
            fk.get("referred_table") == parent_table
            and fk.get("constrained_columns") == [column_name, "company_id"]
            and fk.get("referred_columns") == ["id", "company_id"]
        ):
            actual_ondelete = ((fk.get("options") or {}).get("ondelete") or "NO ACTION").upper()
            if actual_ondelete == ondelete.upper():
                return True
    return False


def _sqlite_single_col_fk_names(
    foreign_keys: list[dict],
    *,
    table_name: str,
    column_name: str,
    parent_table: str,
) -> list[str]:
    names: list[str] = []
    for fk in foreign_keys:
        if (
            fk.get("referred_table") == parent_table
            and fk.get("constrained_columns") == [column_name]
            and fk.get("referred_columns") == ["id"]
        ):
            if fk.get("name"):
                names.append(str(fk["name"]))
            else:
                names.append(f"fk_{table_name}_{column_name}_{parent_table}")
    return names


def upgrade() -> None:
    bind = op.get_bind()
    dialect = bind.dialect.name
    if dialect not in {"postgresql", "sqlite"}:
        raise RuntimeError("Unsupported dialect for Wave 3C composite tenant FK migration.")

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

        for (
            table_name,
            column_name,
            parent_table,
            constraint_name,
            ondelete,
            keep_single_col_fk,
        ) in WAVE3C_COMPOSITE_FKS:
            deltype = _PG_DELTYPE_MAP[ondelete.upper()]
            has_comp = bind.scalar(
                _PG_COMPOSITE_FK_EXISTS,
                {
                    "table_name": table_name,
                    "parent_table": parent_table,
                    "column_name": column_name,
                    "deltype": deltype,
                },
            )
            if not has_comp:
                op.create_foreign_key(
                    constraint_name,
                    table_name,
                    parent_table,
                    [column_name, "company_id"],
                    ["id", "company_id"],
                    ondelete=ondelete,
                )

            if not keep_single_col_fk:
                single_names = list(
                    bind.scalars(
                        _PG_SHADOWED_SINGLE_FK_NAMES,
                        {
                            "table_name": table_name,
                            "parent_table": parent_table,
                            "column_name": column_name,
                        },
                    )
                )
                quoted_table = preparer.quote(table_name)
                for single_name in single_names:
                    quoted_con = preparer.quote(single_name)
                    bind.exec_driver_sql(
                        f"ALTER TABLE {quoted_schema}.{quoted_table} "
                        f"DROP CONSTRAINT IF EXISTS {quoted_con}"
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
    # and create all 39 composite FK support indexes.
    if bind.exec_driver_sql("PRAGMA foreign_keys").scalar():
        raise RuntimeError(
            "Refusing to rebuild Wave 3C tables on SQLite while foreign keys are enforced "
            "on the migration connection; referencing child rows would be deleted or cleared. "
            "Run the migration with PRAGMA foreign_keys=OFF."
        )

    _assert_zero_cross_tenant_rows(bind)

    preparer = bind.dialect.identifier_preparer
    for _table_name, index_name in SHADOWED_SINGLE_COL_INDEXES_TO_DROP:
        quoted_index = preparer.quote(index_name)
        bind.exec_driver_sql(f"DROP INDEX IF EXISTS {quoted_index}")

    inspector = sa.inspect(bind)
    specs_by_table: dict[str, list[tuple[str, str, str, str, bool]]] = {}
    for (
        table_name,
        column_name,
        parent_table,
        constraint_name,
        ondelete,
        keep_single_col_fk,
    ) in WAVE3C_COMPOSITE_FKS:
        specs_by_table.setdefault(table_name, []).append(
            (column_name, parent_table, constraint_name, ondelete, keep_single_col_fk)
        )

    for table_name, table_specs in specs_by_table.items():
        foreign_keys = inspector.get_foreign_keys(table_name)
        to_create: list[tuple[str, str, str, str]] = []
        to_drop: list[str] = []
        needs_naming_convention = False
        for column_name, parent_table, constraint_name, ondelete, keep_single_col_fk in table_specs:
            if not _sqlite_has_target_composite_fk(
                foreign_keys,
                column_name=column_name,
                parent_table=parent_table,
                ondelete=ondelete,
            ):
                to_create.append((column_name, parent_table, constraint_name, ondelete))
            if not keep_single_col_fk:
                single_names = _sqlite_single_col_fk_names(
                    foreign_keys,
                    table_name=table_name,
                    column_name=column_name,
                    parent_table=parent_table,
                )
                if single_names:
                    to_drop.extend(single_names)
                    needs_naming_convention = True
        if not to_create and not to_drop:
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

        batch_kwargs = (
            {"naming_convention": _SQLITE_NAMING_CONVENTION}
            if needs_naming_convention
            else {}
        )
        with op.batch_alter_table(table_name, **batch_kwargs) as batch:
            for fk_name in to_drop:
                batch.drop_constraint(fk_name, type_="foreignkey")
            for column_name, parent_table, constraint_name, ondelete in to_create:
                batch.create_foreign_key(
                    constraint_name,
                    parent_table,
                    [column_name, "company_id"],
                    ["id", "company_id"],
                    ondelete=ondelete,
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
        "Wave 3C composite tenant foreign keys are restore-forward only."
    )
