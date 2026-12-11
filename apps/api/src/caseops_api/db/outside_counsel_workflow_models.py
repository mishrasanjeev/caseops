"""Outside Counsel task/submission workflow, manual invoice payments, and workspace OTP models.

Added for CaseOps Bugs (6) + Outside Counsel Enhancement (2026-12-10):

- ``OutsideCounselTask`` / ``OutsideCounselTaskReferenceDoc`` /
  ``OutsideCounselTaskFile``: keeps external counsel task lifecycles,
  multi-file draft staging, single-use pre-submission replacement, and
  firm review history separate from internal ``matter_tasks`` (whose v1
  queue triggers are frozen) and keeps unsubmitted draft files out of
  ``matter_attachments`` until counsel clicks Submit for Review.
- ``MatterInvoicePayment``: records actual firm payments (partial or full)
  against issued invoices separately from Pine Labs client-collection
  attempts so approval/issue never marks an invoice paid.
- ``WorkspaceRegistrationOtp``: enforces email OTP verification before
  self-serve workspace creation completes (BUG-107).
"""

from __future__ import annotations

from datetime import UTC, date, datetime
from enum import StrEnum
from uuid import uuid4

from sqlalchemy import (
    JSON,
    Boolean,
    CheckConstraint,
    Date,
    DateTime,
    ForeignKey,
    ForeignKeyConstraint,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
    true,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from caseops_api.db.base import Base


def utcnow() -> datetime:
    return datetime.now(UTC)


class OutsideCounselTaskStatus(StrEnum):
    PENDING = "pending"
    IN_PROGRESS = "in_progress"
    SUBMITTED_FOR_REVIEW = "submitted_for_review"
    CHANGES_REQUESTED = "changes_requested"
    COMPLETED = "completed"
    CANCELLED = "cancelled"
    REASSIGNED = "reassigned"


class OutsideCounselTaskPriority(StrEnum):
    NORMAL = "normal"
    HIGH = "high"
    URGENT = "urgent"


class OutsideCounselFileStage(StrEnum):
    STAGED = "staged"
    REPLACED = "replaced"
    SUBMITTED = "submitted"
    SUPERSEDED = "superseded"


class OutsideCounselFileReviewStatus(StrEnum):
    PENDING_SUBMISSION = "pending_submission"
    SUBMITTED_FOR_REVIEW = "submitted_for_review"
    CHANGES_REQUESTED = "changes_requested"
    APPROVED = "approved"
    REJECTED = "rejected"


class OutsideCounselTask(Base):
    """A structured deliverable task assigned by the firm to outside counsel."""

    __tablename__ = "outside_counsel_tasks"
    __table_args__ = (
        ForeignKeyConstraint(
            ["matter_id", "company_id"],
            ["matters.id", "matters.company_id"],
            ondelete="CASCADE",
            name="fk_oc_tasks_matter_company",
        ),
        ForeignKeyConstraint(
            ["portal_user_id", "company_id"],
            ["portal_users.id", "portal_users.company_id"],
            ondelete="CASCADE",
            name="fk_oc_tasks_portal_user_company",
        ),
        ForeignKeyConstraint(
            ["internal_contact_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_oc_tasks_internal_contact_membership_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        ForeignKeyConstraint(
            ["created_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_oc_tasks_created_by_membership_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        ForeignKeyConstraint(
            ["reviewed_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_oc_tasks_reviewed_by_membership_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        CheckConstraint(
            "status IN ('pending','in_progress','submitted_for_review',"
            "'changes_requested','completed','cancelled','reassigned')",
            name="ck_oc_tasks_status",
        ),
        CheckConstraint(
            "priority IN ('normal','high','urgent')",
            name="ck_oc_tasks_priority",
        ),
        Index("ix_oc_tasks_company_matter_status", "company_id", "matter_id", "status"),
        Index("ix_oc_tasks_company_portal_user", "company_id", "portal_user_id", "status"),
        Index(
            "ix_oc_tasks_internal_contact_company",
            "internal_contact_membership_id",
            "company_id",
        ),
        Index(
            "ix_oc_tasks_created_by_company",
            "created_by_membership_id",
            "company_id",
        ),
        Index(
            "ix_oc_tasks_reviewed_by_company",
            "reviewed_by_membership_id",
            "company_id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=False,
    )
    matter_id: Mapped[str] = mapped_column(String(36), nullable=False)
    assignment_id: Mapped[str | None] = mapped_column(
        ForeignKey("matter_outside_counsel_assignments.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    outside_counsel_id: Mapped[str | None] = mapped_column(
        ForeignKey("outside_counsel.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    portal_user_id: Mapped[str] = mapped_column(String(36), nullable=False)
    internal_contact_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
    )
    created_by_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
    )
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    instructions: Mapped[str | None] = mapped_column(Text, nullable=True)
    expected_deliverables_json: Mapped[list[str] | None] = mapped_column(
        JSON().with_variant(JSONB(), "postgresql"), nullable=True
    )
    priority: Mapped[str] = mapped_column(
        String(16),
        nullable=False,
        default=OutsideCounselTaskPriority.NORMAL,
    )
    assigned_on: Mapped[date] = mapped_column(Date, nullable=False)
    due_on: Mapped[date | None] = mapped_column(Date, nullable=True, index=True)
    requires_document: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, server_default=true()
    )
    status: Mapped[str] = mapped_column(
        String(24),
        nullable=False,
        default=OutsideCounselTaskStatus.PENDING,
        index=True,
    )
    completion_note: Mapped[str | None] = mapped_column(Text, nullable=True)
    review_comment: Mapped[str | None] = mapped_column(Text, nullable=True)
    reviewed_by_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
    )
    reviewed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    submitted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    submission_version: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    reassigned_from_portal_user_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )


class OutsideCounselTaskReferenceDoc(Base):
    """Matter documents explicitly shared as reference material for an OC task."""

    __tablename__ = "outside_counsel_task_reference_docs"
    __table_args__ = (
        UniqueConstraint(
            "task_id",
            "matter_attachment_id",
            name="uq_oc_task_reference_doc",
        ),
        Index("ix_oc_task_ref_docs_company_task", "company_id", "task_id"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=False,
    )
    task_id: Mapped[str] = mapped_column(
        ForeignKey("outside_counsel_tasks.id", ondelete="CASCADE"),
        nullable=False,
    )
    matter_attachment_id: Mapped[str | None] = mapped_column(
        ForeignKey("matter_attachments.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )


class OutsideCounselTaskFile(Base):
    """Staged and submitted work-product files tied to an outside counsel task.

    Files stay in ``stage_status='staged'`` until counsel confirms
    Submit for Review, keeping unsubmitted files out of Matter Documents.
    Pre-submission replacement is capped at ``replace_count <= 1``.
    """

    __tablename__ = "outside_counsel_task_files"
    __table_args__ = (
        ForeignKeyConstraint(
            ["portal_user_id", "company_id"],
            ["portal_users.id", "portal_users.company_id"],
            name="fk_oc_task_files_portal_user_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        ForeignKeyConstraint(
            ["reviewed_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_oc_task_files_reviewed_by_membership_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        CheckConstraint(
            "stage_status IN ('staged','replaced','submitted','superseded')",
            name="ck_oc_task_files_stage_status",
        ),
        CheckConstraint(
            "review_status IN ('pending_submission','submitted_for_review',"
            "'changes_requested','approved','rejected')",
            name="ck_oc_task_files_review_status",
        ),
        CheckConstraint(
            "replace_count >= 0 AND replace_count <= 1",
            name="ck_oc_task_files_replace_cap",
        ),
        CheckConstraint("size_bytes > 0", name="ck_oc_task_files_size_positive"),
        Index("ix_oc_task_files_company_task_stage", "company_id", "task_id", "stage_status"),
        Index(
            "ix_oc_task_files_portal_user_company",
            "portal_user_id",
            "company_id",
        ),
        Index(
            "ix_oc_task_files_reviewed_by_company",
            "reviewed_by_membership_id",
            "company_id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=False,
    )
    task_id: Mapped[str] = mapped_column(
        ForeignKey("outside_counsel_tasks.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    portal_user_id: Mapped[str | None] = mapped_column(
        ForeignKey("portal_users.id", ondelete="SET NULL"),
        nullable=True,
    )
    submission_version: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    original_filename: Mapped[str] = mapped_column(String(255), nullable=False)
    storage_key: Mapped[str] = mapped_column(String(500), unique=True, nullable=False)
    content_type: Mapped[str | None] = mapped_column(String(255), nullable=True)
    size_bytes: Mapped[int] = mapped_column(Integer, nullable=False)
    sha256_hex: Mapped[str] = mapped_column(String(64), nullable=False)
    stage_status: Mapped[str] = mapped_column(
        String(24),
        nullable=False,
        default=OutsideCounselFileStage.STAGED,
        index=True,
    )
    replace_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    replaced_from_file_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    replaced_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    submitted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    matter_attachment_id: Mapped[str | None] = mapped_column(
        ForeignKey("matter_attachments.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    review_status: Mapped[str] = mapped_column(
        String(24),
        nullable=False,
        default=OutsideCounselFileReviewStatus.PENDING_SUBMISSION,
        index=True,
    )
    review_comment: Mapped[str | None] = mapped_column(Text, nullable=True)
    reviewed_by_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
    )
    reviewed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )


class MatterInvoicePayment(Base):
    """Manual payment disbursements/receipts recorded against an issued invoice."""

    __tablename__ = "matter_invoice_payments"
    __table_args__ = (
        ForeignKeyConstraint(
            ["matter_id", "company_id"],
            ["matters.id", "matters.company_id"],
            ondelete="CASCADE",
            name="fk_matter_invoice_payments_matter_company",
        ),
        ForeignKeyConstraint(
            ["recorded_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_matter_invoice_payments_recorded_by_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        CheckConstraint("amount_minor > 0", name="ck_matter_invoice_payments_amount_positive"),
        Index("ix_matter_invoice_payments_company_invoice", "company_id", "invoice_id"),
        Index("ix_matter_invoice_payments_matter_company", "matter_id", "company_id"),
        Index(
            "ix_matter_invoice_payments_recorded_by_company",
            "recorded_by_membership_id",
            "company_id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=False,
    )
    matter_id: Mapped[str] = mapped_column(String(36), nullable=False)
    invoice_id: Mapped[str] = mapped_column(
        ForeignKey("matter_invoices.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    amount_minor: Mapped[int] = mapped_column(Integer, nullable=False)
    currency: Mapped[str] = mapped_column(String(8), nullable=False, default="INR")
    paid_on: Mapped[date] = mapped_column(Date, nullable=False)
    payment_mode: Mapped[str] = mapped_column(String(64), nullable=False)
    payment_reference: Mapped[str | None] = mapped_column(String(160), nullable=True)
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    recorded_by_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )


class WorkspaceRegistrationOtp(Base):
    """Email OTP challenge required before self-serve workspace creation completes (BUG-107)."""

    __tablename__ = "workspace_registration_otps"
    __table_args__ = (
        CheckConstraint("attempts >= 0", name="ck_workspace_reg_otps_attempts_nonneg"),
        CheckConstraint("max_attempts >= 1", name="ck_workspace_reg_otps_max_attempts_pos"),
        Index("ix_workspace_reg_otps_email_created", "email", "created_at"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    email: Mapped[str] = mapped_column(String(320), nullable=False)
    company_slug: Mapped[str] = mapped_column(String(80), nullable=False, index=True)
    otp_hash: Mapped[str] = mapped_column(String(128), nullable=False)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    resend_available_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    attempts: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    max_attempts: Mapped[int] = mapped_column(Integer, nullable=False, default=5)
    verified_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    consumed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )
