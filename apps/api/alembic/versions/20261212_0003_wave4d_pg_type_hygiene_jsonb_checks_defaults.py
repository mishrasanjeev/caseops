"""Wave 4D: PostgreSQL type hygiene (Tier-1 JSONB, CheckConstraints, Boolean server_defaults).

Revision ID: 20261212_0003
Revises: 20261212_0002
DATA-GOVERNANCE-MAP: updated
Map: docs/ip-implementation/DATA_GOVERNANCE_MAP.yaml.

This migration enforces three PostgreSQL type-hygiene upgrades across the ORM
and live database schema without changing any table or column names:

1. Converts all 12 Tier-1 SQL-queried ``sa.JSON()`` columns across 8 small/medium
   operational tables to native PostgreSQL ``JSONB`` (preserving existing column
   defaults by dropping/restoring ``pg_attrdef`` defaults across the type cast).
2. Backfills 24 verified closed-enum ``CheckConstraint``s across 19 tables using
   a zero-data-mutation pre-audit followed by PostgreSQL's two-step online
   ``ADD CONSTRAINT ... CHECK (...) NOT VALID`` (metadata-only) and
   ``VALIDATE CONSTRAINT ...`` (``SHARE UPDATE EXCLUSIVE``, allowing concurrent
   reads and writes during validation).
3. Backfills ``server_default`` (``true`` / ``false``) on all 122 ``NOT NULL``
   ``Boolean`` columns that previously had only Python-side static scalar
   defaults via instant metadata-only ``ALTER COLUMN ... SET DEFAULT`` on
   PostgreSQL 11+.

On SQLite, only the read-only pre-audit runs; ``batch_alter_table`` is never
invoked so existing SQLite triggers remain untouched, while fresh SQLite
``Base.metadata.create_all()`` databases enforce all declared constraints and
defaults directly from the ORM metadata.

No column, table, stored data class, retention period, provider transmission,
or disposition changes.

MIGRATION-LOCK-RISK: acknowledged: On PostgreSQL, ``SET LOCAL lock_timeout =
'5s'`` and ``SET LOCAL statement_timeout = '60s'`` bound the transactional DDL
phase. The 12 ``JSON -> JSONB`` ``op.alter_column`` conversions target small/medium
tenant operational tables, all 122 ``SET DEFAULT`` statements and all 24
``ADD CONSTRAINT ... NOT VALID`` statements are instant metadata-only DDL on
PostgreSQL 11+, and ``VALIDATE CONSTRAINT`` runs in ``autocommit_block()``
under ``SHARE UPDATE EXCLUSIVE`` so concurrent reads and writes are not blocked.
MIGRATION-ROLLBACK: restore-forward: Downgrade refuses before any DDL so
PostgreSQL ``JSONB`` storage, validated enum ``CheckConstraint``s, and boolean
``server_default`` guarantees cannot be weakened in place.
"""

from __future__ import annotations

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision = "20261212_0003"
down_revision = "20261212_0002"
branch_labels = None
depends_on = None

# (table_name, column_name, nullable)
WAVE4D_JSONB_COLUMNS: tuple[tuple[str, str, bool], ...] = (
    ("access_review_campaigns", "snapshot_json", False),
    ("billing_enrollments", "status_timestamps_json", True),
    ("billing_enrollments", "utm_json", True),
    ("in_app_notifications", "metadata_json", True),
    ("ip_journal_ingestion_runs", "hit_ids_json", False),
    ("ip_journal_ingestion_runs", "publication_ids_json", False),
    ("ip_trademark_particular_versions", "classes_json", False),
    ("ip_trademark_particular_versions", "parties_json", False),
    ("ip_trademark_particular_versions", "representation_json", False),
    ("notification_delivery_intents", "metadata_json", True),
    ("statute_sections", "source_policy_json", False),
    ("tracked_cases", "metadata_json", True),
)

