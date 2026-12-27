"""Wave 4D PostgreSQL type hygiene ratchet, SQLite, and PostgreSQL 17 contract tests.

Covers:
1. Shared ``jsonb_type()`` / ``JSONB_TYPE`` dialect compilation on PostgreSQL and SQLite.
2. Ratchet meta-tests on ``Base.metadata``:
   - Zero ``NOT NULL Boolean`` columns with static Python boolean defaults lacking
     ``server_default``.
   - Frozen allowlist of remaining legacy plain ``sa.JSON()`` columns so zero new
     plain ``sa.JSON()`` columns without a PostgreSQL ``JSONB`` variant can be added.
   - All 12 Tier-1 SQL-queried columns use PostgreSQL ``JSONB``.
   - All 24 Wave 4D ``CheckConstraint``s are declared in ORM metadata, match their
     ``StrEnum`` values, and fit PostgreSQL's 63-byte identifier limit.
   - ``db.session._READ_FUNCTIONS`` allows ``jsonb_typeof``, ``jsonb_array_elements``,
     ``jsonb_array_elements_text``, and ``jsonb_array_length``.
3. SQLite contract tests:
   - ``Base.metadata.create_all()`` enforces Wave 4D ``CheckConstraint``s and boolean
     ``server_default``s.
   - Migration ``20261212_0003`` pre-audit refuses dirty enum values before any DDL,
     upgrades cleanly without running ``batch_alter_table`` (preserving triggers),
     keeps ``compare_metadata`` clean, and ``downgrade()`` refuses restore-forward.
   - ``ip_imports._duplicate_candidates`` and ``ip_watch._visible_runs_condition``
     execute cleanly on SQLite and compile to ``jsonb_*`` functions on PostgreSQL.
4. PostgreSQL 17 contract tests (``@pytest.mark.postgres``):
   - Live reflection of all 12 ``jsonb`` columns (including preserved ``jsonb`` defaults),
     all 24 validated ``pg_constraint`` check constraints (``convalidated = true``),
     and all 122 ``NOT NULL Boolean`` column defaults.
   - Strict ``compare_metadata`` drift gate returns zero unexpected diffs.
   - Invalid enum inserts raise ``IntegrityError`` with SQLSTATE ``23514``; nullable
     court-order enums admit ``NULL``; omitted defaulted booleans receive DB defaults.
   - Live PG17 execution of ``ip_imports._duplicate_candidates``,
     ``ip_watch._visible_runs_condition``, ``access_review_decisions`` trigger, and
     ``billing_enrollments`` trigger with zero ``UndefinedFunction`` regressions.
"""

from __future__ import annotations

import importlib.util
import warnings
from datetime import UTC, date, datetime
from pathlib import Path
from uuid import uuid4

import pytest
import sqlalchemy as sa
from alembic.autogenerate import compare_metadata
from alembic.migration import MigrationContext
from sqlalchemy import inspect, select, text
from sqlalchemy.dialects import postgresql, sqlite
from sqlalchemy.exc import IntegrityError, SAWarning
from sqlalchemy.orm import Session, configure_mappers

from alembic import command
from caseops_api.db import models
from caseops_api.db.base import Base
from caseops_api.db.models._common import JSONB_TYPE, jsonb_type
from caseops_api.db.session import _READ_FUNCTIONS, get_engine, get_session_factory
from caseops_api.governance import generated_data_class_projection as compiled
from caseops_api.governance.schema_fingerprint import orm_schema_fingerprint
from caseops_api.services.ip_imports import _duplicate_candidates, _DuplicateWorkBudget
from caseops_api.services.ip_watch import _visible_runs_condition, watch_visible_dockets
from caseops_api.services.session_context import SessionContext
from tests.test_platform_console_migration import fresh_engine, migration_config
from tests.test_wave2_index_hygiene_and_drift_20261211 import (
    _filter_compare_metadata_diffs,
    _load_wave2_migration,
)

PREVIOUS_REVISION = "20261212_0002"
WAVE4D_REVISION = "20261212_0003"
_MIGRATION_PATH = (
    Path(__file__).resolve().parents[1]
    / "alembic"
    / "versions"
    / "20261212_0003_wave4d_pg_type_hygiene_jsonb_checks_defaults.py"
)

