"""Wave 3D (Wave A-2 Batch 1/3): deferred composite tenant FKs on SET NULL paths.

Revision ID: 20261212_0004
Revises: 20261212_0003
DATA-GOVERNANCE-MAP: updated
Map: docs/ip-implementation/DATA_GOVERNANCE_MAP.yaml.

This migration (Batch 1 of 3) upgrades 53 single-column ``ON DELETE SET NULL`` tenant-to-
tenant foreign keys across 34 child tables (``account_setup_tokens`` through
``employee_bulk_import_jobs``) referencing 7 parent tables that already carry
``UniqueConstraint(id, company_id)`` (``company_memberships``, ``ip_docket_records``,
``matter_deadlines``, ``matter_hearings``, ``matters``, ``portal_users``,
``tracked_cases``):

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
3. Adds 53 composite ``ix_fk_*`` btree support indexes for every migrated
   foreign key not already covered by an existing composite index or unique
   constraint, and removes the 53 single-column non-unique indexes that
   become left-prefix redundant under those composite indexes.

No column, table, stored data class, retention period, provider transmission,
or disposition changes.

MIGRATION-LOCK-RISK: acknowledged. On PostgreSQL, ``SET LOCAL lock_timeout =
'5s'`` and ``SET LOCAL statement_timeout = '60s'`` bound the transactional
foreign-key phase, and only this batch's 41 involved tables (7 parent
tables and 34 child tables) are locked ``ACCESS EXCLUSIVE`` upfront in
topological parent-before-child order to prevent lock-inversion deadlocks. All
53 new composite btree indexes are built concurrently (with
``indisvalid AND indisready`` verified) and all 53 shadowed single-column
indexes are removed concurrently outside the transaction block in
``autocommit_block()``.
MIGRATION-ROLLBACK: restore-forward. Downgrade refuses before any DDL so
database-enforced tenant boundaries and index hygiene cannot be weakened in
place.
"""

from __future__ import annotations

import sqlalchemy as sa

from alembic import op

revision = "20261212_0004"
down_revision = "20261212_0003"
branch_labels = None
depends_on = None

