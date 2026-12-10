"""Schema support for CaseOps Bugs (6), Outside Counsel tasks/payments, Teams, Shepard's, and OTP.

Revision ID: 20261210_0002
Revises: 20261210_0001
DATA-GOVERNANCE-MAP: updated
Map: docs/ip-implementation/DATA_GOVERNANCE_MAP.yaml.
Adds additive nullable columns on ``matter_attachments``, ``matter_invoices``,
``authority_citations``, ``drafts``, and ``teams``; adds the composite index
``ix_authority_documents_court_name_decision_date`` on ``authority_documents``;
and creates five tenant-scoped / registration workflow tables:
``outside_counsel_tasks``, ``outside_counsel_task_reference_docs``,
``outside_counsel_task_files``, ``matter_invoice_payments``, and
``workspace_registration_otps``.

MIGRATION-LOCK-RISK: acknowledged. Additive nullable columns on PostgreSQL are
metadata-only (instantaneous) without table rewrites; new tables acquire no
locks on existing traffic. On PostgreSQL, ``SET LOCAL lock_timeout = '5s'``
and ``SET LOCAL statement_timeout = '120s'`` bound the migration transaction.
MIGRATION-ROLLBACK: reversible. ``downgrade()`` drops the five newly created
tables, the new composite index, and the additive columns.
"""

from __future__ import annotations

import sqlalchemy as sa

from alembic import op

revision = "20261210_0002"
down_revision = "20261210_0001"
branch_labels = None
depends_on = None


def _is_postgresql() -> bool:
    return op.get_bind().dialect.name == "postgresql"