# Frozen legacy allowlist of plain sa.JSON() columns lacking a PostgreSQL JSONB
# variant. Future migrations may only shrink this set — never add new entries.
LEGACY_PLAIN_JSON_ALLOWLIST: frozenset[tuple[str, str]] = frozenset(
    {
        ("agent_executions", "audit_json"),
        ("agent_grants", "scopes_json"),
        ("agent_tool_calls", "redacted_input_json"),
        ("agent_tool_calls", "redacted_output_json"),
        ("ai_provider_spend_months", "pricing_json"),
        ("assistant_action_previews", "payload_json"),
        ("assistant_sessions", "policy_snapshot_json"),
        ("assistant_turns", "permission_snapshot_json"),
        ("assistant_turns", "retrieval_manifest_json"),
        ("authority_documents", "attribution_json"),
        ("authority_documents", "source_metadata_json"),
        ("authority_research_reports", "criteria_json"),
        ("authority_research_reports", "result_snapshot_json"),
        ("authority_search_observations", "filters_json"),
        ("billing_accounts", "billing_address_json"),
        ("billing_chargeback_disputes", "payload_json"),
        ("billing_checkout_sessions", "metadata_json"),
        ("billing_coupons", "plan_scope_json"),
        ("billing_coupons", "segment_scope_json"),
        ("billing_credit_notes", "metadata_json"),
        ("billing_manual_invoices", "metadata_json"),
        ("billing_margin_simulations", "input_json"),
        ("billing_margin_simulations", "result_json"),
        ("billing_margin_simulations", "warnings_json"),
        ("billing_overage_policies", "unit_prices_json"),
        ("billing_payment_orders", "provider_payload_json"),
        ("billing_plan_entitlements", "value_json"),
        ("billing_plan_versions", "feature_summary_json"),
        ("billing_provider_events", "payload_json"),
        ("billing_provider_fee_reconciliations", "evidence_json"),
        ("billing_reconciliation_exceptions", "details_json"),
        ("billing_refund_records", "payload_json"),
        ("billing_settlement_imports", "metadata_json"),
        ("billing_settlement_rows", "raw_row_json"),
        ("billing_subscription_items", "metadata_json"),
        ("billing_subscriptions", "entitlement_overrides_json"),
        ("billing_subscriptions", "metadata_json"),
        ("billing_usage_events", "metadata_json"),
        ("calendar_event_candidates", "provenance_json"),
        ("calendar_event_candidates", "sync_history_json"),
        ("calendar_projection_reconciliation_candidates", "expected_snapshot_json"),
        ("calendar_projection_reconciliation_candidates", "observed_snapshot_json"),
        ("case_tracking_support_matrix", "failure_code_mapping_json"),
        ("cause_list_exports", "filters_json"),
        ("clients", "kyc_documents_json"),
        ("communications", "metadata_json"),
        ("company_ip_rule_policies", "internal_target_policy_json"),
        ("connector_health_records", "granted_scopes_json"),
        ("connector_health_records", "operational_alerts_json"),
        ("connector_health_records", "required_scopes_json"),
        ("connector_health_records", "setup_actions_json"),
        ("contract_term_suggestions", "evidence_json"),
        ("custom_roles", "permissions_json"),
        ("data_retention_versions", "data_class_selector_json"),
        ("domain_outbox_events", "expected_consumers_json"),
        ("domain_outbox_events", "payload_json"),
        ("drive_file_candidates", "provenance_json"),
        ("drive_sync_controls", "allowed_folders_json"),
        ("drive_sync_controls", "allowed_mime_types_json"),
        ("drive_sync_controls", "blocked_folders_json"),
        ("email_templates", "variables_json"),
        ("employee_bulk_import_rows", "errors_json"),
        ("employee_bulk_import_rows", "normalized_json"),
        ("employee_bulk_import_rows", "raw_json"),
        ("forum_catalog_entries", "aliases_json"),
        ("inbound_email_aliases", "allowed_domains_json"),
        ("inbound_email_aliases", "allowed_senders_json"),
        ("inbound_email_events", "attachment_metadata_json"),
        ("inbound_email_events", "cc_addresses_json"),
        ("inbound_email_events", "provenance_json"),
        ("inbound_email_events", "to_addresses_json"),
        ("ip_client_instructions", "evidence_refs_json"),
        ("ip_client_instructions", "options_json"),
        ("ip_client_instructions", "scope_json"),
        ("ip_deadline_incidents", "evidence_snapshot_json"),
        ("ip_deadline_incidents", "impact_json"),
        ("ip_deadlines", "calculation_inputs_json"),
        ("ip_deadlines", "calculation_trace_json"),
        ("ip_docket_control_reviews", "delta_json"),
        ("ip_docket_control_reviews", "filters_json"),
        ("ip_docket_control_reviews", "freshness_json"),
        ("ip_docket_control_reviews", "incompleteness_reasons_json"),
        ("ip_docket_control_reviews", "mandatory_exception_ids_json"),
        ("ip_docket_control_reviews", "report_snapshot_json"),
        ("ip_docket_control_reviews", "review_policy_json"),
        ("ip_docket_events", "document_refs_json"),
        ("ip_docket_events", "evidence_refs_json"),
        ("ip_docket_events", "payload_json"),
        ("ip_docket_events", "resulting_deadline_refs_json"),
        ("ip_docket_queues", "filters_json"),
        ("ip_evidence_candidates", "metadata_json"),
        ("ip_filing_transactions", "details_json"),
        ("ip_foreign_associate_instructions", "estimate_terms_json"),
        ("ip_foreign_associate_instructions", "filing_evidence_refs_json"),
        ("ip_foreign_associate_instructions", "privileged_document_refs_json"),
        ("ip_foreign_associate_instructions", "scope_json"),
        ("ip_foreign_associate_instructions", "selected_document_refs_json"),
        ("ip_import_rows", "duplicate_candidates_json"),
        ("ip_import_rows", "errors_json"),
        ("ip_import_rows", "normalized_json"),
        ("ip_import_rows", "raw_json"),
        ("ip_journal_feed_tenant_runs", "ingestion_run_ids_json"),
        ("ip_journal_publications", "attribution_json"),
        ("ip_journal_publications", "class_numbers_json"),
        ("ip_journal_publications", "goods_services_json"),
        ("ip_journal_publications", "publication_scope_json"),
        ("ip_journal_publications", "raw_evidence_json"),
        ("ip_official_search_imports", "fields_json"),
        ("ip_official_search_imports", "published_values_json"),
        ("ip_official_search_imports", "review_items_json"),
        ("ip_official_search_imports", "search_query_json"),
        ("ip_patent_party_details", "address_json"),
        ("ip_patent_priority_details", "review_flags_json"),
        ("ip_patent_proceeding_events", "impact_json"),
        ("ip_patent_prosecution_events", "impact_json"),
        ("ip_portfolio_export_jobs", "columns_json"),
        ("ip_portfolio_export_jobs", "filters_json"),
        ("ip_portfolio_saved_views", "columns_json"),
        ("ip_portfolio_saved_views", "filters_json"),
        ("ip_post_registration_recordals", "acceptance_evidence_refs_json"),
        ("ip_post_registration_recordals", "affected_classes_json"),
        ("ip_post_registration_recordals", "affected_registration_refs_json"),
        ("ip_post_registration_recordals", "fee_cost_item_refs_json"),
        ("ip_post_registration_recordals", "filing_evidence_refs_json"),
        ("ip_post_registration_recordals", "parties_json"),
        ("ip_post_registration_recordals", "scope_json"),
        ("ip_post_registration_recordals", "supporting_instrument_refs_json"),
        ("ip_public_journal_entries", "class_numbers_json"),
        ("ip_public_journal_entries", "goods_services_json"),
        ("ip_public_journal_notices", "fields_json"),
        ("ip_public_journal_notices", "party_names_json"),
        ("ip_registry_diffs", "after_value_json"),
        ("ip_registry_diffs", "before_value_json"),
        ("ip_registry_diffs", "risk_reasons_json"),
        ("ip_registry_links", "accepted_state_json"),
        ("ip_registry_links", "match_evidence_json"),
        ("ip_registry_snapshots", "attribution_json"),
        ("ip_registry_snapshots", "normalized_json"),
        ("ip_registry_snapshots", "raw_json"),
        ("ip_registry_sync_attempts", "metadata_json"),
        ("ip_responsibility_assignments", "escalation_policy_json"),
        ("ip_rule_versions", "definition_json"),
        ("ip_rule_versions", "fixture_set_json"),
        ("ip_specialist_versions", "facts_json"),
        ("ip_specialist_workflow_versions", "facts_json"),
        ("ip_title_interests", "conflict_flags_json"),
        ("ip_title_interests", "scope_json"),
        ("ip_trademark_particular_versions", "agent_json"),
        ("ip_trademark_particular_versions", "filing_manifest_json"),
        ("ip_trademark_particular_versions", "readiness_errors_json"),
        ("ip_trademark_particular_versions", "use_priority_json"),
        ("ip_watch_handoffs", "request_json"),
        ("ip_watch_handoffs", "reviewer_decision_json"),
        ("ip_watch_handoffs", "source_snapshot_json"),
        ("ip_watch_hits", "candidate_mark_json"),
        ("ip_watch_hits", "classes_goods_json"),
        ("ip_watch_hits", "compared_mark_json"),
        ("ip_watch_hits", "reviewer_decision_json"),
        ("ip_watch_hits", "similarity_evidence_json"),
        ("ip_watch_hits", "source_snapshot_json"),
        ("ip_watch_profiles", "class_numbers_json"),
        ("ip_watch_profiles", "device_references_json"),
        ("ip_watch_profiles", "jurisdictions_json"),
        ("ip_watch_profiles", "phonetic_terms_json"),
        ("ip_watch_profiles", "proprietor_terms_json"),
        ("ip_watch_profiles", "recipient_membership_ids_json"),
        ("ip_watch_profiles", "word_terms_json"),
        ("ip_workflow_versions", "fixture_set_json"),
        ("ip_workflow_versions", "legal_approver_authority_snapshot_json"),
        ("ip_workflow_versions", "proposer_authority_snapshot_json"),
        ("ip_workflow_versions", "reviewer_authority_snapshot_json"),
        ("ip_workflow_versions", "transition_table_json"),
        ("ip_workspace_configurations", "critical_event_policy_json"),
        ("ip_workspace_configurations", "deadline_rule_versions_json"),
        ("ip_workspace_configurations", "enabled_asset_types_json"),
        ("ip_workspace_configurations", "enabled_automations_json"),
        ("ip_workspace_configurations", "jurisdictions_json"),
        ("ip_workspace_configurations", "notification_channels_json"),
        ("ip_workspace_configurations", "offices_json"),
        ("ip_workspace_configurations", "provider_keys_json"),
        ("ip_workspace_configurations", "renewal_reminder_policy_json"),
        ("ip_workspace_configurations", "working_day_policy_json"),
        ("ip_workspace_test_results", "details_json"),
        ("judge_decision_index", "evidence_json"),
        ("judge_mapping_reviews", "candidate_judge_ids_json"),
        ("judgment_alert_rules", "document_types_json"),
        ("judgment_alert_rules", "query_terms_json"),
        ("judgment_alert_rules", "statute_terms_json"),
        ("legal_hold_release_requests", "request_json"),
        ("legal_update_alerts", "summary_json"),
        ("legal_update_source_records", "raw_metadata_json"),
        ("legal_update_source_records", "sections_changed_json"),
        ("legal_update_source_records", "statute_section_ids_json"),
        ("legal_update_source_records", "summary_json"),
        ("legal_update_source_runs", "metadata_json"),
        ("legal_update_watchlists", "statute_terms_json"),
        ("legal_update_watchlists", "update_types_json"),
        ("legal_working_calendar_versions", "exceptional_working_days_json"),
        ("legal_working_calendar_versions", "holidays_json"),
        ("legal_working_calendar_versions", "source_priority_json"),
        ("legal_working_calendar_versions", "weekend_days_json"),
        ("mailbox_message_imports", "labels_json"),
        ("matter_attachments", "notice_reminder_offsets_json"),
        ("matter_billing_profiles", "expense_categories_json"),
        ("matter_billing_profiles", "invoice_template_json"),
        ("matter_bulk_import_rows", "errors_json"),
        ("matter_bulk_import_rows", "normalized_json"),
        ("matter_bulk_import_rows", "raw_json"),
        ("matter_bulk_update_operations", "row_results_json"),
        ("matter_compliance_extraction_runs", "metadata_json"),
        ("matter_court_orders", "judge_names_json"),
        ("matter_file_qa_entries", "limitations_json"),
        ("matter_file_qa_entries", "sources_json"),
        ("matter_file_qa_entries", "structured_items_json"),
        ("matter_hearings", "attendee_membership_ids_json"),
        ("matter_hearings", "reminder_policy_json"),
        ("matter_portal_grants", "scope_json"),
        ("matters", "executive_summary_json"),
        ("notification_delivery_events", "metadata_json"),
        ("notification_delivery_intents", "recipient_snapshot_json"),
        ("notification_rules", "channels_json"),
        ("pine_labs_production_activation_decisions", "missing_scenarios_json"),
        ("pine_labs_uat_runs", "evidence_summary_json"),
        ("pine_labs_uat_scenario_evidence", "attachment_refs_json"),
        ("pine_labs_uat_scenario_evidence", "redacted_payload_json"),
        ("platform_admin_audit_events", "metadata_json"),
        ("platform_admin_memberships", "capabilities_json"),
        ("platform_operational_readiness_evidence", "evidence_json"),
        ("platform_report_admins", "recovery_code_hashes"),
        ("production_billing_signoff_evidence", "evidence_json"),
        ("report_artifacts", "exclusions_json"),
        ("report_artifacts", "filters_json"),
        ("report_artifacts", "freshness_json"),
        ("report_artifacts", "rows_json"),
        ("report_artifacts", "source_versions_json"),
        ("report_artifacts", "summary_json"),
        ("statute_change_events", "comparison_json"),
        ("statute_change_events", "sections_changed_json"),
        ("statute_sections", "amendment_metadata_json"),
        ("statute_source_conflicts", "affected_records_json"),
        ("statute_source_conflicts", "authority_rank_json"),
        ("statute_source_conflicts", "disputed_facts_json"),
        ("statute_source_conflicts", "impact_scan_json"),
        ("statute_source_conflicts", "source_versions_json"),
        ("statute_source_versions", "amendment_metadata_json"),
        ("statute_source_versions", "source_policy_json"),
        ("statutes", "source_policy_json"),
        ("tenant_data_disposition_checkpoints", "evidence_json"),
        ("tenant_data_operations", "manifest_json"),
        ("tenant_data_operations", "request_scope_json"),
        ("tenant_enterprise_identity_configurations", "domains_json"),
        ("tenant_enterprise_identity_configurations", "required_evidence_json"),
        ("tenant_google_workspace_configurations", "scopes_json"),
        ("tenant_microsoft365_configurations", "scopes_json"),
        ("tenant_notification_preferences", "channels_json"),
        ("tenant_notification_preferences", "escalation_rules_json"),
        ("tenant_notification_preferences", "event_categories_json"),
        ("tenant_notification_preferences", "quiet_hours_json"),
        ("tenant_outlook_configurations", "scopes_json"),
        ("tracked_case_poll_runs", "metadata_json"),
        ("tracked_case_provider_operations", "metadata_json"),
        ("tracked_case_provider_snapshots", "diff_json"),
        ("tracked_case_provider_snapshots", "normalized_json"),
        ("tracked_case_provider_snapshots", "raw_json"),
        ("tracked_case_updates", "ai_summary_json"),
        ("tracked_case_updates", "provider_metadata_json"),
        ("tracked_cases", "party_names_json"),
        ("trademark_international_registrations", "classes_json"),
        ("trademark_international_registrations", "goods_services_json"),
        ("trademark_international_registrations", "priority_claims_json"),
        ("trademark_representations", "metadata_json"),
        ("user_calendar_connections", "scopes_json"),
        ("user_drive_connections", "scopes_json"),
        ("user_mailbox_connections", "scopes_json"),
        ("user_notification_preferences", "channels_json"),
        ("user_notification_preferences", "escalation_rules_json"),
        ("user_notification_preferences", "event_categories_json"),
        ("user_notification_preferences", "opt_out_categories_json"),
        ("user_notification_preferences", "quiet_hours_json"),
    }
)