# (table_name, column_name, parent_table, constraint_name)
WAVE3D_BATCH1_COMPOSITE_FKS: tuple[tuple[str, str, str, str], ...] = (
    (
        "account_setup_tokens",
        "created_by_membership_id",
        "company_memberships",
        "fk_account_setup_tokens_created_by_membership_company",
    ),
    (
        "affidavit_intelligence_runs",
        "created_by_membership_id",
        "company_memberships",
        "fk_affidavit_intelligence_runs_created_by_membership_company",
    ),
    (
        "agent_executions",
        "started_by_membership_id",
        "company_memberships",
        "fk_agent_executions_started_by_membership_company",
    ),
    (
        "agent_grants",
        "created_by_membership_id",
        "company_memberships",
        "fk_agent_grants_created_by_membership_company",
    ),
    (
        "agent_grants",
        "principal_membership_id",
        "company_memberships",
        "fk_agent_grants_principal_membership_company",
    ),
    (
        "ai_governance_approvals",
        "approved_by_membership_id",
        "company_memberships",
        "fk_ai_governance_approvals_approved_by_membership_company",
    ),
    (
        "audit_events",
        "actor_membership_id",
        "company_memberships",
        "fk_audit_events_actor_membership_company",
    ),
    (
        "audit_events",
        "ip_docket_id",
        "ip_docket_records",
        "fk_audit_events_ip_docket_company",
    ),
    (
        "audit_events",
        "matter_id",
        "matters",
        "fk_audit_events_matter_company",
    ),
    (
        "audit_export_jobs",
        "requested_by_membership_id",
        "company_memberships",
        "fk_audit_export_jobs_requested_by_membership_company",
    ),
    (
        "authority_annotations",
        "created_by_membership_id",
        "company_memberships",
        "fk_authority_annotations_created_by_membership_company",
    ),
    (
        "authority_research_reports",
        "created_by_membership_id",
        "company_memberships",
        "fk_authority_research_reports_created_by_membership_company",
    ),
    (
        "authority_search_observations",
        "membership_id",
        "company_memberships",
        "fk_authority_search_observations_membership_company",
    ),
    (
        "billing_checkout_sessions",
        "created_by_membership_id",
        "company_memberships",
        "fk_billing_checkout_sessions_created_by_membership_company",
    ),
    (
        "billing_coupon_redemptions",
        "redeemed_by_membership_id",
        "company_memberships",
        "fk_billing_coupon_redemptions_redeemed_by_membership_company",
    ),
    (
        "billing_credit_ledger",
        "actor_membership_id",
        "company_memberships",
        "fk_billing_credit_ledger_actor_membership_company",
    ),
    (
        "billing_document_verifications",
        "generated_by_membership_id",
        "company_memberships",
        "fk_billing_document_verifications_generated_by_company",
    ),
    (
        "billing_usage_attribution",
        "actor_membership_id",
        "company_memberships",
        "fk_billing_usage_attribution_actor_membership_company",
    ),
    (
        "billing_usage_attribution",
        "matter_id",
        "matters",
        "fk_billing_usage_attribution_matter_company",
    ),
    (
        "billing_usage_attribution",
        "tracked_case_id",
        "tracked_cases",
        "fk_billing_usage_attribution_tracked_case_company",
    ),
    (
        "calendar_event_candidates",
        "linked_hearing_id",
        "matter_hearings",
        "fk_calendar_event_candidates_linked_hearing_company",
    ),
    (
        "calendar_event_candidates",
        "linked_matter_id",
        "matters",
        "fk_calendar_event_candidates_linked_matter_company",
    ),
    (
        "calendar_event_candidates",
        "reviewed_by_membership_id",
        "company_memberships",
        "fk_calendar_event_candidates_reviewed_by_membership_company",
    ),
    (
        "calendar_event_candidates",
        "suggested_matter_id",
        "matters",
        "fk_calendar_event_candidates_suggested_matter_company",
    ),
    (
        "cause_list_exports",
        "generated_by_membership_id",
        "company_memberships",
        "fk_cause_list_exports_generated_by_membership_company",
    ),
    (
        "client_kyc_documents",
        "reviewed_by_membership_id",
        "company_memberships",
        "fk_client_kyc_documents_reviewed_by_membership_company",
    ),
    (
        "client_kyc_documents",
        "uploaded_by_membership_id",
        "company_memberships",
        "fk_client_kyc_documents_uploaded_by_membership_company",
    ),
    (
        "client_kyc_documents",
        "uploaded_by_portal_user_id",
        "portal_users",
        "fk_client_kyc_documents_uploaded_by_portal_user_company",
    ),
    (
        "clients",
        "created_by_membership_id",
        "company_memberships",
        "fk_clients_created_by_membership_company",
    ),
    (
        "clients",
        "kyc_verified_by_membership_id",
        "company_memberships",
        "fk_clients_kyc_verified_by_membership_company",
    ),
    (
        "communications",
        "created_by_membership_id",
        "company_memberships",
        "fk_communications_created_by_membership_company",
    ),
    (
        "company_document_brandings",
        "updated_by_membership_id",
        "company_memberships",
        "fk_company_document_brandings_updated_by_membership_company",
    ),
    (
        "company_ip_rule_policies",
        "updated_by_membership_id",
        "company_memberships",
        "fk_company_ip_rule_policies_updated_by_membership_company",
    ),
    (
        "contract_legal_references",
        "created_by_membership_id",
        "company_memberships",
        "fk_contract_legal_references_created_by_membership_company",
    ),
    (
        "contract_legal_references",
        "reviewed_by_membership_id",
        "company_memberships",
        "fk_contract_legal_references_reviewed_by_membership_company",
    ),
    (
        "contract_term_suggestions",
        "created_by_membership_id",
        "company_memberships",
        "fk_contract_term_suggestions_created_by_membership_company",
    ),
    (
        "contract_term_suggestions",
        "reviewed_by_membership_id",
        "company_memberships",
        "fk_contract_term_suggestions_reviewed_by_membership_company",
    ),
    (
        "contracts",
        "linked_matter_id",
        "matters",
        "fk_contracts_linked_matter_company",
    ),
    (
        "contracts",
        "owner_membership_id",
        "company_memberships",
        "fk_contracts_owner_membership_company",
    ),
    (
        "custom_roles",
        "created_by_membership_id",
        "company_memberships",
        "fk_custom_roles_created_by_membership_company",
    ),
    (
        "custom_roles",
        "updated_by_membership_id",
        "company_memberships",
        "fk_custom_roles_updated_by_membership_company",
    ),
    (
        "document_processing_jobs",
        "requested_by_membership_id",
        "company_memberships",
        "fk_document_processing_jobs_requested_by_membership_company",
    ),
    (
        "drafting_data_extraction_fields",
        "created_by_membership_id",
        "company_memberships",
        "fk_drafting_data_extraction_fields_created_by_company",
    ),
    (
        "drafting_data_extraction_fields",
        "reviewed_by_membership_id",
        "company_memberships",
        "fk_drafting_data_extraction_fields_reviewed_by_company",
    ),
    (
        "drafts",
        "created_by_membership_id",
        "company_memberships",
        "fk_drafts_created_by_membership_company",
    ),
    (
        "drive_file_candidates",
        "linked_matter_id",
        "matters",
        "fk_drive_file_candidates_linked_matter_company",
    ),
    (
        "drive_file_candidates",
        "suggested_matter_id",
        "matters",
        "fk_drive_file_candidates_suggested_matter_company",
    ),
    (
        "email_calendar_candidates",
        "created_by_membership_id",
        "company_memberships",
        "fk_email_calendar_candidates_created_by_membership_company",
    ),
    (
        "email_calendar_candidates",
        "created_deadline_id",
        "matter_deadlines",
        "fk_email_calendar_candidates_created_deadline_company",
    ),
    (
        "email_calendar_candidates",
        "reviewed_by_membership_id",
        "company_memberships",
        "fk_email_calendar_candidates_reviewed_by_membership_company",
    ),
    (
        "email_suppressions",
        "recovered_by_membership_id",
        "company_memberships",
        "fk_email_suppressions_recovered_by_membership_company",
    ),
    (
        "email_templates",
        "created_by_membership_id",
        "company_memberships",
        "fk_email_templates_created_by_membership_company",
    ),
    (
        "employee_bulk_import_jobs",
        "created_by_membership_id",
        "company_memberships",
        "fk_employee_bulk_import_jobs_created_by_membership_company",
    ),
)