# (table_name, column_name, constraint_name, allowed_values, nullable)
WAVE4D_CHECK_CONSTRAINTS: tuple[tuple[str, str, str, tuple[str, ...], bool], ...] = (
    (
        "audit_export_jobs",
        "status",
        "ck_audit_export_jobs_status",
        ("pending", "running", "completed", "failed"),
        False,
    ),
    (
        "billing_checkout_sessions",
        "status",
        "ck_billing_checkout_sessions_status",
        (
            "created",
            "provider_disabled",
            "payment_pending",
            "paid",
            "failed",
            "cancelled",
            "expired",
        ),
        False,
    ),
    (
        "billing_payment_orders",
        "status",
        "ck_billing_payment_orders_status",
        ("created", "authorized", "pending", "paid", "failed", "cancelled", "refunded", "unknown"),
        False,
    ),
    (
        "billing_subscriptions",
        "status",
        "ck_billing_subscriptions_status",
        (
            "trialing",
            "checkout_started",
            "payment_pending",
            "active",
            "past_due",
            "grace",
            "suspended",
            "cancelled",
            "expired",
            "manual_active",
        ),
        False,
    ),
    (
        "communications",
        "direction",
        "ck_communications_direction",
        ("outbound", "inbound"),
        False,
    ),
    (
        "communications",
        "status",
        "ck_communications_status",
        ("logged", "queued", "sent", "delivered", "opened", "bounced", "failed"),
        False,
    ),
    (
        "contract_clauses",
        "risk_level",
        "ck_contract_clauses_risk_level",
        ("low", "medium", "high"),
        False,
    ),
    (
        "contract_legal_references",
        "source",
        "ck_contract_legal_references_source",
        ("manual", "ai_suggested", "imported"),
        False,
    ),
    (
        "contract_legal_references",
        "status",
        "ck_contract_legal_references_status",
        ("suggested", "accepted", "rejected"),
        False,
    ),
    (
        "contract_obligations",
        "priority",
        "ck_contract_obligations_priority",
        ("low", "medium", "high"),
        False,
    ),
    (
        "contract_obligations",
        "status",
        "ck_contract_obligations_status",
        ("pending", "in_progress", "completed", "waived"),
        False,
    ),
    (
        "contract_term_suggestions",
        "status",
        "ck_contract_term_suggestions_status",
        ("suggested", "accepted", "rejected"),
        False,
    ),
    (
        "contracts",
        "status",
        "ck_contracts_status",
        ("draft", "under_review", "negotiation", "executed", "expired", "terminated"),
        False,
    ),
    (
        "document_processing_jobs",
        "status",
        "ck_document_processing_jobs_status",
        ("queued", "processing", "completed", "failed"),
        False,
    ),
    (
        "employee_profiles",
        "employment_status",
        "ck_employee_profiles_employment_status",
        ("invited", "active", "inactive", "offboarding"),
        False,
    ),
    (
        "in_app_notifications",
        "status",
        "ck_in_app_notifications_status",
        ("unread", "read", "dismissed"),
        False,
    ),
    (
        "matter_billing_profiles",
        "billing_mode",
        "ck_matter_billing_profiles_billing_mode",
        ("hourly", "fixed_fee", "milestone", "mixed"),
        False,
    ),
    (
        "matter_court_orders",
        "order_kind",
        "ck_matter_court_orders_order_kind",
        ("daily_order", "interim_order", "stay_order", "final_judgment", "other"),
        True,
    ),
    (
        "matter_court_orders",
        "stay_status",
        "ck_matter_court_orders_stay_status",
        ("none", "granted", "continued", "modified", "vacated", "unknown"),
        True,
    ),
    (
        "matter_intake_requests",
        "priority",
        "ck_matter_intake_requests_priority",
        ("low", "medium", "high", "urgent"),
        False,
    ),
    (
        "matter_intake_requests",
        "status",
        "ck_matter_intake_requests_status",
        ("new", "triaging", "in_progress", "completed", "rejected"),
        False,
    ),
    (
        "matter_invoice_payment_attempts",
        "status",
        "ck_matter_invoice_payment_attempts_status",
        (
            "pending",
            "created",
            "partially_paid",
            "paid",
            "refunded",
            "failed",
            "cancelled",
            "expired",
            "unknown",
        ),
        False,
    ),
    (
        "matter_invoices",
        "status",
        "ck_matter_invoices_status",
        ("draft", "needs_review", "issued", "partially_paid", "paid", "void"),
        False,
    ),
    (
        "teams",
        "kind",
        "ck_teams_kind",
        ("team", "department", "practice_area"),
        False,
    ),
)