_CHECK_CONSTRAINT_ENUM_MAP: dict[tuple[str, str], type] = {
    ("audit_export_jobs", "status"): models.AuditExportJobStatus,
    ("billing_checkout_sessions", "status"): models.BillingCheckoutStatus,
    ("billing_payment_orders", "status"): models.BillingPaymentOrderStatus,
    ("billing_subscriptions", "status"): models.BillingSubscriptionStatus,
    ("communications", "direction"): models.CommunicationDirection,
    ("communications", "status"): models.CommunicationStatus,
    ("contract_clauses", "risk_level"): models.ContractClauseRiskLevel,
    ("contract_legal_references", "source"): models.ContractLegalReferenceSource,
    ("contract_legal_references", "status"): models.ContractReviewStatus,
    ("contract_obligations", "priority"): models.ContractObligationPriority,
    ("contract_obligations", "status"): models.ContractObligationStatus,
    ("contract_term_suggestions", "status"): models.ContractReviewStatus,
    ("contracts", "status"): models.ContractStatus,
    ("document_processing_jobs", "status"): models.DocumentProcessingJobStatus,
    ("employee_profiles", "employment_status"): models.EmployeeEmploymentStatus,
    ("in_app_notifications", "status"): models.InAppNotificationStatus,
    ("matter_billing_profiles", "billing_mode"): models.MatterBillingMode,
    ("matter_court_orders", "order_kind"): models.MatterCourtOrderKind,
    ("matter_court_orders", "stay_status"): models.MatterStayStatus,
    ("matter_intake_requests", "priority"): models.MatterIntakePriority,
    ("matter_intake_requests", "status"): models.MatterIntakeStatus,
    ("matter_invoice_payment_attempts", "status"): models.PaymentAttemptStatus,
    ("matter_invoices", "status"): models.InvoiceStatus,
    ("teams", "kind"): models.TeamKind,
}