# Statically resolvable literal index definitions for governance index-inventory parsing.
# (table_name, index_name, column_name, pg_ddl)
COMPOSITE_INDEXES_TO_CREATE: tuple[tuple[str, str, str, str], ...] = (
    (
        "account_setup_tokens",
        "ix_fk_account_setup_tokens_created_by_memb_46201049",
        "created_by_membership_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_account_setup_tokens_created_by_memb_46201049 ON account_setup_tokens "
        "(created_by_membership_id, company_id)",
    ),
    (
        "affidavit_intelligence_runs",
        "ix_fk_affidavit_intelligence_runs_created_by_memb_5fcf4931",
        "created_by_membership_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_affidavit_intelligence_runs_created_by_memb_5fcf4931 ON "
        "affidavit_intelligence_runs (created_by_membership_id, company_id)",
    ),
    (
        "agent_executions",
        "ix_fk_agent_executions_started_by_memb_1d93df2c",
        "started_by_membership_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_agent_executions_started_by_memb_1d93df2c ON agent_executions "
        "(started_by_membership_id, company_id)",
    ),
    (
        "agent_grants",
        "ix_fk_agent_grants_created_by_memb_80e0cb02",
        "created_by_membership_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_agent_grants_created_by_memb_80e0cb02 ON agent_grants "
        "(created_by_membership_id, company_id)",
    ),
    (
        "agent_grants",
        "ix_fk_agent_grants_principal_membe_54f8107f",
        "principal_membership_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_agent_grants_principal_membe_54f8107f ON agent_grants "
        "(principal_membership_id, company_id)",
    ),
    (
        "ai_governance_approvals",
        "ix_fk_ai_governance_approvals_approved_by_mem_a8505e32",
        "approved_by_membership_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_ai_governance_approvals_approved_by_mem_a8505e32 ON ai_governance_approvals "
        "(approved_by_membership_id, company_id)",
    ),
    (
        "audit_events",
        "ix_fk_audit_events_actor_membershi_69310c25",
        "actor_membership_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_audit_events_actor_membershi_69310c25 ON audit_events (actor_membership_id, "
        "company_id)",
    ),
    (
        "audit_events",
        "ix_fk_audit_events_ip_docket_id_co_367202e4",
        "ip_docket_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_audit_events_ip_docket_id_co_367202e4 ON audit_events (ip_docket_id, "
        "company_id)",
    ),
    (
        "audit_events",
        "ix_fk_audit_events_matter_id_compa_68a4e828",
        "matter_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_audit_events_matter_id_compa_68a4e828 ON audit_events (matter_id, "
        "company_id)",
    ),
    (
        "audit_export_jobs",
        "ix_fk_audit_export_jobs_requested_by_me_e514b769",
        "requested_by_membership_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_audit_export_jobs_requested_by_me_e514b769 ON audit_export_jobs "
        "(requested_by_membership_id, company_id)",
    ),
    (
        "authority_annotations",
        "ix_fk_authority_annotations_created_by_memb_9b7905c8",
        "created_by_membership_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_authority_annotations_created_by_memb_9b7905c8 ON authority_annotations "
        "(created_by_membership_id, company_id)",
    ),
    (
        "authority_research_reports",
        "ix_fk_authority_research_reports_created_by_memb_ad278455",
        "created_by_membership_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_authority_research_reports_created_by_memb_ad278455 ON "
        "authority_research_reports (created_by_membership_id, company_id)",
    ),
    (
        "authority_search_observations",
        "ix_fk_authority_search_observations_membership_id_c_3850ec4f",
        "membership_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_authority_search_observations_membership_id_c_3850ec4f ON "
        "authority_search_observations (membership_id, company_id)",
    ),
    (
        "billing_checkout_sessions",
        "ix_fk_billing_checkout_sessions_created_by_memb_876eff03",
        "created_by_membership_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_billing_checkout_sessions_created_by_memb_876eff03 ON "
        "billing_checkout_sessions (created_by_membership_id, company_id)",
    ),
    (
        "billing_coupon_redemptions",
        "ix_fk_billing_coupon_redemptions_redeemed_by_mem_4baa1205",
        "redeemed_by_membership_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_billing_coupon_redemptions_redeemed_by_mem_4baa1205 ON "
        "billing_coupon_redemptions (redeemed_by_membership_id, company_id)",
    ),
    (
        "billing_credit_ledger",
        "ix_fk_billing_credit_ledger_actor_membershi_e87e0e45",
        "actor_membership_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_billing_credit_ledger_actor_membershi_e87e0e45 ON billing_credit_ledger "
        "(actor_membership_id, company_id)",
    ),
    (
        "billing_document_verifications",
        "ix_fk_billing_document_verifications_generated_by_me_cdf016c4",
        "generated_by_membership_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_billing_document_verifications_generated_by_me_cdf016c4 ON "
        "billing_document_verifications (generated_by_membership_id, company_id)",
    ),
    (
        "billing_usage_attribution",
        "ix_fk_billing_usage_attribution_actor_membershi_33c7744d",
        "actor_membership_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_billing_usage_attribution_actor_membershi_33c7744d ON "
        "billing_usage_attribution (actor_membership_id, company_id)",
    ),
    (
        "billing_usage_attribution",
        "ix_fk_billing_usage_attribution_matter_id_compa_3ca306b2",
        "matter_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_billing_usage_attribution_matter_id_compa_3ca306b2 ON "
        "billing_usage_attribution (matter_id, company_id)",
    ),
    (
        "billing_usage_attribution",
        "ix_fk_billing_usage_attribution_tracked_case_id_f1c1b2aa",
        "tracked_case_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_billing_usage_attribution_tracked_case_id_f1c1b2aa ON "
        "billing_usage_attribution (tracked_case_id, company_id)",
    ),
    (
        "calendar_event_candidates",
        "ix_fk_calendar_event_candidates_linked_hearing__9579612b",
        "linked_hearing_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_calendar_event_candidates_linked_hearing__9579612b ON "
        "calendar_event_candidates (linked_hearing_id, company_id)",
    ),
    (
        "calendar_event_candidates",
        "ix_fk_calendar_event_candidates_linked_matter_i_37c6050c",
        "linked_matter_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_calendar_event_candidates_linked_matter_i_37c6050c ON "
        "calendar_event_candidates (linked_matter_id, company_id)",
    ),
    (
        "calendar_event_candidates",
        "ix_fk_calendar_event_candidates_reviewed_by_mem_3414c016",
        "reviewed_by_membership_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_calendar_event_candidates_reviewed_by_mem_3414c016 ON "
        "calendar_event_candidates (reviewed_by_membership_id, company_id)",
    ),
    (
        "calendar_event_candidates",
        "ix_fk_calendar_event_candidates_suggested_matte_89ed4f18",
        "suggested_matter_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_calendar_event_candidates_suggested_matte_89ed4f18 ON "
        "calendar_event_candidates (suggested_matter_id, company_id)",
    ),
    (
        "cause_list_exports",
        "ix_fk_cause_list_exports_generated_by_me_b2e34db8",
        "generated_by_membership_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_cause_list_exports_generated_by_me_b2e34db8 ON cause_list_exports "
        "(generated_by_membership_id, company_id)",
    ),
    (
        "client_kyc_documents",
        "ix_fk_client_kyc_documents_reviewed_by_mem_46d20346",
        "reviewed_by_membership_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_client_kyc_documents_reviewed_by_mem_46d20346 ON client_kyc_documents "
        "(reviewed_by_membership_id, company_id)",
    ),
    (
        "client_kyc_documents",
        "ix_fk_client_kyc_documents_uploaded_by_mem_98bc4ab2",
        "uploaded_by_membership_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_client_kyc_documents_uploaded_by_mem_98bc4ab2 ON client_kyc_documents "
        "(uploaded_by_membership_id, company_id)",
    ),
    (
        "client_kyc_documents",
        "ix_fk_client_kyc_documents_uploaded_by_por_a230edf7",
        "uploaded_by_portal_user_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_client_kyc_documents_uploaded_by_por_a230edf7 ON client_kyc_documents "
        "(uploaded_by_portal_user_id, company_id)",
    ),
    (
        "clients",
        "ix_fk_clients_created_by_memb_9ed6429f",
        "created_by_membership_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS ix_fk_clients_created_by_memb_9ed6429f ON "
        "clients (created_by_membership_id, company_id)",
    ),
    (
        "clients",
        "ix_fk_clients_kyc_verified_by_32f78cdf",
        "kyc_verified_by_membership_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS ix_fk_clients_kyc_verified_by_32f78cdf ON "
        "clients (kyc_verified_by_membership_id, company_id)",
    ),
    (
        "communications",
        "ix_fk_communications_created_by_memb_410f3bec",
        "created_by_membership_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_communications_created_by_memb_410f3bec ON communications "
        "(created_by_membership_id, company_id)",
    ),
    (
        "company_document_brandings",
        "ix_fk_company_document_brandings_updated_by_memb_8783b7f9",
        "updated_by_membership_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_company_document_brandings_updated_by_memb_8783b7f9 ON "
        "company_document_brandings (updated_by_membership_id, company_id)",
    ),
    (
        "company_ip_rule_policies",
        "ix_fk_company_ip_rule_policies_updated_by_memb_70cb07f1",
        "updated_by_membership_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_company_ip_rule_policies_updated_by_memb_70cb07f1 ON "
        "company_ip_rule_policies (updated_by_membership_id, company_id)",
    ),
    (
        "contract_legal_references",
        "ix_fk_contract_legal_references_created_by_memb_c4452a8f",
        "created_by_membership_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_contract_legal_references_created_by_memb_c4452a8f ON "
        "contract_legal_references (created_by_membership_id, company_id)",
    ),
    (
        "contract_legal_references",
        "ix_fk_contract_legal_references_reviewed_by_mem_2019ba14",
        "reviewed_by_membership_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_contract_legal_references_reviewed_by_mem_2019ba14 ON "
        "contract_legal_references (reviewed_by_membership_id, company_id)",
    ),
    (
        "contract_term_suggestions",
        "ix_fk_contract_term_suggestions_created_by_memb_935f619a",
        "created_by_membership_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_contract_term_suggestions_created_by_memb_935f619a ON "
        "contract_term_suggestions (created_by_membership_id, company_id)",
    ),
    (
        "contract_term_suggestions",
        "ix_fk_contract_term_suggestions_reviewed_by_mem_ef22a5f2",
        "reviewed_by_membership_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_contract_term_suggestions_reviewed_by_mem_ef22a5f2 ON "
        "contract_term_suggestions (reviewed_by_membership_id, company_id)",
    ),
    (
        "contracts",
        "ix_fk_contracts_linked_matter_i_ac9534d6",
        "linked_matter_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS ix_fk_contracts_linked_matter_i_ac9534d6 "
        "ON contracts (linked_matter_id, company_id)",
    ),
    (
        "contracts",
        "ix_fk_contracts_owner_membershi_71aa294e",
        "owner_membership_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS ix_fk_contracts_owner_membershi_71aa294e "
        "ON contracts (owner_membership_id, company_id)",
    ),
    (
        "custom_roles",
        "ix_fk_custom_roles_created_by_memb_23504eac",
        "created_by_membership_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_custom_roles_created_by_memb_23504eac ON custom_roles "
        "(created_by_membership_id, company_id)",
    ),
    (
        "custom_roles",
        "ix_fk_custom_roles_updated_by_memb_b6594aee",
        "updated_by_membership_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_custom_roles_updated_by_memb_b6594aee ON custom_roles "
        "(updated_by_membership_id, company_id)",
    ),
    (
        "document_processing_jobs",
        "ix_fk_document_processing_jobs_requested_by_me_b3f5ae11",
        "requested_by_membership_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_document_processing_jobs_requested_by_me_b3f5ae11 ON "
        "document_processing_jobs (requested_by_membership_id, company_id)",
    ),
    (
        "drafting_data_extraction_fields",
        "ix_fk_drafting_data_extraction_fields_created_by_memb_88d7a6de",
        "created_by_membership_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_drafting_data_extraction_fields_created_by_memb_88d7a6de ON "
        "drafting_data_extraction_fields (created_by_membership_id, company_id)",
    ),
    (
        "drafting_data_extraction_fields",
        "ix_fk_drafting_data_extraction_fields_reviewed_by_mem_7ceb8bea",
        "reviewed_by_membership_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_drafting_data_extraction_fields_reviewed_by_mem_7ceb8bea ON "
        "drafting_data_extraction_fields (reviewed_by_membership_id, company_id)",
    ),
    (
        "drafts",
        "ix_fk_drafts_created_by_memb_551da737",
        "created_by_membership_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS ix_fk_drafts_created_by_memb_551da737 ON "
        "drafts (created_by_membership_id, company_id)",
    ),
    (
        "drive_file_candidates",
        "ix_fk_drive_file_candidates_linked_matter_i_09cca96d",
        "linked_matter_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_drive_file_candidates_linked_matter_i_09cca96d ON drive_file_candidates "
        "(linked_matter_id, company_id)",
    ),
    (
        "drive_file_candidates",
        "ix_fk_drive_file_candidates_suggested_matte_6db8a751",
        "suggested_matter_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_drive_file_candidates_suggested_matte_6db8a751 ON drive_file_candidates "
        "(suggested_matter_id, company_id)",
    ),
    (
        "email_calendar_candidates",
        "ix_fk_email_calendar_candidates_created_by_memb_adbbf4fe",
        "created_by_membership_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_email_calendar_candidates_created_by_memb_adbbf4fe ON "
        "email_calendar_candidates (created_by_membership_id, company_id)",
    ),
    (
        "email_calendar_candidates",
        "ix_fk_email_calendar_candidates_created_deadlin_ea63d385",
        "created_deadline_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_email_calendar_candidates_created_deadlin_ea63d385 ON "
        "email_calendar_candidates (created_deadline_id, company_id)",
    ),
    (
        "email_calendar_candidates",
        "ix_fk_email_calendar_candidates_reviewed_by_mem_dfcf563f",
        "reviewed_by_membership_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_email_calendar_candidates_reviewed_by_mem_dfcf563f ON "
        "email_calendar_candidates (reviewed_by_membership_id, company_id)",
    ),
    (
        "email_suppressions",
        "ix_fk_email_suppressions_recovered_by_me_8233f391",
        "recovered_by_membership_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_email_suppressions_recovered_by_me_8233f391 ON email_suppressions "
        "(recovered_by_membership_id, company_id)",
    ),
    (
        "email_templates",
        "ix_fk_email_templates_created_by_memb_5531f31f",
        "created_by_membership_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_email_templates_created_by_memb_5531f31f ON email_templates "
        "(created_by_membership_id, company_id)",
    ),
    (
        "employee_bulk_import_jobs",
        "ix_fk_employee_bulk_import_jobs_created_by_memb_17faa744",
        "created_by_membership_id",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
        "ix_fk_employee_bulk_import_jobs_created_by_memb_17faa744 ON "
        "employee_bulk_import_jobs (created_by_membership_id, company_id)",
    ),
)