# (table_name, column_name, default_bool)
WAVE4D_BOOLEAN_DEFAULTS: tuple[tuple[str, str, bool], ...] = (
    ("affidavit_questions", "review_required", True),
    ("agent_grants", "human_approval_required", True),
    ("ai_governance_approvals", "legal_disclaimer_required", True),
    ("authority_annotations", "is_archived", False),
    ("bench_aliases", "is_active", True),
    ("billing_margin_simulations", "uses_unapproved_estimated_costs", True),
    ("billing_margin_simulations", "readiness_blocked", True),
    ("billing_overage_policies", "overage_allowed", False),
    ("billing_payment_orders", "return_signature_verified", False),
    ("billing_plan_versions", "publicly_visible", True),
    ("billing_plan_versions", "trial_eligible", False),
    ("billing_subscriptions", "cancel_at_period_end", False),
    ("billing_subscriptions", "externally_billable", True),
    ("billing_usage_attribution", "tenant_visible", True),
    ("case_tracking_support_matrix", "enabled", False),
    ("case_tracking_support_matrix", "tenant_visible", True),
    ("clients", "is_active", True),
    ("companies", "is_active", True),
    ("companies", "team_scoping_enabled", False),
    ("company_ip_rule_policies", "auto_confirm_eligible", False),
    ("company_memberships", "is_active", True),
    ("company_provider_spend_policies", "is_active", True),
    ("connector_secret_rotation_evidence", "old_credential_revoked", False),
    ("connector_secret_rotation_evidence", "validation_performed", False),
    ("contracts", "auto_renewal", False),
    ("courts", "is_active", True),
    ("custom_roles", "is_system", False),
    ("custom_roles", "is_active", True),
    ("drafting_data_extraction_fields", "source_verified", False),
    ("drafts", "review_required", True),
    ("drive_sync_controls", "auto_import_enabled", False),
    ("email_templates", "is_active", True),
    ("employee_profiles", "force_password_change", True),
    ("forum_catalog_aliases", "is_active", True),
    ("forum_catalog_entries", "is_active", True),
    ("hearing_packs", "review_required", True),
    ("ip_cost_items", "billable", True),
    ("ip_cost_items", "rate_confidential", False),
    ("ip_deadlines", "is_critical", False),
    ("ip_docket_records", "archived_by_matter_disposal", False),
    ("ip_docket_records", "restricted", False),
    ("ip_document_taxonomy_entries", "is_seeded", False),
    ("ip_document_taxonomy_entries", "is_active", True),
    ("ip_documents", "is_privileged", False),
    ("ip_identifiers", "is_primary", False),
    ("ip_journal_feed_settings", "enabled", False),
    ("ip_journal_ingestion_runs", "external_call", False),
    ("ip_journal_ingestion_runs", "stale_source_alert", False),
    ("ip_patent_priority_details", "withdrawn", False),
    ("ip_portfolio_saved_views", "is_default", False),
    ("ip_registry_sync_attempts", "external_call", False),
    ("ip_watch_hits", "ai_advisory", False),
    ("ip_watch_hits", "stale_source_alert", False),
    ("ip_workspace_configurations", "workspace_enabled", False),
    ("judge_aliases", "is_active", True),
    ("judges", "is_active", True),
    ("judgment_alert_rules", "is_archived", False),
    ("judgment_alerts", "is_read", False),
    ("legal_update_alerts", "is_read", False),
    ("legal_update_watchlists", "is_archived", False),
    ("matter_attachment_annotations", "is_archived", False),
    ("matter_attachments", "notice_reply_required", False),
    ("matter_attachments", "notice_reply_sent", False),
    ("matter_billing_profiles", "is_default", False),
    ("matter_billing_profiles", "gst_applicable", False),
    ("matter_billing_rates", "is_active", True),
    ("matter_client_assignments", "is_primary", True),
    ("matter_next_hearing_history", "manual_lock", False),
    ("matter_time_entries", "billable", True),
    ("matters", "is_active", True),
    ("matters", "restricted_access", False),
    ("mock_hearing_responses", "answered_question", False),
    ("mock_hearing_responses", "consistency_with_affidavit", True),
    ("mock_hearing_responses", "unsupported_assertion_added", False),
    ("mock_hearing_responses", "missing_document_reference", False),
    ("mock_hearing_responses", "contradiction_with_source", False),
    ("mock_hearing_responses", "review_required", True),
    ("notification_rules", "enabled", True),
    ("pine_labs_production_activation_decisions", "blocked", True),
    ("pine_labs_uat_scenario_evidence", "required", True),
    ("platform_admin_memberships", "mfa_required", False),
    ("platform_report_admins", "initializes_password", False),
    ("portal_users", "is_active", True),
    ("recommendations", "review_required", True),
    ("report_artifacts", "truncated", False),
    ("statute_sections", "is_active", True),
    ("statutes", "is_active", True),
    ("team_memberships", "is_lead", False),
    ("teams", "is_active", True),
    ("tenant_ai_policies", "external_share_requires_approval", True),
    ("tenant_ai_policies", "training_opt_in", False),
    ("tenant_ai_policies", "predictive_bench_strategy_enabled", False),
    ("tenant_contract_playbook_rules", "is_archived", False),
    ("tenant_contract_playbooks", "is_archived", False),
    ("tenant_data_operation_items", "safe_to_execute", False),
    ("tenant_google_workspace_configurations", "oauth_consent_model_approved", False),
    ("tenant_google_workspace_configurations", "scopes_approved", False),
    ("tenant_google_workspace_configurations", "webhook_runbook_approved", False),
    ("tenant_google_workspace_configurations", "redaction_rules_approved", False),
    ("tenant_google_workspace_configurations", "calendar_enabled", True),
    ("tenant_google_workspace_configurations", "gmail_enabled", True),
    ("tenant_google_workspace_configurations", "drive_enabled", True),
    ("tenant_google_workspace_configurations", "enabled", True),
    ("tenant_microsoft365_configurations", "admin_consent_approved", False),
    ("tenant_microsoft365_configurations", "scopes_approved", False),
    ("tenant_microsoft365_configurations", "mail_enabled", True),
    ("tenant_microsoft365_configurations", "calendar_enabled", True),
    ("tenant_microsoft365_configurations", "drive_enabled", True),
    ("tenant_microsoft365_configurations", "enabled", True),
    ("tenant_outlook_configurations", "oauth_consent_model_approved", False),
    ("tenant_outlook_configurations", "scopes_approved", False),
    ("tenant_outlook_configurations", "durable_runbook_approved", False),
    ("tenant_outlook_configurations", "rollback_approved", False),
    ("tenant_outlook_configurations", "redaction_rules_approved", False),
    ("tenant_outlook_configurations", "enabled", True),
    ("tenant_security_policies", "tenant_admin_mfa_required", False),
    ("tenant_security_policies", "all_users_mfa_required", False),
    ("tracked_case_bookmarks", "notification_enabled", True),
    ("tracked_case_bookmarks", "is_archived", False),
    ("tracked_case_updates", "source_text_truncated", False),
    ("trademark_applications", "source_pending_identifier_allocation", False),
    ("users", "is_active", True),
)