def _load_wave4d_migration():
    spec = importlib.util.spec_from_file_location("wave4d_migration_20261212", _MIGRATION_PATH)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _seed_tenant_actor(
    session: Session,
) -> tuple[models.Company, models.User, models.CompanyMembership, SessionContext]:
    suffix = uuid4().hex[:8]
    company = models.Company(
        id=str(uuid4()),
        name=f"Wave4D Firm {suffix}",
        slug=f"wave4d-firm-{suffix}",
        tenant_key=f"wave4d-tenant-{suffix}",
        company_type="law_firm",
    )
    user = models.User(
        id=str(uuid4()),
        email=f"wave4d-{suffix}@example.com",
        full_name="Wave4D Counsel",
        password_hash="not-a-real-hash",
    )
    membership = models.CompanyMembership(
        id=str(uuid4()),
        company_id=company.id,
        user_id=user.id,
        role="owner",
    )
    session.add_all([company, user, membership])
    session.flush()
    context = SessionContext(company=company, membership=membership, user=user)
    return company, user, membership, context


def test_jsonb_type_helper_compiles_dialect_appropriately() -> None:
    pg_dialect = postgresql.dialect()
    sqlite_dialect = sqlite.dialect()

    for col_type in (jsonb_type(), JSONB_TYPE):
        assert isinstance(col_type.dialect_impl(pg_dialect), postgresql.JSONB)
        assert col_type.compile(dialect=pg_dialect) == "JSONB"
        assert col_type.compile(dialect=sqlite_dialect) == "JSON"


def test_zero_not_null_boolean_columns_without_server_default() -> None:
    missing: list[tuple[str, str, bool]] = []
    mismatched: list[tuple[str, str, bool, str]] = []

    for table in sorted(Base.metadata.tables.values(), key=lambda t: t.name):
        for col in table.columns:
            if (
                isinstance(col.type, sa.Boolean)
                and not col.nullable
                and not col.primary_key
                and col.default is not None
                and col.default.is_scalar
                and isinstance(col.default.arg, bool)
            ):
                if col.server_default is None:
                    missing.append((table.name, col.name, bool(col.default.arg)))
                    continue
                compiled_pg = (
                    str(
                        col.server_default.arg.compile(dialect=postgresql.dialect())
                        if hasattr(col.server_default.arg, "compile")
                        else col.server_default.arg
                    )
                    .strip()
                    .lower()
                )
                expected = "true" if col.default.arg else "false"
                if compiled_pg != expected:
                    mismatched.append((table.name, col.name, bool(col.default.arg), compiled_pg))

    assert missing == [], f"NOT NULL Boolean columns lacking server_default: {missing}"
    assert mismatched == [], f"Boolean server_default mismatches: {mismatched}"

    migration = _load_wave4d_migration()
    assert len(migration.WAVE4D_BOOLEAN_DEFAULTS) == 122
    for table_name, col_name, default_bool in migration.WAVE4D_BOOLEAN_DEFAULTS:
        col = Base.metadata.tables[table_name].c[col_name]
        assert isinstance(col.type, sa.Boolean)
        assert col.nullable is False
        assert col.default is not None and col.default.arg is default_bool
        assert col.server_default is not None