# 53 non-unique single-column indexes that become strict left prefixes of
# the 53 new composite (col, company_id) indexes above.
SHADOWED_SINGLE_COL_INDEXES_TO_DROP: tuple[tuple[str, str], ...] = (
    ("account_setup_tokens", "ix_account_setup_tokens_created_by_membership_id"),
    ("affidavit_intelligence_runs", "ix_affidavit_intelligence_runs_created_by_membership_id"),
    ("agent_executions", "ix_agent_executions_started_by_membership_id"),
    ("agent_grants", "ix_agent_grants_created_by_membership_id"),
    ("agent_grants", "ix_agent_grants_principal_membership_id"),
    ("ai_governance_approvals", "ix_ai_governance_approvals_approved_by_membership_id"),
    ("audit_events", "ix_audit_events_actor_membership_id"),
    ("audit_events", "ix_audit_events_ip_docket_id"),
    ("audit_events", "ix_audit_events_matter_id"),
    ("audit_export_jobs", "ix_audit_export_jobs_requested_by_membership_id"),
    ("authority_annotations", "ix_authority_annotations_created_by_membership_id"),
    ("authority_research_reports", "ix_authority_research_reports_created_by_membership_id"),
    ("authority_search_observations", "ix_authority_search_observations_membership_id"),
    ("billing_checkout_sessions", "ix_billing_checkout_sessions_created_by_membership_id"),
    ("billing_coupon_redemptions", "ix_billing_coupon_redemptions_redeemed_by_membership_id"),
    ("billing_credit_ledger", "ix_billing_credit_ledger_actor_membership_id"),
    (
        "billing_document_verifications",
        "ix_billing_document_verifications_generated_by_membership_id",
    ),
    ("billing_usage_attribution", "ix_billing_usage_attribution_actor_membership_id"),
    ("billing_usage_attribution", "ix_billing_usage_attribution_matter_id"),
    ("billing_usage_attribution", "ix_billing_usage_attribution_tracked_case_id"),
    ("calendar_event_candidates", "ix_calendar_event_candidates_linked_hearing_id"),
    ("calendar_event_candidates", "ix_calendar_event_candidates_linked_matter_id"),
    ("calendar_event_candidates", "ix_calendar_event_candidates_reviewed_by_membership_id"),
    ("calendar_event_candidates", "ix_calendar_event_candidates_suggested_matter_id"),
    ("cause_list_exports", "ix_cause_list_exports_generated_by_membership_id"),
    ("client_kyc_documents", "ix_client_kyc_documents_reviewed_by_membership_id"),
    ("client_kyc_documents", "ix_client_kyc_documents_uploaded_by_membership_id"),
    ("client_kyc_documents", "ix_client_kyc_documents_uploaded_by_portal_user_id"),
    ("clients", "ix_clients_created_by_membership_id"),
    ("clients", "ix_clients_kyc_verified_by_membership_id"),
    ("communications", "ix_communications_created_by_membership_id"),
    ("company_document_brandings", "ix_company_document_brandings_updated_by_membership_id"),
    ("company_ip_rule_policies", "ix_company_ip_rule_policies_updated_by_membership_id"),
    ("contract_legal_references", "ix_contract_legal_references_created_by_membership_id"),
    ("contract_legal_references", "ix_contract_legal_references_reviewed_by_membership_id"),
    ("contract_term_suggestions", "ix_contract_term_suggestions_created_by_membership_id"),
    ("contract_term_suggestions", "ix_contract_term_suggestions_reviewed_by_membership_id"),
    ("contracts", "ix_contracts_linked_matter_id"),
    ("contracts", "ix_contracts_owner_membership_id"),
    ("custom_roles", "ix_custom_roles_created_by_membership_id"),
    ("custom_roles", "ix_custom_roles_updated_by_membership_id"),
    ("document_processing_jobs", "ix_document_processing_jobs_requested_by_membership_id"),
    (
        "drafting_data_extraction_fields",
        "ix_drafting_data_extraction_fields_created_by_membership_id",
    ),
    (
        "drafting_data_extraction_fields",
        "ix_drafting_data_extraction_fields_reviewed_by_membership_id",
    ),
    ("drafts", "ix_drafts_created_by_membership_id"),
    ("drive_file_candidates", "ix_drive_file_candidates_linked_matter_id"),
    ("drive_file_candidates", "ix_drive_file_candidates_suggested_matter_id"),
    ("email_calendar_candidates", "ix_email_calendar_candidates_created_by_membership_id"),
    ("email_calendar_candidates", "ix_email_calendar_candidates_created_deadline_id"),
    ("email_calendar_candidates", "ix_email_calendar_candidates_reviewed_by_membership_id"),
    ("email_suppressions", "ix_email_suppressions_recovered_by_membership_id"),
    ("email_templates", "ix_email_templates_created_by_membership_id"),
    ("employee_bulk_import_jobs", "ix_employee_bulk_import_jobs_created_by_membership_id"),
)