_PG_COL_UDT = sa.text(
    "SELECT udt_name FROM information_schema.columns "
    "WHERE table_schema = current_schema() "
    "AND table_name = :table_name AND column_name = :column_name"
)

_PG_COL_DEFAULT = sa.text(
    "SELECT pg_get_expr(ad.adbin, ad.adrelid) "
    "FROM pg_attribute a "
    "JOIN pg_class c ON c.oid = a.attrelid "
    "JOIN pg_namespace n ON n.oid = c.relnamespace "
    "LEFT JOIN pg_attrdef ad ON ad.adrelid = a.attrelid AND ad.adnum = a.attnum "
    "WHERE n.nspname = current_schema() "
    "AND c.relname = :table_name AND a.attname = :column_name "
    "AND a.attnum > 0 AND NOT a.attisdropped"
)

_PG_CONSTRAINT_STATE = sa.text(
    "SELECT con.convalidated "
    "FROM pg_constraint con "
    "JOIN pg_class rel ON rel.oid = con.conrelid "
    "JOIN pg_namespace nsp ON nsp.oid = rel.relnamespace "
    "WHERE nsp.nspname = current_schema() "
    "AND rel.relname = :table_name "
    "AND con.conname = :constraint_name"
)


def _format_check_sql(column_name: str, allowed_values: tuple[str, ...], nullable: bool) -> str:
    quoted_values = ", ".join(f"'{value}'" for value in allowed_values)
    in_clause = f"{column_name} IN ({quoted_values})"
    if nullable:
        return f"{column_name} IS NULL OR {in_clause}"
    return in_clause


