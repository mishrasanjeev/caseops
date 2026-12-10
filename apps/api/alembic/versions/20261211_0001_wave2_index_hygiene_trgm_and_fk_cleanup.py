"""Wave 2 index hygiene: GIN trigram indexes, left-prefix pruning, and FK cleanup.

Revision ID: 20261211_0001
Revises: 20261210_0001
DATA-GOVERNANCE-MAP: updated
Map: docs/ip-implementation/DATA_GOVERNANCE_MAP.yaml.

This migration performs four production schema-hygiene changes while preserving
complete foreign-key index coverage and all retained-evidence invariants:

1. Adds six PostgreSQL GIN trigram expression indexes concurrently (inside an
   ``autocommit_block()`` with ``pg_trgm`` ensured and ``indisvalid AND
   indisready`` verified) for workspace search and matter-audit search:
   ``ix_matters_title_trgm``, ``ix_matters_matter_code_trgm``,
   ``ix_ip_docket_records_title_trgm``, ``ix_ip_docket_records_identifier_trgm``,
   ``ix_ip_assets_title_trgm``, and ``ix_audit_events_search_trgm``.
2. Prunes 301 left-prefix redundant non-unique, non-partial btree indexes whose
   leading key columns are strictly covered by a wider non-partial index or
   unique constraint on both PostgreSQL and SQLite, while preserving the three
   head PostgreSQL regression-protected indexes
   (``ethical_walls.ix_ethical_walls_excluded_team_id``,
   ``matter_access_grants.ix_matter_access_grants_team_id``, and
   ``audit_events.ix_audit_events_company_id``).
3. Drops 31 non-deferred single-column foreign keys on PostgreSQL that are
   strictly shadowed by tenant-scoped composite foreign keys on the same column
   and parent table (29 synchronized from ``db/models.py`` plus 2 previously
   removed from ``MatterPortalGrant``), leaving all 7 ``DEFERRABLE INITIALLY
   DEFERRED`` composite/single pairs untouched.
4. Reconciles ``ip_client_instructions.fk_ip_client_instruction_renewal_company``
   from ``ON DELETE CASCADE`` to ``ON DELETE RESTRICT`` to match ORM metadata.

No column, table, stored data class, retention period, provider transmission, or
disposition changes.

MIGRATION-LOCK-RISK: acknowledged. On PostgreSQL, transactional FK cleanup and
constraint reconciliation run under ``SET LOCAL lock_timeout = '5s'`` and
``SET LOCAL statement_timeout = '60s'`` with parent-to-child table locking to
prevent lock-inversion deadlocks; all 6 GIN trigram creations and all 301
redundant index removals run outside a transaction block using ``CREATE INDEX
CONCURRENTLY IF NOT EXISTS`` and ``DROP INDEX CONCURRENTLY IF EXISTS``.
MIGRATION-ROLLBACK: restore-forward. Downgrade refuses before any DDL so
hardened ``RESTRICT`` delete enforcement and concurrent index hygiene cannot be
reverted in place.
"""

from __future__ import annotations

import sqlalchemy as sa

from alembic import op

revision = "20261211_0001"
down_revision = "20261210_0001"
branch_labels = None
depends_on = None

# Statically resolvable literal DDL for governance index-inventory parsing.
TRIGRAM_INDEXES_TO_CREATE: tuple[tuple[str, str], ...] = (
    (
        "ix_matters_title_trgm",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS ix_matters_title_trgm "
        "ON matters USING gin (lower(title) gin_trgm_ops)",
    ),
    (
        "ix_matters_matter_code_trgm",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS ix_matters_matter_code_trgm "
        "ON matters USING gin (lower(matter_code) gin_trgm_ops)",
    ),
    (
        "ix_ip_docket_records_title_trgm",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS ix_ip_docket_records_title_trgm "
        "ON ip_docket_records USING gin (lower(title) gin_trgm_ops)",
    ),
    (
        "ix_ip_docket_records_identifier_trgm",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS ix_ip_docket_records_identifier_trgm "
        "ON ip_docket_records USING gin (lower(primary_identifier) gin_trgm_ops) "
        "WHERE primary_identifier IS NOT NULL",
    ),
    (
        "ix_ip_assets_title_trgm",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS ix_ip_assets_title_trgm "
        "ON ip_assets USING gin (lower(title) gin_trgm_ops)",
    ),
    (
        "ix_audit_events_search_trgm",
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS ix_audit_events_search_trgm "
        "ON audit_events USING gin ("
        "lower(coalesce(actor_label, '') || ' ' || coalesce(action, '') || ' ' || "
        "coalesce(target_type, '')) gin_trgm_ops)",
    ),
)