def test_plain_json_columns_frozen_legacy_ratchet() -> None:
    pg_dialect = postgresql.dialect()
    migration = _load_wave4d_migration()
    tier1_pairs = {(t, c) for t, c, _nullable in migration.WAVE4D_JSONB_COLUMNS}
    assert len(tier1_pairs) == 12

    actual_plain: set[tuple[str, str]] = set()
    actual_jsonb: set[tuple[str, str]] = set()
    for table in Base.metadata.tables.values():
        for col in table.columns:
            if isinstance(col.type, sa.JSON):
                if isinstance(col.type.dialect_impl(pg_dialect), postgresql.JSONB):
                    actual_jsonb.add((table.name, col.name))
                else:
                    actual_plain.add((table.name, col.name))

    new_plain = sorted(actual_plain - LEGACY_PLAIN_JSON_ALLOWLIST)
    assert new_plain == [], (
        "New plain sa.JSON() columns detected without PostgreSQL JSONB variant; "
        f"use jsonb_type() from caseops_api.db.models._common instead: {new_plain}"
    )
    assert tier1_pairs <= actual_jsonb, sorted(tier1_pairs - actual_jsonb)
    assert tier1_pairs.isdisjoint(actual_plain)
    assert len(actual_jsonb) >= 18


def test_wave4d_check_constraints_declared_and_match_enums() -> None:
    migration = _load_wave4d_migration()
    assert len(migration.WAVE4D_CHECK_CONSTRAINTS) == 24
    assert len(_CHECK_CONSTRAINT_ENUM_MAP) == 24

    for (
        table_name,
        col_name,
        con_name,
        allowed_values,
        nullable,
    ) in migration.WAVE4D_CHECK_CONSTRAINTS:
        assert len(con_name) <= 63, f"Constraint name exceeds PG 63-byte limit: {con_name}"
        table = Base.metadata.tables[table_name]
        col = table.c[col_name]
        assert col.nullable is nullable, (table_name, col_name)

        enum_cls = _CHECK_CONSTRAINT_ENUM_MAP[(table_name, col_name)]
        enum_values = tuple(member.value for member in enum_cls)
        if (table_name, col_name) == ("matter_invoices", "status"):
            # Migration 20261210_0002 extended InvoiceStatus & ck_matter_invoices_status
            # with 'rejected' after Wave 4D (20261212_0003).
            assert set(enum_values) - set(allowed_values) == {"rejected"}
        else:
            assert enum_values == allowed_values

        matched = [
            ck
            for ck in table.constraints
            if isinstance(ck, sa.CheckConstraint) and ck.name == con_name
        ]
        assert len(matched) == 1, f"Missing CheckConstraint {con_name} on {table_name}"
        if (table_name, col_name) == ("matter_invoices", "status"):
            sql_text = str(matched[0].sqltext)
            for value in enum_values:
                assert f"'{value}'" in sql_text, (con_name, value, sql_text)


def test_session_read_functions_and_orm_hygiene_invariants() -> None:
    for fn_name in (
        "jsonb_typeof",
        "jsonb_array_elements",
        "jsonb_array_elements_text",
        "jsonb_array_length",
    ):
        assert fn_name in _READ_FUNCTIONS, f"{fn_name} missing from db.session._READ_FUNCTIONS"

    with warnings.catch_warnings(record=True) as caught:
        warnings.simplefilter("always", SAWarning)
        configure_mappers()
        sorted_tables = Base.metadata.sorted_tables
    assert [str(item.message) for item in caught] == []
    assert len(sorted_tables) == 418
    assert orm_schema_fingerprint() == compiled.ORM_SCHEMA_FINGERPRINT


def test_wave4d_downgrade_refuses_before_ddl() -> None:
    migration = _load_wave4d_migration()
    with pytest.raises(RuntimeError, match="restore-forward"):
        migration.downgrade()


def test_sqlite_create_all_enforces_check_constraints_and_boolean_defaults() -> None:
    engine = sa.create_engine("sqlite+pysqlite:///:memory:")
    try:
        Base.metadata.create_all(engine)
        now = datetime(2026, 12, 12, 10, 0, 0, tzinfo=UTC)

        with Session(engine) as session:
            company, _user, membership, _ctx = _seed_tenant_actor(session)
            matter = models.Matter(
                id=str(uuid4()),
                company_id=company.id,
                matter_code=f"M4D-{uuid4().hex[:6]}",
                title="Wave 4D Constraint Test Matter",
                practice_area="Commercial Litigation",
                forum_level="high_court",
            )
            session.add(matter)
            session.flush()

            # Nullable CheckConstraints on matter_court_orders admit NULL...
            null_order = models.MatterCourtOrder(
                id=str(uuid4()),
                matter_id=matter.id,
                order_date=date(2026, 12, 1),
                title="Order with null enums",
                summary="Summary",
                source="manual",
                order_kind=None,
                stay_status=None,
            )
            session.add(null_order)
            session.flush()

            # ...and reject invalid non-null enum values.
            with pytest.raises(IntegrityError):
                with session.begin_nested():
                    session.add(
                        models.MatterCourtOrder(
                            id=str(uuid4()),
                            matter_id=matter.id,
                            order_date=date(2026, 12, 2),
                            title="Bad order kind",
                            summary="Summary",
                            source="manual",
                            order_kind="invalid_order_kind",
                            stay_status="none",
                        )
                    )
                    session.flush()

            with pytest.raises(IntegrityError):
                with session.begin_nested():
                    session.add(
                        models.Team(
                            id=str(uuid4()),
                            company_id=company.id,
                            name="Bad Team",
                            slug=f"bad-team-{uuid4().hex[:6]}",
                            kind="invalid_kind",
                        )
                    )
                    session.flush()

            with pytest.raises(IntegrityError):
                with session.begin_nested():
                    session.add(
                        models.Contract(
                            id=str(uuid4()),
                            company_id=company.id,
                            title="Bad Contract",
                            contract_code=f"C-{uuid4().hex[:6]}",
                            contract_type="nda",
                            status="nonexistent_status",
                        )
                    )
                    session.flush()

            with pytest.raises(IntegrityError):
                with session.begin_nested():
                    session.add(
                        models.MatterInvoice(
                            id=str(uuid4()),
                            company_id=company.id,
                            matter_id=matter.id,
                            invoice_number=f"INV-{uuid4().hex[:6]}",
                            status="bogus_invoice_status",
                            currency="INR",
                            issued_on=date(2026, 12, 1),
                            subtotal_amount_minor=1000,
                            tax_amount_minor=0,
                            total_amount_minor=1000,
                        )
                    )
                    session.flush()

            # Raw SQL INSERT omitting defaulted NOT NULL Boolean columns receives server_default.
            team_id = str(uuid4())
            session.execute(
                text(
                    "INSERT INTO teams (id, company_id, name, slug, kind, created_at, updated_at) "
                    "VALUES (:id, :cid, 'Default Team', :slug, 'team', :ts, :ts)"
                ),
                {"id": team_id, "cid": company.id, "slug": f"def-{uuid4().hex[:6]}", "ts": now},
            )
            is_active = session.execute(
                text("SELECT is_active FROM teams WHERE id = :id"), {"id": team_id}
            ).scalar_one()
            assert bool(is_active) is True

            contract_id = str(uuid4())
            session.execute(
                text(
                    "INSERT INTO contracts (id, company_id, title, contract_code, contract_type, "
                    "status, currency, created_at, updated_at) "
                    "VALUES (:id, :cid, 'Default Contract', :code, 'nda', 'draft', 'INR', :ts, :ts)"
                ),
                {
                    "id": contract_id,
                    "cid": company.id,
                    "code": f"CD-{uuid4().hex[:6]}",
                    "ts": now,
                },
            )
            auto_renewal = session.execute(
                text("SELECT auto_renewal FROM contracts WHERE id = :id"), {"id": contract_id}
            ).scalar_one()
            assert bool(auto_renewal) is False
            assert membership.id is not None
    finally:
        engine.dispose()