def _assert_check_constraints_clean(bind: sa.Connection, *, schema: str | None = None) -> None:
    """Zero-data-mutation pre-audit: refuse before any DDL if unexpected enum values exist."""
    preparer = bind.dialect.identifier_preparer
    quoted_schema = preparer.quote(schema) if schema else None
    violations: list[str] = []

    for table_name, column_name, constraint_name, allowed_values, nullable in (
        WAVE4D_CHECK_CONSTRAINTS
    ):
        quoted_table = preparer.quote(table_name)
        qualified_table = f"{quoted_schema}.{quoted_table}" if quoted_schema else quoted_table
        quoted_col = preparer.quote(column_name)
        quoted_values = ", ".join(f"'{value}'" for value in allowed_values)
        if nullable:
            where_sql = f"{quoted_col} IS NOT NULL AND {quoted_col} NOT IN ({quoted_values})"
        else:
            where_sql = f"{quoted_col} IS NULL OR {quoted_col} NOT IN ({quoted_values})"
        bad_rows = list(
            bind.execute(
                sa.text(
                    f"SELECT DISTINCT {quoted_col} FROM {qualified_table} "
                    f"WHERE {where_sql} LIMIT 5"
                )
            ).scalars()
        )
        if bad_rows:
            violations.append(
                f"{table_name}.{column_name} ({constraint_name}): unexpected values {bad_rows!r}"
            )

    if violations:
        summary = "; ".join(violations)
        raise RuntimeError(
            "Wave 4D pre-audit refused before any DDL because existing rows contain "
            f"values outside closed enum CheckConstraints: {summary}"
        )


def _rewrite_json_default_to_jsonb(default_expr: str) -> str:
    stripped = default_expr.strip()
    if stripped.endswith("::json"):
        return f"{stripped[:-6]}::jsonb"
    if stripped.endswith("::jsonb"):
        return stripped
    return f"({stripped})::jsonb"