# 301 left-prefix redundant non-unique, non-partial btree indexes covered on both
# PostgreSQL and SQLite by a wider non-partial index or UniqueConstraint.
# Excludes ethical_walls.ix_ethical_walls_excluded_team_id,
# matter_access_grants.ix_matter_access_grants_team_id, and
# audit_events.ix_audit_events_company_id.
REDUNDANT_INDEXES_TO_DROP: tuple[tuple[str, str], ...] = (
    ("access_review_campaigns", "ix_access_review_campaigns_company_id"),
    ("affidavit_questions", "ix_affidavit_questions_run_id"),
    ("affidavit_statements", "ix_affidavit_statements_run_id"),
    ("audit_export_jobs", "ix_audit_export_jobs_company_id"),
    ("authority_annotations", "ix_authority_annotations_company_id"),
    ("authority_annotations", "ix_authority_annotations_tenant_doc"),
    ("authority_citations", "ix_authority_citations_source_authority_document_id"),
    ("authority_document_chunks", "ix_authority_document_chunks_authority_document_id"),
    ("authority_research_report_sources", "ix_authority_research_report_sources_report_id"),
    ("authority_research_reports", "ix_authority_research_reports_company_id"),
    ("authority_statute_references", "ix_authority_statute_references_authority_id"),
    ("bench_aliases", "ix_bench_aliases_bench_id"),
    ("benches", "ix_benches_court_id"),
    ("billing_document_verifications", "ix_billing_document_verifications_company_id"),
    ("billing_plan_entitlements", "ix_billing_plan_entitlements_plan_version_id"),
    ("billing_plan_versions", "ix_billing_plan_versions_plan_code"),
    ("billing_provider_events", "ix_billing_provider_events_provider"),
    ("billing_settlement_rows", "ix_billing_settlement_rows_settlement_import_id"),
    ("billing_usage_events", "ix_billing_usage_events_company_id"),
    ("billing_usage_rollups", "ix_billing_usage_rollups_company_id"),
    ("bulk_import_jobs", "ix_bulk_import_jobs_company_domain"),
    ("bulk_import_jobs", "ix_bulk_import_jobs_company_id"),
    ("bulk_import_jobs", "ix_bulk_import_jobs_created_by_membership_id"),
    ("calendar_event_candidates", "ix_calendar_event_candidates_company_id"),
    ("calendar_event_syncs", "ix_calendar_event_syncs_calendar_connection_id"),
    ("calendar_event_syncs", "ix_calendar_event_syncs_company_id"),
    ("case_tracking_support_matrix", "ix_case_tracking_support_matrix_provider"),
    ("clients", "ix_clients_company_id"),
    ("communications", "ix_communications_company_id"),
    ("communications", "ix_communications_matter_id"),
    ("company_ip_rule_policies", "ix_company_ip_rule_policies_active_rule_version_id"),
    ("company_ip_rule_policies", "ix_company_ip_rule_policies_company_id"),
    ("company_memberships", "ix_company_memberships_company_id"),
    ("company_notice_ip_links", "ix_company_notice_ip_links_docket_id"),
    ("company_notice_matter_links", "ix_company_notice_matter_links_matter_id"),
    ("company_notice_matter_links", "ix_company_notice_matter_links_notice_id"),
    ("company_notices", "ix_company_notices_created_by_membership_id"),
    ("company_notices", "ix_company_notices_owner_membership_id"),
    ("company_provider_spend_policies", "ix_company_provider_spend_policies_company_id"),
    ("connector_health_records", "ix_connector_health_records_company_id"),
    ("connector_secret_rotation_evidence", "ix_connector_secret_rotation_evidence_provider"),
    ("contract_attachment_chunks", "ix_contract_attachment_chunks_attachment_id"),
    ("contract_obligations", "ix_contract_obligations_contract_id"),
    ("contracts", "ix_contracts_company_id"),
    ("custom_roles", "ix_custom_roles_company_id"),
    ("data_retention_policies", "ix_data_retention_policies_company_id"),
    ("data_retention_versions", "ix_data_retention_versions_policy_id"),
    ("document_processing_jobs", "ix_document_processing_jobs_company_id"),
    ("draft_reviews", "ix_draft_reviews_draft_id"),
    ("draft_versions", "ix_draft_versions_draft_id"),
    ("drafting_data_extraction_fields", "ix_drafting_data_extraction_fields_company_id"),
    ("drafting_data_extraction_fields", "ix_drafting_data_source_ip_document_version_id"),
    ("drafts", "ix_drafts_company_id"),
    ("drafts", "ix_drafts_ip_proceeding_id"),
    ("drafts", "ix_drafts_matter_id"),
    ("drive_file_candidates", "ix_drive_file_candidates_company_id"),
    ("drive_sync_controls", "ix_drive_sync_controls_company_id"),
    ("email_calendar_candidates", "ix_email_calendar_candidates_company_id"),
    ("email_suppressions", "ix_email_suppressions_company_id"),
    ("email_templates", "ix_email_templates_company_id"),
    ("employee_profiles", "ix_employee_profiles_company_id"),
    ("ethical_walls", "ix_ethical_walls_excluded_membership_id"),
    ("ethical_walls", "ix_ethical_walls_ip_docket_id"),
    ("ethical_walls", "ix_ethical_walls_matter_id"),
    ("evaluation_cases", "ix_evaluation_cases_run_id"),
    ("forum_catalog_aliases", "ix_forum_catalog_aliases_forum_catalog_entry_id"),
    ("forum_catalog_aliases", "ix_forum_catalog_aliases_normalized_alias"),
    ("hearing_pack_items", "ix_hearing_pack_items_pack_id"),
    ("hearing_pack_items", "ix_hearing_pack_items_pack_rank"),
    ("hearing_packs", "ix_hearing_packs_matter_id"),
    (
        "hearing_reminder_delivery_intents",
        "ix_hearing_reminder_delivery_intents_hearing_reminder_id",
    ),
    ("hearing_reminders", "ix_hearing_reminders_company_id"),
    ("hearing_reminders", "ix_hearing_reminders_hearing_id"),
    ("hearing_reminders", "ix_hearing_reminders_ip_docket_id"),
    ("hearing_reminders", "ix_hearing_reminders_matter_id"),
    ("hearing_reminders", "ix_hearing_reminders_status"),
    ("in_app_notifications", "ix_in_app_notifications_company_id"),
    ("in_app_notifications", "ix_in_app_notifications_recipient_membership_id"),
    ("inbound_email_aliases", "ix_inbound_email_aliases_company_id"),
    ("inbound_email_events", "ix_inbound_email_events_company_id"),
    ("ip_client_instructions", "ix_ip_client_instructions_portal_publication_id"),
    ("ip_client_instructions", "ix_ip_client_instructions_source_portal_grant_id"),
    ("ip_client_instructions", "ix_ip_client_instructions_source_portal_user_id"),
    ("ip_control_review_exception_decisions", "ix_ip_control_exception_decision_actor"),
    ("ip_control_review_sample_evidence", "ix_ip_control_sample_reviewer"),
    ("ip_control_review_signatures", "ix_fk_ip_control_review_signatures_review_id_compa_c59b6d2d"),
    ("ip_control_review_signatures", "ix_ip_control_signature_signer"),
    ("ip_cost_items", "ix_ip_cost_items_matter_id"),
    ("ip_deadline_coverages", "ix_ip_deadline_coverages_emergency_escalation_membership_id"),
    ("ip_deadline_coverages", "ix_ip_deadline_coverages_pending_replacement_membership_id"),
    ("ip_deadline_incident_actions", "ix_ip_deadline_incident_action_actor"),
    ("ip_deadline_incident_impacts", "ix_ip_deadline_incident_impact_actor"),
    ("ip_deadline_incident_notification_decisions", "ix_ip_deadline_incident_notice_actor"),
    ("ip_deadline_incidents", "ix_ip_deadline_incident_creator"),
    ("ip_deadline_incidents", "ix_ip_deadline_incident_impact_completed_actor"),
    ("ip_deadline_incidents", "ix_ip_deadline_incident_resolver"),
    ("ip_deadline_incidents", "ix_ip_deadline_incident_verifier"),
    ("ip_deadline_incidents", "ix_ip_deadline_incidents_docket_id"),
    ("ip_deadlines", "ix_ip_deadlines_calendar_version_id"),
    ("ip_deadlines", "ix_ip_deadlines_docket_id"),
    ("ip_deadlines", "ix_ip_deadlines_supersedes_deadline_id"),
    ("ip_deadlines", "ix_ip_deadlines_trigger_event_id"),
    ("ip_docket_control_reviews", "ix_ip_docket_control_reviews_company_id"),
    ("ip_docket_control_reviews", "ix_ip_docket_control_reviews_created_by_membership_id"),
    ("ip_docket_control_reviews", "ix_ip_docket_control_reviews_signed_off_by_membership_id"),
    ("ip_docket_events", "ix_ip_docket_events_application_id"),
    ("ip_docket_events", "ix_ip_docket_events_entered_by_membership_id"),
    ("ip_docket_events", "ix_ip_docket_events_proceeding_id"),
    ("ip_docket_events", "ix_ip_docket_events_reconciles_event_id"),
    ("ip_docket_events", "ix_ip_docket_events_responsible_membership_id"),
    ("ip_docket_events", "ix_ip_docket_events_supersedes_event_id"),
    ("ip_docket_queues", "ix_ip_docket_queues_company_id"),
    ("ip_docket_queues", "ix_ip_docket_queues_created_by_membership_id"),
    ("ip_docket_queues", "ix_ip_docket_queues_owner_membership_id"),
    ("ip_docket_records", "ix_ip_docket_matter"),
    ("ip_docket_records", "ix_ip_docket_records_created_by_membership_id"),
    ("ip_docket_records", "ix_ip_docket_records_successor_docket_id"),
    ("ip_docket_records", "ix_ip_docket_records_workflow_definition_id"),
    ("ip_docket_records", "ix_ip_docket_records_workflow_version_id"),
    ("ip_document_links", "ix_ip_document_links_application_id"),
    ("ip_document_links", "ix_ip_document_links_created_by_membership_id"),
    ("ip_document_links", "ix_ip_document_links_deadline_id"),
    ("ip_document_links", "ix_ip_document_links_docket_id"),
    ("ip_document_links", "ix_ip_document_links_document_id"),
    ("ip_document_links", "ix_ip_document_links_event_id"),
    ("ip_document_links", "ix_ip_document_links_proceeding_id"),
    ("ip_document_links", "ix_ip_document_links_version_id"),
    ("ip_document_taxonomy_aliases", "ix_ip_document_taxonomy_aliases_company_id"),
    ("ip_document_taxonomy_aliases", "ix_ip_document_taxonomy_aliases_created_by_membership_id"),
    ("ip_document_taxonomy_aliases", "ix_ip_document_taxonomy_aliases_taxonomy_entry_id"),
    ("ip_document_taxonomy_entries", "ix_ip_document_taxonomy_entries_company_id"),
    ("ip_document_taxonomy_entries", "ix_ip_document_taxonomy_entries_updated_by_membership_id"),
    ("ip_document_versions", "ix_ip_document_versions_document_id"),
    ("ip_document_versions", "ix_ip_document_versions_locked_by_membership_id"),
    ("ip_document_versions", "ix_ip_document_versions_uploaded_by_membership_id"),
    ("ip_documents", "ix_ip_documents_created_by_membership_id"),
    ("ip_documents", "ix_ip_documents_taxonomy_entry_id"),
    ("ip_evidence_candidates", "ix_ip_evidence_candidates_reviewed_by_membership_id"),
    ("ip_foreign_associate_instructions", "ix_ip_foreign_associate_approved_by_membership_id"),
    ("ip_foreign_associate_instructions", "ix_ip_foreign_associate_created_by_membership_id"),
    (
        "ip_foreign_associate_instructions",
        "ix_ip_foreign_associate_privileged_approved_by_membership_id",
    ),
    ("ip_foreign_associate_instructions", "ix_ip_foreign_associate_responsible_membership_id"),
    ("ip_foreign_associate_instructions", "ix_ip_foreign_associate_source_client_instruction_id"),
    ("ip_foreign_associate_instructions", "ix_ip_foreign_associate_supersedes_instruction_id"),
    ("ip_foreign_associate_instructions", "ix_ip_foreign_associate_updated_by_membership_id"),
    ("ip_identifiers", "ix_ip_identifiers_application_id"),
    ("ip_identifiers", "ix_ip_identifiers_proceeding_id"),
    ("ip_identifiers", "ix_ip_identifiers_superseded_by_identifier_id"),
    ("ip_identifiers", "ix_ip_identifiers_supersedes_identifier_id"),
    ("ip_import_rows", "ix_ip_import_rows_created_docket_id"),
    ("ip_import_rows", "ix_ip_import_rows_job_id"),
    ("ip_import_rows", "ix_ip_import_rows_reconciled_target"),
    ("ip_incident_kill_switches", "ix_ip_incident_kill_switch_activator"),
    ("ip_incident_kill_switches", "ix_ip_incident_kill_switch_incident"),
    ("ip_incident_kill_switches", "ix_ip_incident_kill_switch_releaser"),
    ("ip_journal_ingestion_runs", "ix_ip_journal_ingestion_runs_requested_by_membership_id"),
    ("ip_journal_publications", "ix_ip_journal_publications_application_id"),
    ("ip_journal_publications", "ix_ip_journal_publications_supersedes_publication_id"),
    ("ip_parties_and_roles", "ix_ip_parties_and_roles_client_id"),
    ("ip_portfolio_saved_views", "ix_ip_portfolio_views_company_member"),
    ("ip_portfolio_saved_views", "ix_ip_portfolio_views_team"),
    (
        "ip_post_registration_recordals",
        "ix_ip_post_registration_recordals_created_by_membership_id",
    ),
    ("ip_post_registration_recordals", "ix_ip_post_registration_recordals_registry_snapshot_id"),
    (
        "ip_post_registration_recordals",
        "ix_ip_post_registration_recordals_updated_by_membership_id",
    ),
    ("ip_proceedings", "ix_ip_proceedings_application_id"),
    ("ip_proceedings", "ix_ip_proceedings_docket_id"),
    ("ip_registry_diffs", "ix_ip_registry_diffs_emitted_event_id"),
    ("ip_registry_diffs", "ix_ip_registry_diffs_resolved_by_membership_id"),
    ("ip_registry_diffs", "ix_ip_registry_diffs_snapshot_id"),
    ("ip_registry_links", "ix_ip_registry_links_application_id"),
    ("ip_registry_links", "ix_ip_registry_links_created_by_membership_id"),
    ("ip_registry_links", "ix_ip_registry_links_proceeding_id"),
    ("ip_registry_sync_attempts", "ix_ip_registry_sync_attempts_replay_of_attempt_id"),
    ("ip_registry_sync_attempts", "ix_ip_registry_sync_attempts_requested_by_membership_id"),
    ("ip_related_right_obligations", "ix_ip_related_right_obligations_docket_id"),
    ("ip_related_right_obligations", "ix_ip_related_right_obligations_owner_membership_id"),
    ("ip_relationships", "ix_ip_relationships_company_source"),
    ("ip_responsibility_assignments", "ix_ip_responsibility_assignments_deadline_id"),
    ("ip_responsibility_assignments", "ix_ip_responsibility_assignments_docket_id"),
    ("ip_responsibility_assignments", "ix_ip_responsibility_assignments_membership_id"),
    ("ip_rule_versions", "ix_ip_rule_versions_rule_set_id"),
    ("ip_title_interests", "ix_ip_title_interests_source_recordal"),
    ("ip_tracked_case_links", "ix_ip_tracked_case_links_created_by_membership_id"),
    ("ip_tracked_case_links", "ix_ip_tracked_case_links_proceeding_id"),
    ("ip_tracked_case_links", "ix_ip_tracked_case_links_tracked_case_id"),
    (
        "ip_trademark_particular_versions",
        "ix_ip_trademark_particular_versions_created_by_membership_id",
    ),
    ("ip_watch_handoffs", "ix_ip_watch_handoffs_created_by_membership_id"),
    ("ip_watch_hits", "ix_ip_watch_hits_duplicate_of_hit_id"),
    ("ip_watch_hits", "ix_ip_watch_hits_publication_id"),
    ("ip_watch_hits", "ix_ip_watch_hits_reviewed_by_membership_id"),
    ("ip_watch_profiles", "ix_ip_watch_profiles_created_by_membership_id"),
    ("ip_watch_profiles", "ix_ip_watch_profiles_docket_id"),
    ("ip_workflow_definitions", "ix_ip_workflow_definitions_company_id"),
    ("ip_workflow_versions", "ix_ip_workflow_versions_definition_id"),
    ("ip_workspace_configurations", "ix_ip_workspace_config_terms_actor"),
    (
        "ip_workspace_configurations",
        "ix_ip_workspace_configurations_escalation_owner_membership_id",
    ),
    ("ip_workspace_configurations", "ix_ip_workspace_configurations_updated_by_membership_id"),
    ("ip_workspace_test_results", "ix_ip_workspace_test_results_performed_by_membership_id"),
    ("judge_aliases", "ix_judge_aliases_judge_id"),
    ("judge_appointments", "ix_judge_appointments_judge_id"),
    ("judge_authority_affinity", "ix_judge_authority_affinity_judge_id"),
    ("judge_decision_index", "ix_judge_decision_index_judge_id"),
    ("judge_mapping_reviews", "ix_judge_mapping_reviews_authority_document_id"),
    ("judge_statute_focus", "ix_judge_statute_focus_judge_id"),
    ("judges", "ix_judges_court_id"),
    ("judgment_alerts", "ix_judgment_alerts_rule_id"),
    ("legal_hold_items", "ix_legal_hold_items_legal_hold_id"),
    ("legal_hold_release_requests", "ix_legal_hold_release_requests_company_id"),
    ("legal_knowledge_graph_edges", "ix_legal_knowledge_graph_edges_run_id"),
    ("legal_knowledge_graph_nodes", "ix_legal_knowledge_graph_nodes_run_id"),
    ("legal_knowledge_graph_runs", "ix_legal_knowledge_graph_runs_company_id"),
    ("legal_update_alerts", "ix_legal_update_alerts_watchlist_id"),
    ("legal_update_source_records", "ix_legal_update_source_records_source_key"),
    (
        "legal_working_calendar_versions",
        "ix_legal_working_calendar_versions_approved_by_membership_id",
    ),
    ("legal_working_calendar_versions", "ix_legal_working_calendar_versions_calendar_id"),
    (
        "legal_working_calendar_versions",
        "ix_legal_working_calendar_versions_proposed_by_membership_id",
    ),
    ("legal_working_calendars", "ix_legal_working_calendars_company_id"),
    ("mailbox_attachment_candidates", "ix_mailbox_attachment_candidates_message_import_id"),
    ("mailbox_message_imports", "ix_mailbox_message_imports_mailbox_connection_id"),
    ("mailbox_webhook_events", "ix_mailbox_webhook_events_provider"),
    ("matter_access_grants", "ix_matter_access_grants_ip_docket_id"),
    ("matter_access_grants", "ix_matter_access_grants_matter_id"),
    ("matter_access_grants", "ix_matter_access_grants_membership_id"),
    ("matter_attachment_chunks", "ix_matter_attachment_chunks_attachment_id"),
    ("matter_billing_profiles", "ix_matter_billing_profiles_company_id"),
    ("matter_bulk_import_rows", "ix_matter_bulk_import_rows_job_id"),
    ("matter_bulk_update_operations", "ix_matter_bulk_update_operations_company_id"),
    ("matter_client_assignments", "ix_matter_client_assignments_matter_id"),
    ("matter_compliance_items", "ix_matter_compliance_items_matter_id"),
    ("matter_deadlines", "ix_matter_deadlines_ip_docket_id"),
    ("matter_deadlines", "ix_matter_deadlines_matter_id"),
    ("matter_hearings", "ix_matter_hearings_ip_docket_id"),
    ("matter_hearings", "ix_matter_hearings_matter_id"),
    ("matter_invoices", "ix_matter_invoices_company_id"),
    ("matter_next_hearing_history", "ix_matter_next_hearing_history_ip_docket_id"),
    ("matter_next_hearing_history", "ix_matter_next_hearing_history_matter_id"),
    ("matter_next_hearing_suggestions", "ix_matter_next_hearing_suggestions_ip_docket_id"),
    ("matter_next_hearing_suggestions", "ix_matter_next_hearing_suggestions_matter_id"),
    ("matter_outside_counsel_assignments", "ix_matter_outside_counsel_assignments_company_id"),
    ("matter_outside_counsel_assignments", "ix_matter_outside_counsel_assignments_matter_id"),
    ("matter_portal_grants", "ix_matter_portal_grants_ip_docket_record_id"),
    ("matter_portal_grants", "ix_matter_portal_grants_matter_id"),
    ("matter_portal_grants", "ix_matter_portal_grants_portal_user_id"),
    ("matter_proceeding_signals", "ix_matter_proceeding_signals_company_id"),
    ("matter_statute_references", "ix_matter_statute_references_matter_id"),
    ("matter_tag_assignments", "ix_matter_tag_assignments_matter_id"),
    ("matter_tags", "ix_matter_tags_company_id"),
    ("matter_tasks", "ix_matter_tasks_ip_docket_id"),
    ("matter_tasks", "ix_matter_tasks_matter_id"),
    ("matters", "ix_matters_company_id"),
    ("mock_hearing_questions", "ix_mock_hearing_questions_session_id"),
    ("model_runs", "ix_model_runs_ip_docket_id"),
    ("model_runs", "ix_model_runs_ip_proceeding_id"),
    ("notification_delivery_intents", "ix_notification_delivery_intents_company_id"),
    ("notification_delivery_intents", "ix_notification_delivery_intents_in_app_notification_id"),
    ("notification_delivery_intents", "ix_notification_delivery_intents_ip_docket_id"),
    ("notification_phone_contacts", "ix_notification_phone_contacts_company_id"),
    ("outside_counsel", "ix_outside_counsel_company_id"),
    ("outside_counsel_spend_records", "ix_outside_counsel_spend_records_company_id"),
    ("pine_labs_uat_scenario_evidence", "ix_pine_labs_uat_scenario_evidence_run_id"),
    (
        "platform_operational_readiness_evidence",
        "ix_platform_operational_readiness_evidence_category",
    ),
    ("portal_publication_targets", "ix_portal_publication_targets_ip_docket_record_id"),
    ("portal_publication_targets", "ix_portal_publication_targets_portal_grant_id"),
    ("portal_publication_targets", "ix_portal_publication_targets_publication_id"),
    ("portal_publications", "ix_portal_publications_document_version_id"),
    ("portal_publications", "ix_portal_publications_portal_user_id"),
    ("portal_publications", "ix_portal_publications_report_artifact_id"),
    ("portal_users", "ix_portal_users_company_id"),
    ("predictive_outcome_classifications", "ix_predictive_outcome_classifications_source_type"),
    ("production_billing_signoff_evidence", "ix_production_billing_signoff_evidence_signoff_id"),
    ("provider_cost_profiles", "ix_provider_cost_profiles_category"),
    ("provider_spend_reservations", "ix_provider_spend_reservations_company_id"),
    ("recommendation_decisions", "ix_recommendation_decisions_recommendation_id"),
    ("recommendation_options", "ix_recommendation_options_recommendation_id"),
    ("recommendations", "ix_recommendations_company_id"),
    ("recommendations", "ix_recommendations_matter_id"),
    ("report_artifacts", "ix_report_artifacts_company_id"),
    ("research_answers", "ix_research_answers_company_id"),
    ("statute_change_events", "ix_statute_change_events_statute_id"),
    ("statute_sections", "ix_statute_sections_statute_id"),
    ("statute_source_versions", "ix_statute_source_versions_section_id"),
    ("team_memberships", "ix_team_memberships_team_id"),
    ("teams", "ix_teams_company_id"),
    ("tenant_contract_playbooks", "ix_tenant_contract_playbooks_company_id"),
    ("tenant_data_operation_items", "ix_tenant_data_operation_items_legal_hold_id"),
    ("tenant_data_operation_items", "ix_tenant_data_operation_items_operation_id"),
    ("tenant_data_operations", "ix_tenant_data_operations_retention_policy_version_id"),
    ("tenant_outlook_configurations", "ix_tenant_outlook_configurations_company_id"),
    ("tracked_case_bookmarks", "ix_tracked_case_bookmarks_company_id"),
    ("tracked_case_provider_operations", "ix_tracked_case_provider_operations_company_id"),
    ("tracked_case_updates", "ix_tracked_case_updates_tracked_case_id"),
    ("tracked_cases", "ix_tracked_cases_company_id"),
    ("trademark_applications", "ix_trademark_applications_docket_id"),
    ("trademark_international_registrations", "ix_tm_international_created_by"),
    ("trademark_international_registrations", "ix_tm_international_updated_by"),
    (
        "trademark_international_registrations",
        "ix_trademark_international_registrations_basic_application_id",
    ),
    ("user_calendar_connections", "ix_user_calendar_connections_company_id"),
    ("user_drive_connections", "ix_user_drive_connections_company_id"),
    ("user_mailbox_connections", "ix_user_mailbox_connections_company_id"),
    ("user_mfa_recovery_codes", "ix_user_mfa_recovery_codes_user_id"),
    ("user_notification_preferences", "ix_user_notification_preferences_company_id"),
)