def test_wave4d_migration_preaudit_and_sqlite_upgrade_preserve_triggers_and_drift(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    with fresh_engine("sqlite", tmp_path) as engine:
        cfg = migration_config(engine, monkeypatch)
        command.upgrade(cfg, PREVIOUS_REVISION)

        with engine.connect() as conn:
            triggers_before = {
                row[0]
                for row in conn.exec_driver_sql(
                    "SELECT name FROM sqlite_master WHERE type = 'trigger'"
                ).all()
            }

        # Seed a dirty enum row and verify pre-audit refuses before advancing revision.
        now = datetime(2026, 12, 12, 10, 0, 0, tzinfo=UTC)
        company_id = str(uuid4())
        team_id = str(uuid4())
        with engine.begin() as conn:
            conn.execute(
                text(
                    "INSERT INTO companies (id, name, slug, company_type, tenant_key, timezone, "
                    "is_active, team_scoping_enabled, created_at) "
                    "VALUES (:id, 'Audit Firm', :slug, 'law_firm', :tkey, 'Asia/Calcutta', "
                    "1, 0, :ts)"
                ),
                {
                    "id": company_id,
                    "slug": f"audit-{uuid4().hex[:6]}",
                    "tkey": f"audit-t-{uuid4().hex[:6]}",
                    "ts": now,
                },
            )
            conn.execute(
                text(
                    "INSERT INTO teams (id, company_id, name, slug, kind, is_active, "
                    "created_at, updated_at) "
                    "VALUES (:id, :cid, 'Dirty Team', :slug, 'bogus_team_kind', 1, :ts, :ts)"
                ),
                {
                    "id": team_id,
                    "cid": company_id,
                    "slug": f"dirty-{uuid4().hex[:6]}",
                    "ts": now,
                },
            )

        with pytest.raises(RuntimeError, match=r"teams\.kind"):
            command.upgrade(cfg, WAVE4D_REVISION)

        with engine.connect() as conn:
            rev = conn.exec_driver_sql("SELECT version_num FROM alembic_version").scalar_one()
            assert rev == PREVIOUS_REVISION

        # Clean up the dirty row and upgrade to head cleanly.
        with engine.begin() as conn:
            conn.execute(text("UPDATE teams SET kind = 'team' WHERE id = :id"), {"id": team_id})

        command.upgrade(cfg, WAVE4D_REVISION)

        wave2_migration = _load_wave2_migration()
        shadowed = {(t, (c,)) for t, c, _rt in wave2_migration.SHADOWED_SINGLE_COL_FKS}
        with engine.connect() as conn:
            rev = conn.exec_driver_sql("SELECT version_num FROM alembic_version").scalar_one()
            assert rev == WAVE4D_REVISION
            triggers_after = {
                row[0]
                for row in conn.exec_driver_sql(
                    "SELECT name FROM sqlite_master WHERE type = 'trigger'"
                ).all()
            }
            assert triggers_after == triggers_before

        # Upgrade to head before comparing against current Base.metadata.
        command.upgrade(cfg, "head")
        with engine.connect() as conn:
            mc = MigrationContext.configure(conn)
            diffs = compare_metadata(mc, Base.metadata)
            unexpected = _filter_compare_metadata_diffs(
                diffs,
                dialect_name="sqlite",
                shadowed_fks=shadowed,
            )
            assert unexpected == [], unexpected


def _assert_jsonb_runtime_queries(session: Session) -> None:
    company, user, membership, context = _seed_tenant_actor(session)
    now = datetime(2026, 12, 12, 12, 0, 0, tzinfo=UTC)

    # 1. Seed TrademarkApplication + IpTrademarkParticularVersion and exercise
    #    ip_imports._duplicate_candidates (jsonb_array_elements + jsonb_array_length on PG).
    docket = models.IpDocketRecord(
        id=str(uuid4()),
        company_id=company.id,
        record_type="trademark",
        title="Wave4D Aurora Mark",
        primary_identifier=f"TM-W4D-{uuid4().hex[:8]}",
        status="active",
        is_active=True,
        restricted=False,
        current_version=1,
        created_by_membership_id=membership.id,
    )
    session.add(docket)
    session.flush()

    asset = models.IpAsset(
        id=str(uuid4()),
        company_id=company.id,
        docket_id=docket.id,
        asset_kind="trademark",
        jurisdiction="IN",
        title="Wave4D Aurora Mark",
    )
    session.add(asset)
    session.flush()

    tm_app = models.TrademarkApplication(
        id=str(uuid4()),
        company_id=company.id,
        asset_id=asset.id,
        docket_id=docket.id,
        jurisdiction="IN",
        office="TMR-MUMBAI",
    )
    version = models.IpTrademarkParticularVersion(
        id=str(uuid4()),
        company_id=company.id,
        docket_id=docket.id,
        version=1,
        form_key="tm_a",
        form_version="1",
        mark_kind="word",
        representation_json={"text": "Wave4D Aurora"},
        classes_json=[{"class_number": 9}, {"class_number": 42}],
        parties_json=[{"role": "applicant", "name": "Aurora Labs Pvt Ltd"}],
        filing_manifest_json=[],
        readiness_status="ready",
        readiness_errors_json=[],
        created_by_membership_id=membership.id,
    )
    session.add_all([tm_app, version])
    session.flush()

    matches = _duplicate_candidates(
        session,
        context=context,
        normalized={
            "jurisdiction": "IN",
            "office": "TMR-MUMBAI",
            "mark_text": "Wave4D Aurora",
            "applicant_name": "Aurora Labs Pvt Ltd",
            "class_numbers": [9, 42],
        },
        work_budget=_DuplicateWorkBudget(remaining=10),
    )
    assert len(matches) == 1
    assert matches[0]["docket_id"] == docket.id

    # 2. Seed IpJournalIngestionRun and exercise ip_watch._visible_runs_condition
    #    (jsonb_array_elements_text + jsonb_typeof on PG).
    run = models.IpJournalIngestionRun(
        id=str(uuid4()),
        company_id=company.id,
        provider_key="ip_india_journal",
        idempotency_key=f"w4d-run-{uuid4().hex[:8]}",
        request_sha256="a" * 64,
        status="succeeded",
        publication_ids_json=[],
        hit_ids_json=[],
        requested_by_membership_id=membership.id,
        started_at=now,
        completed_at=now,
    )
    session.add(run)
    session.flush()

    visible_dockets = watch_visible_dockets(session, context=context)
    condition = _visible_runs_condition(session, context=context, visible_dockets=visible_dockets)
    visible_run_ids = list(
        session.scalars(
            select(models.IpJournalIngestionRun.id).where(
                models.IpJournalIngestionRun.company_id == company.id,
                condition,
            )
        )
    )
    assert visible_run_ids == [run.id]

    # 3. Exercise access_review_campaigns.snapshot_json + decision insert trigger.
    reviewer_user = models.User(
        id=str(uuid4()),
        email=f"wave4d-rev-{uuid4().hex[:8]}@example.com",
        full_name="Wave4D Reviewer",
        password_hash="not-a-real-hash",
    )
    reviewer_membership = models.CompanyMembership(
        id=str(uuid4()),
        company_id=company.id,
        user_id=reviewer_user.id,
        role="partner",
    )
    session.add_all([reviewer_user, reviewer_membership])
    session.flush()

    grant_id = str(uuid4())
    campaign = models.AccessReviewCampaign(
        id=str(uuid4()),
        company_id=company.id,
        ip_docket_id=docket.id,
        title="Wave4D Quarterly Review",
        reason="Type hygiene trigger parity check",
        trigger="scheduled",
        creator_user_id=user.id,
        snapshot_json={"scope": {"grants": [{"id": grant_id}]}},
        snapshot_hash="b" * 64,
        status="open",
        version=1,
    )
    session.add(campaign)
    session.flush()

    decision = models.AccessReviewDecision(
        id=str(uuid4()),
        company_id=company.id,
        campaign_id=campaign.id,
        grant_id=grant_id,
        decision="keep",
        reason="Verified active docket access",
        reviewer_user_id=reviewer_user.id,
        reviewer_membership_id=reviewer_membership.id,
    )
    session.add(decision)
    session.flush()

    # 4. Exercise billing_enrollments.status_timestamps_json + legacy public lead trigger.
    enrollment = models.BillingEnrollment(
        id=str(uuid4()),
        contact_name="Wave4D Lead",
        contact_email=f"lead-{uuid4().hex[:8]}@example.com",
        segment="law_firm",
        status="demo_requested",
        utm_json={"source": "wave4d_test"},
        status_timestamps_json={
            "demo_admission": {"contract_version": "seo_demo_20261009"},
            "demo_requested_at": "2026-12-12T10:00:00+00:00",
        },
    )
    session.add(enrollment)
    session.flush()
    session.refresh(enrollment)
    assert enrollment.is_public_lead is True


def test_jsonb_runtime_queries_and_triggers_on_sqlite(client) -> None:
    with get_session_factory()() as session:
        _assert_jsonb_runtime_queries(session)
        session.rollback()


def test_ip_watch_and_ip_imports_compile_jsonb_functions_for_postgresql() -> None:
    """Verify PostgreSQL SQL uses jsonb_* (never json_*) on migrated JSONB columns."""
    pg_dialect = postgresql.dialect()
    pg_len = sa.func.jsonb_array_length(models.IpTrademarkParticularVersion.classes_json)
    assert "jsonb_array_length" in str(pg_len.compile(dialect=pg_dialect))
    pg_typeof = sa.func.jsonb_typeof(models.IpJournalIngestionRun.publication_ids_json)
    assert "jsonb_typeof" in str(pg_typeof.compile(dialect=pg_dialect))

    # Source guard: ensure services/ip_imports.py and services/ip_watch.py use jsonb_* on PG.
    src_root = Path(__file__).resolve().parents[1] / "src" / "caseops_api" / "services"
    ip_imports_src = (src_root / "ip_imports.py").read_text(encoding="utf-8")
    ip_watch_src = (src_root / "ip_watch.py").read_text(encoding="utf-8")
    assert "func.jsonb_array_elements" in ip_imports_src
    assert "func.jsonb_array_length" in ip_imports_src
    assert "func.json_array_elements" not in ip_imports_src
    assert "func.jsonb_array_elements_text" in ip_watch_src
    assert "func.jsonb_typeof" in ip_watch_src
    assert "func.json_array_elements_text" not in ip_watch_src
    assert "func.json_typeof" not in ip_watch_src


@pytest.mark.postgres
def test_postgres_wave4d_jsonb_checks_defaults_and_compare_metadata(
    isolated_postgres_client,
) -> None:
    migration = _load_wave4d_migration()
    wave2_migration = _load_wave2_migration()
    shadowed = {(t, (c,)) for t, c, _rt in wave2_migration.SHADOWED_SINGLE_COL_FKS}
    engine = get_engine()

    with engine.connect() as conn:
        # 1. All 12 Tier-1 columns are native PostgreSQL jsonb.
        for table_name, col_name, _nullable in migration.WAVE4D_JSONB_COLUMNS:
            udt_name = conn.scalar(
                text(
                    "SELECT udt_name FROM information_schema.columns "
                    "WHERE table_schema = current_schema() "
                    "AND table_name = :t AND column_name = :c"
                ),
                {"t": table_name, "c": col_name},
            )
            assert udt_name == "jsonb", f"{table_name}.{col_name} has udt_name={udt_name!r}"

        # Preserved JSONB column defaults survive JSON -> JSONB cast.
        for table_name, col_name, expected_fragment in (
            ("statute_sections", "source_policy_json", "'{}'::jsonb"),
            ("ip_journal_ingestion_runs", "publication_ids_json", "'[]'::jsonb"),
            ("ip_journal_ingestion_runs", "hit_ids_json", "'[]'::jsonb"),
        ):
            col_default = conn.scalar(
                text(
                    "SELECT column_default FROM information_schema.columns "
                    "WHERE table_schema = current_schema() "
                    "AND table_name = :t AND column_name = :c"
                ),
                {"t": table_name, "c": col_name},
            )
            assert col_default is not None and expected_fragment in str(col_default), (
                table_name,
                col_name,
                col_default,
            )

        # 2. All 24 CheckConstraints exist and are validated (convalidated = true).
        for table_name, _col_name, con_name, _vals, _nullable in migration.WAVE4D_CHECK_CONSTRAINTS:
            convalidated = conn.scalar(
                text(
                    "SELECT con.convalidated FROM pg_constraint con "
                    "JOIN pg_class rel ON rel.oid = con.conrelid "
                    "JOIN pg_namespace nsp ON nsp.oid = rel.relnamespace "
                    "WHERE nsp.nspname = current_schema() "
                    "AND rel.relname = :t AND con.conname = :con"
                ),
                {"t": table_name, "con": con_name},
            )
            assert convalidated is True, f"{table_name}.{con_name} validated={convalidated!r}"

        # 3. All 122 NOT NULL Boolean columns carry exact true/false server_default.
        for table_name, col_name, default_bool in migration.WAVE4D_BOOLEAN_DEFAULTS:
            col_default = conn.scalar(
                text(
                    "SELECT column_default FROM information_schema.columns "
                    "WHERE table_schema = current_schema() "
                    "AND table_name = :t AND column_name = :c"
                ),
                {"t": table_name, "c": col_name},
            )
            expected = "true" if default_bool else "false"
            assert str(col_default).strip().lower() == expected, (
                table_name,
                col_name,
                col_default,
            )

        # 4. Strict compare_metadata drift gate on PostgreSQL 17 returns zero unexpected diffs.
        mc = MigrationContext.configure(conn)
        diffs = compare_metadata(mc, Base.metadata)
        unexpected = _filter_compare_metadata_diffs(
            diffs,
            dialect_name="postgresql",
            shadowed_fks=shadowed,
        )
        assert unexpected == [], unexpected
        assert inspect(conn).has_table("teams")


@pytest.mark.postgres
def test_postgres_wave4d_check_violation_and_boolean_server_defaults(
    isolated_postgres_client,
) -> None:
    now = datetime(2026, 12, 12, 12, 0, 0, tzinfo=UTC)
    with get_session_factory()() as session:
        company, _user, _membership, _ctx = _seed_tenant_actor(session)
        matter = models.Matter(
            id=str(uuid4()),
            company_id=company.id,
            matter_code=f"PG4D-{uuid4().hex[:6]}",
            title="PG Wave 4D Matter",
            practice_area="Commercial Litigation",
            forum_level="high_court",
        )
        session.add(matter)
        session.flush()

        # Invalid enum insert must raise PostgreSQL CheckViolation (SQLSTATE 23514).
        with pytest.raises(IntegrityError) as exc_info:
            with session.begin_nested():
                session.add(
                    models.Team(
                        id=str(uuid4()),
                        company_id=company.id,
                        name="PG Invalid Team",
                        slug=f"pg-bad-{uuid4().hex[:6]}",
                        kind="invalid_team_kind",
                    )
                )
                session.flush()
        orig = exc_info.value.orig
        assert (
            getattr(orig, "sqlstate", None) == "23514" or getattr(orig, "pgcode", None) == "23514"
        )

        # Nullable court-order enums accept NULL and reject invalid values.
        session.add(
            models.MatterCourtOrder(
                id=str(uuid4()),
                matter_id=matter.id,
                order_date=date(2026, 12, 1),
                title="PG Null Enum Order",
                summary="Summary",
                source="manual",
                order_kind=None,
                stay_status=None,
            )
        )
        session.flush()

        with pytest.raises(IntegrityError) as order_exc:
            with session.begin_nested():
                session.add(
                    models.MatterCourtOrder(
                        id=str(uuid4()),
                        matter_id=matter.id,
                        order_date=date(2026, 12, 2),
                        title="PG Invalid Order",
                        summary="Summary",
                        source="manual",
                        order_kind="invalid_kind",
                        stay_status="none",
                    )
                )
                session.flush()
        order_orig = order_exc.value.orig
        assert (
            getattr(order_orig, "sqlstate", None) == "23514"
            or getattr(order_orig, "pgcode", None) == "23514"
        )

        # Raw SQL INSERT omitting defaulted NOT NULL Boolean columns receives PG server_default.
        team_id = str(uuid4())
        session.execute(
            text(
                "INSERT INTO teams (id, company_id, name, slug, kind, created_at, updated_at) "
                "VALUES (:id, :cid, 'PG Default Team', :slug, 'team', :ts, :ts)"
            ),
            {"id": team_id, "cid": company.id, "slug": f"pg-def-{uuid4().hex[:6]}", "ts": now},
        )
        assert (
            session.execute(
                text("SELECT is_active FROM teams WHERE id = :id"), {"id": team_id}
            ).scalar_one()
            is True
        )

        contract_id = str(uuid4())
        session.execute(
            text(
                "INSERT INTO contracts (id, company_id, title, contract_code, contract_type, "
                "status, currency, created_at, updated_at) "
                "VALUES (:id, :cid, 'PG Default Contract', :code, 'nda', 'draft', 'INR', :ts, :ts)"
            ),
            {"id": contract_id, "cid": company.id, "code": f"PGC-{uuid4().hex[:6]}", "ts": now},
        )
        assert (
            session.execute(
                text("SELECT auto_renewal FROM contracts WHERE id = :id"), {"id": contract_id}
            ).scalar_one()
            is False
        )
        session.rollback()


@pytest.mark.postgres
def test_postgres_wave4d_jsonb_runtime_queries_and_triggers(isolated_postgres_client) -> None:
    with get_session_factory()() as session:
        _assert_jsonb_runtime_queries(session)
        session.rollback()
