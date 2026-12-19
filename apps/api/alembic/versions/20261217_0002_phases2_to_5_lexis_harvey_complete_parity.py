"""Add Phases 2-5 LexisNexis & Harvey.ai parity additive SQL tables.

Revision ID: 20261217_0002
Revises: 20261217_0001
DATA-GOVERNANCE-MAP: updated (17 additive SQL tables registered for parallel
citation crosswalks, editorial headnotes, point-in-time statutes, regulatory
circulars, CaseOps Vault review matrices, Firm Clause Bank, Agentic Workflows,
audio transcripts, enterprise DMS/M365 connectors, Shared Client Spaces,
Enterprise IAM/SSO/SCIM/CMEK/DLP, dual-custodian owner-proof ethical walls,
and DPDP compliance jobs).
MIGRATION-ROLLBACK: restore-forward - Phases 2-5 parity schema is strictly
additive (zero ALTER TABLE on existing populated tables); roll forward or
restore from backup instead of dropping schema in place.
"""

from __future__ import annotations

from typing import Any

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision = "20261217_0002"
down_revision = "20261217_0001"
branch_labels = None
depends_on = None


def _jsonb() -> sa.types.TypeEngine[Any]:
    return sa.JSON().with_variant(postgresql.JSONB(), "postgresql")


def _set_postgres_timeouts() -> None:
    if op.get_bind().dialect.name == "postgresql":
        op.execute(sa.text("SET LOCAL lock_timeout = '5s'"))
        op.execute(sa.text("SET LOCAL statement_timeout = '10min'"))