def upgrade() -> None:
    bind = op.get_bind()

    if bind.dialect.name == "postgresql":
        bind.exec_driver_sql("SET LOCAL lock_timeout = '5s'")
        bind.exec_driver_sql("SET LOCAL statement_timeout = '60s'")
        current_schema = str(bind.exec_driver_sql("SELECT current_schema()").scalar_one())
        _assert_check_constraints_clean(bind, schema=current_schema)

        preparer = bind.dialect.identifier_preparer
        quoted_schema = preparer.quote(current_schema)

        # 1. Tier-1 SQL-queried sa.JSON() -> native PostgreSQL JSONB (12 columns / 8 tables).
        for table_name, column_name, nullable in WAVE4D_JSONB_COLUMNS:
            udt_name = bind.scalar(
                _PG_COL_UDT, {"table_name": table_name, "column_name": column_name}
            )
            if udt_name == "jsonb":
                continue

            existing_default = bind.scalar(
                _PG_COL_DEFAULT, {"table_name": table_name, "column_name": column_name}
            )
            quoted_table = preparer.quote(table_name)
            quoted_col = preparer.quote(column_name)
            if existing_default is not None:
                bind.exec_driver_sql(
                    f"ALTER TABLE {quoted_schema}.{quoted_table} "
                    f"ALTER COLUMN {quoted_col} DROP DEFAULT"
                )

            op.alter_column(
                table_name,
                column_name,
                existing_type=sa.JSON(),
                type_=postgresql.JSONB(),
                existing_nullable=nullable,
                postgresql_using=f"{quoted_col}::jsonb",
            )

            if existing_default is not None:
                new_default = _rewrite_json_default_to_jsonb(str(existing_default))
                bind.exec_driver_sql(
                    f"ALTER TABLE {quoted_schema}.{quoted_table} "
                    f"ALTER COLUMN {quoted_col} SET DEFAULT {new_default}"
                )

        # 2. Instant metadata-only server_default backfill on all 122 NOT NULL Boolean columns.
        for table_name, column_name, default_bool in WAVE4D_BOOLEAN_DEFAULTS:
            quoted_table = preparer.quote(table_name)
            quoted_col = preparer.quote(column_name)
            sql_literal = "true" if default_bool else "false"
            bind.exec_driver_sql(
                f"ALTER TABLE {quoted_schema}.{quoted_table} "
                f"ALTER COLUMN {quoted_col} SET DEFAULT {sql_literal}"
            )

        # 3a. Metadata-only NOT VALID CheckConstraints (no full table scan under ACCESS EXCLUSIVE).
        pending_validations: list[tuple[str, str]] = []
        for table_name, column_name, constraint_name, allowed_values, nullable in (
            WAVE4D_CHECK_CONSTRAINTS
        ):
            convalidated = bind.scalar(
                _PG_CONSTRAINT_STATE,
                {"table_name": table_name, "constraint_name": constraint_name},
            )
            if convalidated is True:
                continue
            if convalidated is None:
                quoted_table = preparer.quote(table_name)
                quoted_con = preparer.quote(constraint_name)
                check_sql = _format_check_sql(column_name, allowed_values, nullable)
                bind.exec_driver_sql(
                    f"ALTER TABLE {quoted_schema}.{quoted_table} "
                    f"ADD CONSTRAINT {quoted_con} CHECK ({check_sql}) NOT VALID"
                )
            pending_validations.append((table_name, constraint_name))

        # 3b. Online VALIDATE CONSTRAINT under SHARE UPDATE EXCLUSIVE outside the main transaction.
        if pending_validations:
            with op.get_context().autocommit_block():
                for table_name, constraint_name in pending_validations:
                    quoted_table = preparer.quote(table_name)
                    quoted_con = preparer.quote(constraint_name)
                    bind.exec_driver_sql(
                        f"ALTER TABLE {quoted_schema}.{quoted_table} "
                        f"VALIDATE CONSTRAINT {quoted_con}"
                    )
                    validated = bind.scalar(
                        _PG_CONSTRAINT_STATE,
                        {"table_name": table_name, "constraint_name": constraint_name},
                    )
                    if validated is not True:
                        raise RuntimeError(
                            f"PostgreSQL CheckConstraint failed validation: "
                            f"{table_name}.{constraint_name}"
                        )
        return

    # SQLite path: run the read-only pre-audit without batch_alter_table so triggers stay intact.
    _assert_check_constraints_clean(bind)


def downgrade() -> None:
    raise RuntimeError(
        "Wave 4D PostgreSQL type hygiene migration is restore-forward only."
    )