# All 41 tables in Batch 1 (parents + children) in topological
# parent-before-child order for deadlock-free upfront PostgreSQL locking.
_POSTGRES_LOCK_TABLES: tuple[str, ...] = (
    "company_memberships",
    "tracked_cases",
    "account_setup_tokens",
    "agent_grants",
    "ai_governance_approvals",
    "audit_export_jobs",
    "authority_research_reports",
    "authority_search_observations",
    "cause_list_exports",
    "clients",
    "company_document_brandings",
    "custom_roles",
    "document_processing_jobs",
    "email_suppressions",
    "email_templates",
    "employee_bulk_import_jobs",
    "matters",
    "portal_users",
    "agent_executions",
    "authority_annotations",
    "billing_checkout_sessions",
    "billing_credit_ledger",
    "billing_document_verifications",
    "client_kyc_documents",
    "communications",
    "company_ip_rule_policies",
    "contracts",
    "ip_docket_records",
    "audit_events",
    "billing_coupon_redemptions",
    "billing_usage_attribution",
    "contract_legal_references",
    "contract_term_suggestions",
    "drafts",
    "matter_deadlines",
    "matter_hearings",
    "calendar_event_candidates",
    "email_calendar_candidates",
    "affidavit_intelligence_runs",
    "drafting_data_extraction_fields",
    "drive_file_candidates",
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


def audit_wave3d_batch1_cross_tenant_rows(bind) -> list[tuple[str, str, str, list[str]]]:
    """Return any rows whose (col, company_id) lacks a matching parent(id, company_id)."""
    preparer = bind.dialect.identifier_preparer
    violations: list[tuple[str, str, str, list[str]]] = []
    for table_name, column_name, parent_table, _fk_name in WAVE3D_BATCH1_COMPOSITE_FKS:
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
    violations = audit_wave3d_batch1_cross_tenant_rows(bind)
    if not violations:
        return
    details = []
    for table_name, column_name, parent_table, bad_ids in violations:
        shown = ", ".join(bad_ids[:_REPORTED_IDS])
        suffix = " (+more)" if len(bad_ids) > _REPORTED_IDS else ""
        details.append(f"{table_name}.{column_name} -> {parent_table}: [{shown}{suffix}]")
    raise RuntimeError(
        "Refusing Wave 3D (Batch 1) composite tenant FK migration: found cross-tenant "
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
            "Unsupported dialect for Wave 3D (Batch 1) composite tenant FK migration."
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

        for table_name, column_name, parent_table, constraint_name in WAVE3D_BATCH1_COMPOSITE_FKS:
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
            "Refusing to rebuild Wave 3D (Batch 1) tables on SQLite while foreign keys are "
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
    for table_name, column_name, parent_table, constraint_name in WAVE3D_BATCH1_COMPOSITE_FKS:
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
        "Wave 3D (Batch 1) composite tenant foreign keys are restore-forward only."
    )