def upgrade() -> None:
    _set_postgres_timeouts()
    bind = op.get_bind()
    inspector = sa.inspect(bind)

    if not inspector.has_table("authority_citation_aliases"):
        op.create_table(
            "authority_citation_aliases",
            sa.Column("id", sa.String(length=36), nullable=False),
            sa.Column("authority_document_id", sa.String(length=36), nullable=False),
            sa.Column("alias_kind", sa.String(length=32), nullable=False),
            sa.Column("reporter_code", sa.String(length=32), nullable=True),
            sa.Column("citation_display", sa.String(length=255), nullable=False),
            sa.Column("normalized_alias", sa.String(length=255), nullable=False),
            sa.Column("court_code", sa.String(length=64), nullable=True),
            sa.Column("decision_year", sa.Integer(), nullable=True),
            sa.Column(
                "is_primary",
                sa.Boolean(),
                server_default=sa.false(),
                nullable=False,
            ),
            sa.Column("confidence", sa.Integer(), nullable=False),
            sa.Column("source", sa.String(length=64), nullable=False),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
            sa.ForeignKeyConstraint(
                ["authority_document_id"],
                ["authority_documents.id"],
                ondelete="CASCADE",
            ),
            sa.PrimaryKeyConstraint("id"),
            sa.UniqueConstraint(
                "authority_document_id",
                "normalized_alias",
                name="uq_authority_citation_alias_doc_norm",
            ),
        )
        # MIGRATION-LOCK-RISK: acknowledged: new empty authority_citation_aliases table (0 rows)
        op.create_index(
            "ix_authority_citation_aliases_norm",
            "authority_citation_aliases",
            ["normalized_alias"],
            unique=False,
        )

    if not inspector.has_table("authority_editorial_metadata"):
        op.create_table(
            "authority_editorial_metadata",
            sa.Column("id", sa.String(length=36), nullable=False),
            sa.Column("authority_document_id", sa.String(length=36), nullable=False),
            sa.Column("coram_size", sa.Integer(), nullable=True),
            sa.Column("bench_type", sa.String(length=40), nullable=True),
            sa.Column("author_judge_name", sa.String(length=255), nullable=True),
            sa.Column("concurring_judges_json", _jsonb(), nullable=True),
            sa.Column("dissenting_judges_json", _jsonb(), nullable=True),
            sa.Column("disposition_code", sa.String(length=48), nullable=True),
            sa.Column("prevailing_party_side", sa.String(length=32), nullable=True),
            sa.Column("motion_vehicle_code", sa.String(length=64), nullable=True),
            sa.Column("filing_date", sa.Date(), nullable=True),
            sa.Column("disposal_days", sa.Integer(), nullable=True),
            sa.Column("headnotes_json", _jsonb(), nullable=True),
            sa.Column("counsel_appearances_json", _jsonb(), nullable=True),
            sa.Column("doctrinal_quotes_json", _jsonb(), nullable=True),
            sa.Column("pinpoint_page_map_json", _jsonb(), nullable=True),
            sa.Column("retained_pdf_object_key", sa.String(length=512), nullable=True),
            sa.Column("retained_pdf_sha256", sa.String(length=64), nullable=True),
            sa.Column("extraction_method", sa.String(length=48), nullable=False),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
            sa.ForeignKeyConstraint(
                ["authority_document_id"],
                ["authority_documents.id"],
                ondelete="CASCADE",
            ),
            sa.PrimaryKeyConstraint("id"),
            sa.UniqueConstraint(
                "authority_document_id",
                name="uq_authority_editorial_metadata_doc",
            ),
        )
        # MIGRATION-LOCK-RISK: acknowledged: new empty authority_editorial_metadata table (0 rows)
        op.create_index(
            "ix_authority_editorial_meta_motion",
            "authority_editorial_metadata",
            ["motion_vehicle_code", "disposition_code"],
            unique=False,
        )
        # MIGRATION-LOCK-RISK: acknowledged: new empty authority_editorial_metadata table (0 rows)
        op.create_index(
            "ix_authority_editorial_meta_author",
            "authority_editorial_metadata",
            ["author_judge_name"],
            unique=False,
        )

    if not inspector.has_table("statute_section_versions"):
        op.create_table(
            "statute_section_versions",
            sa.Column("id", sa.String(length=36), nullable=False),
            sa.Column("statute_id", sa.String(length=64), nullable=False),
            sa.Column("statute_section_id", sa.String(length=36), nullable=True),
            sa.Column("section_number", sa.String(length=64), nullable=False),
            sa.Column("version_label", sa.String(length=120), nullable=False),
            sa.Column("effective_from", sa.Date(), nullable=False),
            sa.Column("effective_to", sa.Date(), nullable=True),
            sa.Column("amending_act_title", sa.String(length=255), nullable=True),
            sa.Column("gazette_notification_ref", sa.String(length=255), nullable=True),
            sa.Column("section_text", sa.Text(), nullable=False),
            sa.Column("change_summary", sa.Text(), nullable=True),
            sa.Column("source_url", sa.String(length=512), nullable=True),
            sa.Column(
                "is_current",
                sa.Boolean(),
                server_default=sa.false(),
                nullable=False,
            ),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
            sa.ForeignKeyConstraint(
                ["statute_id"],
                ["statutes.id"],
                ondelete="CASCADE",
            ),
            sa.ForeignKeyConstraint(
                ["statute_section_id"],
                ["statute_sections.id"],
                ondelete="SET NULL",
            ),
            sa.PrimaryKeyConstraint("id"),
            sa.UniqueConstraint(
                "statute_id",
                "section_number",
                "effective_from",
                name="uq_statute_section_version_point_in_time",
            ),
        )
        # MIGRATION-LOCK-RISK: acknowledged: new empty statute_section_versions table (0 rows)
        op.create_index(
            "ix_statute_section_versions_section_id",
            "statute_section_versions",
            ["statute_section_id"],
            unique=False,
        )

    if not inspector.has_table("regulatory_circulars"):
        op.create_table(
            "regulatory_circulars",
            sa.Column("id", sa.String(length=36), nullable=False),
            sa.Column("regulator_code", sa.String(length=24), nullable=False),
            sa.Column("circular_number", sa.String(length=160), nullable=False),
            sa.Column("title", sa.String(length=500), nullable=False),
            sa.Column("document_kind", sa.String(length=48), nullable=False),
            sa.Column("issue_date", sa.Date(), nullable=False),
            sa.Column("effective_from", sa.Date(), nullable=True),
            sa.Column("legal_status", sa.String(length=32), nullable=False),
            sa.Column("superseded_by_ref", sa.String(length=160), nullable=True),
            sa.Column("supersedes_refs_json", _jsonb(), nullable=True),
            sa.Column("related_statute_codes_json", _jsonb(), nullable=True),
            sa.Column("summary", sa.Text(), nullable=False),
            sa.Column("body_text", sa.Text(), nullable=False),
            sa.Column("source_url", sa.String(length=512), nullable=False),
            sa.Column("content_sha256", sa.String(length=64), nullable=False),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
            sa.PrimaryKeyConstraint("id"),
            sa.UniqueConstraint(
                "regulator_code",
                "circular_number",
                name="uq_regulatory_circular_reg_num",
            ),
        )
        # MIGRATION-LOCK-RISK: acknowledged: new empty regulatory_circulars table (0 rows)
        op.create_index(
            "ix_regulatory_circulars_issue_date",
            "regulatory_circulars",
            ["issue_date", "regulator_code"],
            unique=False,
        )

    if not inspector.has_table("vaults"):
        op.create_table(
            "vaults",
            sa.Column("id", sa.String(length=36), nullable=False),
            sa.Column("company_id", sa.String(length=36), nullable=False),
            sa.Column("linked_matter_id", sa.String(length=36), nullable=True),
            sa.Column("created_by_membership_id", sa.String(length=36), nullable=True),
            sa.Column("name", sa.String(length=255), nullable=False),
            sa.Column("vault_code", sa.String(length=80), nullable=False),
            sa.Column("practice_type", sa.String(length=64), nullable=False),
            sa.Column("description", sa.Text(), nullable=True),
            sa.Column("status", sa.String(length=24), nullable=False),
            sa.Column("document_count", sa.Integer(), nullable=False),
            sa.Column(
                "is_shared_external",
                sa.Boolean(),
                server_default=sa.false(),
                nullable=False,
            ),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
            sa.ForeignKeyConstraint(["company_id"], ["companies.id"], ondelete="CASCADE"),
            sa.ForeignKeyConstraint(
                ["created_by_membership_id"],
                ["company_memberships.id"],
                ondelete="SET NULL",
            ),
            sa.ForeignKeyConstraint(
                ["created_by_membership_id", "company_id"],
                ["company_memberships.id", "company_memberships.company_id"],
                name="fk_vaults_created_by_membership_company",
                match="SIMPLE",
                initially="DEFERRED",
                deferrable=True,
            ),
            sa.ForeignKeyConstraint(
                ["linked_matter_id"],
                ["matters.id"],
                ondelete="SET NULL",
            ),
            sa.ForeignKeyConstraint(
                ["linked_matter_id", "company_id"],
                ["matters.id", "matters.company_id"],
                name="fk_vaults_linked_matter_company",
                match="SIMPLE",
                initially="DEFERRED",
                deferrable=True,
            ),
            sa.PrimaryKeyConstraint("id"),
            sa.UniqueConstraint("id", "company_id", name="uq_vaults_id_company"),
            sa.UniqueConstraint("company_id", "vault_code", name="uq_vaults_company_code"),
        )
        # MIGRATION-LOCK-RISK: acknowledged: new empty vaults table (0 rows)
        op.create_index(
            "ix_fk_vaults_linked_matter_company",
            "vaults",
            ["linked_matter_id", "company_id"],
            unique=False,
        )
        # MIGRATION-LOCK-RISK: acknowledged: new empty vaults table (0 rows)
        op.create_index(
            "ix_fk_vaults_created_by_membership_company",
            "vaults",
            ["created_by_membership_id", "company_id"],
            unique=False,
        )

    if not inspector.has_table("vault_documents"):
        op.create_table(
            "vault_documents",
            sa.Column("id", sa.String(length=36), nullable=False),
            sa.Column("company_id", sa.String(length=36), nullable=False),
            sa.Column("vault_id", sa.String(length=36), nullable=False),
            sa.Column("uploaded_by_membership_id", sa.String(length=36), nullable=True),
            sa.Column("folder_path", sa.String(length=512), nullable=False),
            sa.Column("filename", sa.String(length=255), nullable=False),
            sa.Column("content_type", sa.String(length=128), nullable=False),
            sa.Column("byte_size", sa.BigInteger(), nullable=False),
            sa.Column("content_sha256", sa.String(length=64), nullable=False),
            sa.Column("storage_object_key", sa.String(length=512), nullable=True),
            sa.Column("page_count", sa.Integer(), nullable=False),
            sa.Column("char_count", sa.Integer(), nullable=False),
            sa.Column("extracted_text", sa.Text(), nullable=False),
            sa.Column("pages_json", _jsonb(), nullable=True),
            sa.Column("doc_classification", sa.String(length=80), nullable=True),
            sa.Column("processing_status", sa.String(length=32), nullable=False),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
            sa.ForeignKeyConstraint(["company_id"], ["companies.id"], ondelete="CASCADE"),
            sa.ForeignKeyConstraint(
                ["vault_id", "company_id"],
                ["vaults.id", "vaults.company_id"],
                name="fk_vault_documents_vault_company",
                ondelete="CASCADE",
            ),
            sa.ForeignKeyConstraint(
                ["uploaded_by_membership_id"],
                ["company_memberships.id"],
                ondelete="SET NULL",
            ),
            sa.ForeignKeyConstraint(
                ["uploaded_by_membership_id", "company_id"],
                ["company_memberships.id", "company_memberships.company_id"],
                name="fk_vault_documents_uploader_company",
                match="SIMPLE",
                initially="DEFERRED",
                deferrable=True,
            ),
            sa.PrimaryKeyConstraint("id"),
            sa.UniqueConstraint("id", "company_id", name="uq_vault_documents_id_company"),
        )
        # MIGRATION-LOCK-RISK: acknowledged: new empty vault_documents table (0 rows)
        op.create_index(
            "ix_vault_documents_vault_company",
            "vault_documents",
            ["vault_id", "company_id"],
            unique=False,
        )
        # MIGRATION-LOCK-RISK: acknowledged: new empty vault_documents table (0 rows)
        op.create_index(
            "ix_vault_documents_company_sha",
            "vault_documents",
            ["company_id", "content_sha256"],
            unique=False,
        )
        # MIGRATION-LOCK-RISK: acknowledged: new empty vault_documents table (0 rows)
        op.create_index(
            "ix_fk_vault_documents_uploader_company",
            "vault_documents",
            ["uploaded_by_membership_id", "company_id"],
            unique=False,
        )

    if not inspector.has_table("vault_review_tables"):
        op.create_table(
            "vault_review_tables",
            sa.Column("id", sa.String(length=36), nullable=False),
            sa.Column("company_id", sa.String(length=36), nullable=False),
            sa.Column("vault_id", sa.String(length=36), nullable=False),
            sa.Column("created_by_membership_id", sa.String(length=36), nullable=True),
            sa.Column("name", sa.String(length=255), nullable=False),
            sa.Column("template_key", sa.String(length=64), nullable=True),
            sa.Column("columns_json", _jsonb(), nullable=False),
            sa.Column("last_run_status", sa.String(length=32), nullable=False),
            sa.Column("last_run_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
            sa.ForeignKeyConstraint(["company_id"], ["companies.id"], ondelete="CASCADE"),
            sa.ForeignKeyConstraint(
                ["vault_id", "company_id"],
                ["vaults.id", "vaults.company_id"],
                name="fk_vault_review_tables_vault_company",
                ondelete="CASCADE",
            ),
            sa.ForeignKeyConstraint(
                ["created_by_membership_id"],
                ["company_memberships.id"],
                ondelete="SET NULL",
            ),
            sa.ForeignKeyConstraint(
                ["created_by_membership_id", "company_id"],
                ["company_memberships.id", "company_memberships.company_id"],
                name="fk_vault_review_tables_creator_company",
                match="SIMPLE",
                initially="DEFERRED",
                deferrable=True,
            ),
            sa.PrimaryKeyConstraint("id"),
            sa.UniqueConstraint("id", "company_id", name="uq_vault_review_tables_id_company"),
        )
        # MIGRATION-LOCK-RISK: acknowledged: new empty vault_review_tables table (0 rows)
        op.create_index(
            "ix_vault_review_tables_vault_company",
            "vault_review_tables",
            ["vault_id", "company_id"],
            unique=False,
        )
        # MIGRATION-LOCK-RISK: acknowledged: new empty vault_review_tables table (0 rows)
        op.create_index(
            "ix_vault_review_tables_company_created",
            "vault_review_tables",
            ["company_id", "created_at"],
            unique=False,
        )
        # MIGRATION-LOCK-RISK: acknowledged: new empty vault_review_tables table (0 rows)
        op.create_index(
            "ix_fk_vault_review_tables_creator_company",
            "vault_review_tables",
            ["created_by_membership_id", "company_id"],
            unique=False,
        )

    if not inspector.has_table("vault_extraction_cells"):
        op.create_table(
            "vault_extraction_cells",
            sa.Column("id", sa.String(length=36), nullable=False),
            sa.Column("company_id", sa.String(length=36), nullable=False),
            sa.Column("review_table_id", sa.String(length=36), nullable=False),
            sa.Column("vault_document_id", sa.String(length=36), nullable=False),
            sa.Column("reviewed_by_membership_id", sa.String(length=36), nullable=True),
            sa.Column("column_key", sa.String(length=80), nullable=False),
            sa.Column("extracted_value", sa.Text(), nullable=True),
            sa.Column("normalized_value_json", _jsonb(), nullable=True),
            sa.Column("verbatim_quote", sa.Text(), nullable=True),
            sa.Column("page_number", sa.Integer(), nullable=True),
            sa.Column("section_heading", sa.String(length=255), nullable=True),
            sa.Column("confidence", sa.Integer(), nullable=False),
            sa.Column("risk_level", sa.String(length=24), nullable=True),
            sa.Column("review_status", sa.String(length=24), nullable=False),
            sa.Column("reviewer_note", sa.Text(), nullable=True),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
            sa.ForeignKeyConstraint(["company_id"], ["companies.id"], ondelete="CASCADE"),
            sa.ForeignKeyConstraint(
                ["review_table_id", "company_id"],
                ["vault_review_tables.id", "vault_review_tables.company_id"],
                name="fk_vault_cells_table_company",
                ondelete="CASCADE",
            ),
            sa.ForeignKeyConstraint(
                ["vault_document_id", "company_id"],
                ["vault_documents.id", "vault_documents.company_id"],
                name="fk_vault_cells_doc_company",
                ondelete="CASCADE",
            ),
            sa.ForeignKeyConstraint(
                ["reviewed_by_membership_id"],
                ["company_memberships.id"],
                ondelete="SET NULL",
            ),
            sa.ForeignKeyConstraint(
                ["reviewed_by_membership_id", "company_id"],
                ["company_memberships.id", "company_memberships.company_id"],
                name="fk_vault_cells_reviewer_company",
                match="SIMPLE",
                initially="DEFERRED",
                deferrable=True,
            ),
            sa.PrimaryKeyConstraint("id"),
            sa.UniqueConstraint(
                "review_table_id",
                "vault_document_id",
                "column_key",
                name="uq_vault_cell_table_doc_col",
            ),
        )
        # MIGRATION-LOCK-RISK: acknowledged: new empty vault_extraction_cells table (0 rows)
        op.create_index(
            "ix_vault_cells_table_company",
            "vault_extraction_cells",
            ["review_table_id", "company_id"],
            unique=False,
        )
        # MIGRATION-LOCK-RISK: acknowledged: new empty vault_extraction_cells table (0 rows)
        op.create_index(
            "ix_vault_cells_doc_company",
            "vault_extraction_cells",
            ["vault_document_id", "company_id"],
            unique=False,
        )
        # MIGRATION-LOCK-RISK: acknowledged: new empty vault_extraction_cells table (0 rows)
        op.create_index(
            "ix_vault_cells_company_status",
            "vault_extraction_cells",
            ["company_id", "review_status"],
            unique=False,
        )
        # MIGRATION-LOCK-RISK: acknowledged: new empty vault_extraction_cells table (0 rows)
        op.create_index(
            "ix_fk_vault_cells_reviewer_company",
            "vault_extraction_cells",
            ["reviewed_by_membership_id", "company_id"],
            unique=False,
        )

    if not inspector.has_table("firm_clauses"):
        op.create_table(
            "firm_clauses",
            sa.Column("id", sa.String(length=36), nullable=False),
            sa.Column("company_id", sa.String(length=36), nullable=False),
            sa.Column("created_by_membership_id", sa.String(length=36), nullable=True),
            sa.Column("title", sa.String(length=255), nullable=False),
            sa.Column("clause_category", sa.String(length=80), nullable=False),
            sa.Column("contract_type_key", sa.String(length=64), nullable=True),
            sa.Column("party_stance", sa.String(length=32), nullable=False),
            sa.Column("tier", sa.String(length=24), nullable=False),
            sa.Column("jurisdiction", sa.String(length=120), nullable=False),
            sa.Column("clause_text", sa.Text(), nullable=False),
            sa.Column("practice_note", sa.Text(), nullable=True),
            sa.Column("negotiation_rationale", sa.Text(), nullable=True),
            sa.Column("deal_metrics_json", _jsonb(), nullable=True),
            sa.Column("tags_json", _jsonb(), nullable=True),
            sa.Column("usage_count", sa.Integer(), nullable=False),
            sa.Column(
                "is_approved",
                sa.Boolean(),
                server_default=sa.true(),
                nullable=False,
            ),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
            sa.ForeignKeyConstraint(["company_id"], ["companies.id"], ondelete="CASCADE"),
            sa.ForeignKeyConstraint(
                ["created_by_membership_id"],
                ["company_memberships.id"],
                ondelete="SET NULL",
            ),
            sa.ForeignKeyConstraint(
                ["created_by_membership_id", "company_id"],
                ["company_memberships.id", "company_memberships.company_id"],
                name="fk_firm_clauses_creator_company",
                match="SIMPLE",
                initially="DEFERRED",
                deferrable=True,
            ),
            sa.PrimaryKeyConstraint("id"),
            sa.UniqueConstraint("id", "company_id", name="uq_firm_clauses_id_company"),
        )
        # MIGRATION-LOCK-RISK: acknowledged: new empty firm_clauses table (0 rows)
        op.create_index(
            "ix_firm_clauses_company_cat_stance",
            "firm_clauses",
            ["company_id", "clause_category", "party_stance"],
            unique=False,
        )
        # MIGRATION-LOCK-RISK: acknowledged: new empty firm_clauses table (0 rows)
        op.create_index(
            "ix_fk_firm_clauses_creator_company",
            "firm_clauses",
            ["created_by_membership_id", "company_id"],
            unique=False,
        )

    if not inspector.has_table("agent_workflow_templates"):
        op.create_table(
            "agent_workflow_templates",
            sa.Column("id", sa.String(length=36), nullable=False),
            sa.Column("company_id", sa.String(length=36), nullable=False),
            sa.Column("created_by_membership_id", sa.String(length=36), nullable=True),
            sa.Column("slug", sa.String(length=96), nullable=False),
            sa.Column("name", sa.String(length=255), nullable=False),
            sa.Column("category", sa.String(length=64), nullable=False),
            sa.Column("description", sa.Text(), nullable=False),
            sa.Column("steps_dag_json", _jsonb(), nullable=False),
            sa.Column(
                "is_system_seeded",
                sa.Boolean(),
                server_default=sa.false(),
                nullable=False,
            ),
            sa.Column(
                "is_active",
                sa.Boolean(),
                server_default=sa.true(),
                nullable=False,
            ),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
            sa.ForeignKeyConstraint(["company_id"], ["companies.id"], ondelete="CASCADE"),
            sa.ForeignKeyConstraint(
                ["created_by_membership_id"],
                ["company_memberships.id"],
                ondelete="SET NULL",
            ),
            sa.ForeignKeyConstraint(
                ["created_by_membership_id", "company_id"],
                ["company_memberships.id", "company_memberships.company_id"],
                name="fk_agent_wf_templates_creator_company",
                match="SIMPLE",
                initially="DEFERRED",
                deferrable=True,
            ),
            sa.PrimaryKeyConstraint("id"),
            sa.UniqueConstraint(
                "id",
                "company_id",
                name="uq_agent_workflow_templates_id_company",
            ),
            sa.UniqueConstraint(
                "company_id",
                "slug",
                name="uq_agent_workflow_templates_company_slug",
            ),
        )
        # MIGRATION-LOCK-RISK: acknowledged: new empty agent_workflow_templates table (0 rows)
        op.create_index(
            "ix_fk_agent_wf_templates_creator_company",
            "agent_workflow_templates",
            ["created_by_membership_id", "company_id"],
            unique=False,
        )

    if not inspector.has_table("agent_workflow_runs"):
        op.create_table(
            "agent_workflow_runs",
            sa.Column("id", sa.String(length=36), nullable=False),
            sa.Column("company_id", sa.String(length=36), nullable=False),
            sa.Column("template_id", sa.String(length=36), nullable=True),
            sa.Column("matter_id", sa.String(length=36), nullable=True),
            sa.Column("triggered_by_membership_id", sa.String(length=36), nullable=True),
            sa.Column("approved_by_membership_id", sa.String(length=36), nullable=True),
            sa.Column("workflow_name", sa.String(length=255), nullable=False),
            sa.Column("builtin_template_key", sa.String(length=96), nullable=True),
            sa.Column("temporal_workflow_id", sa.String(length=160), nullable=True),
            sa.Column("status", sa.String(length=32), nullable=False),
            sa.Column("current_step_id", sa.String(length=80), nullable=True),
            sa.Column("inputs_json", _jsonb(), nullable=False),
            sa.Column("step_results_json", _jsonb(), nullable=False),
            sa.Column("final_output_markdown", sa.Text(), nullable=True),
            sa.Column("approval_note", sa.Text(), nullable=True),
            sa.Column("started_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("completed_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
            sa.ForeignKeyConstraint(["company_id"], ["companies.id"], ondelete="CASCADE"),
            sa.ForeignKeyConstraint(
                ["template_id"],
                ["agent_workflow_templates.id"],
                ondelete="SET NULL",
            ),
            sa.ForeignKeyConstraint(
                ["template_id", "company_id"],
                ["agent_workflow_templates.id", "agent_workflow_templates.company_id"],
                name="fk_agent_wf_runs_template_company",
                match="SIMPLE",
                initially="DEFERRED",
                deferrable=True,
            ),
            sa.ForeignKeyConstraint(
                ["matter_id"],
                ["matters.id"],
                ondelete="SET NULL",
            ),
            sa.ForeignKeyConstraint(
                ["matter_id", "company_id"],
                ["matters.id", "matters.company_id"],
                name="fk_agent_wf_runs_matter_company",
                match="SIMPLE",
                initially="DEFERRED",
                deferrable=True,
            ),
            sa.ForeignKeyConstraint(
                ["triggered_by_membership_id"],
                ["company_memberships.id"],
                ondelete="SET NULL",
            ),
            sa.ForeignKeyConstraint(
                ["triggered_by_membership_id", "company_id"],
                ["company_memberships.id", "company_memberships.company_id"],
                name="fk_agent_wf_runs_trigger_company",
                match="SIMPLE",
                initially="DEFERRED",
                deferrable=True,
            ),
            sa.ForeignKeyConstraint(
                ["approved_by_membership_id"],
                ["company_memberships.id"],
                ondelete="SET NULL",
            ),
            sa.ForeignKeyConstraint(
                ["approved_by_membership_id", "company_id"],
                ["company_memberships.id", "company_memberships.company_id"],
                name="fk_agent_wf_runs_approver_company",
                match="SIMPLE",
                initially="DEFERRED",
                deferrable=True,
            ),
            sa.PrimaryKeyConstraint("id"),
            sa.UniqueConstraint("id", "company_id", name="uq_agent_workflow_runs_id_company"),
        )
        # MIGRATION-LOCK-RISK: acknowledged: new empty agent_workflow_runs table (0 rows)
        op.create_index(
            "ix_agent_workflow_runs_company_status",
            "agent_workflow_runs",
            ["company_id", "status"],
            unique=False,
        )
        # MIGRATION-LOCK-RISK: acknowledged: new empty agent_workflow_runs table (0 rows)
        op.create_index(
            "ix_fk_agent_wf_runs_template_company",
            "agent_workflow_runs",
            ["template_id", "company_id"],
            unique=False,
        )
        # MIGRATION-LOCK-RISK: acknowledged: new empty agent_workflow_runs table (0 rows)
        op.create_index(
            "ix_fk_agent_wf_runs_matter_company",
            "agent_workflow_runs",
            ["matter_id", "company_id"],
            unique=False,
        )
        # MIGRATION-LOCK-RISK: acknowledged: new empty agent_workflow_runs table (0 rows)
        op.create_index(
            "ix_fk_agent_wf_runs_trigger_company",
            "agent_workflow_runs",
            ["triggered_by_membership_id", "company_id"],
            unique=False,
        )
        # MIGRATION-LOCK-RISK: acknowledged: new empty agent_workflow_runs table (0 rows)
        op.create_index(
            "ix_fk_agent_wf_runs_approver_company",
            "agent_workflow_runs",
            ["approved_by_membership_id", "company_id"],
            unique=False,
        )

    if not inspector.has_table("enterprise_connector_configs"):
        op.create_table(
            "enterprise_connector_configs",
            sa.Column("id", sa.String(length=36), nullable=False),
            sa.Column("company_id", sa.String(length=36), nullable=False),
            sa.Column("configured_by_membership_id", sa.String(length=36), nullable=True),
            sa.Column("provider_key", sa.String(length=48), nullable=False),
            sa.Column("display_name", sa.String(length=160), nullable=False),
            sa.Column("status", sa.String(length=32), nullable=False),
            sa.Column("endpoint_url", sa.String(length=512), nullable=True),
            sa.Column("tenant_external_id", sa.String(length=160), nullable=True),
            sa.Column(
                "mirror_ethical_walls",
                sa.Boolean(),
                server_default=sa.true(),
                nullable=False,
            ),
            sa.Column("settings_json", _jsonb(), nullable=False),
            sa.Column("last_synced_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("last_error", sa.String(length=500), nullable=True),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
            sa.ForeignKeyConstraint(["company_id"], ["companies.id"], ondelete="CASCADE"),
            sa.ForeignKeyConstraint(
                ["configured_by_membership_id"],
                ["company_memberships.id"],
                ondelete="SET NULL",
            ),
            sa.ForeignKeyConstraint(
                ["configured_by_membership_id", "company_id"],
                ["company_memberships.id", "company_memberships.company_id"],
                name="fk_ent_connector_configurer_company",
                match="SIMPLE",
                initially="DEFERRED",
                deferrable=True,
            ),
            sa.PrimaryKeyConstraint("id"),
            sa.UniqueConstraint(
                "id",
                "company_id",
                name="uq_enterprise_connector_configs_id_company",
            ),
            sa.UniqueConstraint(
                "company_id",
                "provider_key",
                name="uq_enterprise_connector_company_provider",
            ),
        )
        # MIGRATION-LOCK-RISK: acknowledged: new empty enterprise_connector_configs table (0 rows)
        op.create_index(
            "ix_fk_ent_connector_configurer_company",
            "enterprise_connector_configs",
            ["configured_by_membership_id", "company_id"],
            unique=False,
        )

    if not inspector.has_table("audio_transcript_records"):
        op.create_table(
            "audio_transcript_records",
            sa.Column("id", sa.String(length=36), nullable=False),
            sa.Column("company_id", sa.String(length=36), nullable=False),
            sa.Column("matter_id", sa.String(length=36), nullable=True),
            sa.Column("created_by_membership_id", sa.String(length=36), nullable=True),
            sa.Column("title", sa.String(length=255), nullable=False),
            sa.Column("recording_kind", sa.String(length=48), nullable=False),
            sa.Column("language_code", sa.String(length=16), nullable=False),
            sa.Column("duration_seconds", sa.Integer(), nullable=False),
            sa.Column("media_filename", sa.String(length=255), nullable=True),
            sa.Column("media_sha256", sa.String(length=64), nullable=True),
            sa.Column("full_transcript_text", sa.Text(), nullable=False),
            sa.Column("segments_json", _jsonb(), nullable=False),
            sa.Column("summary_markdown", sa.Text(), nullable=True),
            sa.Column("contradictions_json", _jsonb(), nullable=True),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
            sa.ForeignKeyConstraint(["company_id"], ["companies.id"], ondelete="CASCADE"),
            sa.ForeignKeyConstraint(
                ["matter_id"],
                ["matters.id"],
                ondelete="SET NULL",
            ),
            sa.ForeignKeyConstraint(
                ["matter_id", "company_id"],
                ["matters.id", "matters.company_id"],
                name="fk_audio_transcripts_matter_company",
                match="SIMPLE",
                initially="DEFERRED",
                deferrable=True,
            ),
            sa.ForeignKeyConstraint(
                ["created_by_membership_id"],
                ["company_memberships.id"],
                ondelete="SET NULL",
            ),
            sa.ForeignKeyConstraint(
                ["created_by_membership_id", "company_id"],
                ["company_memberships.id", "company_memberships.company_id"],
                name="fk_audio_transcripts_creator_company",
                match="SIMPLE",
                initially="DEFERRED",
                deferrable=True,
            ),
            sa.PrimaryKeyConstraint("id"),
            sa.UniqueConstraint(
                "id",
                "company_id",
                name="uq_audio_transcript_records_id_company",
            ),
        )
        # MIGRATION-LOCK-RISK: acknowledged: new empty audio_transcript_records table (0 rows)
        op.create_index(
            "ix_audio_transcripts_company_created",
            "audio_transcript_records",
            ["company_id", "created_at"],
            unique=False,
        )
        # MIGRATION-LOCK-RISK: acknowledged: new empty audio_transcript_records table (0 rows)
        op.create_index(
            "ix_fk_audio_transcripts_matter_company",
            "audio_transcript_records",
            ["matter_id", "company_id"],
            unique=False,
        )
        # MIGRATION-LOCK-RISK: acknowledged: new empty audio_transcript_records table (0 rows)
        op.create_index(
            "ix_fk_audio_transcripts_creator_company",
            "audio_transcript_records",
            ["created_by_membership_id", "company_id"],
            unique=False,
        )

    if not inspector.has_table("shared_client_spaces"):
        op.create_table(
            "shared_client_spaces",
            sa.Column("id", sa.String(length=36), nullable=False),
            sa.Column("company_id", sa.String(length=36), nullable=False),
            sa.Column("matter_id", sa.String(length=36), nullable=True),
            sa.Column("vault_id", sa.String(length=36), nullable=True),
            sa.Column("client_id", sa.String(length=36), nullable=True),
            sa.Column("created_by_membership_id", sa.String(length=36), nullable=True),
            sa.Column("name", sa.String(length=255), nullable=False),
            sa.Column("space_slug", sa.String(length=96), nullable=False),
            sa.Column("description", sa.Text(), nullable=True),
            sa.Column("status", sa.String(length=24), nullable=False),
            sa.Column(
                "allow_client_uploads",
                sa.Boolean(),
                server_default=sa.true(),
                nullable=False,
            ),
            sa.Column(
                "allow_shared_ai_qa",
                sa.Boolean(),
                server_default=sa.true(),
                nullable=False,
            ),
            sa.Column(
                "require_portal_mfa",
                sa.Boolean(),
                server_default=sa.false(),
                nullable=False,
            ),
            sa.Column("shared_items_json", _jsonb(), nullable=False),
            sa.Column("participants_json", _jsonb(), nullable=False),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
            sa.ForeignKeyConstraint(["company_id"], ["companies.id"], ondelete="CASCADE"),
            sa.ForeignKeyConstraint(
                ["matter_id"],
                ["matters.id"],
                ondelete="SET NULL",
            ),
            sa.ForeignKeyConstraint(
                ["matter_id", "company_id"],
                ["matters.id", "matters.company_id"],
                name="fk_shared_spaces_matter_company",
                match="SIMPLE",
                initially="DEFERRED",
                deferrable=True,
            ),
            sa.ForeignKeyConstraint(
                ["vault_id"],
                ["vaults.id"],
                ondelete="SET NULL",
            ),
            sa.ForeignKeyConstraint(
                ["vault_id", "company_id"],
                ["vaults.id", "vaults.company_id"],
                name="fk_shared_spaces_vault_company",
                match="SIMPLE",
                initially="DEFERRED",
                deferrable=True,
            ),
            sa.ForeignKeyConstraint(
                ["client_id"],
                ["clients.id"],
                ondelete="SET NULL",
            ),
            sa.ForeignKeyConstraint(
                ["client_id", "company_id"],
                ["clients.id", "clients.company_id"],
                name="fk_shared_spaces_client_company",
                match="SIMPLE",
                initially="DEFERRED",
                deferrable=True,
            ),
            sa.ForeignKeyConstraint(
                ["created_by_membership_id"],
                ["company_memberships.id"],
                ondelete="SET NULL",
            ),
            sa.ForeignKeyConstraint(
                ["created_by_membership_id", "company_id"],
                ["company_memberships.id", "company_memberships.company_id"],
                name="fk_shared_spaces_creator_company",
                match="SIMPLE",
                initially="DEFERRED",
                deferrable=True,
            ),
            sa.PrimaryKeyConstraint("id"),
            sa.UniqueConstraint("id", "company_id", name="uq_shared_client_spaces_id_company"),
            sa.UniqueConstraint(
                "company_id",
                "space_slug",
                name="uq_shared_client_spaces_company_slug",
            ),
        )
        # MIGRATION-LOCK-RISK: acknowledged: new empty shared_client_spaces table (0 rows)
        op.create_index(
            "ix_fk_shared_spaces_matter_company",
            "shared_client_spaces",
            ["matter_id", "company_id"],
            unique=False,
        )
        # MIGRATION-LOCK-RISK: acknowledged: new empty shared_client_spaces table (0 rows)
        op.create_index(
            "ix_fk_shared_spaces_vault_company",
            "shared_client_spaces",
            ["vault_id", "company_id"],
            unique=False,
        )
        # MIGRATION-LOCK-RISK: acknowledged: new empty shared_client_spaces table (0 rows)
        op.create_index(
            "ix_fk_shared_spaces_client_company",
            "shared_client_spaces",
            ["client_id", "company_id"],
            unique=False,
        )
        # MIGRATION-LOCK-RISK: acknowledged: new empty shared_client_spaces table (0 rows)
        op.create_index(
            "ix_fk_shared_spaces_creator_company",
            "shared_client_spaces",
            ["created_by_membership_id", "company_id"],
            unique=False,
        )

    if not inspector.has_table("enterprise_iam_policies"):
        op.create_table(
            "enterprise_iam_policies",
            sa.Column("id", sa.String(length=36), nullable=False),
            sa.Column("company_id", sa.String(length=36), nullable=False),
            sa.Column("updated_by_membership_id", sa.String(length=36), nullable=True),
            sa.Column("sso_protocol", sa.String(length=24), nullable=False),
            sa.Column("idp_provider", sa.String(length=48), nullable=True),
            sa.Column("idp_entity_id", sa.String(length=512), nullable=True),
            sa.Column("idp_sso_url", sa.String(length=512), nullable=True),
            sa.Column("idp_x509_cert_pem", sa.Text(), nullable=True),
            sa.Column("oidc_issuer_url", sa.String(length=512), nullable=True),
            sa.Column("oidc_client_id", sa.String(length=255), nullable=True),
            sa.Column("verified_domains_json", _jsonb(), nullable=False),
            sa.Column(
                "enforce_sso_only",
                sa.Boolean(),
                server_default=sa.false(),
                nullable=False,
            ),
            sa.Column(
                "scim_enabled",
                sa.Boolean(),
                server_default=sa.false(),
                nullable=False,
            ),
            sa.Column("scim_token_sha256", sa.String(length=64), nullable=True),
            sa.Column("scim_last_sync_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column(
                "cmek_enabled",
                sa.Boolean(),
                server_default=sa.false(),
                nullable=False,
            ),
            sa.Column("cmek_kms_key_uri", sa.String(length=512), nullable=True),
            sa.Column("data_residency_region", sa.String(length=32), nullable=False),
            sa.Column("dlp_policy_json", _jsonb(), nullable=False),
            sa.Column("ip_allowlist_cidrs_json", _jsonb(), nullable=False),
            sa.Column("siem_config_json", _jsonb(), nullable=False),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
            sa.ForeignKeyConstraint(["company_id"], ["companies.id"], ondelete="CASCADE"),
            sa.ForeignKeyConstraint(
                ["updated_by_membership_id"],
                ["company_memberships.id"],
                ondelete="SET NULL",
            ),
            sa.ForeignKeyConstraint(
                ["updated_by_membership_id", "company_id"],
                ["company_memberships.id", "company_memberships.company_id"],
                name="fk_enterprise_iam_updater_company",
                match="SIMPLE",
                initially="DEFERRED",
                deferrable=True,
            ),
            sa.PrimaryKeyConstraint("id"),
            sa.UniqueConstraint("company_id", name="uq_enterprise_iam_policies_company"),
        )
        # MIGRATION-LOCK-RISK: acknowledged: new empty enterprise_iam_policies table (0 rows)
        op.create_index(
            "ix_fk_enterprise_iam_updater_company",
            "enterprise_iam_policies",
            ["updated_by_membership_id", "company_id"],
            unique=False,
        )

    if not inspector.has_table("ethical_wall_custodian_policies"):
        op.create_table(
            "ethical_wall_custodian_policies",
            sa.Column("id", sa.String(length=36), nullable=False),
            sa.Column("company_id", sa.String(length=36), nullable=False),
            sa.Column("ethical_wall_id", sa.String(length=36), nullable=False),
            sa.Column("primary_custodian_membership_id", sa.String(length=36), nullable=True),
            sa.Column("secondary_custodian_membership_id", sa.String(length=36), nullable=True),
            sa.Column(
                "enforce_on_owners",
                sa.Boolean(),
                server_default=sa.false(),
                nullable=False,
            ),
            sa.Column("approval_status", sa.String(length=32), nullable=False),
            sa.Column("second_approved_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
            sa.ForeignKeyConstraint(["company_id"], ["companies.id"], ondelete="CASCADE"),
            sa.ForeignKeyConstraint(
                ["ethical_wall_id"],
                ["ethical_walls.id"],
                ondelete="CASCADE",
            ),
            sa.ForeignKeyConstraint(
                ["primary_custodian_membership_id"],
                ["company_memberships.id"],
                ondelete="SET NULL",
            ),
            sa.ForeignKeyConstraint(
                ["primary_custodian_membership_id", "company_id"],
                ["company_memberships.id", "company_memberships.company_id"],
                name="fk_wall_custodian_primary_company",
                match="SIMPLE",
                initially="DEFERRED",
                deferrable=True,
            ),
            sa.ForeignKeyConstraint(
                ["secondary_custodian_membership_id"],
                ["company_memberships.id"],
                ondelete="SET NULL",
            ),
            sa.ForeignKeyConstraint(
                ["secondary_custodian_membership_id", "company_id"],
                ["company_memberships.id", "company_memberships.company_id"],
                name="fk_wall_custodian_secondary_company",
                match="SIMPLE",
                initially="DEFERRED",
                deferrable=True,
            ),
            sa.PrimaryKeyConstraint("id"),
            sa.UniqueConstraint("ethical_wall_id", name="uq_ethical_wall_custodian_wall"),
        )
        # MIGRATION-LOCK-RISK: acknowledged: new empty custodian_policies table (0 rows)
        op.create_index(
            "ix_ethical_wall_custodian_company",
            "ethical_wall_custodian_policies",
            ["company_id", "approval_status"],
            unique=False,
        )
        # MIGRATION-LOCK-RISK: acknowledged: new empty custodian_policies table (0 rows)
        op.create_index(
            "ix_fk_wall_custodian_primary_company",
            "ethical_wall_custodian_policies",
            ["primary_custodian_membership_id", "company_id"],
            unique=False,
        )
        # MIGRATION-LOCK-RISK: acknowledged: new empty custodian_policies table (0 rows)
        op.create_index(
            "ix_fk_wall_custodian_secondary_company",
            "ethical_wall_custodian_policies",
            ["secondary_custodian_membership_id", "company_id"],
            unique=False,
        )

    if not inspector.has_table("dpdp_compliance_jobs"):
        op.create_table(
            "dpdp_compliance_jobs",
            sa.Column("id", sa.String(length=36), nullable=False),
            sa.Column("company_id", sa.String(length=36), nullable=False),
            sa.Column("requested_by_membership_id", sa.String(length=36), nullable=True),
            sa.Column("approved_by_membership_id", sa.String(length=36), nullable=True),
            sa.Column("job_type", sa.String(length=32), nullable=False),
            sa.Column("data_principal_identifier", sa.String(length=255), nullable=False),
            sa.Column("status", sa.String(length=32), nullable=False),
            sa.Column(
                "legal_hold_checked",
                sa.Boolean(),
                server_default=sa.true(),
                nullable=False,
            ),
            sa.Column("blocking_hold_ids_json", _jsonb(), nullable=True),
            sa.Column("manifest_json", _jsonb(), nullable=False),
            sa.Column("receipt_sha256", sa.String(length=64), nullable=True),
            sa.Column("executed_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
            sa.ForeignKeyConstraint(["company_id"], ["companies.id"], ondelete="CASCADE"),
            sa.ForeignKeyConstraint(
                ["requested_by_membership_id"],
                ["company_memberships.id"],
                ondelete="SET NULL",
            ),
            sa.ForeignKeyConstraint(
                ["requested_by_membership_id", "company_id"],
                ["company_memberships.id", "company_memberships.company_id"],
                name="fk_dpdp_jobs_requester_company",
                match="SIMPLE",
                initially="DEFERRED",
                deferrable=True,
            ),
            sa.ForeignKeyConstraint(
                ["approved_by_membership_id"],
                ["company_memberships.id"],
                ondelete="SET NULL",
            ),
            sa.ForeignKeyConstraint(
                ["approved_by_membership_id", "company_id"],
                ["company_memberships.id", "company_memberships.company_id"],
                name="fk_dpdp_jobs_approver_company",
                match="SIMPLE",
                initially="DEFERRED",
                deferrable=True,
            ),
            sa.PrimaryKeyConstraint("id"),
            sa.UniqueConstraint("id", "company_id", name="uq_dpdp_compliance_jobs_id_company"),
        )
        # MIGRATION-LOCK-RISK: acknowledged: new empty dpdp_compliance_jobs table (0 rows)
        op.create_index(
            "ix_dpdp_compliance_jobs_company_status",
            "dpdp_compliance_jobs",
            ["company_id", "status"],
            unique=False,
        )
        # MIGRATION-LOCK-RISK: acknowledged: new empty dpdp_compliance_jobs table (0 rows)
        op.create_index(
            "ix_fk_dpdp_jobs_requester_company",
            "dpdp_compliance_jobs",
            ["requested_by_membership_id", "company_id"],
            unique=False,
        )
        # MIGRATION-LOCK-RISK: acknowledged: new empty dpdp_compliance_jobs table (0 rows)
        op.create_index(
            "ix_fk_dpdp_jobs_approver_company",
            "dpdp_compliance_jobs",
            ["approved_by_membership_id", "company_id"],
            unique=False,
        )


def downgrade() -> None:
    raise RuntimeError("This migration is restore-forward only.")