# 31 non-deferred single-column foreign keys shadowed by tenant-scoped composite
# foreign keys (table_name, column_name, referred_table). Excludes all 7
# DEFERRABLE INITIALLY DEFERRED pairs.
SHADOWED_SINGLE_COL_FKS: tuple[tuple[str, str, str], ...] = (
    ("company_ip_rule_policies", "rule_set_id", "ip_rule_sets"),
    ("company_notices", "created_by_membership_id", "company_memberships"),
    ("company_notices", "owner_membership_id", "company_memberships"),
    ("drafts", "matter_id", "matters"),
    ("ethical_walls", "excluded_membership_id", "company_memberships"),
    ("ethical_walls", "excluded_team_id", "teams"),
    ("ethical_walls", "ip_docket_id", "ip_docket_records"),
    ("ethical_walls", "matter_id", "matters"),
    ("hearing_reminders", "ip_docket_id", "ip_docket_records"),
    ("hearing_reminders", "matter_id", "matters"),
    ("ip_docket_queues", "owner_membership_id", "company_memberships"),
    ("ip_docket_queues", "team_id", "teams"),
    ("ip_identifiers", "supersedes_identifier_id", "ip_identifiers"),
    ("matter_access_grants", "ip_docket_id", "ip_docket_records"),
    ("matter_access_grants", "matter_id", "matters"),
    ("matter_access_grants", "membership_id", "company_memberships"),
    ("matter_access_grants", "team_id", "teams"),
    ("matter_deadlines", "ip_docket_id", "ip_docket_records"),
    ("matter_deadlines", "matter_id", "matters"),
    ("matter_hearings", "ip_docket_id", "ip_docket_records"),
    ("matter_hearings", "matter_id", "matters"),
    ("matter_next_hearing_history", "ip_docket_id", "ip_docket_records"),
    ("matter_next_hearing_history", "matter_id", "matters"),
    ("matter_next_hearing_suggestions", "ip_docket_id", "ip_docket_records"),
    ("matter_next_hearing_suggestions", "matter_id", "matters"),
    ("matter_portal_grants", "matter_id", "matters"),
    ("matter_portal_grants", "portal_user_id", "portal_users"),
    ("matter_tasks", "ip_docket_id", "ip_docket_records"),
    ("matter_tasks", "matter_id", "matters"),
    ("notification_delivery_intents", "ip_docket_id", "ip_docket_records"),
    ("recommendations", "matter_id", "matters"),
)