def upgrade() -> None:
    if _is_postgresql():
        op.execute(sa.text("SET LOCAL lock_timeout = '5s'"))
        op.execute(sa.text("SET LOCAL statement_timeout = '120s'"))

    # 1. MatterAttachment additive columns (Outside Counsel Enhancement §7)
    with op.batch_alter_table("matter_attachments") as batch:
        batch.add_column(sa.Column("outside_counsel_task_id", sa.String(length=36), nullable=True))
        batch.add_column(sa.Column("outside_counsel_id", sa.String(length=36), nullable=True))
        batch.add_column(sa.Column("oc_review_status", sa.String(length=24), nullable=True))
        batch.add_column(sa.Column("oc_submission_version", sa.Integer(), nullable=True))
        batch.add_column(sa.Column("oc_submitted_at", sa.DateTime(timezone=True), nullable=True))
        batch.create_foreign_key(
            "fk_matter_attachments_outside_counsel",
            "outside_counsel",
            ["outside_counsel_id"],
            ["id"],
            ondelete="SET NULL",
        )
    op.create_index(
        "ix_matter_attachments_outside_counsel_task_id",
        "matter_attachments",
        ["outside_counsel_task_id"],
    )
    op.create_index(
        "ix_matter_attachments_outside_counsel_id",
        "matter_attachments",
        ["outside_counsel_id"],
    )
    op.create_index(
        "ix_matter_attachments_oc_review_status",
        "matter_attachments",
        ["oc_review_status"],
    )

    # 2. MatterInvoice additive columns (Outside Counsel Enhancement §10-11, BUG-067)
    with op.batch_alter_table("matter_invoices") as batch:
        batch.add_column(sa.Column("outside_counsel_id", sa.String(length=36), nullable=True))
        batch.add_column(
            sa.Column("outside_counsel_assignment_id", sa.String(length=36), nullable=True)
        )
        batch.add_column(sa.Column("supersedes_invoice_id", sa.String(length=36), nullable=True))
        batch.add_column(sa.Column("rejection_reason", sa.Text(), nullable=True))
        batch.add_column(sa.Column("linked_task_ids_json", sa.JSON(), nullable=True))
        batch.create_foreign_key(
            "fk_matter_invoices_outside_counsel",
            "outside_counsel",
            ["outside_counsel_id"],
            ["id"],
            ondelete="SET NULL",
        )
        batch.create_foreign_key(
            "fk_matter_invoices_outside_counsel_assignment",
            "matter_outside_counsel_assignments",
            ["outside_counsel_assignment_id"],
            ["id"],
            ondelete="SET NULL",
        )
    op.create_index(
        "ix_matter_invoices_outside_counsel_id",
        "matter_invoices",
        ["outside_counsel_id"],
    )
    op.create_index(
        "ix_matter_invoices_outside_counsel_assignment_id",
        "matter_invoices",
        ["outside_counsel_assignment_id"],
    )
    op.create_index(
        "ix_matter_invoices_supersedes_invoice_id",
        "matter_invoices",
        ["supersedes_invoice_id"],
    )

    # 3. AuthorityDocument composite index for fast High Court details (BUG-074)
    op.create_index(
        "ix_authority_documents_court_name_decision_date",
        "authority_documents",
        ["court_name", "decision_date"],
    )

    # 4. AuthorityCitation proposition/statute columns (Shepard's Citation Rules)
    with op.batch_alter_table("authority_citations") as batch:
        batch.add_column(sa.Column("proposition_text", sa.Text(), nullable=True))
        batch.add_column(sa.Column("paragraph_ref", sa.String(length=64), nullable=True))
        batch.add_column(sa.Column("statute_section_id", sa.String(length=36), nullable=True))
        batch.add_column(sa.Column("statutory_outcome", sa.String(length=64), nullable=True))
    op.create_index(
        "ix_authority_citations_statute_section_id",
        "authority_citations",
        ["statute_section_id"],
    )

    # 5. Draft checklist state + court profile columns (BUG-095, BUG-114)
    with op.batch_alter_table("drafts") as batch:
        batch.add_column(sa.Column("filing_checklist_state_json", sa.JSON(), nullable=True))
        batch.add_column(sa.Column("court_profile_key", sa.String(length=64), nullable=True))
        batch.add_column(
            sa.Column("generated_court_profile_key", sa.String(length=64), nullable=True)
        )

    # 6. Team department + practice_area separation (Team Management Enhancement §3.2/§9)
    with op.batch_alter_table("teams") as batch:
        batch.add_column(sa.Column("department", sa.String(length=120), nullable=True))
        batch.add_column(sa.Column("practice_area", sa.String(length=120), nullable=True))

    # 7. Outside Counsel Tasks table
    op.create_table(
        "outside_counsel_tasks",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("company_id", sa.String(length=36), nullable=False),
        sa.Column("matter_id", sa.String(length=36), nullable=False),
        sa.Column("assignment_id", sa.String(length=36), nullable=True),
        sa.Column("outside_counsel_id", sa.String(length=36), nullable=True),
        sa.Column("portal_user_id", sa.String(length=36), nullable=False),
        sa.Column("internal_contact_membership_id", sa.String(length=36), nullable=True),
        sa.Column("created_by_membership_id", sa.String(length=36), nullable=True),
        sa.Column("title", sa.String(length=255), nullable=False),
        sa.Column("instructions", sa.Text(), nullable=True),
        sa.Column("expected_deliverables_json", sa.JSON(), nullable=True),
        sa.Column("priority", sa.String(length=16), nullable=False),
        sa.Column("assigned_on", sa.Date(), nullable=False),
        sa.Column("due_on", sa.Date(), nullable=True),
        sa.Column("requires_document", sa.Boolean(), nullable=False),
        sa.Column("status", sa.String(length=24), nullable=False),
        sa.Column("completion_note", sa.Text(), nullable=True),
        sa.Column("review_comment", sa.Text(), nullable=True),
        sa.Column("reviewed_by_membership_id", sa.String(length=36), nullable=True),
        sa.Column("reviewed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("submitted_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("submission_version", sa.Integer(), nullable=False),
        sa.Column("reassigned_from_portal_user_id", sa.String(length=36), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "status IN ('pending','in_progress','submitted_for_review',"
            "'changes_requested','completed','cancelled','reassigned')",
            name="ck_oc_tasks_status",
        ),
        sa.CheckConstraint("priority IN ('normal','high','urgent')", name="ck_oc_tasks_priority"),
        sa.ForeignKeyConstraint(["company_id"], ["companies.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(
            ["matter_id", "company_id"],
            ["matters.id", "matters.company_id"],
            ondelete="CASCADE",
            name="fk_oc_tasks_matter_company",
        ),
        sa.ForeignKeyConstraint(
            ["portal_user_id", "company_id"],
            ["portal_users.id", "portal_users.company_id"],
            ondelete="CASCADE",
            name="fk_oc_tasks_portal_user_company",
        ),
        sa.ForeignKeyConstraint(
            ["assignment_id"],
            ["matter_outside_counsel_assignments.id"],
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(
            ["outside_counsel_id"],
            ["outside_counsel.id"],
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(
            ["internal_contact_membership_id"],
            ["company_memberships.id"],
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(
            ["created_by_membership_id"],
            ["company_memberships.id"],
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(
            ["reviewed_by_membership_id"],
            ["company_memberships.id"],
            ondelete="SET NULL",
        ),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_outside_counsel_tasks_company_id", "outside_counsel_tasks", ["company_id"])
    op.create_index("ix_outside_counsel_tasks_matter_id", "outside_counsel_tasks", ["matter_id"])
    op.create_index(
        "ix_outside_counsel_tasks_assignment_id", "outside_counsel_tasks", ["assignment_id"]
    )
    op.create_index(
        "ix_outside_counsel_tasks_outside_counsel_id",
        "outside_counsel_tasks",
        ["outside_counsel_id"],
    )
    op.create_index(
        "ix_outside_counsel_tasks_portal_user_id", "outside_counsel_tasks", ["portal_user_id"]
    )
    op.create_index(
        "ix_outside_counsel_tasks_internal_contact_membership_id",
        "outside_counsel_tasks",
        ["internal_contact_membership_id"],
    )
    op.create_index(
        "ix_outside_counsel_tasks_created_by_membership_id",
        "outside_counsel_tasks",
        ["created_by_membership_id"],
    )
    op.create_index(
        "ix_outside_counsel_tasks_reviewed_by_membership_id",
        "outside_counsel_tasks",
        ["reviewed_by_membership_id"],
    )
    op.create_index("ix_outside_counsel_tasks_due_on", "outside_counsel_tasks", ["due_on"])
    op.create_index("ix_outside_counsel_tasks_status", "outside_counsel_tasks", ["status"])
    op.create_index(
        "ix_oc_tasks_company_matter_status",
        "outside_counsel_tasks",
        ["company_id", "matter_id", "status"],
    )
    op.create_index(
        "ix_oc_tasks_company_portal_user",
        "outside_counsel_tasks",
        ["company_id", "portal_user_id", "status"],
    )

    # 8. Outside Counsel Task Reference Docs
    op.create_table(
        "outside_counsel_task_reference_docs",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("company_id", sa.String(length=36), nullable=False),
        sa.Column("task_id", sa.String(length=36), nullable=False),
        sa.Column("matter_attachment_id", sa.String(length=36), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["company_id"], ["companies.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["task_id"], ["outside_counsel_tasks.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(
            ["matter_attachment_id"], ["matter_attachments.id"], ondelete="SET NULL"
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("task_id", "matter_attachment_id", name="uq_oc_task_reference_doc"),
    )
    op.create_index(
        "ix_outside_counsel_task_reference_docs_company_id",
        "outside_counsel_task_reference_docs",
        ["company_id"],
    )
    op.create_index(
        "ix_outside_counsel_task_reference_docs_task_id",
        "outside_counsel_task_reference_docs",
        ["task_id"],
    )
    op.create_index(
        "ix_outside_counsel_task_reference_docs_matter_attachment_id",
        "outside_counsel_task_reference_docs",
        ["matter_attachment_id"],
    )
    op.create_index(
        "ix_oc_task_ref_docs_company_task",
        "outside_counsel_task_reference_docs",
        ["company_id", "task_id"],
    )

    # 9. Outside Counsel Task Files (staging + single-replace + submitted history)
    op.create_table(
        "outside_counsel_task_files",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("company_id", sa.String(length=36), nullable=False),
        sa.Column("task_id", sa.String(length=36), nullable=False),
        sa.Column("portal_user_id", sa.String(length=36), nullable=True),
        sa.Column("submission_version", sa.Integer(), nullable=False),
        sa.Column("original_filename", sa.String(length=255), nullable=False),
        sa.Column("storage_key", sa.String(length=500), nullable=False),
        sa.Column("content_type", sa.String(length=255), nullable=True),
        sa.Column("size_bytes", sa.Integer(), nullable=False),
        sa.Column("sha256_hex", sa.String(length=64), nullable=False),
        sa.Column("stage_status", sa.String(length=24), nullable=False),
        sa.Column("replace_count", sa.Integer(), nullable=False),
        sa.Column("replaced_from_file_id", sa.String(length=36), nullable=True),
        sa.Column("replaced_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("submitted_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("matter_attachment_id", sa.String(length=36), nullable=True),
        sa.Column("review_status", sa.String(length=24), nullable=False),
        sa.Column("review_comment", sa.Text(), nullable=True),
        sa.Column("reviewed_by_membership_id", sa.String(length=36), nullable=True),
        sa.Column("reviewed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "stage_status IN ('staged','replaced','submitted','superseded')",
            name="ck_oc_task_files_stage_status",
        ),
        sa.CheckConstraint(
            "review_status IN ('pending_submission','submitted_for_review',"
            "'changes_requested','approved','rejected')",
            name="ck_oc_task_files_review_status",
        ),
        sa.CheckConstraint(
            "replace_count >= 0 AND replace_count <= 1",
            name="ck_oc_task_files_replace_cap",
        ),
        sa.CheckConstraint("size_bytes > 0", name="ck_oc_task_files_size_positive"),
        sa.ForeignKeyConstraint(["company_id"], ["companies.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["task_id"], ["outside_counsel_tasks.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["portal_user_id"], ["portal_users.id"], ondelete="SET NULL"),
        sa.ForeignKeyConstraint(
            ["matter_attachment_id"], ["matter_attachments.id"], ondelete="SET NULL"
        ),
        sa.ForeignKeyConstraint(
            ["reviewed_by_membership_id"], ["company_memberships.id"], ondelete="SET NULL"
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("storage_key"),
    )
    op.create_index(
        "ix_outside_counsel_task_files_company_id", "outside_counsel_task_files", ["company_id"]
    )
    op.create_index(
        "ix_outside_counsel_task_files_task_id", "outside_counsel_task_files", ["task_id"]
    )
    op.create_index(
        "ix_outside_counsel_task_files_portal_user_id",
        "outside_counsel_task_files",
        ["portal_user_id"],
    )
    op.create_index(
        "ix_outside_counsel_task_files_stage_status",
        "outside_counsel_task_files",
        ["stage_status"],
    )
    op.create_index(
        "ix_outside_counsel_task_files_matter_attachment_id",
        "outside_counsel_task_files",
        ["matter_attachment_id"],
    )
    op.create_index(
        "ix_outside_counsel_task_files_review_status",
        "outside_counsel_task_files",
        ["review_status"],
    )
    op.create_index(
        "ix_outside_counsel_task_files_reviewed_by_membership_id",
        "outside_counsel_task_files",
        ["reviewed_by_membership_id"],
    )
    op.create_index(
        "ix_oc_task_files_company_task_stage",
        "outside_counsel_task_files",
        ["company_id", "task_id", "stage_status"],
    )

    # 10. Manual Invoice Payments table (OC Enhancement §10)
    op.create_table(
        "matter_invoice_payments",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("company_id", sa.String(length=36), nullable=False),
        sa.Column("matter_id", sa.String(length=36), nullable=False),
        sa.Column("invoice_id", sa.String(length=36), nullable=False),
        sa.Column("amount_minor", sa.Integer(), nullable=False),
        sa.Column("currency", sa.String(length=8), nullable=False),
        sa.Column("paid_on", sa.Date(), nullable=False),
        sa.Column("payment_mode", sa.String(length=64), nullable=False),
        sa.Column("payment_reference", sa.String(length=160), nullable=True),
        sa.Column("notes", sa.Text(), nullable=True),
        sa.Column("recorded_by_membership_id", sa.String(length=36), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint("amount_minor > 0", name="ck_matter_invoice_payments_amount_positive"),
        sa.ForeignKeyConstraint(["company_id"], ["companies.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["matter_id"], ["matters.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["invoice_id"], ["matter_invoices.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(
            ["recorded_by_membership_id"], ["company_memberships.id"], ondelete="SET NULL"
        ),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        "ix_matter_invoice_payments_company_id", "matter_invoice_payments", ["company_id"]
    )
    op.create_index(
        "ix_matter_invoice_payments_matter_id", "matter_invoice_payments", ["matter_id"]
    )
    op.create_index(
        "ix_matter_invoice_payments_invoice_id", "matter_invoice_payments", ["invoice_id"]
    )
    op.create_index(
        "ix_matter_invoice_payments_recorded_by_membership_id",
        "matter_invoice_payments",
        ["recorded_by_membership_id"],
    )
    op.create_index(
        "ix_matter_invoice_payments_company_invoice",
        "matter_invoice_payments",
        ["company_id", "invoice_id"],
    )

    # 11. Workspace Registration Email OTP table (BUG-107)
    op.create_table(
        "workspace_registration_otps",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("email", sa.String(length=320), nullable=False),
        sa.Column("company_slug", sa.String(length=80), nullable=False),
        sa.Column("otp_hash", sa.String(length=128), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("resend_available_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("attempts", sa.Integer(), nullable=False),
        sa.Column("max_attempts", sa.Integer(), nullable=False),
        sa.Column("verified_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("consumed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint("attempts >= 0", name="ck_workspace_reg_otps_attempts_nonneg"),
        sa.CheckConstraint("max_attempts >= 1", name="ck_workspace_reg_otps_max_attempts_pos"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        "ix_workspace_registration_otps_email", "workspace_registration_otps", ["email"]
    )
    op.create_index(
        "ix_workspace_registration_otps_company_slug",
        "workspace_registration_otps",
        ["company_slug"],
    )
    op.create_index(
        "ix_workspace_reg_otps_email_created",
        "workspace_registration_otps",
        ["email", "created_at"],
    )


def downgrade() -> None:
    op.drop_table("workspace_registration_otps")
    op.drop_table("matter_invoice_payments")
    op.drop_table("outside_counsel_task_files")
    op.drop_table("outside_counsel_task_reference_docs")
    op.drop_table("outside_counsel_tasks")

    with op.batch_alter_table("teams") as batch:
        batch.drop_column("practice_area")
        batch.drop_column("department")

    with op.batch_alter_table("drafts") as batch:
        batch.drop_column("generated_court_profile_key")
        batch.drop_column("court_profile_key")
        batch.drop_column("filing_checklist_state_json")

    op.drop_index("ix_authority_citations_statute_section_id", table_name="authority_citations")
    with op.batch_alter_table("authority_citations") as batch:
        batch.drop_column("statutory_outcome")
        batch.drop_column("statute_section_id")
        batch.drop_column("paragraph_ref")
        batch.drop_column("proposition_text")

    op.drop_index(
        "ix_authority_documents_court_name_decision_date", table_name="authority_documents"
    )

    op.drop_index("ix_matter_invoices_supersedes_invoice_id", table_name="matter_invoices")
    op.drop_index(
        "ix_matter_invoices_outside_counsel_assignment_id", table_name="matter_invoices"
    )
    op.drop_index("ix_matter_invoices_outside_counsel_id", table_name="matter_invoices")
    with op.batch_alter_table("matter_invoices") as batch:
        batch.drop_constraint("fk_matter_invoices_outside_counsel_assignment", type_="foreignkey")
        batch.drop_constraint("fk_matter_invoices_outside_counsel", type_="foreignkey")
        batch.drop_column("linked_task_ids_json")
        batch.drop_column("rejection_reason")
        batch.drop_column("supersedes_invoice_id")
        batch.drop_column("outside_counsel_assignment_id")
        batch.drop_column("outside_counsel_id")

    op.drop_index("ix_matter_attachments_oc_review_status", table_name="matter_attachments")
    op.drop_index("ix_matter_attachments_outside_counsel_id", table_name="matter_attachments")
    op.drop_index("ix_matter_attachments_outside_counsel_task_id", table_name="matter_attachments")
    with op.batch_alter_table("matter_attachments") as batch:
        batch.drop_constraint("fk_matter_attachments_outside_counsel", type_="foreignkey")
        batch.drop_column("oc_submitted_at")
        batch.drop_column("oc_submission_version")
        batch.drop_column("oc_review_status")
        batch.drop_column("outside_counsel_id")
        batch.drop_column("outside_counsel_task_id")