# Locked parent-to-child on PostgreSQL before dropping shadowed FKs and
# updating fk_ip_client_instruction_renewal_company.
_POSTGRES_FK_LOCK_TABLES: tuple[str, ...] = (
    "companies",
    "teams",
    "company_memberships",
    "matters",
    "portal_users",
    "ip_docket_records",
    "ip_rule_sets",
    "ip_renewal_terms",
    "ip_identifiers",
    "company_ip_rule_policies",
    "company_notices",
    "drafts",
    "ethical_walls",
    "hearing_reminders",
    "ip_client_instructions",
    "ip_docket_queues",
    "matter_access_grants",
    "matter_deadlines",
    "matter_hearings",
    "matter_next_hearing_history",
    "matter_next_hearing_suggestions",
    "matter_portal_grants",
    "matter_tasks",
    "notification_delivery_intents",
    "recommendations",
)

_INDEX_HEALTH = sa.text(
    "SELECT i.indisvalid AND i.indisready "
    "FROM pg_index AS i "
    "JOIN pg_class AS c ON c.oid = i.indexrelid "
    "JOIN pg_namespace AS n ON n.oid = c.relnamespace "
    "WHERE n.nspname = current_schema() AND c.relname = :name"
)

_SHADOWED_PG_FK_LOOKUP = sa.text(
    """
    SELECT single_con.conname
    FROM pg_constraint AS single_con
    JOIN pg_class AS tbl ON tbl.oid = single_con.conrelid
    JOIN pg_namespace AS ns ON ns.oid = tbl.relnamespace
    JOIN pg_class AS ref_tbl ON ref_tbl.oid = single_con.confrelid
    JOIN pg_attribute AS col
      ON col.attrelid = tbl.oid
     AND col.attnum = single_con.conkey[1]
    WHERE ns.nspname = current_schema()
      AND tbl.relname = :table_name
      AND ref_tbl.relname = :ref_table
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


def _renewal_fk_is_restrict(foreign_keys: list[dict]) -> bool:
    for foreign_key in foreign_keys:
        if (
            foreign_key.get("name") == "fk_ip_client_instruction_renewal_company"
            and foreign_key.get("referred_table") == "ip_renewal_terms"
            and foreign_key.get("constrained_columns") == ["renewal_term_id", "company_id"]
            and foreign_key.get("referred_columns") == ["id", "company_id"]
        ):
            options = foreign_key.get("options") or {}
            return (options.get("ondelete") or "").upper() == "RESTRICT"
    return False


def upgrade() -> None:
    bind = op.get_bind()
    dialect = bind.dialect.name
    if dialect not in {"postgresql", "sqlite"}:
        raise RuntimeError(
            "Unsupported dialect for Wave 2 index hygiene and foreign-key cleanup migration."
        )

    if dialect == "postgresql":
        op.execute("SET LOCAL lock_timeout = '5s'")
        op.execute("SET LOCAL statement_timeout = '60s'")

        schema = bind.scalar(sa.text("SELECT current_schema()"))
        if not schema:
            raise RuntimeError("Active PostgreSQL schema is unavailable.")
        quoted_schema = bind.dialect.identifier_preparer.quote(schema)

        locked = ", ".join(
            f"{quoted_schema}.{bind.dialect.identifier_preparer.quote(table_name)}"
            for table_name in _POSTGRES_FK_LOCK_TABLES
        )
        bind.exec_driver_sql(f"LOCK TABLE {locked} IN ACCESS EXCLUSIVE MODE")

        for table_name, column_name, ref_table in SHADOWED_SINGLE_COL_FKS:
            constraint_names = list(
                bind.scalars(
                    _SHADOWED_PG_FK_LOOKUP,
                    {
                        "table_name": table_name,
                        "column_name": column_name,
                        "ref_table": ref_table,
                    },
                )
            )
            quoted_table = bind.dialect.identifier_preparer.quote(table_name)
            for constraint_name in constraint_names:
                quoted_con = bind.dialect.identifier_preparer.quote(constraint_name)
                bind.exec_driver_sql(
                    f"ALTER TABLE {quoted_schema}.{quoted_table} "
                    f"DROP CONSTRAINT IF EXISTS {quoted_con}"
                )

        inspector = sa.inspect(bind)
        renewal_fks = inspector.get_foreign_keys("ip_client_instructions")
        if not _renewal_fk_is_restrict(renewal_fks):
            bind.exec_driver_sql(
                f"ALTER TABLE {quoted_schema}.ip_client_instructions "
                "DROP CONSTRAINT IF EXISTS fk_ip_client_instruction_renewal_company"
            )
            op.create_foreign_key(
                "fk_ip_client_instruction_renewal_company",
                "ip_client_instructions",
                "ip_renewal_terms",
                ["renewal_term_id", "company_id"],
                ["id", "company_id"],
                ondelete="RESTRICT",
            )

        with op.get_context().autocommit_block():
            op.execute("CREATE EXTENSION IF NOT EXISTS pg_trgm")
            for index_name, ddl in TRIGRAM_INDEXES_TO_CREATE:
                if bind.scalar(_INDEX_HEALTH, {"name": index_name}) is False:
                    quoted_index = bind.dialect.identifier_preparer.quote(index_name)
                    bind.exec_driver_sql(
                        f"DROP INDEX CONCURRENTLY IF EXISTS {quoted_schema}.{quoted_index}"
                    )
                op.execute(ddl)
                if bind.scalar(_INDEX_HEALTH, {"name": index_name}) is not True:
                    raise RuntimeError(f"PostgreSQL trigram index is not ready: {index_name}")

            for _table_name, index_name in REDUNDANT_INDEXES_TO_DROP:
                quoted_index = bind.dialect.identifier_preparer.quote(index_name)
                bind.exec_driver_sql(
                    f"DROP INDEX CONCURRENTLY IF EXISTS {quoted_schema}.{quoted_index}"
                )
        return

    # SQLite path: drop redundant indexes and reconcile fk_ip_client_instruction_renewal_company.
    for _table_name, index_name in REDUNDANT_INDEXES_TO_DROP:
        quoted_index = bind.dialect.identifier_preparer.quote(index_name)
        bind.exec_driver_sql(f"DROP INDEX IF EXISTS {quoted_index}")

    inspector = sa.inspect(bind)
    renewal_fks = inspector.get_foreign_keys("ip_client_instructions")
    if not _renewal_fk_is_restrict(renewal_fks):
        if bind.exec_driver_sql("PRAGMA foreign_keys").scalar():
            raise RuntimeError(
                "Refusing to rebuild ip_client_instructions on SQLite while foreign keys "
                "are enforced on the migration connection. Run with PRAGMA foreign_keys=OFF."
            )
        dependent_triggers = bind.execute(
            sa.text(
                "SELECT name, sql FROM sqlite_master "
                "WHERE type = 'trigger' AND sql IS NOT NULL "
                "AND (tbl_name = :table_name OR lower(sql) LIKE :pattern) "
                "ORDER BY name"
            ),
            {
                "table_name": "ip_client_instructions",
                "pattern": "%ip_client_instructions%",
            },
        ).all()
        for trigger_name, _trigger_sql in dependent_triggers:
            quoted_trigger = bind.dialect.identifier_preparer.quote(trigger_name)
            bind.exec_driver_sql(f"DROP TRIGGER IF EXISTS {quoted_trigger}")
        existing_names = {fk.get("name") for fk in renewal_fks}
        with op.batch_alter_table("ip_client_instructions") as batch:
            if "fk_ip_client_instruction_renewal_company" in existing_names:
                batch.drop_constraint(
                    "fk_ip_client_instruction_renewal_company",
                    type_="foreignkey",
                )
            batch.create_foreign_key(
                "fk_ip_client_instruction_renewal_company",
                "ip_renewal_terms",
                ["renewal_term_id", "company_id"],
                ["id", "company_id"],
                ondelete="RESTRICT",
            )
        for _trigger_name, trigger_sql in dependent_triggers:
            bind.exec_driver_sql(trigger_sql, execution_options={"no_parameters": True})


def downgrade() -> None:
    raise RuntimeError(
        "Wave 2 index hygiene, trigram indexes, and foreign-key cleanup are restore-forward only."
    )
