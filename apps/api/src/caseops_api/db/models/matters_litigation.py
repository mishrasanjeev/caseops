"""Matter, litigation, hearings, tracked cases, courts/judges, matter billing, and portal models."""

from __future__ import annotations

from caseops_api.db.models._common import (
    JSON,
    Any,
    Base,
    BigInteger,
    Boolean,
    CheckConstraint,
    Date,
    DateTime,
    Float,
    ForeignKey,
    ForeignKeyConstraint,
    Index,
    Integer,
    Mapped,
    String,
    Text,
    Time,
    UniqueConstraint,
    date,
    datetime,
    false,
    jsonb_type,
    mapped_column,
    relationship,
    text,
    time,
    timedelta,
    true,
    utcnow,
    uuid4,
)
from caseops_api.db.models._enums import (
    DEFAULT_MATTER_STATUS,
    AffidavitIntelligenceReviewStatus,
    AffidavitIntelligenceRunStatus,
    DocumentProcessingJobStatus,
    DocumentProcessingStatus,
    HearingPackStatus,
    HearingReminderChannel,
    HearingReminderStatus,
    InvoiceStatus,
    MatterAccessLevel,
    MatterAttachmentAnnotationKind,
    MatterBillingMode,
    MatterComplianceExtractionStatus,
    MatterComplianceReviewStatus,
    MatterComplianceStatus,
    MatterConflictCheckStatus,
    MatterCourtOrderKind,
    MatterCourtSyncJobStatus,
    MatterCourtSyncStatus,
    MatterDeadlineStatus,
    MatterHearingStatus,
    MatterImportJobStatus,
    MatterImportRowStatus,
    MatterIntakePriority,
    MatterIntakeStatus,
    MatterNextHearingSource,
    MatterNextHearingSuggestionStatus,
    MatterProceedingConfidence,
    MatterProceedingReviewStatus,
    MatterStayStatus,
    MatterTaskPriority,
    MatterTaskStatus,
    MockHearingMode,
    MockHearingQuestionStatus,
    MockHearingReviewStatus,
    MockHearingSessionStatus,
    OutsideCounselAssignmentStatus,
    OutsideCounselPanelStatus,
    OutsideCounselSpendStatus,
    PaymentAttemptStatus,
)


class MatterBulkImportJob(Base):
    """Persistent, tenant-scoped validation and commit record for matter imports."""

    __tablename__ = "matter_bulk_import_jobs"
    __table_args__ = (
        ForeignKeyConstraint(
            ["created_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_matter_bulk_import_jobs_created_by_membership_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        Index(
            "ix_fk_matter_bulk_import_jobs_created_by_memb_2c3ed650",
            "created_by_membership_id",
            "company_id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    created_by_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
    )
    filename: Mapped[str] = mapped_column(String(255), nullable=False)
    content_type: Mapped[str | None] = mapped_column(String(160), nullable=True)
    manifest_format: Mapped[str] = mapped_column(String(12), nullable=False)
    file_size_bytes: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    source_sha256: Mapped[str] = mapped_column(String(64), nullable=False)
    status: Mapped[str] = mapped_column(
        String(32),
        nullable=False,
        default=MatterImportJobStatus.VALIDATED,
        index=True,
    )
    total_rows: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    valid_rows: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    invalid_rows: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    duplicate_rows: Mapped[int] = mapped_column(
        Integer,
        nullable=False,
        default=0,
        server_default="0",
    )
    created_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    failed_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    validation_error_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    error_message: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        nullable=False,
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        onupdate=utcnow,
        nullable=False,
    )
    expires_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=lambda: utcnow() + timedelta(hours=24),
        nullable=False,
        index=True,
    )
    imported_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    cancelled_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    company: Mapped[Any] = relationship("Company", back_populates="matter_import_jobs")
    created_by_membership: Mapped[Any | None] = relationship(
        "CompanyMembership",
        foreign_keys=[created_by_membership_id],
    )
    rows: Mapped[list[MatterBulkImportRow]] = relationship(
        back_populates="job",
        cascade="all, delete-orphan",
        order_by="MatterBulkImportRow.row_number",
    )


class MatterBulkImportRow(Base):
    """One sanitized and normalized row in a matter import job."""

    __tablename__ = "matter_bulk_import_rows"
    __table_args__ = (
        UniqueConstraint("job_id", "row_number", name="uq_matter_import_job_row"),
        ForeignKeyConstraint(
            ["created_matter_id", "company_id"],
            ["matters.id", "matters.company_id"],
            name="fk_matter_bulk_import_rows_created_matter_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        Index(
            "ix_fk_matter_bulk_import_rows_created_matter__c390fb88",
            "created_matter_id",
            "company_id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    job_id: Mapped[str] = mapped_column(
        ForeignKey("matter_bulk_import_jobs.id", ondelete="CASCADE"),
        nullable=False,
    )
    row_number: Mapped[int] = mapped_column(Integer, nullable=False)
    raw_json: Mapped[dict[str, object]] = mapped_column(JSON, nullable=False, default=dict)
    normalized_json: Mapped[dict[str, object]] = mapped_column(JSON, nullable=False, default=dict)
    errors_json: Mapped[list[str]] = mapped_column(JSON, nullable=False, default=list)
    status: Mapped[str] = mapped_column(
        String(24),
        nullable=False,
        default=MatterImportRowStatus.INVALID,
        index=True,
    )
    created_matter_id: Mapped[str | None] = mapped_column(
        ForeignKey("matters.id", ondelete="SET NULL"),
        nullable=True,
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        nullable=False,
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        onupdate=utcnow,
        nullable=False,
    )

    company: Mapped[Any] = relationship("Company")
    job: Mapped[MatterBulkImportJob] = relationship(back_populates="rows")
    created_matter: Mapped[Matter | None] = relationship(foreign_keys=[created_matter_id])


class MatterBulkUpdateOperation(Base):
    """Tenant-scoped audit summary; uploaded file contents are never retained."""

    __tablename__ = "matter_bulk_update_operations"
    __table_args__ = (
        Index("ix_matter_bulk_update_operations_company_created", "company_id", "created_at"),
        ForeignKeyConstraint(
            ["uploader_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_matter_bulk_update_operations_uploader_membership_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        Index(
            "ix_fk_matter_bulk_update_operations_uploader_member_bfd53527",
            "uploader_membership_id",
            "company_id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"), nullable=False
    )
    uploader_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"), nullable=True
    )
    filename: Mapped[str] = mapped_column(String(255), nullable=False)
    format: Mapped[str] = mapped_column(String(8), nullable=False)
    status: Mapped[str] = mapped_column(String(32), nullable=False)
    total_rows: Mapped[int] = mapped_column(Integer, nullable=False)
    changed_rows: Mapped[int] = mapped_column(Integer, nullable=False)
    invalid_rows: Mapped[int] = mapped_column(Integer, nullable=False)
    applied_rows: Mapped[int] = mapped_column(Integer, nullable=False)
    failed_rows: Mapped[int] = mapped_column(Integer, nullable=False)
    row_results_json: Mapped[list[dict]] = mapped_column(JSON, default=list, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )

    uploader_membership: Mapped[Any | None] = relationship(
        "CompanyMembership",
        foreign_keys=[uploader_membership_id],
    )


class Matter(Base):
    __tablename__ = "matters"
    __table_args__ = (
        UniqueConstraint("company_id", "matter_code", name="uq_company_matter_code"),
        UniqueConstraint("id", "company_id", name="uq_matters_id_company_id"),
        Index("ix_matters_company_created_id", "company_id", "created_at", "id"),
        Index("ix_matters_company_updated_id", "company_id", "updated_at", "id"),
        Index(
            "ix_matters_company_active_next_hearing",
            "company_id",
            "is_active",
            "next_hearing_on",
            "matter_code",
            "id",
        ),
        CheckConstraint(
            "(status IN ('disposed', 'closed') AND is_active = false) OR "
            "(status NOT IN ('disposed', 'closed') AND is_active = true)",
            name="ck_matters_status_active_consistent",
        ),
        CheckConstraint(
            "lifecycle_version >= 0",
            name="ck_matters_lifecycle_version_nonnegative",
        ),
        CheckConstraint(
            "access_policy_version >= 0",
            name="ck_matters_access_policy_version_nonnegative",
        ),
        ForeignKeyConstraint(
            ["assignee_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_matters_assignee_membership_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        ForeignKeyConstraint(
            ["next_hearing_updated_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_matters_next_hearing_updated_by_membership_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        ForeignKeyConstraint(
            ["responsible_lawyer_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_matters_responsible_lawyer_membership_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        ForeignKeyConstraint(
            ["team_id", "company_id"],
            ["teams.id", "teams.company_id"],
            name="fk_matters_team_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        Index(
            "ix_fk_matters_assignee_member_d78e22ba",
            "assignee_membership_id",
            "company_id",
        ),
        Index(
            "ix_fk_matters_next_hearing_up_1009cee0",
            "next_hearing_updated_by_membership_id",
            "company_id",
        ),
        Index(
            "ix_fk_matters_responsible_law_6c362fd7",
            "responsible_lawyer_membership_id",
            "company_id",
        ),
        Index(
            "ix_fk_matters_team_id_company_093e2f4a",
            "team_id",
            "company_id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=False,
    )
    assignee_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
    )
    responsible_lawyer_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
    )
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    matter_code: Mapped[str] = mapped_column(String(80), nullable=False)
    matter_type: Mapped[str | None] = mapped_column(String(120), nullable=True)
    client_name: Mapped[str | None] = mapped_column(String(255), nullable=True)
    client_code: Mapped[str | None] = mapped_column(String(80), nullable=True)
    client_contact_number: Mapped[str | None] = mapped_column(String(40), nullable=True)
    client_email: Mapped[str | None] = mapped_column(String(320), nullable=True)
    opposing_party: Mapped[str | None] = mapped_column(String(255), nullable=True)
    opposing_counsel: Mapped[str | None] = mapped_column(String(255), nullable=True)
    status: Mapped[str] = mapped_column(
        String(24),
        nullable=False,
        default=DEFAULT_MATTER_STATUS,
        server_default=DEFAULT_MATTER_STATUS,
    )
    practice_area: Mapped[str] = mapped_column(String(120), nullable=False)
    forum_level: Mapped[str] = mapped_column(String(40), nullable=False)
    court_name: Mapped[str | None] = mapped_column(String(255), nullable=True)
    court_forum_number: Mapped[str | None] = mapped_column(String(120), nullable=True)
    item_number: Mapped[str | None] = mapped_column(String(80), nullable=True)
    judge_name: Mapped[str | None] = mapped_column(String(255), nullable=True)
    case_number: Mapped[str | None] = mapped_column(String(120), nullable=True, index=True)
    temporary_e_case_number: Mapped[str | None] = mapped_column(String(120), nullable=True)
    filing_number: Mapped[str | None] = mapped_column(String(120), nullable=True, index=True)
    filing_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    cnr_number: Mapped[str | None] = mapped_column(String(32), nullable=True, index=True)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    next_hearing_on: Mapped[date | None] = mapped_column(Date, nullable=True)
    next_hearing_source: Mapped[str] = mapped_column(
        String(40),
        nullable=False,
        default=MatterNextHearingSource.UNKNOWN,
        server_default=MatterNextHearingSource.UNKNOWN,
    )
    next_hearing_source_ref_type: Mapped[str | None] = mapped_column(
        String(40),
        nullable=True,
    )
    next_hearing_source_ref_id: Mapped[str | None] = mapped_column(
        String(64),
        nullable=True,
    )
    next_hearing_updated_by_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
    )
    next_hearing_updated_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
    )
    next_hearing_manual_lock: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=False,
        server_default=false(),
    )
    billing_profile_id: Mapped[str | None] = mapped_column(
        ForeignKey("matter_billing_profiles.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    claim_amount_minor: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    claim_currency: Mapped[str] = mapped_column(String(3), nullable=False, default="INR")
    claim_amount_notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    is_active: Mapped[bool] = mapped_column(default=True, nullable=False, server_default=true())
    lifecycle_version: Mapped[int] = mapped_column(
        Integer,
        nullable=False,
        default=0,
        server_default="0",
    )
    # PRD §13.4 / §5.6: when True, only explicit matter_access_grants
    # open the matter; when False (default) every company member with
    # the company-level role can see it. Ethical walls always apply
    # regardless of this flag.
    restricted_access: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False,
        server_default=false(),
    )
    access_policy_version: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    # Phase C-3 (MOD-TS-016): when False (default), an outside-counsel
    # portal user only sees their OWN work-product, time entries, and
    # invoice submissions on this matter. When True, every OC on the
    # matter sees every other OC's submissions. Internal users (firm
    # side) always see everything regardless of this flag.
    oc_cross_visibility_enabled: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=False,
        server_default=false(),
    )
    # PRD §7.1: nullable FK to the master Court table. `court_name`
    # stays as the freeform fallback for courts we haven't catalogued
    # yet, so old matters keep working without a data backfill.
    court_id: Mapped[str | None] = mapped_column(
        ForeignKey("courts.id", ondelete="SET NULL"),
        nullable=True,
            index=True,
)
    forum_catalog_entry_id: Mapped[str | None] = mapped_column(
        ForeignKey("forum_catalog_entries.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    forum_state: Mapped[str | None] = mapped_column(String(120), nullable=True)
    forum_district: Mapped[str | None] = mapped_column(String(120), nullable=True)
    forum_city: Mapped[str | None] = mapped_column(String(120), nullable=True)
    forum_consumer_level: Mapped[str | None] = mapped_column(String(24), nullable=True)
    # Sprint 8c: optional team ownership. When the tenant has
    # team_scoping_enabled=True, visibility for non-owners is gated on
    # team membership. Null means firm-wide (visible to every member
    # with matter access); always null on legacy rows.
    team_id: Mapped[str | None] = mapped_column(
        ForeignKey("teams.id", ondelete="SET NULL"),
        nullable=True,
    )
    # EG-005 (2026-04-23) — cached executive summary so every GET /
    # DOCX / PDF on the summary endpoint stops costing a OpenAI extraction model call.
    # ``executive_summary_json`` holds the serialised
    # MatterExecutiveSummary; ``generated_at`` lets the cache decide
    # if a stale entry is still acceptable; ``model_run_id`` ties the
    # cache row back to the LLM call that produced it for audit.
    executive_summary_json: Mapped[dict | None] = mapped_column(
        JSON,
        nullable=True,
    )
    executive_summary_generated_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
    )
    executive_summary_model_run_id: Mapped[str | None] = mapped_column(
        ForeignKey(
            "model_runs.id",
            name="matters_executive_summary_model_run_id_fkey",
            ondelete="SET NULL",
            use_alter=True,
        ),
        nullable=True,
        index=True,
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        nullable=False,
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        onupdate=utcnow,
        nullable=False,
    )

    company: Mapped[Any] = relationship("Company", back_populates="matters")
    assignee_membership: Mapped[Any | None] = relationship(
        "CompanyMembership",
        back_populates="assigned_matters",
        foreign_keys=[assignee_membership_id],
    )
    responsible_lawyer_membership: Mapped[Any | None] = relationship(
        "CompanyMembership",
        foreign_keys=[responsible_lawyer_membership_id],
    )
    next_hearing_updated_by_membership: Mapped[Any | None] = relationship(
        "CompanyMembership",
        foreign_keys=[next_hearing_updated_by_membership_id],
    )
    billing_profile: Mapped[MatterBillingProfile | None] = relationship(
        foreign_keys=[billing_profile_id],
    )
    forum_catalog_entry: Mapped[ForumCatalogEntry | None] = relationship(
        foreign_keys=[forum_catalog_entry_id]
    )
    tasks: Mapped[list[MatterTask]] = relationship(
        back_populates="matter",
        cascade="all, delete-orphan",
        foreign_keys="MatterTask.matter_id",
    )
    notes: Mapped[list[MatterNote]] = relationship(
        back_populates="matter",
        cascade="all, delete-orphan",
        order_by="desc(MatterNote.created_at), desc(MatterNote.id)",
    )
    hearings: Mapped[list[MatterHearing]] = relationship(
        back_populates="matter",
        cascade="all, delete-orphan",
        foreign_keys="MatterHearing.matter_id",
    )
    conflict_checks: Mapped[list[MatterConflictCheck]] = relationship(
        back_populates="matter",
        cascade="all, delete-orphan",
    )
    activity_events: Mapped[list[MatterActivity]] = relationship(
        back_populates="matter",
        cascade="all, delete-orphan",
        order_by="desc(MatterActivity.created_at)",
    )
    tag_assignments: Mapped[list[MatterTagAssignment]] = relationship(
        back_populates="matter",
        primaryjoin="Matter.id == MatterTagAssignment.matter_id",
        foreign_keys="[MatterTagAssignment.matter_id]",
        cascade="all, delete-orphan",
        order_by="asc(MatterTagAssignment.created_at)",
    )
    cause_list_entries: Mapped[list[MatterCauseListEntry]] = relationship(
        back_populates="matter",
        cascade="all, delete-orphan",
        order_by="desc(MatterCauseListEntry.listing_date), desc(MatterCauseListEntry.created_at)",
    )
    court_orders: Mapped[list[MatterCourtOrder]] = relationship(
        back_populates="matter",
        cascade="all, delete-orphan",
        order_by="desc(MatterCourtOrder.order_date), desc(MatterCourtOrder.created_at)",
    )
    court_sync_runs: Mapped[list[MatterCourtSyncRun]] = relationship(
        back_populates="matter",
        cascade="all, delete-orphan",
        order_by="desc(MatterCourtSyncRun.started_at)",
    )
    court_sync_jobs: Mapped[list[MatterCourtSyncJob]] = relationship(
        back_populates="matter",
        cascade="all, delete-orphan",
        order_by="desc(MatterCourtSyncJob.queued_at)",
        overlaps="company,court_sync_jobs",
    )
    attachments: Mapped[list[MatterAttachment]] = relationship(
        back_populates="matter",
        cascade="all, delete-orphan",
        order_by="desc(MatterAttachment.created_at)",
    )
    time_entries: Mapped[list[MatterTimeEntry]] = relationship(
        back_populates="matter",
        cascade="all, delete-orphan",
        order_by="desc(MatterTimeEntry.work_date), desc(MatterTimeEntry.created_at)",
    )
    invoices: Mapped[list[MatterInvoice]] = relationship(
        back_populates="matter",
        cascade="all, delete-orphan",
        order_by="desc(MatterInvoice.created_at)",
    )
    compliance_extraction_runs: Mapped[list[MatterComplianceExtractionRun]] = relationship(
        back_populates="matter",
        cascade="all, delete-orphan",
        order_by="desc(MatterComplianceExtractionRun.created_at)",
    )
    compliance_items: Mapped[list[MatterComplianceItem]] = relationship(
        back_populates="matter",
        cascade="all, delete-orphan",
        order_by=(
            "MatterComplianceItem.due_on.asc().nulls_last(), MatterComplianceItem.created_at.desc()"
        ),
    )
    next_hearing_history: Mapped[list[MatterNextHearingHistory]] = relationship(
        back_populates="matter",
        cascade="all, delete-orphan",
        foreign_keys="MatterNextHearingHistory.matter_id",
        order_by="desc(MatterNextHearingHistory.created_at)",
    )
    next_hearing_suggestions: Mapped[list[MatterNextHearingSuggestion]] = relationship(
        back_populates="matter",
        cascade="all, delete-orphan",
        foreign_keys="MatterNextHearingSuggestion.matter_id",
        order_by="desc(MatterNextHearingSuggestion.created_at)",
    )
    linked_contracts: Mapped[list[Any]] = relationship(
        "Contract",
        back_populates="linked_matter",
        foreign_keys="Contract.linked_matter_id",
    )
    client_assignments: Mapped[list[MatterClientAssignment]] = relationship(
        back_populates="matter",
        cascade="all, delete-orphan",
    )
    outside_counsel_assignments: Mapped[list[MatterOutsideCounselAssignment]] = relationship(
        back_populates="matter",
        cascade="all, delete-orphan",
        order_by="desc(MatterOutsideCounselAssignment.updated_at)",
        overlaps="company,outside_counsel_assignments",
    )
    outside_counsel_spend_records: Mapped[list[OutsideCounselSpendRecord]] = relationship(
        back_populates="matter",
        cascade="all, delete-orphan",
        order_by="desc(OutsideCounselSpendRecord.updated_at)",
        overlaps="company,outside_counsel_spend_records",
    )
    drafting_data_fields: Mapped[list[Any]] = relationship(
        "DraftingDataExtractionField",
        back_populates="matter",
        cascade="all, delete-orphan",
        order_by="DraftingDataExtractionField.created_at.desc()",
        overlaps="company",
    )


class MatterTag(Base):
    __tablename__ = "matter_tags"
    __table_args__ = (
        UniqueConstraint("company_id", "slug", name="uq_matter_tags_company_slug"),
        ForeignKeyConstraint(
            ["created_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_matter_tags_created_by_membership_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        Index(
            "ix_fk_matter_tags_created_by_memb_648e3697",
            "created_by_membership_id",
            "company_id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=False,
    )
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    slug: Mapped[str] = mapped_column(String(120), nullable=False)
    color_key: Mapped[str | None] = mapped_column(String(40), nullable=True)
    created_by_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        nullable=False,
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        onupdate=utcnow,
        nullable=False,
    )

    company: Mapped[Any] = relationship("Company")
    created_by_membership: Mapped[Any | None] = relationship(
        "CompanyMembership",
        foreign_keys=[created_by_membership_id],
    )
    assignments: Mapped[list[MatterTagAssignment]] = relationship(
        back_populates="tag",
        cascade="all, delete-orphan",
    )


class MatterTagAssignment(Base):
    __tablename__ = "matter_tag_assignments"
    __table_args__ = (
        ForeignKeyConstraint(
            ["matter_id", "company_id"],
            ["matters.id", "matters.company_id"],
            name="fk_matter_tag_assignments_matter_company",
            ondelete="CASCADE",
        ),
        UniqueConstraint("matter_id", "tag_id", name="uq_matter_tag_assignment"),
        ForeignKeyConstraint(
            ["created_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_matter_tag_assignments_created_by_membership_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        Index(
            "ix_fk_matter_tag_assignments_created_by_memb_1312b529",
            "created_by_membership_id",
            "company_id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    matter_id: Mapped[str] = mapped_column(String(36), nullable=False)
    tag_id: Mapped[str] = mapped_column(
        ForeignKey("matter_tags.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    source: Mapped[str] = mapped_column(String(24), nullable=False, default="manual")
    created_by_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        nullable=False,
    )

    company: Mapped[Any] = relationship("Company")
    matter: Mapped[Matter] = relationship(
        back_populates="tag_assignments",
        primaryjoin="Matter.id == MatterTagAssignment.matter_id",
        foreign_keys="[MatterTagAssignment.matter_id]",
    )
    tag: Mapped[MatterTag] = relationship(back_populates="assignments")
    created_by_membership: Mapped[Any | None] = relationship(
        "CompanyMembership",
        foreign_keys=[created_by_membership_id],
    )


class MatterNote(Base):
    __tablename__ = "matter_notes"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    matter_id: Mapped[str] = mapped_column(
        ForeignKey("matters.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    author_membership_id: Mapped[str] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    body: Mapped[str] = mapped_column(Text, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        nullable=False,
    )

    matter: Mapped[Matter] = relationship(back_populates="notes")
    author_membership: Mapped[Any] = relationship(
        "CompanyMembership", back_populates="authored_notes"
    )


class MatterFileQAEntry(Base):
    __tablename__ = "matter_file_qa_entries"
    __table_args__ = (
        ForeignKeyConstraint(
            ["matter_id", "company_id"],
            ["matters.id", "matters.company_id"],
            name="fk_matter_file_qa_entries_matter_company",
            ondelete="CASCADE",
        ),
        CheckConstraint(
            "answer_status IN ("
            "'answered', 'partial_answer', 'insufficient_evidence', "
            "'processing_required', 'no_documents', 'error'"
            ")",
            name="ck_matter_file_qa_entries_answer_status",
        ),
        CheckConstraint(
            "answer_mode IN ("
            "'direct', 'summary', 'sections', 'allegations', "
            "'evidence', 'chronology', 'gaps'"
            ")",
            name="ck_matter_file_qa_entries_answer_mode",
        ),
        CheckConstraint(
            "confidence IN ('high', 'medium', 'low', 'insufficient')",
            name="ck_matter_file_qa_entries_confidence",
        ),
        ForeignKeyConstraint(
            ["actor_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_matter_file_qa_entries_actor_membership_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        Index(
            "ix_fk_matter_file_qa_entries_actor_membershi_b91b971c",
            "actor_membership_id",
            "company_id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    matter_id: Mapped[str] = mapped_column(String(36), nullable=False)
    actor_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
    )
    question: Mapped[str] = mapped_column(Text, nullable=False)
    answer_status: Mapped[str] = mapped_column(String(32), nullable=False, index=True)
    answer: Mapped[str | None] = mapped_column(Text, nullable=True)
    confidence: Mapped[str] = mapped_column(String(16), nullable=False)
    answer_mode: Mapped[str] = mapped_column(String(32), nullable=False, index=True)
    sources_json: Mapped[list] = mapped_column(JSON, nullable=False, default=list)
    structured_items_json: Mapped[list] = mapped_column(JSON, nullable=False, default=list)
    limitations_json: Mapped[list] = mapped_column(JSON, nullable=False, default=list)
    model_run_id: Mapped[str | None] = mapped_column(
        ForeignKey("model_runs.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    exported_note_id: Mapped[str | None] = mapped_column(
        ForeignKey("matter_notes.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    exported_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        nullable=False,
        index=True,
    )


class MatterTask(Base):
    __tablename__ = "matter_tasks"
    __table_args__ = (
        ForeignKeyConstraint(
            ["matter_id", "company_id"],
            ["matters.id", "matters.company_id"],
            name="fk_matter_task_matter_company",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["ip_docket_id", "company_id"],
            ["ip_docket_records.id", "ip_docket_records.company_id"],
            name="fk_matter_task_ip_docket_company",
            ondelete="CASCADE",
        ),
        UniqueConstraint("id", "company_id", name="uq_matter_task_id_company"),
        CheckConstraint(
            "(CASE WHEN matter_id IS NOT NULL THEN 1 ELSE 0 END + "
            "CASE WHEN ip_docket_id IS NOT NULL THEN 1 ELSE 0 END) = 1",
            name="ck_matter_task_exactly_one_target",
        ),
        ForeignKeyConstraint(
            [
                "neutralized_by_ip_lifecycle_event_id",
                "company_id",
                "ip_docket_id",
                "neutralized_by_ip_lifecycle_version",
            ],
            [
                "ip_docket_events.id",
                "ip_docket_events.company_id",
                "ip_docket_events.docket_id",
                "ip_docket_events.resulting_lifecycle_version",
            ],
            name="fk_matter_task_neutralized_event_company",
            ondelete="RESTRICT",
        ),
        CheckConstraint(
            "(neutralized_by_ip_lifecycle_event_id IS NULL AND "
            "neutralized_by_ip_lifecycle_version IS NULL AND neutralized_at IS NULL) OR "
            "(neutralized_by_ip_lifecycle_event_id IS NOT NULL AND "
            "neutralized_by_ip_lifecycle_version IS NOT NULL AND neutralized_at IS NOT NULL "
            "AND company_id IS NOT NULL)",
            name="ck_matter_task_ip_lifecycle_provenance_complete",
        ),
        CheckConstraint(
            "neutralized_by_ip_lifecycle_version IS NULL OR "
            "neutralized_by_ip_lifecycle_version > 0",
            name="ck_matter_task_ip_lifecycle_version_positive",
        ),
        CheckConstraint(
            "neutralized_by_ip_lifecycle_event_id IS NULL OR status = 'cancelled'",
            name="ck_matter_task_ip_lifecycle_terminal_state",
        ),
        CheckConstraint(
            "neutralized_by_ip_lifecycle_event_id IS NULL OR ip_docket_id IS NOT NULL",
            name="ck_matter_task_ip_lifecycle_provenance_target",
        ),
        Index(
            "ix_matter_tasks_ip_lifecycle_event",
            "neutralized_by_ip_lifecycle_event_id",
            "company_id",
            "ip_docket_id",
            "neutralized_by_ip_lifecycle_version",
        ),
        Index("ix_fk_matter_tasks_matter_id_compa_661bcc82", "matter_id", "company_id"),
        Index("ix_fk_matter_tasks_ip_docket_id_co_ce31dbc4", "ip_docket_id", "company_id"),
        ForeignKeyConstraint(
            ["created_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_matter_tasks_created_by_membership_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        ForeignKeyConstraint(
            ["owner_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_matter_tasks_owner_membership_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        Index(
            "ix_fk_matter_tasks_created_by_memb_5519fde1",
            "created_by_membership_id",
            "company_id",
        ),
        Index(
            "ix_fk_matter_tasks_owner_membershi_3a16c7ff",
            "owner_membership_id",
            "company_id",
        ),
        Index(
            "ix_matter_tasks_company_status_due",
            "company_id",
            "status",
            "due_on",
            "id",
        ),
        Index(
            "ix_matter_tasks_company_due",
            "company_id",
            "due_on",
            "id",
        ),
        Index(
            "ix_matter_tasks_matter_status_due",
            "matter_id",
            "status",
            "due_on",
            "id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str | None] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"), nullable=True
    )
    matter_id: Mapped[str | None] = mapped_column(
        ForeignKey("matters.id", ondelete="CASCADE"),
        nullable=True,
    )
    ip_docket_id: Mapped[str | None] = mapped_column(
        ForeignKey("ip_docket_records.id", ondelete="CASCADE"),
        nullable=True,
    )
    created_by_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
    )
    owner_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
    )
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    due_on: Mapped[date | None] = mapped_column(Date, nullable=True)
    status: Mapped[str] = mapped_column(
        String(24),
        nullable=False,
        default=MatterTaskStatus.TODO,
    )
    priority: Mapped[str] = mapped_column(
        String(24),
        nullable=False,
        default=MatterTaskPriority.MEDIUM,
    )
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    cancelled_by_matter_disposal: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=False,
        server_default=false(),
    )
    neutralized_by_ip_lifecycle_event_id: Mapped[str | None] = mapped_column(
        String(36), nullable=True
    )
    neutralized_by_ip_lifecycle_version: Mapped[int | None] = mapped_column(Integer, nullable=True)
    neutralized_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        nullable=False,
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        onupdate=utcnow,
        nullable=False,
    )

    matter: Mapped[Matter | None] = relationship(back_populates="tasks", foreign_keys=[matter_id])
    created_by_membership: Mapped[Any | None] = relationship(
        "CompanyMembership",
        back_populates="created_tasks",
        foreign_keys=[created_by_membership_id],
    )
    owner_membership: Mapped[Any | None] = relationship(
        "CompanyMembership",
        back_populates="owned_tasks",
        foreign_keys=[owner_membership_id],
    )


class MatterConflictCheck(Base):
    """Optional conflict-of-interest review for a matter (PG-001).

    May be run when a matter is created or during a client engagement.
    Service scans existing client names and matter client/opposing-party
    names for overlap and persists candidate matches as a JSON column.
    Partner reviews and records `cleared`, `conflicted`, or `waived`. The
    matter cockpit presents the latest result as an advisory workflow;
    conflict-check state does not control the Matter lifecycle.
    """

    __tablename__ = "matter_conflict_checks"
    __table_args__ = (
        ForeignKeyConstraint(
            ["matter_id", "company_id"],
            ["matters.id", "matters.company_id"],
            name="fk_matter_conflict_checks_matter_company",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["ran_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_matter_conflict_checks_ran_by_membership_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        ForeignKeyConstraint(
            ["resolved_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_matter_conflict_checks_resolved_by_membership_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        Index(
            "ix_fk_matter_conflict_checks_ran_by_membersh_72759ec1",
            "ran_by_membership_id",
            "company_id",
        ),
        Index(
            "ix_fk_matter_conflict_checks_resolved_by_mem_10f3c751",
            "resolved_by_membership_id",
            "company_id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    matter_id: Mapped[str] = mapped_column(String(36), nullable=False)
    ran_by_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
)
    matter_lifecycle_version: Mapped[int] = mapped_column(
        Integer,
        nullable=False,
        default=0,
        server_default="0",
    )
    opposing_party_name: Mapped[str] = mapped_column(String(255), nullable=False)
    related_party_names_json: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
    candidates_json: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
    status: Mapped[str] = mapped_column(
        String(24),
        nullable=False,
        default=MatterConflictCheckStatus.PENDING,
    )
    resolution_note: Mapped[str | None] = mapped_column(Text, nullable=True)
    resolved_by_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
)
    resolved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    ran_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        nullable=False,
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        nullable=False,
    )

    matter: Mapped[Matter] = relationship(back_populates="conflict_checks")


class MatterHearing(Base):
    __tablename__ = "matter_hearings"
    __table_args__ = (
        ForeignKeyConstraint(
            ["matter_id", "company_id"],
            ["matters.id", "matters.company_id"],
            name="fk_matter_hearing_matter_company",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["ip_docket_id", "company_id"],
            ["ip_docket_records.id", "ip_docket_records.company_id"],
            name="fk_matter_hearing_ip_docket_company",
            ondelete="CASCADE",
        ),
        UniqueConstraint("id", "company_id", name="uq_matter_hearing_id_company"),
        CheckConstraint(
            "(CASE WHEN matter_id IS NOT NULL THEN 1 ELSE 0 END + "
            "CASE WHEN ip_docket_id IS NOT NULL THEN 1 ELSE 0 END) = 1",
            name="ck_matter_hearing_exactly_one_target",
        ),
        ForeignKeyConstraint(
            [
                "neutralized_by_ip_lifecycle_event_id",
                "company_id",
                "ip_docket_id",
                "neutralized_by_ip_lifecycle_version",
            ],
            [
                "ip_docket_events.id",
                "ip_docket_events.company_id",
                "ip_docket_events.docket_id",
                "ip_docket_events.resulting_lifecycle_version",
            ],
            name="fk_matter_hearing_neutralized_event_company",
            ondelete="RESTRICT",
        ),
        CheckConstraint(
            "(neutralized_by_ip_lifecycle_event_id IS NULL AND "
            "neutralized_by_ip_lifecycle_version IS NULL AND neutralized_at IS NULL) OR "
            "(neutralized_by_ip_lifecycle_event_id IS NOT NULL AND "
            "neutralized_by_ip_lifecycle_version IS NOT NULL AND neutralized_at IS NOT NULL "
            "AND company_id IS NOT NULL)",
            name="ck_matter_hearing_ip_lifecycle_provenance_complete",
        ),
        CheckConstraint(
            "neutralized_by_ip_lifecycle_version IS NULL OR "
            "neutralized_by_ip_lifecycle_version > 0",
            name="ck_matter_hearing_ip_lifecycle_version_positive",
        ),
        CheckConstraint(
            "neutralized_by_ip_lifecycle_event_id IS NULL OR status = 'cancelled'",
            name="ck_matter_hearing_ip_lifecycle_terminal_state",
        ),
        CheckConstraint(
            "neutralized_by_ip_lifecycle_event_id IS NULL OR ip_docket_id IS NOT NULL",
            name="ck_matter_hearing_ip_lifecycle_provenance_target",
        ),
        Index(
            "ix_matter_hearings_ip_lifecycle_event",
            "neutralized_by_ip_lifecycle_event_id",
            "company_id",
            "ip_docket_id",
            "neutralized_by_ip_lifecycle_version",
        ),
        Index("ix_fk_matter_hearings_matter_id_compa_d952f484", "matter_id", "company_id"),
        Index("ix_fk_matter_hearings_ip_docket_id_co_f0fd09c3", "ip_docket_id", "company_id"),
        ForeignKeyConstraint(
            ["responsible_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_matter_hearings_responsible_membership_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        Index(
            "ix_fk_matter_hearings_responsible_mem_e56c730c",
            "responsible_membership_id",
            "company_id",
        ),
        Index(
            "ix_matter_hearings_company_hearing_on",
            "company_id",
            "hearing_on",
            "id",
        ),
        Index(
            "ix_matter_hearings_company_status_hearing_on",
            "company_id",
            "status",
            "hearing_on",
            "id",
        ),
        Index(
            "ix_matter_hearings_matter_hearing_on",
            "matter_id",
            "hearing_on",
            "id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str | None] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"), nullable=True
    )
    matter_id: Mapped[str | None] = mapped_column(
        ForeignKey("matters.id", ondelete="CASCADE"),
        nullable=True,
    )
    ip_docket_id: Mapped[str | None] = mapped_column(
        ForeignKey("ip_docket_records.id", ondelete="CASCADE"),
        nullable=True,
    )
    hearing_on: Mapped[date] = mapped_column(Date, nullable=False)
    time_status: Mapped[str] = mapped_column(
        String(24), nullable=False, default="time_not_published"
    )
    hearing_time: Mapped[time | None] = mapped_column(Time, nullable=True)
    session_label: Mapped[str | None] = mapped_column(String(80), nullable=True)
    timezone: Mapped[str] = mapped_column(String(64), nullable=False, default="Asia/Kolkata")
    reminder_policy_json: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    hearing_mode: Mapped[str | None] = mapped_column(String(32), nullable=True)
    location_text: Mapped[str | None] = mapped_column(String(500), nullable=True)
    meeting_url: Mapped[str | None] = mapped_column(String(2048), nullable=True)
    attendee_membership_ids_json: Mapped[list[str] | None] = mapped_column(JSON, nullable=True)
    source: Mapped[str] = mapped_column(String(40), nullable=False, default="manual")
    source_ref_type: Mapped[str | None] = mapped_column(String(40), nullable=True)
    source_ref_id: Mapped[str | None] = mapped_column(String(120), nullable=True)
    responsible_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"), nullable=True
    )
    forum_name: Mapped[str] = mapped_column(String(255), nullable=False)
    court_number: Mapped[str | None] = mapped_column(String(120), nullable=True)
    item_number: Mapped[str | None] = mapped_column(String(80), nullable=True)
    judge_name: Mapped[str | None] = mapped_column(String(255), nullable=True)
    purpose: Mapped[str] = mapped_column(String(255), nullable=False)
    status: Mapped[str] = mapped_column(
        String(24),
        nullable=False,
        default=MatterHearingStatus.SCHEDULED,
    )
    outcome_note: Mapped[str | None] = mapped_column(Text, nullable=True)
    cause_list_notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    cancelled_by_matter_disposal: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=False,
        server_default=false(),
    )
    neutralized_by_ip_lifecycle_event_id: Mapped[str | None] = mapped_column(
        String(36), nullable=True
    )
    neutralized_by_ip_lifecycle_version: Mapped[int | None] = mapped_column(Integer, nullable=True)
    neutralized_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        nullable=False,
    )

    matter: Mapped[Matter | None] = relationship(
        back_populates="hearings", foreign_keys=[matter_id]
    )
    reminders: Mapped[list[HearingReminder]] = relationship(
        back_populates="hearing",
        cascade="all, delete-orphan",
        order_by="HearingReminder.scheduled_for",
    )


class HearingReminder(Base):
    """Durable record of one reminder we intend to send for a hearing.

    Rows are created by ``services.hearing_reminders.schedule_reminders``
    when a ``MatterHearing`` is inserted or rescheduled. A worker
    (``caseops-send-hearing-reminders``) polls for ``QUEUED`` rows
    whose ``scheduled_for`` has passed and dispatches them via the
    configured channel.

    Persisting the intent separately from the delivery lets us
    dark-launch the feature: rows accumulate in production even when
    the provider isn't configured, so flipping the feature flag on
    starts delivering immediately without a backfill. See
    ``memory/feedback_fix_vs_mitigation.md`` for why this is the
    shape we want — reminders the user CAN'T yet receive are still
    reminders the system intends to send.
    """

    __tablename__ = "hearing_reminders"
    __table_args__ = (
        Index(
            "ix_hearing_reminder_company_hearing_generation",
            "company_id",
            "hearing_id",
            "schedule_generation",
        ),
        UniqueConstraint(
            "hearing_id",
            "recipient_membership_id",
            "channel",
            "scheduled_for",
            "schedule_generation",
            name="uq_hearing_reminders_recipient_channel_time_generation",
        ),
        ForeignKeyConstraint(
            ["hearing_id", "company_id"],
            ["matter_hearings.id", "matter_hearings.company_id"],
            name="fk_hearing_reminders_hearing_company",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["matter_id", "company_id"],
            ["matters.id", "matters.company_id"],
            name="fk_hearing_reminder_matter_company",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["ip_docket_id", "company_id"],
            ["ip_docket_records.id", "ip_docket_records.company_id"],
            name="fk_hearing_reminder_ip_docket_company",
            ondelete="CASCADE",
        ),
        CheckConstraint(
            "(CASE WHEN matter_id IS NOT NULL THEN 1 ELSE 0 END + "
            "CASE WHEN ip_docket_id IS NOT NULL THEN 1 ELSE 0 END) = 1",
            name="ck_hearing_reminder_exactly_one_target",
        ),
        ForeignKeyConstraint(
            [
                "neutralized_by_ip_lifecycle_event_id",
                "company_id",
                "ip_docket_id",
                "neutralized_by_ip_lifecycle_version",
            ],
            [
                "ip_docket_events.id",
                "ip_docket_events.company_id",
                "ip_docket_events.docket_id",
                "ip_docket_events.resulting_lifecycle_version",
            ],
            name="fk_hearing_reminder_neutralized_event_company",
            ondelete="RESTRICT",
        ),
        CheckConstraint(
            "(neutralized_by_ip_lifecycle_event_id IS NULL AND "
            "neutralized_by_ip_lifecycle_version IS NULL AND neutralized_at IS NULL) OR "
            "(neutralized_by_ip_lifecycle_event_id IS NOT NULL AND "
            "neutralized_by_ip_lifecycle_version IS NOT NULL AND neutralized_at IS NOT NULL "
            "AND company_id IS NOT NULL)",
            name="ck_hearing_reminder_ip_lifecycle_provenance_complete",
        ),
        CheckConstraint(
            "neutralized_by_ip_lifecycle_version IS NULL OR "
            "neutralized_by_ip_lifecycle_version > 0",
            name="ck_hearing_reminder_ip_lifecycle_version_positive",
        ),
        CheckConstraint(
            "neutralized_by_ip_lifecycle_event_id IS NULL OR status = 'cancelled'",
            name="ck_hearing_reminder_ip_lifecycle_terminal_state",
        ),
        CheckConstraint(
            "neutralized_by_ip_lifecycle_event_id IS NULL OR ip_docket_id IS NOT NULL",
            name="ck_hearing_reminder_ip_lifecycle_provenance_target",
        ),
        Index(
            "ix_hearing_reminders_ip_lifecycle_event",
            "neutralized_by_ip_lifecycle_event_id",
            "company_id",
            "ip_docket_id",
            "neutralized_by_ip_lifecycle_version",
        ),
        Index("ix_hearing_reminders_queue_pull", "status", "scheduled_for"),
        ForeignKeyConstraint(
            ["recipient_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_hearing_reminders_recipient_membership_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        Index(
            "ix_fk_hearing_reminders_recipient_membe_8ec39be1",
            "recipient_membership_id",
            "company_id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=False,
    )
    matter_id: Mapped[str | None] = mapped_column(
        String(36),
        nullable=True,
    )
    ip_docket_id: Mapped[str | None] = mapped_column(
        String(36),
        nullable=True,
    )
    hearing_id: Mapped[str] = mapped_column(String(36), nullable=False)
    recipient_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
)
    recipient_email: Mapped[str | None] = mapped_column(String(320), nullable=True)
    recipient_phone: Mapped[str | None] = mapped_column(String(40), nullable=True)
    channel: Mapped[str] = mapped_column(
        String(16),
        nullable=False,
        default=HearingReminderChannel.EMAIL,
    )
    scheduled_for: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        index=True,
    )
    schedule_generation: Mapped[int] = mapped_column(
        Integer,
        nullable=False,
        default=1,
        server_default="1",
    )
    status: Mapped[str] = mapped_column(
        String(16),
        nullable=False,
        default=HearingReminderStatus.QUEUED,
    )
    provider: Mapped[str | None] = mapped_column(String(32), nullable=True)
    provider_message_id: Mapped[str | None] = mapped_column(String(120), nullable=True)
    last_error: Mapped[str | None] = mapped_column(Text, nullable=True)
    attempts: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    sent_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    delivered_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    neutralized_by_ip_lifecycle_event_id: Mapped[str | None] = mapped_column(
        String(36), nullable=True
    )
    neutralized_by_ip_lifecycle_version: Mapped[int | None] = mapped_column(Integer, nullable=True)
    neutralized_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        nullable=False,
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        onupdate=utcnow,
        nullable=False,
    )

    hearing: Mapped[MatterHearing] = relationship(back_populates="reminders")


class HearingReminderDeliveryIntent(Base):
    """Compatibility lineage from a legacy schedule row to durable delivery truth."""

    __tablename__ = "hearing_reminder_delivery_intents"
    __table_args__ = (
        UniqueConstraint("hearing_reminder_id", "intent_id", name="uq_hearing_reminder_intent"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    hearing_reminder_id: Mapped[str] = mapped_column(
        ForeignKey("hearing_reminders.id", ondelete="CASCADE"), nullable=False
    )
    intent_id: Mapped[str] = mapped_column(
        ForeignKey("notification_delivery_intents.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    is_primary: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=false()
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )


class TrackedCase(Base):
    __tablename__ = "tracked_cases"
    __table_args__ = (
        UniqueConstraint("id", "company_id", name="uq_tracked_case_id_company"),
        UniqueConstraint(
            "company_id",
            "provider",
            "identity_key",
            name="uq_tracked_cases_provider_identity",
        ),
        Index(
            "ix_tracked_cases_company_next_hearing",
            "company_id",
            "next_hearing_on",
            "id",
        ),
        Index(
            "ix_tracked_cases_company_norm_cnr",
            "company_id",
            "normalized_cnr_number",
        ),
        Index(
            "ix_tracked_cases_company_freshness_refresh",
            "company_id",
            "provider_freshness_status",
            "next_provider_refresh_at",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=False,
    )
    provider: Mapped[str] = mapped_column(String(40), nullable=False, index=True)
    identity_key: Mapped[str] = mapped_column(String(260), nullable=False, index=True)
    cnr_number: Mapped[str | None] = mapped_column(String(32), nullable=True, index=True)
    normalized_cnr_number: Mapped[str | None] = mapped_column(
        String(32),
        nullable=True,
        index=True,
    )
    case_number: Mapped[str | None] = mapped_column(String(120), nullable=True)
    normalized_case_number: Mapped[str | None] = mapped_column(
        String(120),
        nullable=True,
        index=True,
    )
    court_code: Mapped[str | None] = mapped_column(String(80), nullable=True, index=True)
    court_name: Mapped[str | None] = mapped_column(String(255), nullable=True)
    case_title: Mapped[str] = mapped_column(String(500), nullable=False)
    party_names_json: Mapped[list[str] | None] = mapped_column(JSON, nullable=True)
    current_status: Mapped[str | None] = mapped_column(String(160), nullable=True)
    current_stage: Mapped[str | None] = mapped_column(String(160), nullable=True)
    next_hearing_on: Mapped[date | None] = mapped_column(Date, nullable=True, index=True)
    last_snapshot_hash: Mapped[str | None] = mapped_column(String(64), nullable=True)
    last_provider_checked_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
        index=True,
    )
    last_provider_attempted_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True, index=True
    )
    last_provider_successful_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True, index=True
    )
    next_provider_refresh_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True, index=True
    )
    provider_freshness_status: Mapped[str] = mapped_column(
        String(24), nullable=False, default="never_succeeded", index=True
    )
    last_response_class: Mapped[str | None] = mapped_column(String(32), nullable=True)
    last_operation_id: Mapped[str | None] = mapped_column(String(36), nullable=True, index=True)
    quarantined_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    quarantine_reason_redacted: Mapped[str | None] = mapped_column(Text, nullable=True)
    last_provider_refresh_requested_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
    )
    last_error: Mapped[str | None] = mapped_column(Text, nullable=True)
    metadata_json: Mapped[dict | None] = mapped_column(jsonb_type(), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        nullable=False,
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        onupdate=utcnow,
        nullable=False,
    )

    company: Mapped[Any] = relationship("Company")
    bookmarks: Mapped[list[TrackedCaseBookmark]] = relationship(
        back_populates="tracked_case",
        cascade="all, delete-orphan",
        overlaps="company,created_by_membership",
    )
    updates: Mapped[list[TrackedCaseUpdate]] = relationship(
        back_populates="tracked_case",
        cascade="all, delete-orphan",
        overlaps="company",
    )
    provider_operations: Mapped[list[TrackedCaseProviderOperation]] = relationship(
        back_populates="tracked_case", cascade="all, delete-orphan"
    )
    provider_snapshots: Mapped[list[TrackedCaseProviderSnapshot]] = relationship(
        back_populates="tracked_case", cascade="all, delete-orphan"
    )


class TrackedCaseBookmark(Base):
    __tablename__ = "tracked_case_bookmarks"
    __table_args__ = (
        ForeignKeyConstraint(
            ["tracked_case_id", "company_id"],
            ["tracked_cases.id", "tracked_cases.company_id"],
            name="fk_tracked_case_bookmarks_tracked_case_company",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["created_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_tracked_case_bookmarks_creator_company",
            ondelete="CASCADE",
        ),
        Index(
            "ix_tracking_bookmarks_company_matter_active", "company_id", "matter_id", "is_archived"
        ),
        Index(
            "ix_tracked_case_bookmarks_company_archived_updated",
            "company_id",
            "is_archived",
            "updated_at",
            "id",
        ),
        UniqueConstraint(
            "company_id",
            "tracked_case_id",
            "created_by_membership_id",
            "active_scope_key",
            name="uq_tracked_case_bookmarks_active_scope",
        ),
        ForeignKeyConstraint(
            ["matter_id", "company_id"],
            ["matters.id", "matters.company_id"],
            name="fk_tracked_case_bookmarks_matter_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=False,
    )
    tracked_case_id: Mapped[str] = mapped_column(
        String(36),
        nullable=False,
        index=True,
    )
    created_by_membership_id: Mapped[str] = mapped_column(String(36), nullable=False)
    matter_id: Mapped[str | None] = mapped_column(
        ForeignKey("matters.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    scope_key: Mapped[str] = mapped_column(String(80), nullable=False, index=True)
    active_scope_key: Mapped[str | None] = mapped_column(String(80), nullable=True, index=True)
    name: Mapped[str | None] = mapped_column(String(160), nullable=True)
    notification_enabled: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True,
        server_default=true(),
    )
    is_archived: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, index=True,
        server_default=false(),
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        nullable=False,
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        onupdate=utcnow,
        nullable=False,
    )
    archived_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    company: Mapped[Any] = relationship(
        "Company",
        overlaps="bookmarks,created_by_membership,tracked_case",
    )
    tracked_case: Mapped[TrackedCase] = relationship(
        back_populates="bookmarks",
        overlaps="company,created_by_membership",
    )
    created_by_membership: Mapped[Any] = relationship(
        "CompanyMembership",
        overlaps="bookmarks,company,tracked_case",
    )
    matter: Mapped[Matter | None] = relationship("Matter", foreign_keys=[matter_id])


class TrackedCaseUpdate(Base):
    __tablename__ = "tracked_case_updates"
    __table_args__ = (
        ForeignKeyConstraint(
            ["tracked_case_id", "company_id"],
            ["tracked_cases.id", "tracked_cases.company_id"],
            name="fk_tracked_case_updates_tracked_case_company",
            ondelete="CASCADE",
        ),
        UniqueConstraint(
            "tracked_case_id",
            "source_record_key",
            "update_type",
            name="uq_tracked_case_updates_source",
        ),
        Index(
            "ix_tracked_case_updates_company_order_date",
            "company_id",
            "order_date",
            "id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=False,
    )
    tracked_case_id: Mapped[str] = mapped_column(String(36), nullable=False)
    update_type: Mapped[str] = mapped_column(String(40), nullable=False, index=True)
    source_record_key: Mapped[str] = mapped_column(String(200), nullable=False, index=True)
    title: Mapped[str] = mapped_column(String(500), nullable=False)
    summary: Mapped[str | None] = mapped_column(Text, nullable=True)
    ai_summary_json: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    source_url: Mapped[str | None] = mapped_column(String(800), nullable=True)
    source_text: Mapped[str | None] = mapped_column(Text, nullable=True)
    source_text_sha256: Mapped[str | None] = mapped_column(String(64), nullable=True)
    source_text_truncated: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False,
        server_default=false(),
    )
    order_date: Mapped[date | None] = mapped_column(Date, nullable=True, index=True)
    hearing_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    previous_hash: Mapped[str | None] = mapped_column(String(64), nullable=True)
    current_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    provider_metadata_json: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    model_run_id: Mapped[str | None] = mapped_column(
        ForeignKey("model_runs.id", ondelete="SET NULL"),
        nullable=True,
            index=True,
)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        nullable=False,
    )

    company: Mapped[Any] = relationship("Company", overlaps="tracked_case,updates")
    tracked_case: Mapped[TrackedCase] = relationship(
        back_populates="updates",
        overlaps="company",
    )
    model_run: Mapped[Any | None] = relationship("ModelRun")


class TrackedCaseBackfillCursor(Base):
    """Bounded cyclic scan position, not Matter identity or legal evidence."""

    __tablename__ = "tracked_case_backfill_cursors"
    __table_args__ = (
        CheckConstraint(
            "(last_created_at IS NULL) = (last_matter_id IS NULL)",
            name="ck_tracking_backfill_cursor_pair",
        ),
    )

    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"), primary_key=True
    )
    provider: Mapped[str] = mapped_column(String(40), primary_key=True)
    last_created_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    last_matter_id: Mapped[str | None] = mapped_column(String(36))
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )


class TrackedCasePollRun(Base):
    __tablename__ = "tracked_case_poll_runs"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str | None] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=True,
        index=True,
    )
    status: Mapped[str] = mapped_column(String(24), nullable=False, index=True)
    started_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        nullable=False,
    )
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    checked_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    update_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    error_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    skipped_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    blocked_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    provider_call_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    backlog_remaining_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    metadata_json: Mapped[dict | None] = mapped_column(JSON, nullable=True)

    company: Mapped[Any | None] = relationship("Company")


class TrackedCaseProviderOperation(Base):
    """Durable, tenant-scoped provider work for one tracked case."""

    __tablename__ = "tracked_case_provider_operations"
    __table_args__ = (
        ForeignKeyConstraint(
            ["tracked_case_id", "company_id"],
            ["tracked_cases.id", "tracked_cases.company_id"],
            name="fk_tracked_case_provider_ops_case_company",
            ondelete="CASCADE",
        ),
        UniqueConstraint("company_id", "correlation_id", name="uq_tracking_operation_correlation"),
        Index("ix_tracking_operation_recovery", "company_id", "status", "lease_expires_at"),
        Index(
            "uq_tracking_operation_one_running",
            "tracked_case_id",
            unique=True,
            postgresql_where=text("status = 'running'"),
            sqlite_where=text("status = 'running'"),
        ),
        ForeignKeyConstraint(
            ["requested_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_tracked_case_provider_operations_requested_by_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        Index(
            "ix_fk_tracked_case_provider_operations_requested_by_me_8ba502cc",
            "requested_by_membership_id",
            "company_id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"), nullable=False
    )
    tracked_case_id: Mapped[str] = mapped_column(String(36), nullable=False)
    poll_run_id: Mapped[str | None] = mapped_column(
        ForeignKey("tracked_case_poll_runs.id", ondelete="SET NULL"), nullable=True, index=True
    )
    requested_by_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"), nullable=True
    )
    provider: Mapped[str] = mapped_column(String(40), nullable=False, index=True)
    operation_type: Mapped[str] = mapped_column(String(24), nullable=False, index=True)
    correlation_id: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    status: Mapped[str] = mapped_column(String(24), nullable=False, default="pending", index=True)
    response_class: Mapped[str | None] = mapped_column(String(32), nullable=True, index=True)
    error_redacted: Mapped[str | None] = mapped_column(Text, nullable=True)
    cost_minor: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    currency: Mapped[str] = mapped_column(String(8), nullable=False, default="INR")
    attempts: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    max_attempts: Mapped[int] = mapped_column(Integer, nullable=False, default=3)
    next_attempt_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    lease_token: Mapped[str | None] = mapped_column(String(36), nullable=True)
    lease_expires_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    spend_reservation_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    quarantined_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    quarantine_reason_redacted: Mapped[str | None] = mapped_column(Text, nullable=True)
    metadata_json: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )

    tracked_case: Mapped[TrackedCase] = relationship(back_populates="provider_operations")
    snapshots: Mapped[list[TrackedCaseProviderSnapshot]] = relationship(
        back_populates="operation", cascade="all, delete-orphan"
    )


class TrackedCaseProviderSnapshot(Base):
    """Append-only provider evidence and normalized diff for one operation."""

    __tablename__ = "tracked_case_provider_snapshots"
    __table_args__ = (
        ForeignKeyConstraint(
            ["tracked_case_id", "company_id"],
            ["tracked_cases.id", "tracked_cases.company_id"],
            name="fk_tracked_case_provider_snaps_case_company",
            ondelete="CASCADE",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True
    )
    tracked_case_id: Mapped[str] = mapped_column(String(36), nullable=False)
    operation_id: Mapped[str] = mapped_column(
        ForeignKey("tracked_case_provider_operations.id", ondelete="CASCADE"),
        nullable=False,
        unique=True,
    )
    raw_hash: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    normalized_hash: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    raw_json: Mapped[dict] = mapped_column(JSON, nullable=False)
    normalized_json: Mapped[dict] = mapped_column(JSON, nullable=False)
    diff_json: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    source_url: Mapped[str | None] = mapped_column(String(800), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )

    tracked_case: Mapped[TrackedCase] = relationship(back_populates="provider_snapshots")
    operation: Mapped[TrackedCaseProviderOperation] = relationship(back_populates="snapshots")


class MatterActivity(Base):
    __tablename__ = "matter_activity"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    matter_id: Mapped[str] = mapped_column(
        ForeignKey("matters.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    actor_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    event_type: Mapped[str] = mapped_column(String(64), nullable=False)
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    detail: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        nullable=False,
    )

    matter: Mapped[Matter] = relationship(back_populates="activity_events")
    actor_membership: Mapped[Any | None] = relationship(
        "CompanyMembership",
        back_populates="activity_events",
    )


class MatterCauseListEntry(Base):
    __tablename__ = "matter_cause_list_entries"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    matter_id: Mapped[str] = mapped_column(
        ForeignKey("matters.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    sync_run_id: Mapped[str | None] = mapped_column(
        ForeignKey("matter_court_sync_runs.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    listing_date: Mapped[date] = mapped_column(Date, nullable=False)
    forum_name: Mapped[str] = mapped_column(String(255), nullable=False)
    bench_name: Mapped[str | None] = mapped_column(String(255), nullable=True)
    # Slice B (MOD-TS-001-C, 2026-04-25). JSON array of resolved
    # bench members produced by services.bench_resolver. Shape:
    #   [{"judge_id": "...", "matched_alias": "...", "confidence": "..."}, ...]
    # NULL = not yet processed by the resolver. "[]" = processed but
    # no judge in the catalog matched at the high-quality floor —
    # surfaces in the ops dashboard for review.
    judges_json: Mapped[str | None] = mapped_column(Text, nullable=True)
    courtroom: Mapped[str | None] = mapped_column(String(120), nullable=True)
    item_number: Mapped[str | None] = mapped_column(String(64), nullable=True)
    stage: Mapped[str | None] = mapped_column(String(255), nullable=True)
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    source: Mapped[str] = mapped_column(String(120), nullable=False)
    source_reference: Mapped[str | None] = mapped_column(String(500), nullable=True)
    synced_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        nullable=False,
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        nullable=False,
    )

    matter: Mapped[Matter] = relationship(back_populates="cause_list_entries")
    sync_run: Mapped[MatterCourtSyncRun | None] = relationship(back_populates="cause_list_entries")


class MatterCourtOrder(Base):
    __tablename__ = "matter_court_orders"
    __table_args__ = (
        CheckConstraint(
            "order_kind IS NULL OR order_kind IN "
            "('daily_order', 'interim_order', 'stay_order', 'final_judgment', 'other')",
            name="ck_matter_court_orders_order_kind",
        ),
        CheckConstraint(
            "stay_status IS NULL OR stay_status IN "
            "('none', 'granted', 'continued', 'modified', 'vacated', 'unknown')",
            name="ck_matter_court_orders_stay_status",
        ),
        Index(
            "ix_matter_court_orders_matter_order_date",
            "matter_id",
            "order_date",
            "id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    matter_id: Mapped[str] = mapped_column(
        ForeignKey("matters.id", ondelete="CASCADE"),
        nullable=False,
    )
    sync_run_id: Mapped[str | None] = mapped_column(
        ForeignKey("matter_court_sync_runs.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    order_date: Mapped[date] = mapped_column(Date, nullable=False)
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    summary: Mapped[str] = mapped_column(Text, nullable=False)
    order_text: Mapped[str | None] = mapped_column(Text, nullable=True)
    source: Mapped[str] = mapped_column(String(120), nullable=False)
    source_reference: Mapped[str | None] = mapped_column(String(500), nullable=True)
    bench_name: Mapped[str | None] = mapped_column(String(255), nullable=True)
    judge_names_json: Mapped[list[str] | None] = mapped_column(JSON, nullable=True)
    order_attachment_id: Mapped[str | None] = mapped_column(
        ForeignKey("matter_attachments.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    order_kind: Mapped[str | None] = mapped_column(
        String(40),
        nullable=True,
        default=MatterCourtOrderKind.DAILY_ORDER,
    )
    is_interim_order: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=False,
        server_default=false(),
    )
    stay_status: Mapped[str | None] = mapped_column(
        String(24),
        nullable=True,
        index=True,
        default=MatterStayStatus.NONE,
    )
    stay_effective_until: Mapped[date | None] = mapped_column(Date, nullable=True)
    synced_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        nullable=False,
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        nullable=False,
    )

    matter: Mapped[Matter] = relationship(back_populates="court_orders")
    order_attachment: Mapped[MatterAttachment | None] = relationship(
        foreign_keys=[order_attachment_id]
    )
    sync_run: Mapped[MatterCourtSyncRun | None] = relationship(back_populates="court_orders")


class MatterCourtSyncRun(Base):
    __tablename__ = "matter_court_sync_runs"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    matter_id: Mapped[str] = mapped_column(
        ForeignKey("matters.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    triggered_by_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    source: Mapped[str] = mapped_column(String(120), nullable=False)
    status: Mapped[str] = mapped_column(
        String(24),
        nullable=False,
        default=MatterCourtSyncStatus.COMPLETED,
    )
    summary: Mapped[str | None] = mapped_column(Text, nullable=True)
    imported_cause_list_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    imported_order_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    started_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        nullable=False,
    )
    completed_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        nullable=False,
    )

    matter: Mapped[Matter] = relationship(back_populates="court_sync_runs")
    triggered_by_membership: Mapped[Any | None] = relationship(
        "CompanyMembership",
        back_populates="court_sync_runs",
        foreign_keys=[triggered_by_membership_id],
    )
    cause_list_entries: Mapped[list[MatterCauseListEntry]] = relationship(
        back_populates="sync_run",
    )
    court_orders: Mapped[list[MatterCourtOrder]] = relationship(back_populates="sync_run")
    jobs: Mapped[list[MatterCourtSyncJob]] = relationship(back_populates="sync_run")


class MatterProceedingSignal(Base):
    """Structured proceeding/order-sheet extraction tied to a source order.

    LI-S1 keeps this matter-native: source lineage remains on
    ``MatterCourtOrder``/``MatterCourtSyncRun`` and generated work lands in
    the existing task/deadline tables.
    """

    __tablename__ = "matter_proceeding_signals"
    __table_args__ = (
        ForeignKeyConstraint(
            ["matter_id", "company_id"],
            ["matters.id", "matters.company_id"],
            name="fk_matter_proceeding_signals_matter_company",
            ondelete="CASCADE",
        ),
        UniqueConstraint(
            "company_id",
            "matter_id",
            "court_order_id",
            "dedupe_key",
            name="uq_matter_proceeding_signal_order_key",
        ),
        ForeignKeyConstraint(
            ["generated_deadline_id", "company_id"],
            ["matter_deadlines.id", "matter_deadlines.company_id"],
            name="fk_matter_proceeding_signals_generated_deadline_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        ForeignKeyConstraint(
            ["generated_task_id", "company_id"],
            ["matter_tasks.id", "matter_tasks.company_id"],
            name="fk_matter_proceeding_signals_generated_task_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        Index(
            "ix_fk_matter_proceeding_signals_generated_deadl_5fb309aa",
            "generated_deadline_id",
            "company_id",
        ),
        Index(
            "ix_fk_matter_proceeding_signals_generated_task__e0391cdb",
            "generated_task_id",
            "company_id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=False,
    )
    matter_id: Mapped[str] = mapped_column(
        String(36),
        nullable=False,
        index=True,
    )
    court_order_id: Mapped[str] = mapped_column(
        ForeignKey("matter_court_orders.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    sync_run_id: Mapped[str | None] = mapped_column(
        ForeignKey("matter_court_sync_runs.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    signal_type: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    signal_text: Mapped[str] = mapped_column(Text, nullable=False)
    action_required: Mapped[str | None] = mapped_column(Text, nullable=True)
    due_on: Mapped[date | None] = mapped_column(Date, nullable=True, index=True)
    hearing_on: Mapped[date | None] = mapped_column(Date, nullable=True, index=True)
    order_kind: Mapped[str | None] = mapped_column(String(40), nullable=True)
    confidence_label: Mapped[str] = mapped_column(
        String(16),
        nullable=False,
        default=MatterProceedingConfidence.LOW,
    )
    source_snippet: Mapped[str] = mapped_column(Text, nullable=False)
    review_status: Mapped[str] = mapped_column(
        String(32),
        nullable=False,
        default=MatterProceedingReviewStatus.REVIEW_REQUIRED,
        index=True,
    )
    generated_task_id: Mapped[str | None] = mapped_column(
        ForeignKey("matter_tasks.id", ondelete="SET NULL"),
        nullable=True,
    )
    generated_deadline_id: Mapped[str | None] = mapped_column(
        ForeignKey("matter_deadlines.id", ondelete="SET NULL"),
        nullable=True,
    )
    extraction_method: Mapped[str] = mapped_column(
        String(32),
        nullable=False,
        default="deterministic",
    )
    parser_version: Mapped[str] = mapped_column(String(64), nullable=False)
    source_hash: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    dedupe_key: Mapped[str] = mapped_column(String(80), nullable=False, index=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        nullable=False,
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        onupdate=utcnow,
        nullable=False,
    )


class MatterComplianceExtractionRun(Base):
    __tablename__ = "matter_compliance_extraction_runs"
    __table_args__ = (
        ForeignKeyConstraint(
            ["matter_id", "company_id"],
            ["matters.id", "matters.company_id"],
            name="fk_matter_compliance_extraction_runs_matter_company",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["created_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_matter_compliance_extraction_runs_created_by_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        Index(
            "ix_fk_matter_compliance_extraction_run_created_by_memb_c1d813d7",
            "created_by_membership_id",
            "company_id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    matter_id: Mapped[str] = mapped_column(String(36), nullable=False)
    court_order_id: Mapped[str | None] = mapped_column(
        ForeignKey("matter_court_orders.id", ondelete="CASCADE"),
        nullable=True,
        index=True,
    )
    attachment_id: Mapped[str | None] = mapped_column(
        ForeignKey("matter_attachments.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    source_type: Mapped[str] = mapped_column(String(40), nullable=False, index=True)
    trigger: Mapped[str] = mapped_column(String(40), nullable=False, index=True)
    persistence_protocol: Mapped[str | None] = mapped_column(String(32), nullable=True)
    status: Mapped[str] = mapped_column(
        String(24),
        nullable=False,
        default=MatterComplianceExtractionStatus.QUEUED,
        index=True,
    )
    skip_reason: Mapped[str | None] = mapped_column(String(255), nullable=True)
    model_run_id: Mapped[str | None] = mapped_column(
        ForeignKey("model_runs.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    parser_version: Mapped[str] = mapped_column(String(80), nullable=False)
    source_hash: Mapped[str | None] = mapped_column(String(64), nullable=True, index=True)
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    error_message_redacted: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_by_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
    )
    metadata_json: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        nullable=False,
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        onupdate=utcnow,
        nullable=False,
    )

    matter: Mapped[Matter] = relationship(back_populates="compliance_extraction_runs")
    court_order: Mapped[MatterCourtOrder | None] = relationship()
    attachment: Mapped[MatterAttachment | None] = relationship()
    model_run: Mapped[Any | None] = relationship("ModelRun")
    created_by_membership: Mapped[Any | None] = relationship(
        "CompanyMembership",
        foreign_keys=[created_by_membership_id],
    )
    items: Mapped[list[MatterComplianceItem]] = relationship(
        back_populates="extraction_run",
        cascade="all, delete-orphan",
        order_by="MatterComplianceItem.created_at.asc()",
    )


class MatterComplianceItem(Base):
    __tablename__ = "matter_compliance_items"
    __table_args__ = (
        ForeignKeyConstraint(
            ["matter_id", "company_id"],
            ["matters.id", "matters.company_id"],
            name="fk_matter_compliance_items_matter_company",
            ondelete="CASCADE",
        ),
        UniqueConstraint(
            "matter_id",
            "court_order_id",
            "dedupe_key",
            name="uq_matter_compliance_order_key",
        ),
        UniqueConstraint(
            "matter_id",
            "attachment_id",
            "dedupe_key",
            name="uq_matter_compliance_attachment_key",
        ),
        ForeignKeyConstraint(
            ["generated_deadline_id", "company_id"],
            ["matter_deadlines.id", "matter_deadlines.company_id"],
            name="fk_matter_compliance_items_generated_deadline_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        ForeignKeyConstraint(
            ["generated_task_id", "company_id"],
            ["matter_tasks.id", "matter_tasks.company_id"],
            name="fk_matter_compliance_items_generated_task_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        ForeignKeyConstraint(
            ["reviewed_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_matter_compliance_items_reviewed_by_membership_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        Index(
            "ix_fk_matter_compliance_items_generated_deadl_9a79cc51",
            "generated_deadline_id",
            "company_id",
        ),
        Index(
            "ix_fk_matter_compliance_items_generated_task__ca8e7a2d",
            "generated_task_id",
            "company_id",
        ),
        Index(
            "ix_fk_matter_compliance_items_reviewed_by_mem_d79cfbad",
            "reviewed_by_membership_id",
            "company_id",
        ),
        Index(
            "ix_matter_compliance_items_company_status_due",
            "company_id",
            "status",
            "due_on",
            "id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=False,
    )
    matter_id: Mapped[str] = mapped_column(String(36), nullable=False)
    court_order_id: Mapped[str | None] = mapped_column(
        ForeignKey("matter_court_orders.id", ondelete="CASCADE"),
        nullable=True,
        index=True,
    )
    attachment_id: Mapped[str | None] = mapped_column(
        ForeignKey("matter_attachments.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    extraction_run_id: Mapped[str] = mapped_column(
        ForeignKey("matter_compliance_extraction_runs.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    description: Mapped[str] = mapped_column(Text, nullable=False)
    responsible_party: Mapped[str | None] = mapped_column(String(255), nullable=True)
    due_on: Mapped[date | None] = mapped_column(Date, nullable=True, index=True)
    timeline_text: Mapped[str | None] = mapped_column(String(500), nullable=True)
    filing_requirement: Mapped[str | None] = mapped_column(String(500), nullable=True)
    court_direction: Mapped[str | None] = mapped_column(Text, nullable=True)
    next_action: Mapped[str | None] = mapped_column(Text, nullable=True)
    source_snippet: Mapped[str] = mapped_column(Text, nullable=False)
    source_page: Mapped[int | None] = mapped_column(Integer, nullable=True)
    source_paragraph: Mapped[str | None] = mapped_column(String(120), nullable=True)
    confidence_label: Mapped[str] = mapped_column(
        String(16),
        nullable=False,
        default=MatterProceedingConfidence.LOW,
        index=True,
    )
    status: Mapped[str] = mapped_column(
        String(24),
        nullable=False,
        default=MatterComplianceStatus.PENDING,
        index=True,
    )
    review_status: Mapped[str] = mapped_column(
        String(32),
        nullable=False,
        default=MatterComplianceReviewStatus.REVIEW_REQUIRED,
        index=True,
    )
    generated_task_id: Mapped[str | None] = mapped_column(
        ForeignKey("matter_tasks.id", ondelete="SET NULL"),
        nullable=True,
    )
    generated_deadline_id: Mapped[str | None] = mapped_column(
        ForeignKey("matter_deadlines.id", ondelete="SET NULL"),
        nullable=True,
    )
    dedupe_key: Mapped[str] = mapped_column(String(80), nullable=False, index=True)
    source_hash: Mapped[str | None] = mapped_column(String(64), nullable=True, index=True)
    rejection_reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    waived_reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    reviewed_by_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
    )
    reviewed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        nullable=False,
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        onupdate=utcnow,
        nullable=False,
    )

    matter: Mapped[Matter] = relationship(back_populates="compliance_items")
    court_order: Mapped[MatterCourtOrder | None] = relationship()
    attachment: Mapped[MatterAttachment | None] = relationship()
    extraction_run: Mapped[MatterComplianceExtractionRun] = relationship(back_populates="items")
    generated_task: Mapped[MatterTask | None] = relationship(foreign_keys=[generated_task_id])
    generated_deadline: Mapped[MatterDeadline | None] = relationship(
        foreign_keys=[generated_deadline_id],
    )
    reviewed_by_membership: Mapped[Any | None] = relationship(
        "CompanyMembership",
        foreign_keys=[reviewed_by_membership_id],
    )


class MatterNextHearingHistory(Base):
    __tablename__ = "matter_next_hearing_history"
    __table_args__ = (
        ForeignKeyConstraint(
            ["matter_id", "company_id"],
            ["matters.id", "matters.company_id"],
            name="fk_next_hearing_history_matter_company",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["ip_docket_id", "company_id"],
            ["ip_docket_records.id", "ip_docket_records.company_id"],
            name="fk_next_hearing_history_ip_docket_company",
            ondelete="CASCADE",
        ),
        CheckConstraint(
            "(CASE WHEN matter_id IS NOT NULL THEN 1 ELSE 0 END + "
            "CASE WHEN ip_docket_id IS NOT NULL THEN 1 ELSE 0 END) = 1",
            name="ck_next_hearing_history_exactly_one_target",
        ),
        ForeignKeyConstraint(
            ["changed_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_matter_next_hearing_history_changed_by_membership_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        Index(
            "ix_fk_matter_next_hearing_history_changed_by_memb_47039a3f",
            "changed_by_membership_id",
            "company_id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    matter_id: Mapped[str | None] = mapped_column(
        String(36),
        nullable=True,
    )
    ip_docket_id: Mapped[str | None] = mapped_column(
        String(36),
        nullable=True,
    )
    old_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    new_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    source: Mapped[str] = mapped_column(String(40), nullable=False, index=True)
    source_ref_type: Mapped[str | None] = mapped_column(String(40), nullable=True)
    source_ref_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    changed_by_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
    )
    change_reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    manual_lock: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False,
        server_default=false(),
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        nullable=False,
    )

    matter: Mapped[Matter | None] = relationship(
        back_populates="next_hearing_history", foreign_keys=[matter_id]
    )
    changed_by_membership: Mapped[Any | None] = relationship(
        "CompanyMembership",
        foreign_keys=[changed_by_membership_id],
    )


class MatterNextHearingSuggestion(Base):
    __tablename__ = "matter_next_hearing_suggestions"
    __table_args__ = (
        UniqueConstraint(
            "matter_id",
            "suggested_date",
            "source",
            "source_ref_type",
            "source_ref_id",
            name="uq_matter_next_hearing_suggestion_source",
        ),
        UniqueConstraint(
            "ip_docket_id",
            "suggested_date",
            "source",
            "source_ref_type",
            "source_ref_id",
            name="uq_ip_next_hearing_suggestion_source",
        ),
        ForeignKeyConstraint(
            ["matter_id", "company_id"],
            ["matters.id", "matters.company_id"],
            name="fk_next_hearing_suggestion_matter_company",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["ip_docket_id", "company_id"],
            ["ip_docket_records.id", "ip_docket_records.company_id"],
            name="fk_next_hearing_suggestion_ip_docket_company",
            ondelete="CASCADE",
        ),
        CheckConstraint(
            "(CASE WHEN matter_id IS NOT NULL THEN 1 ELSE 0 END + "
            "CASE WHEN ip_docket_id IS NOT NULL THEN 1 ELSE 0 END) = 1",
            name="ck_next_hearing_suggestion_exactly_one_target",
        ),
        ForeignKeyConstraint(
            [
                "neutralized_by_ip_lifecycle_event_id",
                "company_id",
                "ip_docket_id",
                "neutralized_by_ip_lifecycle_version",
            ],
            [
                "ip_docket_events.id",
                "ip_docket_events.company_id",
                "ip_docket_events.docket_id",
                "ip_docket_events.resulting_lifecycle_version",
            ],
            name="fk_next_hearing_suggestion_neutralized_event_company",
            ondelete="RESTRICT",
        ),
        CheckConstraint(
            "(neutralized_by_ip_lifecycle_event_id IS NULL AND "
            "neutralized_by_ip_lifecycle_version IS NULL AND neutralized_at IS NULL) OR "
            "(neutralized_by_ip_lifecycle_event_id IS NOT NULL AND "
            "neutralized_by_ip_lifecycle_version IS NOT NULL AND neutralized_at IS NOT NULL "
            "AND company_id IS NOT NULL)",
            name="ck_next_hearing_suggestion_ip_lifecycle_provenance_complete",
        ),
        CheckConstraint(
            "neutralized_by_ip_lifecycle_version IS NULL OR "
            "neutralized_by_ip_lifecycle_version > 0",
            name="ck_next_hearing_suggestion_ip_lifecycle_version_positive",
        ),
        CheckConstraint(
            "neutralized_by_ip_lifecycle_event_id IS NULL OR status = 'rejected'",
            name="ck_next_hearing_suggestion_ip_lifecycle_terminal_state",
        ),
        CheckConstraint(
            "neutralized_by_ip_lifecycle_event_id IS NULL OR ip_docket_id IS NOT NULL",
            name="ck_next_hearing_suggestion_ip_lifecycle_provenance_target",
        ),
        Index(
            "ix_next_hearing_suggestions_ip_lifecycle_event",
            "neutralized_by_ip_lifecycle_event_id",
            "company_id",
            "ip_docket_id",
            "neutralized_by_ip_lifecycle_version",
        ),
        ForeignKeyConstraint(
            ["decided_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_matter_next_hearing_suggestions_decided_by_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        Index(
            "ix_fk_matter_next_hearing_suggestions_decided_by_memb_07393cdb",
            "decided_by_membership_id",
            "company_id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    matter_id: Mapped[str | None] = mapped_column(
        String(36),
        nullable=True,
    )
    ip_docket_id: Mapped[str | None] = mapped_column(
        String(36),
        nullable=True,
    )
    suggested_date: Mapped[date] = mapped_column(Date, nullable=False, index=True)
    existing_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    source: Mapped[str] = mapped_column(String(40), nullable=False, index=True)
    source_ref_type: Mapped[str | None] = mapped_column(String(40), nullable=True)
    source_ref_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    confidence_label: Mapped[str] = mapped_column(String(16), nullable=False, default="medium")
    reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    status: Mapped[str] = mapped_column(
        String(24),
        nullable=False,
        default=MatterNextHearingSuggestionStatus.PENDING,
        index=True,
    )
    decided_by_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
    )
    decided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    neutralized_by_ip_lifecycle_event_id: Mapped[str | None] = mapped_column(
        String(36), nullable=True
    )
    neutralized_by_ip_lifecycle_version: Mapped[int | None] = mapped_column(Integer, nullable=True)
    neutralized_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        nullable=False,
    )

    matter: Mapped[Matter | None] = relationship(
        back_populates="next_hearing_suggestions", foreign_keys=[matter_id]
    )
    decided_by_membership: Mapped[Any | None] = relationship(
        "CompanyMembership",
        foreign_keys=[decided_by_membership_id],
    )


class MatterCourtSyncJob(Base):
    __tablename__ = "matter_court_sync_jobs"
    __table_args__ = (
        ForeignKeyConstraint(
            ["matter_id", "company_id"],
            ["matters.id", "matters.company_id"],
            name="fk_matter_court_sync_jobs_matter_company",
            ondelete="CASCADE",
        ),
        Index("ix_matter_court_sync_jobs_queue", "status", "queued_at", "updated_at", "id"),
        Index("ix_matter_court_sync_jobs_recovery", "status", "started_at", "id"),
        ForeignKeyConstraint(
            ["requested_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_matter_court_sync_jobs_requested_by_membership_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        Index(
            "ix_fk_matter_court_sync_jobs_requested_by_me_1c352a24",
            "requested_by_membership_id",
            "company_id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    matter_id: Mapped[str] = mapped_column(String(36), nullable=False)
    requested_by_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
    )
    sync_run_id: Mapped[str | None] = mapped_column(
        ForeignKey("matter_court_sync_runs.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    source: Mapped[str] = mapped_column(String(120), nullable=False)
    source_reference: Mapped[str | None] = mapped_column(String(500), nullable=True)
    adapter_name: Mapped[str | None] = mapped_column(String(120), nullable=True)
    status: Mapped[str] = mapped_column(
        String(24),
        nullable=False,
        default=MatterCourtSyncJobStatus.QUEUED,
    )
    no_paid_providers: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, server_default=true(),
    )
    imported_cause_list_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    imported_order_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    error_message: Mapped[str | None] = mapped_column(Text, nullable=True)
    queued_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        nullable=False,
    )
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        onupdate=utcnow,
        nullable=False,
    )

    company: Mapped[Any] = relationship(
        "Company",
        back_populates="court_sync_jobs",
        overlaps="court_sync_jobs,matter",
    )
    matter: Mapped[Matter] = relationship(
        back_populates="court_sync_jobs",
        overlaps="company,court_sync_jobs",
    )
    requested_by_membership: Mapped[Any | None] = relationship(
        "CompanyMembership",
        back_populates="requested_court_sync_jobs",
        foreign_keys=[requested_by_membership_id],
    )
    sync_run: Mapped[MatterCourtSyncRun | None] = relationship(back_populates="jobs")


class MatterAttachment(Base):
    __tablename__ = "matter_attachments"
    __table_args__ = (
        # Removed documents are few; the derived-content filter anti-joins them.
        Index(
            "ix_matter_attachments_removed",
            "id",
            postgresql_where=text("removed_at IS NOT NULL"),
            sqlite_where=text("removed_at IS NOT NULL"),
        ),
        Index(
            "ix_matter_attachments_matter_created_id",
            "matter_id",
            "created_at",
            "id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    matter_id: Mapped[str] = mapped_column(
        ForeignKey("matters.id", ondelete="CASCADE"),
        nullable=False,
    )
    uploaded_by_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    submitted_by_portal_user_id: Mapped[str | None] = mapped_column(
        ForeignKey("portal_users.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    original_filename: Mapped[str] = mapped_column(String(255), nullable=False)
    storage_key: Mapped[str] = mapped_column(String(500), unique=True, nullable=False)
    content_type: Mapped[str | None] = mapped_column(String(255), nullable=True)
    size_bytes: Mapped[int] = mapped_column(Integer, nullable=False)
    sha256_hex: Mapped[str] = mapped_column(String(64), nullable=False)
    # Native upload has no third-party AI consent flow. Keep this provenance
    # on the source, so a later browser retry cannot implicitly grant consent.
    native_local_processing_only: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=text("false"),
    )
    processing_status: Mapped[str] = mapped_column(
        String(24),
        nullable=False,
        default=DocumentProcessingStatus.PENDING,
    )
    extracted_char_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    extraction_error: Mapped[str | None] = mapped_column(Text, nullable=True)
    extracted_text: Mapped[str | None] = mapped_column(Text, nullable=True)
    processed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    document_type: Mapped[str | None] = mapped_column(String(40), nullable=True, index=True)
    lifecycle_stage: Mapped[str | None] = mapped_column(String(40), nullable=True, index=True)
    document_date: Mapped[date | None] = mapped_column(Date, nullable=True, index=True)
    notice_source: Mapped[str | None] = mapped_column(String(255), nullable=True)
    notice_subject: Mapped[str | None] = mapped_column(String(500), nullable=True)
    notice_received_on: Mapped[date | None] = mapped_column(Date, nullable=True, index=True)
    notice_response: Mapped[str | None] = mapped_column(Text, nullable=True)
    notice_direction: Mapped[str | None] = mapped_column(String(16), nullable=True, index=True)
    notice_type: Mapped[str | None] = mapped_column(String(120), nullable=True)
    notice_mode: Mapped[str | None] = mapped_column(String(80), nullable=True)
    notice_authority: Mapped[str | None] = mapped_column(String(255), nullable=True)
    notice_received_from: Mapped[str | None] = mapped_column(String(120), nullable=True)
    notice_summary: Mapped[str | None] = mapped_column(Text, nullable=True)
    notice_remarks: Mapped[str | None] = mapped_column(Text, nullable=True)
    notice_status: Mapped[str | None] = mapped_column(String(80), nullable=True)
    notice_department: Mapped[str | None] = mapped_column(String(160), nullable=True)
    notice_internal_spoc: Mapped[str | None] = mapped_column(String(160), nullable=True)
    notice_internal_remarks: Mapped[str | None] = mapped_column(Text, nullable=True)
    notice_amount_minor: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    notice_dispute_amount_minor: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    notice_recovered_amount_minor: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    notice_currency: Mapped[str] = mapped_column(String(3), nullable=False, default="INR")
    notice_reply_due_on: Mapped[date | None] = mapped_column(Date, nullable=True, index=True)
    notice_reply_required: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False,
        server_default=false(),
    )
    notice_reply_sent: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False,
        server_default=false(),
    )
    notice_reply_sent_on: Mapped[date | None] = mapped_column(Date, nullable=True)
    notice_sent_on: Mapped[date | None] = mapped_column(Date, nullable=True)
    notice_counsel_engaged: Mapped[str | None] = mapped_column(String(255), nullable=True)
    notice_parent_attachment_id: Mapped[str | None] = mapped_column(
        String(36), nullable=True, index=True
    )
    notice_document_role: Mapped[str] = mapped_column(String(24), nullable=False, default="notice")
    notice_reply_deadline_id: Mapped[str | None] = mapped_column(
        String(36), nullable=True, index=True
    )
    notice_reminder_offsets_json: Mapped[list[int] | None] = mapped_column(JSON, nullable=True)
    sequence_index: Mapped[int | None] = mapped_column(Integer, nullable=True, index=True)
    linked_court_order_id: Mapped[str | None] = mapped_column(
        ForeignKey(
            "matter_court_orders.id",
            name="matter_attachments_linked_court_order_id_fkey",
            ondelete="SET NULL",
            use_alter=True,
        ),
        nullable=True,
        index=True,
    )
    # BUG-045 (Hari 2026-05-11): link evidence to a specific hearing.
    # Nullable + SET NULL so legacy attachments are unaffected and
    # deleting a hearing doesn't cascade-delete its evidence.
    hearing_id: Mapped[str | None] = mapped_column(
        ForeignKey("matter_hearings.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        nullable=False,
    )
    # Deletion (Aishwarya 2026-12-03, US-075) is a retained removal: the row,
    # stored bytes and derived records stay for retention and audit, and
    # ``db/matter_document_visibility.py`` hides a removed document from every
    # ORM read. All three are empty for a current document; the reason is
    # always set on removal, while the member may later be SET NULL.
    removed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    removed_by_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    removal_reason: Mapped[str | None] = mapped_column(String(1000), nullable=True)
    # Outside Counsel Enhancement §7: track task-linked submissions directly on
    # the promoted MatterAttachment so status updates edit one record in place.
    outside_counsel_task_id: Mapped[str | None] = mapped_column(
        String(36), nullable=True, index=True
    )
    outside_counsel_id: Mapped[str | None] = mapped_column(
        ForeignKey("outside_counsel.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    oc_review_status: Mapped[str | None] = mapped_column(String(24), nullable=True, index=True)
    oc_submission_version: Mapped[int | None] = mapped_column(Integer, nullable=True)
    oc_submitted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    matter: Mapped[Matter] = relationship(back_populates="attachments")
    uploaded_by_membership: Mapped[Any | None] = relationship(
        "CompanyMembership",
        back_populates="uploaded_attachments",
        foreign_keys=[uploaded_by_membership_id],
    )
    chunks: Mapped[list[MatterAttachmentChunk]] = relationship(
        back_populates="attachment",
        cascade="all, delete-orphan",
        order_by="MatterAttachmentChunk.chunk_index.asc()",
    )
    linked_court_order: Mapped[MatterCourtOrder | None] = relationship(
        foreign_keys=[linked_court_order_id]
    )
    hearing: Mapped[MatterHearing | None] = relationship(foreign_keys=[hearing_id])


class MatterAttachmentChunk(Base):
    __tablename__ = "matter_attachment_chunks"
    __table_args__ = (
        UniqueConstraint("attachment_id", "chunk_index", name="uq_matter_attachment_chunk_index"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    attachment_id: Mapped[str] = mapped_column(
        ForeignKey("matter_attachments.id", ondelete="CASCADE"),
        nullable=False,
    )
    chunk_index: Mapped[int] = mapped_column(Integer, nullable=False)
    content: Mapped[str] = mapped_column(Text, nullable=False)
    token_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    embedding_model: Mapped[str | None] = mapped_column(String(120), nullable=True, index=True)
    embedding_dimensions: Mapped[int | None] = mapped_column(Integer, nullable=True)
    embedding_json: Mapped[str | None] = mapped_column(Text, nullable=True)
    embedded_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        nullable=False,
    )

    attachment: Mapped[MatterAttachment] = relationship(back_populates="chunks")


class AffidavitIntelligenceRun(Base):
    """Matter-private affidavit hearing-prep extraction run.

    LI-S2 keeps every output anchored to a matter attachment and, where
    available, its raw extracted chunks. Runs are versioned so re-analysis does
    not mutate historical reviewer context.
    """

    __tablename__ = "affidavit_intelligence_runs"
    __table_args__ = (
        ForeignKeyConstraint(
            ["matter_id", "company_id"],
            ["matters.id", "matters.company_id"],
            name="fk_affidavit_intelligence_runs_matter_company",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["created_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_affidavit_intelligence_runs_created_by_membership_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        Index(
            "ix_fk_affidavit_intelligence_runs_created_by_memb_5fcf4931",
            "created_by_membership_id",
            "company_id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    matter_id: Mapped[str] = mapped_column(String(36), nullable=False)
    attachment_id: Mapped[str] = mapped_column(
        ForeignKey("matter_attachments.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    model_run_id: Mapped[str | None] = mapped_column(
        ForeignKey("model_runs.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    created_by_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
    )
    status: Mapped[str] = mapped_column(
        String(32),
        nullable=False,
        default=AffidavitIntelligenceRunStatus.NO_FINDINGS,
        index=True,
    )
    extraction_method: Mapped[str] = mapped_column(
        String(32),
        nullable=False,
        default="deterministic",
    )
    parser_version: Mapped[str] = mapped_column(String(64), nullable=False)
    source_hash: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    source_char_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    missing_data_json: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
    disclaimer: Mapped[str] = mapped_column(Text, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        nullable=False,
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        onupdate=utcnow,
        nullable=False,
    )

    statements: Mapped[list[AffidavitStatement]] = relationship(
        back_populates="run",
        cascade="all, delete-orphan",
        order_by="AffidavitStatement.created_at.asc()",
    )
    questions: Mapped[list[AffidavitQuestion]] = relationship(
        back_populates="run",
        cascade="all, delete-orphan",
        order_by="AffidavitQuestion.created_at.asc()",
    )


class AffidavitStatement(Base):
    __tablename__ = "affidavit_statements"
    __table_args__ = (
        ForeignKeyConstraint(
            ["matter_id", "company_id"],
            ["matters.id", "matters.company_id"],
            name="fk_affidavit_statements_matter_company",
            ondelete="CASCADE",
        ),
        UniqueConstraint(
            "run_id",
            "dedupe_key",
            name="uq_affidavit_statement_run_key",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    run_id: Mapped[str] = mapped_column(
        ForeignKey("affidavit_intelligence_runs.id", ondelete="CASCADE"),
        nullable=False,
    )
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    matter_id: Mapped[str] = mapped_column(String(36), nullable=False)
    attachment_id: Mapped[str] = mapped_column(
        ForeignKey("matter_attachments.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    source_chunk_id: Mapped[str | None] = mapped_column(
        ForeignKey("matter_attachment_chunks.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    source_chunk_index: Mapped[int | None] = mapped_column(Integer, nullable=True)
    page_reference: Mapped[str | None] = mapped_column(String(80), nullable=True)
    statement_type: Mapped[str] = mapped_column(String(40), nullable=False, index=True)
    statement_text: Mapped[str] = mapped_column(Text, nullable=False)
    source_quote: Mapped[str] = mapped_column(Text, nullable=False)
    confidence_label: Mapped[str] = mapped_column(
        String(16),
        nullable=False,
        default=MatterProceedingConfidence.LOW,
    )
    review_status: Mapped[str] = mapped_column(
        String(32),
        nullable=False,
        default=AffidavitIntelligenceReviewStatus.REVIEW_REQUIRED,
        index=True,
    )
    dedupe_key: Mapped[str] = mapped_column(String(80), nullable=False, index=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        nullable=False,
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        onupdate=utcnow,
        nullable=False,
    )

    run: Mapped[AffidavitIntelligenceRun] = relationship(back_populates="statements")


class AffidavitQuestion(Base):
    __tablename__ = "affidavit_questions"
    __table_args__ = (
        ForeignKeyConstraint(
            ["matter_id", "company_id"],
            ["matters.id", "matters.company_id"],
            name="fk_affidavit_questions_matter_company",
            ondelete="CASCADE",
        ),
        UniqueConstraint(
            "run_id",
            "dedupe_key",
            name="uq_affidavit_question_run_key",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    run_id: Mapped[str] = mapped_column(
        ForeignKey("affidavit_intelligence_runs.id", ondelete="CASCADE"),
        nullable=False,
    )
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    matter_id: Mapped[str] = mapped_column(String(36), nullable=False)
    attachment_id: Mapped[str] = mapped_column(
        ForeignKey("matter_attachments.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    statement_id: Mapped[str | None] = mapped_column(
        ForeignKey("affidavit_statements.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    source_chunk_id: Mapped[str | None] = mapped_column(
        ForeignKey("matter_attachment_chunks.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    source_chunk_index: Mapped[int | None] = mapped_column(Integer, nullable=True)
    page_reference: Mapped[str | None] = mapped_column(String(80), nullable=True)
    category: Mapped[str] = mapped_column(String(40), nullable=False, index=True)
    question_text: Mapped[str] = mapped_column(Text, nullable=False)
    reason: Mapped[str] = mapped_column(Text, nullable=False)
    source_quote: Mapped[str] = mapped_column(Text, nullable=False)
    confidence_label: Mapped[str] = mapped_column(
        String(16),
        nullable=False,
        default=MatterProceedingConfidence.LOW,
    )
    review_required: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True,
        server_default=true(),
    )
    review_status: Mapped[str] = mapped_column(
        String(32),
        nullable=False,
        default=AffidavitIntelligenceReviewStatus.REVIEW_REQUIRED,
        index=True,
    )
    dedupe_key: Mapped[str] = mapped_column(String(80), nullable=False, index=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        nullable=False,
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        onupdate=utcnow,
        nullable=False,
    )

    run: Mapped[AffidavitIntelligenceRun] = relationship(back_populates="questions")


class MockHearingSession(Base):
    """Text-first mock hearing session built from source-backed affidavit questions."""

    __tablename__ = "mock_hearing_sessions"
    __table_args__ = (
        ForeignKeyConstraint(
            ["matter_id", "company_id"],
            ["matters.id", "matters.company_id"],
            name="fk_mock_hearing_sessions_matter_company",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["created_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_mock_hearing_sessions_created_by_membership_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        Index(
            "ix_fk_mock_hearing_sessions_created_by_memb_40419b6d",
            "created_by_membership_id",
            "company_id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    matter_id: Mapped[str] = mapped_column(String(36), nullable=False)
    source_affidavit_run_id: Mapped[str | None] = mapped_column(
        ForeignKey("affidavit_intelligence_runs.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    created_by_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
    )
    mode: Mapped[str] = mapped_column(
        String(40),
        nullable=False,
        default=MockHearingMode.CLIENT_PREPARATION,
        index=True,
    )
    participant_label: Mapped[str | None] = mapped_column(String(120), nullable=True)
    status: Mapped[str] = mapped_column(
        String(32),
        nullable=False,
        default=MockHearingSessionStatus.ACTIVE,
        index=True,
    )
    review_status: Mapped[str] = mapped_column(
        String(32),
        nullable=False,
        default=MockHearingReviewStatus.REVIEW_REQUIRED,
        index=True,
    )
    disclaimer: Mapped[str] = mapped_column(Text, nullable=False)
    scorecard_json: Mapped[str] = mapped_column(Text, nullable=False, default="{}")
    total_questions: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    answered_questions: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    unsupported_assertion_count: Mapped[int] = mapped_column(
        Integer,
        nullable=False,
        default=0,
    )
    missing_document_reference_count: Mapped[int] = mapped_column(
        Integer,
        nullable=False,
        default=0,
    )
    contradiction_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    review_required_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    average_response_seconds: Mapped[float | None] = mapped_column(Float, nullable=True)
    started_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        nullable=False,
    )
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        onupdate=utcnow,
        nullable=False,
    )

    questions: Mapped[list[MockHearingQuestion]] = relationship(
        back_populates="session",
        cascade="all, delete-orphan",
        order_by="MockHearingQuestion.turn_index.asc()",
    )
    responses: Mapped[list[MockHearingResponse]] = relationship(
        back_populates="session",
        cascade="all, delete-orphan",
        order_by="MockHearingResponse.created_at.asc()",
    )


class MockHearingQuestion(Base):
    __tablename__ = "mock_hearing_questions"
    __table_args__ = (
        ForeignKeyConstraint(
            ["matter_id", "company_id"],
            ["matters.id", "matters.company_id"],
            name="fk_mock_hearing_questions_matter_company",
            ondelete="CASCADE",
        ),
        UniqueConstraint(
            "session_id",
            "turn_index",
            name="uq_mock_hearing_question_session_turn",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    matter_id: Mapped[str] = mapped_column(String(36), nullable=False)
    session_id: Mapped[str] = mapped_column(
        ForeignKey("mock_hearing_sessions.id", ondelete="CASCADE"),
        nullable=False,
    )
    source_affidavit_run_id: Mapped[str | None] = mapped_column(
        ForeignKey("affidavit_intelligence_runs.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    source_affidavit_question_id: Mapped[str | None] = mapped_column(
        ForeignKey("affidavit_questions.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    source_affidavit_statement_id: Mapped[str | None] = mapped_column(
        ForeignKey("affidavit_statements.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    source_attachment_id: Mapped[str | None] = mapped_column(
        ForeignKey("matter_attachments.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    source_chunk_id: Mapped[str | None] = mapped_column(
        ForeignKey("matter_attachment_chunks.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    source_chunk_index: Mapped[int | None] = mapped_column(Integer, nullable=True)
    page_reference: Mapped[str | None] = mapped_column(String(80), nullable=True)
    turn_index: Mapped[int] = mapped_column(Integer, nullable=False)
    category: Mapped[str] = mapped_column(String(40), nullable=False, index=True)
    question_text: Mapped[str] = mapped_column(Text, nullable=False)
    reason: Mapped[str] = mapped_column(Text, nullable=False)
    source_quote: Mapped[str] = mapped_column(Text, nullable=False)
    difficulty_label: Mapped[str] = mapped_column(String(16), nullable=False, default="medium")
    status: Mapped[str] = mapped_column(
        String(24),
        nullable=False,
        default=MockHearingQuestionStatus.PENDING,
        index=True,
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        nullable=False,
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        onupdate=utcnow,
        nullable=False,
    )

    session: Mapped[MockHearingSession] = relationship(back_populates="questions")
    responses: Mapped[list[MockHearingResponse]] = relationship(
        back_populates="question",
        cascade="all, delete-orphan",
        order_by="MockHearingResponse.created_at.asc()",
    )


class MockHearingResponse(Base):
    __tablename__ = "mock_hearing_responses"
    __table_args__ = (
        ForeignKeyConstraint(
            ["matter_id", "company_id"],
            ["matters.id", "matters.company_id"],
            name="fk_mock_hearing_responses_matter_company",
            ondelete="CASCADE",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    matter_id: Mapped[str] = mapped_column(String(36), nullable=False)
    session_id: Mapped[str] = mapped_column(
        ForeignKey("mock_hearing_sessions.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    question_id: Mapped[str] = mapped_column(
        ForeignKey("mock_hearing_questions.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    source_affidavit_question_id: Mapped[str | None] = mapped_column(
        ForeignKey("affidavit_questions.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    response_text: Mapped[str] = mapped_column(Text, nullable=False)
    response_word_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    elapsed_seconds: Mapped[int | None] = mapped_column(Integer, nullable=True)
    answered_question: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False,
        server_default=false(),
    )
    consistency_with_affidavit: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True,
        server_default=true(),
    )
    unsupported_assertion_added: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=False,
        server_default=false(),
    )
    missing_document_reference: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=False,
        server_default=false(),
    )
    contradiction_with_source: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=False,
        server_default=false(),
    )
    response_completeness: Mapped[str] = mapped_column(String(16), nullable=False, default="low")
    confidence_label: Mapped[str] = mapped_column(String(16), nullable=False, default="low")
    feedback_text: Mapped[str] = mapped_column(Text, nullable=False)
    evaluation_json: Mapped[str] = mapped_column(Text, nullable=False, default="{}")
    source_quote: Mapped[str] = mapped_column(Text, nullable=False)
    review_required: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True,
        server_default=true(),
    )
    review_status: Mapped[str] = mapped_column(
        String(32),
        nullable=False,
        default=MockHearingReviewStatus.REVIEW_REQUIRED,
        index=True,
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        nullable=False,
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        onupdate=utcnow,
        nullable=False,
    )

    session: Mapped[MockHearingSession] = relationship(back_populates="responses")
    question: Mapped[MockHearingQuestion] = relationship(back_populates="responses")


class MatterBillingProfile(Base):
    __tablename__ = "matter_billing_profiles"
    __table_args__ = (
        UniqueConstraint("company_id", "name", name="uq_matter_billing_profile_name"),
        CheckConstraint(
            "billing_mode IN ('hourly', 'fixed_fee', 'milestone', 'mixed')",
            name="ck_matter_billing_profiles_billing_mode",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=False,
    )
    name: Mapped[str] = mapped_column(String(160), nullable=False)
    is_default: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, index=True,
        server_default=false(),
    )
    currency: Mapped[str] = mapped_column(String(8), nullable=False, default="INR")
    firm_legal_name: Mapped[str | None] = mapped_column(String(255), nullable=True)
    firm_address: Mapped[str | None] = mapped_column(Text, nullable=True)
    firm_gstin: Mapped[str | None] = mapped_column(String(32), nullable=True)
    firm_pan: Mapped[str | None] = mapped_column(String(16), nullable=True)
    default_place_of_supply: Mapped[str | None] = mapped_column(String(120), nullable=True)
    default_sac_hsn: Mapped[str | None] = mapped_column(String(32), nullable=True)
    gst_applicable: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False,
        server_default=false(),
    )
    gstin_state_code: Mapped[str | None] = mapped_column(String(2), nullable=True)
    cgst_rate_bps: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    sgst_rate_bps: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    igst_rate_bps: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    tax_rate_bps: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    invoice_prefix: Mapped[str] = mapped_column(String(40), nullable=False, default="INV")
    next_invoice_sequence: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    payment_terms_days: Mapped[int] = mapped_column(Integer, nullable=False, default=30)
    billing_mode: Mapped[str] = mapped_column(
        String(24),
        nullable=False,
        default=MatterBillingMode.HOURLY,
        index=True,
    )
    default_rate_minor_per_hour: Mapped[int | None] = mapped_column(Integer, nullable=True)
    notes_template: Mapped[str | None] = mapped_column(Text, nullable=True)
    footer_text: Mapped[str | None] = mapped_column(Text, nullable=True)
    invoice_template_json: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    expense_categories_json: Mapped[list[str] | None] = mapped_column(JSON, nullable=True)
    retainer_adjustments_enabled: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=False,
        server_default=false(),
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        nullable=False,
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        onupdate=utcnow,
        nullable=False,
    )

    rates: Mapped[list[MatterBillingRate]] = relationship(
        back_populates="billing_profile",
        cascade="all, delete-orphan",
        order_by="MatterBillingRate.created_at.desc()",
    )


class MatterBillingRate(Base):
    __tablename__ = "matter_billing_rates"
    __table_args__ = (
        ForeignKeyConstraint(
            ["membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_matter_billing_rates_membership_company",
            ondelete="CASCADE",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    billing_profile_id: Mapped[str] = mapped_column(
        ForeignKey("matter_billing_profiles.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    rate_scope: Mapped[str] = mapped_column(String(32), nullable=False, index=True)
    membership_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    role: Mapped[str | None] = mapped_column(String(32), nullable=True, index=True)
    practice_area: Mapped[str | None] = mapped_column(String(120), nullable=True, index=True)
    currency: Mapped[str] = mapped_column(String(8), nullable=False, default="INR")
    amount_minor_per_hour: Mapped[int] = mapped_column(Integer, nullable=False)
    effective_from: Mapped[date | None] = mapped_column(Date, nullable=True, index=True)
    effective_to: Mapped[date | None] = mapped_column(Date, nullable=True, index=True)
    is_active: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, index=True,
        server_default=true(),
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        nullable=False,
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        onupdate=utcnow,
        nullable=False,
    )

    billing_profile: Mapped[MatterBillingProfile] = relationship(back_populates="rates")
    membership: Mapped[Any | None] = relationship("CompanyMembership")


class MatterInvoiceExport(Base):
    __tablename__ = "matter_invoice_exports"
    __table_args__ = (
        ForeignKeyConstraint(
            ["matter_id", "company_id"],
            ["matters.id", "matters.company_id"],
            name="fk_matter_invoice_exports_matter_company",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["generated_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_matter_invoice_exports_generated_by_membership_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        Index(
            "ix_fk_matter_invoice_exports_generated_by_me_af5926b5",
            "generated_by_membership_id",
            "company_id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    matter_id: Mapped[str] = mapped_column(String(36), nullable=False)
    invoice_id: Mapped[str] = mapped_column(
        ForeignKey("matter_invoices.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    format: Mapped[str] = mapped_column(String(16), nullable=False, default="pdf")
    generated_by_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
    )
    generated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        nullable=False,
    )
    template_version: Mapped[str] = mapped_column(String(40), nullable=False)
    file_name: Mapped[str] = mapped_column(String(255), nullable=False)
    checksum: Mapped[str] = mapped_column(String(64), nullable=False)

    invoice: Mapped[MatterInvoice] = relationship()
    generated_by_membership: Mapped[Any | None] = relationship(
        "CompanyMembership",
        foreign_keys=[generated_by_membership_id],
    )


class CauseListExport(Base):
    __tablename__ = "cause_list_exports"
    __table_args__ = (
        ForeignKeyConstraint(
            ["generated_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_cause_list_exports_generated_by_membership_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        Index(
            "ix_fk_cause_list_exports_generated_by_me_b2e34db8",
            "generated_by_membership_id",
            "company_id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    generated_by_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
    )
    date_from: Mapped[date] = mapped_column(Date, nullable=False, index=True)
    date_to: Mapped[date] = mapped_column(Date, nullable=False, index=True)
    filters_json: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    row_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    format: Mapped[str] = mapped_column(String(16), nullable=False, default="pdf")
    status: Mapped[str] = mapped_column(String(24), nullable=False, default="completed")
    generated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        nullable=False,
    )
    file_name: Mapped[str] = mapped_column(String(255), nullable=False)
    checksum: Mapped[str] = mapped_column(String(64), nullable=False)

    generated_by_membership: Mapped[Any | None] = relationship(
        "CompanyMembership",
        foreign_keys=[generated_by_membership_id],
    )


class MatterTimeEntry(Base):
    __tablename__ = "matter_time_entries"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    matter_id: Mapped[str] = mapped_column(
        ForeignKey("matters.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    author_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    submitted_by_portal_user_id: Mapped[str | None] = mapped_column(
        ForeignKey("portal_users.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    work_date: Mapped[date] = mapped_column(Date, nullable=False)
    description: Mapped[str] = mapped_column(String(500), nullable=False)
    duration_minutes: Mapped[int] = mapped_column(Integer, nullable=False)
    billable: Mapped[bool] = mapped_column(default=True, nullable=False, server_default=true())
    rate_currency: Mapped[str] = mapped_column(String(8), default="INR", nullable=False)
    rate_amount_minor: Mapped[int | None] = mapped_column(Integer, nullable=True)
    billing_rate_id: Mapped[str | None] = mapped_column(
        ForeignKey("matter_billing_rates.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    rate_source: Mapped[str | None] = mapped_column(String(40), nullable=True)
    total_amount_minor: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        nullable=False,
    )

    matter: Mapped[Matter] = relationship(back_populates="time_entries")
    author_membership: Mapped[Any | None] = relationship(
        "CompanyMembership",
        back_populates="logged_time_entries"
    )
    invoice_line_item: Mapped[MatterInvoiceLineItem | None] = relationship(
        back_populates="time_entry"
    )
    billing_rate: Mapped[MatterBillingRate | None] = relationship()


class MatterInvoice(Base):
    __tablename__ = "matter_invoices"
    __table_args__ = (
        ForeignKeyConstraint(
            ["matter_id", "company_id"],
            ["matters.id", "matters.company_id"],
            name="fk_matter_invoices_matter_company",
            ondelete="CASCADE",
        ),
        UniqueConstraint(
            "company_id",
            "invoice_number",
            name="uq_company_invoice_number",
        ),
        # EH-SGR-04: a blank number is not a number. Declared here as well as
        # in 20260820_0002 so the model and the database agree, and so the
        # SQLite test databases enforce it too. The companion immutability
        # trigger is PostgreSQL-only and lives in that migration.
        CheckConstraint(
            "trim(invoice_number) <> ''",
            name="ck_matter_invoice_number_not_blank",
        ),
        CheckConstraint(
            "status IN ('draft', 'needs_review', 'issued', 'partially_paid', "
            "'paid', 'rejected', 'void')",
            name="ck_matter_invoices_status",
        ),
        ForeignKeyConstraint(
            ["issued_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_matter_invoices_issued_by_membership_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        ForeignKeyConstraint(
            ["submitted_by_portal_user_id", "company_id"],
            ["portal_users.id", "portal_users.company_id"],
            name="fk_matter_invoices_submitted_by_portal_user_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        Index(
            "ix_fk_matter_invoices_issued_by_membe_351aa357",
            "issued_by_membership_id",
            "company_id",
        ),
        Index(
            "ix_fk_matter_invoices_submitted_by_po_53d7ce68",
            "submitted_by_portal_user_id",
            "company_id",
        ),
        Index(
            "ix_matter_invoices_company_status_due",
            "company_id",
            "status",
            "due_on",
            "id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=False,
    )
    matter_id: Mapped[str] = mapped_column(String(36), nullable=False)
    issued_by_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
    )
    submitted_by_portal_user_id: Mapped[str | None] = mapped_column(
        ForeignKey("portal_users.id", ondelete="SET NULL"),
        nullable=True,
    )
    billing_profile_id: Mapped[str | None] = mapped_column(
        ForeignKey("matter_billing_profiles.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    invoice_number: Mapped[str] = mapped_column(String(80), nullable=False)
    client_name: Mapped[str | None] = mapped_column(String(255), nullable=True)
    client_billing_name: Mapped[str | None] = mapped_column(String(255), nullable=True)
    client_billing_address: Mapped[str | None] = mapped_column(Text, nullable=True)
    client_gstin: Mapped[str | None] = mapped_column(String(32), nullable=True)
    place_of_supply: Mapped[str | None] = mapped_column(String(120), nullable=True)
    sac_hsn: Mapped[str | None] = mapped_column(String(32), nullable=True)
    firm_legal_name: Mapped[str | None] = mapped_column(String(255), nullable=True)
    firm_address: Mapped[str | None] = mapped_column(Text, nullable=True)
    firm_gstin: Mapped[str | None] = mapped_column(String(32), nullable=True)
    firm_pan: Mapped[str | None] = mapped_column(String(16), nullable=True)
    status: Mapped[str] = mapped_column(String(24), nullable=False, default=InvoiceStatus.DRAFT)
    currency: Mapped[str] = mapped_column(String(8), default="INR", nullable=False)
    subtotal_amount_minor: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    taxable_value_minor: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    cgst_amount_minor: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    sgst_amount_minor: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    igst_amount_minor: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    tax_amount_minor: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    tds_deducted_minor: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    payment_adjustment_minor: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    total_amount_minor: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    amount_received_minor: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    balance_due_minor: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    issued_on: Mapped[date] = mapped_column(Date, nullable=False)
    due_on: Mapped[date | None] = mapped_column(Date, nullable=True)
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    pine_labs_payment_url: Mapped[str | None] = mapped_column(String(1000), nullable=True)
    pine_labs_order_id: Mapped[str | None] = mapped_column(String(255), nullable=True)
    # Outside Counsel Enhancement §10-11: link invoices to counsel/assignment/tasks
    # and preserve immutable revision chains without double-counting totals.
    outside_counsel_id: Mapped[str | None] = mapped_column(
        ForeignKey("outside_counsel.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    outside_counsel_assignment_id: Mapped[str | None] = mapped_column(
        ForeignKey("matter_outside_counsel_assignments.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    supersedes_invoice_id: Mapped[str | None] = mapped_column(String(36), nullable=True, index=True)
    rejection_reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    linked_task_ids_json: Mapped[list[str] | None] = mapped_column(jsonb_type(), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        nullable=False,
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        onupdate=utcnow,
        nullable=False,
    )

    matter: Mapped[Matter] = relationship(back_populates="invoices")
    billing_profile: Mapped[MatterBillingProfile | None] = relationship()
    issued_by_membership: Mapped[Any | None] = relationship(
        "CompanyMembership",
        back_populates="issued_invoices",
        foreign_keys=[issued_by_membership_id],
    )
    line_items: Mapped[list[MatterInvoiceLineItem]] = relationship(
        back_populates="invoice",
        cascade="all, delete-orphan",
        order_by="MatterInvoiceLineItem.created_at.asc()",
    )
    payment_attempts: Mapped[list[MatterInvoicePaymentAttempt]] = relationship(
        back_populates="invoice",
        cascade="all, delete-orphan",
        order_by="desc(MatterInvoicePaymentAttempt.created_at)",
    )


class MatterInvoiceLineItem(Base):
    __tablename__ = "matter_invoice_line_items"
    __table_args__ = (UniqueConstraint("time_entry_id", name="uq_invoice_line_item_time_entry"),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    invoice_id: Mapped[str] = mapped_column(
        ForeignKey("matter_invoices.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    time_entry_id: Mapped[str | None] = mapped_column(
        ForeignKey("matter_time_entries.id", ondelete="SET NULL"),
        nullable=True,
    )
    description: Mapped[str] = mapped_column(String(500), nullable=False)
    category: Mapped[str | None] = mapped_column(String(80), nullable=True)
    sac_hsn: Mapped[str | None] = mapped_column(String(32), nullable=True)
    duration_minutes: Mapped[int | None] = mapped_column(Integer, nullable=True)
    unit_rate_amount_minor: Mapped[int | None] = mapped_column(Integer, nullable=True)
    line_total_amount_minor: Mapped[int] = mapped_column(Integer, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        nullable=False,
    )

    invoice: Mapped[MatterInvoice] = relationship(back_populates="line_items")
    time_entry: Mapped[MatterTimeEntry | None] = relationship(back_populates="invoice_line_item")


class MatterInvoicePaymentAttempt(Base):
    __tablename__ = "matter_invoice_payment_attempts"
    __table_args__ = (
        CheckConstraint(
            "status IN ('pending', 'created', 'partially_paid', 'paid', 'refunded', "
            "'failed', 'cancelled', 'expired', 'unknown')",
            name="ck_matter_invoice_payment_attempts_status",
        ),
        ForeignKeyConstraint(
            ["initiated_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_matter_invoice_payment_attempts_initiated_by_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        Index(
            "ix_fk_matter_invoice_payment_attempts_initiated_by_me_8b1a8c97",
            "initiated_by_membership_id",
            "company_id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    invoice_id: Mapped[str] = mapped_column(
        ForeignKey("matter_invoices.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    initiated_by_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
    )
    provider: Mapped[str] = mapped_column(String(40), nullable=False, default="pine_labs")
    merchant_order_id: Mapped[str] = mapped_column(String(120), unique=True, nullable=False)
    provider_order_id: Mapped[str | None] = mapped_column(String(255), nullable=True, index=True)
    status: Mapped[str] = mapped_column(
        String(24),
        nullable=False,
        default=PaymentAttemptStatus.PENDING,
    )
    amount_minor: Mapped[int] = mapped_column(Integer, nullable=False)
    amount_received_minor: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    currency: Mapped[str] = mapped_column(String(8), nullable=False, default="INR")
    customer_name: Mapped[str | None] = mapped_column(String(255), nullable=True)
    customer_email: Mapped[str | None] = mapped_column(String(320), nullable=True)
    customer_phone: Mapped[str | None] = mapped_column(String(40), nullable=True)
    payment_url: Mapped[str | None] = mapped_column(String(1000), nullable=True)
    provider_reference: Mapped[str | None] = mapped_column(String(255), nullable=True)
    provider_payload_json: Mapped[str | None] = mapped_column(Text, nullable=True)
    last_webhook_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        nullable=False,
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        onupdate=utcnow,
        nullable=False,
    )

    invoice: Mapped[MatterInvoice] = relationship(back_populates="payment_attempts")
    initiated_by_membership: Mapped[Any | None] = relationship(
        "CompanyMembership",
        back_populates="initiated_payment_attempts",
        foreign_keys=[initiated_by_membership_id],
    )


class CaseTrackingSupportMatrix(Base):
    __tablename__ = "case_tracking_support_matrix"
    __table_args__ = (
        UniqueConstraint(
            "provider",
            "court",
            "bench_jurisdiction",
            "lookup_method",
            name="uq_case_tracking_support_matrix_scope",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    provider: Mapped[str] = mapped_column(String(80), nullable=False)
    court: Mapped[str] = mapped_column(String(255), nullable=False, index=True)
    bench_jurisdiction: Mapped[str | None] = mapped_column(String(255), nullable=True, index=True)
    lookup_method: Mapped[str] = mapped_column(String(120), nullable=False)
    refresh_cost_minor: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    bulk_refresh_cost_minor: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    currency: Mapped[str] = mapped_column(String(8), nullable=False, default="INR")
    rate_limit: Mapped[str | None] = mapped_column(String(160), nullable=True)
    freshness_sla: Mapped[str | None] = mapped_column(String(160), nullable=True)
    legal_tos_status: Mapped[str] = mapped_column(String(80), nullable=False, default="unknown")
    failure_code_mapping_json: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    enabled: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, index=True,
        server_default=false(),
    )
    tenant_visible: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, index=True,
        server_default=true(),
    )
    status_notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    evidence_ref: Mapped[str | None] = mapped_column(String(500), nullable=True)
    created_by_platform_admin_id: Mapped[str | None] = mapped_column(
        ForeignKey("platform_admin_memberships.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    updated_by_platform_admin_id: Mapped[str | None] = mapped_column(
        ForeignKey("platform_admin_memberships.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False, index=True
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )

    created_by_platform_admin: Mapped[Any | None] = relationship(
        "PlatformAdminMembership",
        foreign_keys=[created_by_platform_admin_id],
    )
    updated_by_platform_admin: Mapped[Any | None] = relationship(
        "PlatformAdminMembership",
        foreign_keys=[updated_by_platform_admin_id],
    )


class MatterClientAssignment(Base):
    """Link between a matter and a client. Most matters link to
    exactly one client, but corporate-defence / multi-party cases can
    link N clients — hence a full N-N association rather than a
    direct FK on ``Matter``. Role captures whether the client is the
    plaintiff / respondent / etc. on that matter."""

    __tablename__ = "matter_client_assignments"
    __table_args__ = (
        UniqueConstraint(
            "matter_id",
            "client_id",
            name="uq_matter_client_assignment",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    matter_id: Mapped[str] = mapped_column(
        ForeignKey("matters.id", ondelete="CASCADE"),
        nullable=False,
    )
    client_id: Mapped[str] = mapped_column(
        ForeignKey("clients.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    role: Mapped[str | None] = mapped_column(String(60), nullable=True)
    is_primary: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True,
        server_default=true(),
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        nullable=False,
    )

    matter: Mapped[Matter] = relationship(back_populates="client_assignments")
    client: Mapped[Any] = relationship("Client", back_populates="assignments")


class OutsideCounsel(Base):
    __tablename__ = "outside_counsel"
    __table_args__ = (UniqueConstraint("company_id", "name", name="uq_outside_counsel_name"),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=False,
    )
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    primary_contact_name: Mapped[str | None] = mapped_column(String(255), nullable=True)
    primary_contact_email: Mapped[str | None] = mapped_column(String(320), nullable=True)
    primary_contact_phone: Mapped[str | None] = mapped_column(String(40), nullable=True)
    firm_city: Mapped[str | None] = mapped_column(String(255), nullable=True)
    jurisdictions_json: Mapped[str | None] = mapped_column(Text, nullable=True)
    practice_areas_json: Mapped[str | None] = mapped_column(Text, nullable=True)
    panel_status: Mapped[str] = mapped_column(
        String(24),
        nullable=False,
        default=OutsideCounselPanelStatus.ACTIVE,
    )
    internal_notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        nullable=False,
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        onupdate=utcnow,
        nullable=False,
    )

    company: Mapped[Any] = relationship("Company", back_populates="outside_counsel_profiles")
    assignments: Mapped[list[MatterOutsideCounselAssignment]] = relationship(
        back_populates="counsel",
        cascade="all, delete-orphan",
        order_by="desc(MatterOutsideCounselAssignment.updated_at)",
    )
    spend_records: Mapped[list[OutsideCounselSpendRecord]] = relationship(
        back_populates="counsel",
        cascade="all, delete-orphan",
        order_by="desc(OutsideCounselSpendRecord.updated_at)",
    )


class MatterOutsideCounselAssignment(Base):
    __tablename__ = "matter_outside_counsel_assignments"
    __table_args__ = (
        ForeignKeyConstraint(
            ["matter_id", "company_id"],
            ["matters.id", "matters.company_id"],
            name="fk_matter_outside_counsel_assignments_matter_company",
            ondelete="CASCADE",
        ),
        Index("ix_oc_assignments_company_matter_id", "company_id", "matter_id", "id"),
        UniqueConstraint(
            "matter_id",
            "counsel_id",
            name="uq_matter_outside_counsel_assignment",
        ),
        ForeignKeyConstraint(
            ["assigned_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_matter_outside_counsel_assignments_assigned_by_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        Index(
            "ix_fk_matter_outside_counsel_assignmen_assigned_by_mem_c152ab79",
            "assigned_by_membership_id",
            "company_id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=False,
    )
    matter_id: Mapped[str] = mapped_column(String(36), nullable=False)
    counsel_id: Mapped[str] = mapped_column(
        ForeignKey("outside_counsel.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    assigned_by_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
    )
    role_summary: Mapped[str | None] = mapped_column(String(255), nullable=True)
    budget_amount_minor: Mapped[int | None] = mapped_column(Integer, nullable=True)
    currency: Mapped[str] = mapped_column(String(8), default="INR", nullable=False)
    status: Mapped[str] = mapped_column(
        String(24),
        nullable=False,
        default=OutsideCounselAssignmentStatus.APPROVED,
    )
    internal_notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        nullable=False,
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        onupdate=utcnow,
        nullable=False,
    )

    company: Mapped[Any] = relationship(
        "Company",
        back_populates="outside_counsel_assignments",
        overlaps="matter,outside_counsel_assignments",
    )
    matter: Mapped[Matter] = relationship(
        back_populates="outside_counsel_assignments",
        overlaps="company,outside_counsel_assignments",
    )
    counsel: Mapped[OutsideCounsel] = relationship(back_populates="assignments")
    assigned_by_membership: Mapped[Any | None] = relationship(
        "CompanyMembership",
        back_populates="created_outside_counsel_assignments",
        foreign_keys=[assigned_by_membership_id],
    )
    spend_records: Mapped[list[OutsideCounselSpendRecord]] = relationship(
        back_populates="assignment"
    )


class OutsideCounselSpendRecord(Base):
    __tablename__ = "outside_counsel_spend_records"
    __table_args__ = (
        ForeignKeyConstraint(
            ["matter_id", "company_id"],
            ["matters.id", "matters.company_id"],
            name="fk_outside_counsel_spend_records_matter_company",
            ondelete="CASCADE",
        ),
        Index("ix_oc_spend_company_matter_id", "company_id", "matter_id", "id"),
        ForeignKeyConstraint(
            ["recorded_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_outside_counsel_spend_records_recorded_by_membership_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        Index(
            "ix_fk_outside_counsel_spend_records_recorded_by_mem_ce75deb1",
            "recorded_by_membership_id",
            "company_id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=False,
    )
    matter_id: Mapped[str] = mapped_column(
        String(36),
        nullable=False,
        index=True,
    )
    counsel_id: Mapped[str] = mapped_column(
        ForeignKey("outside_counsel.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    assignment_id: Mapped[str | None] = mapped_column(
        ForeignKey("matter_outside_counsel_assignments.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    recorded_by_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
    )
    invoice_reference: Mapped[str | None] = mapped_column(String(120), nullable=True)
    stage_label: Mapped[str | None] = mapped_column(String(120), nullable=True)
    description: Mapped[str] = mapped_column(String(500), nullable=False)
    currency: Mapped[str] = mapped_column(String(8), default="INR", nullable=False)
    amount_minor: Mapped[int] = mapped_column(Integer, nullable=False)
    approved_amount_minor: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    status: Mapped[str] = mapped_column(
        String(24),
        nullable=False,
        default=OutsideCounselSpendStatus.SUBMITTED,
    )
    billed_on: Mapped[date | None] = mapped_column(Date, nullable=True)
    due_on: Mapped[date | None] = mapped_column(Date, nullable=True)
    paid_on: Mapped[date | None] = mapped_column(Date, nullable=True)
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        nullable=False,
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        onupdate=utcnow,
        nullable=False,
    )

    company: Mapped[Any] = relationship(
        "Company",
        back_populates="outside_counsel_spend_records",
        overlaps="matter,outside_counsel_spend_records",
    )
    matter: Mapped[Matter] = relationship(
        back_populates="outside_counsel_spend_records",
        overlaps="company,outside_counsel_spend_records",
    )
    counsel: Mapped[OutsideCounsel] = relationship(back_populates="spend_records")
    assignment: Mapped[MatterOutsideCounselAssignment | None] = relationship(
        back_populates="spend_records"
    )
    recorded_by_membership: Mapped[Any | None] = relationship(
        "CompanyMembership",
        back_populates="recorded_outside_counsel_spend_records",
        foreign_keys=[recorded_by_membership_id],
    )


class DocumentProcessingJob(Base):
    __tablename__ = "document_processing_jobs"
    __table_args__ = (
        Index("ix_document_processing_jobs_queue", "status", "queued_at", "id"),
        Index("ix_document_processing_jobs_recovery", "status", "started_at", "id"),
        Index("ix_document_processing_jobs_company_target", "company_id", "target_type"),
        CheckConstraint(
            "status IN ('queued', 'processing', 'completed', 'failed')",
            name="ck_document_processing_jobs_status",
        ),
        ForeignKeyConstraint(
            ["requested_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_document_processing_jobs_requested_by_membership_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        Index(
            "ix_fk_document_processing_jobs_requested_by_me_b3f5ae11",
            "requested_by_membership_id",
            "company_id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=False,
    )
    requested_by_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
    )
    target_type: Mapped[str] = mapped_column(String(40), nullable=False, index=True)
    attachment_id: Mapped[str] = mapped_column(String(36), nullable=False, index=True)
    action: Mapped[str] = mapped_column(String(24), nullable=False)
    status: Mapped[str] = mapped_column(
        String(24),
        nullable=False,
        default=DocumentProcessingJobStatus.QUEUED,
    )
    attempt_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    no_paid_providers: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, server_default=true(),
    )
    processed_char_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    error_message: Mapped[str | None] = mapped_column(Text, nullable=True)
    queued_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        nullable=False,
    )
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        onupdate=utcnow,
        nullable=False,
    )

    company: Mapped[Any] = relationship("Company", back_populates="document_processing_jobs")
    requested_by_membership: Mapped[Any | None] = relationship(
        "CompanyMembership",
        back_populates="requested_document_processing_jobs",
        foreign_keys=[requested_by_membership_id],
    )


class JudgeDecisionIndex(Base):
    """L-A (MOD-TS-018, 2026-04-26): per-(judge, judgment) row.

    Materialized so bench-strategy panels can list a judge's history
    in O(N) joins instead of recomputing from authority_documents.
    judges_json on every query. Refreshed by
    services/bench_analysis_layers.refresh_judge_decision_index.
    """

    __tablename__ = "judge_decision_index"
    __table_args__ = (
        UniqueConstraint(
            "judge_id",
            "authority_document_id",
            name="uq_judge_decision_index_unique",
        ),
        Index("ix_judge_decision_index_analytics", "judge_id", "is_analytics_eligible", "year"),
        Index("ix_judge_decision_index_year", "judge_id", "year"),
    )

    id: Mapped[str] = mapped_column(
        String(36),
        primary_key=True,
        default=lambda: str(uuid4()),
    )
    judge_id: Mapped[str] = mapped_column(
        ForeignKey("judges.id", ondelete="CASCADE"),
        nullable=False,
    )
    authority_document_id: Mapped[str] = mapped_column(
        ForeignKey("authority_documents.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    role: Mapped[str] = mapped_column(String(24), default="sat_on", nullable=False)
    year: Mapped[int | None] = mapped_column(Integer, nullable=True)
    matched_alias: Mapped[str | None] = mapped_column(String(255), nullable=True)
    match_confidence: Mapped[str | None] = mapped_column(String(24), nullable=True)
    raw_judge_name: Mapped[str | None] = mapped_column(String(255), nullable=True)
    source_ordinal: Mapped[int | None] = mapped_column(Integer, nullable=True)
    mapping_status: Mapped[str] = mapped_column(
        String(32), nullable=False, default="auto_confirmed"
    )
    resolver_version: Mapped[str] = mapped_column(
        String(64), nullable=False, default="judge-alias-v1"
    )
    evidence_json: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    is_analytics_eligible: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=false()
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        nullable=False,
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        onupdate=utcnow,
        nullable=False,
    )


class JudgeAuthorityAffinity(Base):
    """L-B (MOD-TS-018, 2026-04-26): per-(judge, cited authority) row.

    Powers "this bench cites X N times" surfaces in bench-strategy.
    Refreshed nightly by services/bench_analysis_layers.
    """

    __tablename__ = "judge_authority_affinity"
    __table_args__ = (
        UniqueConstraint(
            "judge_id",
            "cited_authority_document_id",
            name="uq_judge_authority_affinity_unique",
        ),
        Index("ix_judge_authority_affinity_count", "judge_id", "citation_count"),
    )

    id: Mapped[str] = mapped_column(
        String(36),
        primary_key=True,
        default=lambda: str(uuid4()),
    )
    judge_id: Mapped[str] = mapped_column(
        ForeignKey("judges.id", ondelete="CASCADE"),
        nullable=False,
    )
    cited_authority_document_id: Mapped[str] = mapped_column(
        ForeignKey("authority_documents.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    citation_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    last_year: Mapped[int | None] = mapped_column(Integer, nullable=True)
    sample_judgment_id: Mapped[str | None] = mapped_column(
        ForeignKey("authority_documents.id", ondelete="SET NULL"),
        nullable=True,
            index=True,
)
    refreshed_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        nullable=False,
    )


class JudgeStatuteFocus(Base):
    """L-C (MOD-TS-018, 2026-04-26): per-(judge, statute_section) row.

    Powers "this bench engages this statute N times" surfaces.
    """

    __tablename__ = "judge_statute_focus"
    __table_args__ = (
        UniqueConstraint(
            "judge_id",
            "statute_section_id",
            name="uq_judge_statute_focus_unique",
        ),
        Index("ix_judge_statute_focus_count", "judge_id", "citation_count"),
    )

    id: Mapped[str] = mapped_column(
        String(36),
        primary_key=True,
        default=lambda: str(uuid4()),
    )
    judge_id: Mapped[str] = mapped_column(
        ForeignKey("judges.id", ondelete="CASCADE"),
        nullable=False,
    )
    statute_section_id: Mapped[str] = mapped_column(
        ForeignKey("statute_sections.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    citation_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    last_year: Mapped[int | None] = mapped_column(Integer, nullable=True)
    sample_judgment_id: Mapped[str | None] = mapped_column(
        ForeignKey("authority_documents.id", ondelete="SET NULL"),
        nullable=True,
            index=True,
)
    refreshed_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        nullable=False,
    )


class MatterStrategyEntry(Base):
    """Lawyer-owned strategy work product for a matter.

    Distinct from ``Recommendation`` rows, which remain system-generated
    decision support. This table holds human-authored plan/decision notes.
    """

    __tablename__ = "matter_strategy_entries"
    __table_args__ = (
        ForeignKeyConstraint(
            ["matter_id", "company_id"],
            ["matters.id", "matters.company_id"],
            name="fk_matter_strategy_entries_matter_company",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["created_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_matter_strategy_entries_created_by_membership_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        ForeignKeyConstraint(
            ["owner_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_matter_strategy_entries_owner_membership_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        ForeignKeyConstraint(
            ["source_recommendation_id", "company_id"],
            ["recommendations.id", "recommendations.company_id"],
            name="fk_matter_strategy_entries_source_recommendation_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        ForeignKeyConstraint(
            ["updated_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_matter_strategy_entries_updated_by_membership_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        Index(
            "ix_fk_matter_strategy_entries_created_by_memb_9ba72d54",
            "created_by_membership_id",
            "company_id",
        ),
        Index(
            "ix_fk_matter_strategy_entries_owner_membershi_41a42521",
            "owner_membership_id",
            "company_id",
        ),
        Index(
            "ix_fk_matter_strategy_entries_source_recommen_04818642",
            "source_recommendation_id",
            "company_id",
        ),
        Index(
            "ix_fk_matter_strategy_entries_updated_by_memb_86a21499",
            "updated_by_membership_id",
            "company_id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    matter_id: Mapped[str] = mapped_column(String(36), nullable=False)
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    body: Mapped[str] = mapped_column(Text, nullable=False)
    entry_type: Mapped[str] = mapped_column(String(24), nullable=False, default="plan")
    status: Mapped[str] = mapped_column(String(24), nullable=False, default="active")
    owner_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
    )
    created_by_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
    )
    updated_by_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
    )
    source_recommendation_id: Mapped[str | None] = mapped_column(
        ForeignKey("recommendations.id", ondelete="SET NULL"),
        nullable=True,
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        nullable=False,
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        onupdate=utcnow,
        nullable=False,
    )

    company: Mapped[Any] = relationship("Company", overlaps="matter")
    matter: Mapped[Matter] = relationship(overlaps="company")
    owner_membership: Mapped[Any | None] = relationship(
        "CompanyMembership",
        foreign_keys=[owner_membership_id]
    )
    created_by_membership: Mapped[Any | None] = relationship(
        "CompanyMembership",
        foreign_keys=[created_by_membership_id]
    )
    updated_by_membership: Mapped[Any | None] = relationship(
        "CompanyMembership",
        foreign_keys=[updated_by_membership_id]
    )
    source_recommendation: Mapped[Any | None] = relationship(
        "Recommendation",
        foreign_keys=[source_recommendation_id],
    )


class HearingPack(Base):
    """Assembled hearing brief. Always tenant-scoped via matter_id and
    always review_required until a partner reviews it (PRD §17.4)."""

    __tablename__ = "hearing_packs"
    __table_args__ = (
        Index(
            "ix_hearing_pack_matter_hearing_generated_id",
            "matter_id", "hearing_id", "generated_at", "id",
        ),
        Index("ix_hearing_packs_matter_status", "matter_id", "status"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    matter_id: Mapped[str] = mapped_column(
        ForeignKey("matters.id", ondelete="CASCADE"),
        nullable=False,
    )
    hearing_id: Mapped[str | None] = mapped_column(
        ForeignKey("matter_hearings.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    generated_by_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
            index=True,
)
    reviewed_by_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
            index=True,
)
    model_run_id: Mapped[str | None] = mapped_column(
        ForeignKey("model_runs.id", ondelete="SET NULL"),
        nullable=True,
            index=True,
)
    status: Mapped[str] = mapped_column(String(24), nullable=False, default=HearingPackStatus.DRAFT)
    summary: Mapped[str] = mapped_column(Text, nullable=False)
    review_required: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True,
        server_default=true(),
    )
    generated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        nullable=False,
    )
    reviewed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    items: Mapped[list[HearingPackItem]] = relationship(
        back_populates="pack",
        cascade="all, delete-orphan",
        order_by="HearingPackItem.rank",
    )


class HearingPackItem(Base):
    __tablename__ = "hearing_pack_items"
    __table_args__ = (
        Index(
            "ix_hearing_pack_item_parent_rank_id",
            "pack_id", "rank", "id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    pack_id: Mapped[str] = mapped_column(
        ForeignKey("hearing_packs.id", ondelete="CASCADE"),
        nullable=False,
    )
    item_type: Mapped[str] = mapped_column(String(40), nullable=False)
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    body: Mapped[str] = mapped_column(Text, nullable=False)
    rank: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    source_ref: Mapped[str | None] = mapped_column(String(500), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        nullable=False,
    )

    pack: Mapped[HearingPack] = relationship(back_populates="items")


class MatterAccessGrant(Base):
    """Explicit per-user grant on a matter. Only consulted when the
    matter has `restricted_access=True`; otherwise company role rules
    the decision."""

    __tablename__ = "matter_access_grants"
    __table_args__ = (
        ForeignKeyConstraint(
            ["matter_id", "company_id"],
            ["matters.id", "matters.company_id"],
            name="fk_access_grant_matter_company",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["ip_docket_id", "company_id"],
            ["ip_docket_records.id", "ip_docket_records.company_id"],
            name="fk_access_grant_ip_docket_company",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_access_grant_membership_company",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["team_id", "company_id"],
            ["teams.id", "teams.company_id"],
            name="fk_access_grant_team_company",
            ondelete="CASCADE",
        ),
        CheckConstraint(
            "(CASE WHEN matter_id IS NOT NULL THEN 1 ELSE 0 END + "
            "CASE WHEN ip_docket_id IS NOT NULL THEN 1 ELSE 0 END) = 1",
            name="ck_access_grant_exactly_one_target",
        ),
        CheckConstraint(
            "(CASE WHEN membership_id IS NOT NULL THEN 1 ELSE 0 END + "
            "CASE WHEN team_id IS NOT NULL THEN 1 ELSE 0 END) = 1",
            name="ck_access_grant_exactly_one_subject",
        ),
        CheckConstraint(
            "record_version >= 0",
            name="ck_access_grant_record_version_nonnegative",
        ),
        CheckConstraint(
            "expires_at IS NULL OR effective_from IS NULL OR expires_at > effective_from",
            name="ck_access_grant_effective_window",
        ),
        Index(
            "uq_access_grant_active_matter_membership",
            "matter_id",
            "membership_id",
            unique=True,
            sqlite_where=text(
                "revoked_at IS NULL AND matter_id IS NOT NULL AND membership_id IS NOT NULL"
            ),
            postgresql_where=text(
                "revoked_at IS NULL AND matter_id IS NOT NULL AND membership_id IS NOT NULL"
            ),
        ),
        Index(
            "uq_access_grant_active_matter_team",
            "matter_id",
            "team_id",
            unique=True,
            sqlite_where=text(
                "revoked_at IS NULL AND matter_id IS NOT NULL AND team_id IS NOT NULL"
            ),
            postgresql_where=text(
                "revoked_at IS NULL AND matter_id IS NOT NULL AND team_id IS NOT NULL"
            ),
        ),
        Index(
            "uq_access_grant_active_ip_membership",
            "ip_docket_id",
            "membership_id",
            unique=True,
            sqlite_where=text(
                "revoked_at IS NULL AND ip_docket_id IS NOT NULL AND membership_id IS NOT NULL"
            ),
            postgresql_where=text(
                "revoked_at IS NULL AND ip_docket_id IS NOT NULL AND membership_id IS NOT NULL"
            ),
        ),
        Index(
            "uq_access_grant_active_ip_team",
            "ip_docket_id",
            "team_id",
            unique=True,
            sqlite_where=text(
                "revoked_at IS NULL AND ip_docket_id IS NOT NULL AND team_id IS NOT NULL"
            ),
            postgresql_where=text(
                "revoked_at IS NULL AND ip_docket_id IS NOT NULL AND team_id IS NOT NULL"
            ),
        ),
        Index("ix_fk_matter_access_grants_matter_id_compa_c40d7c99", "matter_id", "company_id"),
        Index(
            "ix_fk_matter_access_grants_ip_docket_id_co_72a80060",
            "ip_docket_id",
            "company_id",
        ),
        Index(
            "ix_fk_matter_access_grants_membership_id_c_038f87ca",
            "membership_id",
            "company_id",
        ),
        ForeignKeyConstraint(
            ["granted_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_matter_access_grants_granted_by_membership_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        ForeignKeyConstraint(
            ["revoked_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_matter_access_grants_revoked_by_membership_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        Index(
            "ix_fk_matter_access_grants_granted_by_memb_92855c23",
            "granted_by_membership_id",
            "company_id",
        ),
        Index(
            "ix_fk_matter_access_grants_revoked_by_memb_86063867",
            "revoked_by_membership_id",
            "company_id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str | None] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"), nullable=True, index=True
    )
    matter_id: Mapped[str | None] = mapped_column(
        ForeignKey("matters.id", ondelete="CASCADE"),
        nullable=True,
    )
    ip_docket_id: Mapped[str | None] = mapped_column(
        ForeignKey("ip_docket_records.id", ondelete="CASCADE"),
        nullable=True,
    )
    membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="CASCADE"),
        nullable=True,
    )
    team_id: Mapped[str | None] = mapped_column(
        ForeignKey("teams.id", ondelete="CASCADE"), nullable=True, index=True
    )
    access_level: Mapped[str] = mapped_column(
        String(24), nullable=False, default=MatterAccessLevel.MEMBER
    )
    reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    granted_by_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
)
    effective_from: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=True, index=True
    )
    expires_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True, index=True
    )
    revoked_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True, index=True
    )
    revoked_by_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
    )
    record_version: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        nullable=False,
    )


class EthicalWall(Base):
    """Exclusion list. An `excluded_membership_id` row blocks that
    membership from accessing the matter even if they have a grant
    or (in unrestricted mode) would see it by default.

    The matter's own assignee and company owners bypass walls in the
    enforcement helper — a firm shouldn't accidentally lock its own
    partners out of a matter they own."""

    __tablename__ = "ethical_walls"
    __table_args__ = (
        ForeignKeyConstraint(
            ["matter_id", "company_id"],
            ["matters.id", "matters.company_id"],
            name="fk_ethical_wall_matter_company",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["ip_docket_id", "company_id"],
            ["ip_docket_records.id", "ip_docket_records.company_id"],
            name="fk_ethical_wall_ip_docket_company",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["excluded_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_ethical_wall_membership_company",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["excluded_team_id", "company_id"],
            ["teams.id", "teams.company_id"],
            name="fk_ethical_wall_team_company",
            ondelete="CASCADE",
        ),
        CheckConstraint(
            "(CASE WHEN matter_id IS NOT NULL THEN 1 ELSE 0 END + "
            "CASE WHEN ip_docket_id IS NOT NULL THEN 1 ELSE 0 END) = 1",
            name="ck_ethical_wall_exactly_one_target",
        ),
        CheckConstraint(
            "(CASE WHEN excluded_membership_id IS NOT NULL THEN 1 ELSE 0 END + "
            "CASE WHEN excluded_team_id IS NOT NULL THEN 1 ELSE 0 END) = 1",
            name="ck_ethical_wall_exactly_one_subject",
        ),
        CheckConstraint(
            "record_version >= 0",
            name="ck_ethical_wall_record_version_nonnegative",
        ),
        CheckConstraint(
            "expires_at IS NULL OR effective_from IS NULL OR expires_at > effective_from",
            name="ck_ethical_wall_effective_window",
        ),
        Index(
            "uq_ethical_wall_active_matter_membership",
            "matter_id",
            "excluded_membership_id",
            unique=True,
            sqlite_where=text(
                "revoked_at IS NULL AND matter_id IS NOT NULL "
                "AND excluded_membership_id IS NOT NULL"
            ),
            postgresql_where=text(
                "revoked_at IS NULL AND matter_id IS NOT NULL "
                "AND excluded_membership_id IS NOT NULL"
            ),
        ),
        Index(
            "uq_ethical_wall_active_matter_team",
            "matter_id",
            "excluded_team_id",
            unique=True,
            sqlite_where=text(
                "revoked_at IS NULL AND matter_id IS NOT NULL AND excluded_team_id IS NOT NULL"
            ),
            postgresql_where=text(
                "revoked_at IS NULL AND matter_id IS NOT NULL AND excluded_team_id IS NOT NULL"
            ),
        ),
        Index(
            "uq_ethical_wall_active_ip_membership",
            "ip_docket_id",
            "excluded_membership_id",
            unique=True,
            sqlite_where=text(
                "revoked_at IS NULL AND ip_docket_id IS NOT NULL "
                "AND excluded_membership_id IS NOT NULL"
            ),
            postgresql_where=text(
                "revoked_at IS NULL AND ip_docket_id IS NOT NULL "
                "AND excluded_membership_id IS NOT NULL"
            ),
        ),
        Index(
            "uq_ethical_wall_active_ip_team",
            "ip_docket_id",
            "excluded_team_id",
            unique=True,
            sqlite_where=text(
                "revoked_at IS NULL AND ip_docket_id IS NOT NULL AND excluded_team_id IS NOT NULL"
            ),
            postgresql_where=text(
                "revoked_at IS NULL AND ip_docket_id IS NOT NULL AND excluded_team_id IS NOT NULL"
            ),
        ),
        Index("ix_fk_ethical_walls_matter_id_compa_dcb48195", "matter_id", "company_id"),
        Index("ix_fk_ethical_walls_ip_docket_id_co_c4a882d5", "ip_docket_id", "company_id"),
        Index(
            "ix_fk_ethical_walls_excluded_member_602afdec",
            "excluded_membership_id",
            "company_id",
        ),
        ForeignKeyConstraint(
            ["created_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_ethical_walls_created_by_membership_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        ForeignKeyConstraint(
            ["revoked_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_ethical_walls_revoked_by_membership_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        Index(
            "ix_fk_ethical_walls_created_by_memb_c0ce73e4",
            "created_by_membership_id",
            "company_id",
        ),
        Index(
            "ix_fk_ethical_walls_revoked_by_memb_aba7f46e",
            "revoked_by_membership_id",
            "company_id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str | None] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"), nullable=True, index=True
    )
    matter_id: Mapped[str | None] = mapped_column(
        ForeignKey("matters.id", ondelete="CASCADE"),
        nullable=True,
    )
    ip_docket_id: Mapped[str | None] = mapped_column(
        ForeignKey("ip_docket_records.id", ondelete="CASCADE"),
        nullable=True,
    )
    excluded_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="CASCADE"),
        nullable=True,
    )
    excluded_team_id: Mapped[str | None] = mapped_column(
        ForeignKey("teams.id", ondelete="CASCADE"), nullable=True, index=True
    )
    reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_by_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
)
    effective_from: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=True, index=True
    )
    expires_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True, index=True
    )
    revoked_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True, index=True
    )
    revoked_by_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
    )
    record_version: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        nullable=False,
    )


class Court(Base):
    """Master record for a court. FK target for `Matter.court_id`. The
    freeform `Matter.court_name` column stays as a fallback for courts
    we haven't catalogued — migrations do not backfill `court_id`, so
    old rows keep working."""

    __tablename__ = "courts"
    __table_args__ = (UniqueConstraint("name", name="uq_courts_name"),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    short_name: Mapped[str] = mapped_column(String(80), nullable=False)
    forum_level: Mapped[str] = mapped_column(String(40), nullable=False, index=True)
    jurisdiction: Mapped[str | None] = mapped_column(String(120), nullable=True)
    seat_city: Mapped[str | None] = mapped_column(String(120), nullable=True)
    # The key used by the corpus ingester's HC_COURT_CATALOG, so we
    # can join court rows to S3-partitioned authorities.
    hc_catalog_key: Mapped[str | None] = mapped_column(String(40), nullable=True)
    is_active: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True,
        server_default=true(),
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        nullable=False,
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        onupdate=utcnow,
        nullable=False,
    )


class ForumCatalogEntry(Base):
    """Public court/forum selector catalog.

    This table intentionally has no company_id: it is a shared legal forum
    taxonomy, not tenant data. Matter rows copy the selected metadata so legacy
    free-text court_name values continue to render if a catalog entry changes.
    """

    __tablename__ = "forum_catalog_entries"

    id: Mapped[str] = mapped_column(String(120), primary_key=True)
    parent_id: Mapped[str | None] = mapped_column(
        ForeignKey("forum_catalog_entries.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    court_id: Mapped[str | None] = mapped_column(
        ForeignKey("courts.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    normalized_name: Mapped[str] = mapped_column(String(255), nullable=False, index=True)
    forum_type: Mapped[str] = mapped_column(String(40), nullable=False, index=True)
    forum_level: Mapped[str] = mapped_column(String(40), nullable=False, index=True)
    state: Mapped[str | None] = mapped_column(String(120), nullable=True, index=True)
    district: Mapped[str | None] = mapped_column(String(120), nullable=True, index=True)
    city: Mapped[str | None] = mapped_column(String(120), nullable=True)
    consumer_level: Mapped[str | None] = mapped_column(String(24), nullable=True)
    source_name: Mapped[str] = mapped_column(String(160), nullable=False)
    source_url: Mapped[str | None] = mapped_column(String(500), nullable=True)
    # The court or tribunal's own official website, opened from every court
    # badge. Only an https address on a government domain, recorded with the
    # government directory or official page that confirmed it; null means the
    # badge renders as plain text rather than a guessed link.
    official_website_url: Mapped[str | None] = mapped_column(String(500), nullable=True)
    official_website_source_url: Mapped[str | None] = mapped_column(
        String(500), nullable=True
    )
    lineage: Mapped[str] = mapped_column(String(500), nullable=False)
    aliases_json: Mapped[list[str]] = mapped_column(JSON, nullable=False, default=list)
    display_order: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    is_active: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True,
        server_default=true(),
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        nullable=False,
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        onupdate=utcnow,
        nullable=False,
    )

    parent: Mapped[ForumCatalogEntry | None] = relationship(
        remote_side=[id],
        foreign_keys=[parent_id],
    )
    court: Mapped[Court | None] = relationship(foreign_keys=[court_id])
    aliases: Mapped[list[ForumCatalogAlias]] = relationship(
        back_populates="entry",
        cascade="all, delete-orphan",
    )


class ForumCatalogAlias(Base):
    """Reviewed alternate label for one canonical forum catalog entry."""

    __tablename__ = "forum_catalog_aliases"
    __table_args__ = (
        UniqueConstraint(
            "forum_catalog_entry_id",
            "normalized_alias",
            name="uq_forum_catalog_alias_entry_normalized",
        ),
        Index(
            "ix_forum_catalog_aliases_normalized_active_verified",
            "normalized_alias",
            "is_active",
            "verification_status",
        ),
        CheckConstraint(
            "alias_type IN ('court_complex', 'abbreviation', 'legacy_name', "
            "'local_name', 'spelling_variant', 'provider_label', 'other')",
            name="ck_forum_catalog_alias_type",
        ),
        CheckConstraint(
            "verification_status IN ('pending', 'verified', 'rejected')",
            name="ck_forum_catalog_alias_verification_status",
        ),
        CheckConstraint(
            "record_version >= 0",
            name="ck_forum_catalog_alias_record_version",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    forum_catalog_entry_id: Mapped[str] = mapped_column(
        ForeignKey("forum_catalog_entries.id", ondelete="CASCADE"),
        nullable=False,
    )
    alias: Mapped[str] = mapped_column(String(255), nullable=False)
    normalized_alias: Mapped[str] = mapped_column(String(255), nullable=False)
    alias_type: Mapped[str] = mapped_column(String(32), nullable=False, default="court_complex")
    source_name: Mapped[str] = mapped_column(String(160), nullable=False)
    source_url: Mapped[str | None] = mapped_column(String(500), nullable=True)
    verification_status: Mapped[str] = mapped_column(String(32), nullable=False, default="verified")
    is_active: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, index=True,
        server_default=true(),
    )
    reviewed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    record_version: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    created_by_platform_admin_id: Mapped[str | None] = mapped_column(
        ForeignKey("platform_admin_memberships.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    reviewed_by_platform_admin_id: Mapped[str | None] = mapped_column(
        ForeignKey("platform_admin_memberships.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    updated_by_platform_admin_id: Mapped[str | None] = mapped_column(
        ForeignKey("platform_admin_memberships.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )

    entry: Mapped[ForumCatalogEntry] = relationship(back_populates="aliases")
    created_by_platform_admin: Mapped[Any | None] = relationship(
        "PlatformAdminMembership",
        foreign_keys=[created_by_platform_admin_id]
    )
    reviewed_by_platform_admin: Mapped[Any | None] = relationship(
        "PlatformAdminMembership",
        foreign_keys=[reviewed_by_platform_admin_id]
    )
    updated_by_platform_admin: Mapped[Any | None] = relationship(
        "PlatformAdminMembership",
        foreign_keys=[updated_by_platform_admin_id]
    )


class Bench(Base):
    __tablename__ = "benches"
    __table_args__ = (UniqueConstraint("court_id", "name", name="uq_benches_court_name"),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    court_id: Mapped[str] = mapped_column(
        ForeignKey("courts.id", ondelete="CASCADE"),
        nullable=False,
    )
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    seat_city: Mapped[str | None] = mapped_column(String(120), nullable=True)
    source_name: Mapped[str | None] = mapped_column(String(160), nullable=True)
    source_url: Mapped[str | None] = mapped_column(String(500), nullable=True)
    source_reference: Mapped[str | None] = mapped_column(String(500), nullable=True)
    record_version: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        nullable=False,
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        onupdate=utcnow,
        nullable=False,
    )


class Judge(Base):
    """Judge master record.

    Use this for profile pages, citation trends, cause-list dedup, and
    controlled predictive intelligence only through source-backed LI-S7
    contracts. Do not build opaque judge favorability scoring on top of it.
    """

    __tablename__ = "judges"
    __table_args__ = (UniqueConstraint("court_id", "full_name", name="uq_judges_court_name"),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    court_id: Mapped[str] = mapped_column(
        ForeignKey("courts.id", ondelete="CASCADE"),
        nullable=False,
    )
    full_name: Mapped[str] = mapped_column(String(255), nullable=False, index=True)
    honorific: Mapped[str | None] = mapped_column(String(80), nullable=True)
    current_position: Mapped[str | None] = mapped_column(String(255), nullable=True)
    source_name: Mapped[str | None] = mapped_column(String(160), nullable=True)
    source_url: Mapped[str | None] = mapped_column(String(500), nullable=True)
    source_reference: Mapped[str | None] = mapped_column(String(500), nullable=True)
    identity_version: Mapped[int] = mapped_column(
        Integer, nullable=False, default=1, server_default="1"
    )
    record_version: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    merged_into_judge_id: Mapped[str | None] = mapped_column(
        ForeignKey("judges.id", ondelete="RESTRICT"),
        nullable=True,
        index=True,
    )
    is_active: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True,
        server_default=true(),
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        nullable=False,
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        onupdate=utcnow,
        nullable=False,
    )


class JudgeAlias(Base):
    """Slice D (MOD-TS-001-E, 2026-04-25) — alternate spellings for a
    judge's name so the bench-name resolver can match
    'Justice A.K. Sikri' to 'Justice Adarsh Kumar Sikri'. Replaces
    the prior ILIKE-on-judges_json fragility.

    alias_text is the human-friendly form; alias_normalised is
    lowercase + punctuation-stripped + collapsed-whitespace for
    O(1) lookup.
    """

    __tablename__ = "judge_aliases"
    __table_args__ = (
        UniqueConstraint(
            "judge_id",
            "alias_normalised",
            name="uq_judge_aliases_unique",
        ),
    )

    id: Mapped[str] = mapped_column(
        String(36),
        primary_key=True,
        default=lambda: str(uuid4()),
    )
    judge_id: Mapped[str] = mapped_column(
        ForeignKey("judges.id", ondelete="CASCADE"),
        nullable=False,
    )
    alias_text: Mapped[str] = mapped_column(String(255), nullable=False, index=True)
    alias_normalised: Mapped[str] = mapped_column(
        String(255),
        nullable=False,
        index=True,
    )
    # One of: sci_gov_in, hc_scrape, manual, auto_extract.
    source: Mapped[str] = mapped_column(String(64), nullable=False)
    source_url: Mapped[str | None] = mapped_column(String(500), nullable=True)
    source_evidence_text: Mapped[str | None] = mapped_column(Text, nullable=True)
    is_active: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True,
        server_default=true(),
    )
    record_version: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        nullable=False,
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        onupdate=utcnow,
        nullable=False,
    )


class BenchAlias(Base):
    """Alternate sourced names for one canonical bench."""

    __tablename__ = "bench_aliases"
    __table_args__ = (
        UniqueConstraint(
            "bench_id",
            "alias_normalised",
            name="uq_bench_aliases_unique",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    bench_id: Mapped[str] = mapped_column(
        ForeignKey("benches.id", ondelete="CASCADE"), nullable=False
    )
    alias_text: Mapped[str] = mapped_column(String(255), nullable=False, index=True)
    alias_normalised: Mapped[str] = mapped_column(String(255), nullable=False, index=True)
    source: Mapped[str] = mapped_column(String(64), nullable=False)
    source_url: Mapped[str | None] = mapped_column(String(500), nullable=True)
    is_active: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True,
        server_default=true(),
    )
    record_version: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )


class JudgeMappingReview(Base):
    """Curator queue for unresolved or colliding authority judge evidence."""

    __tablename__ = "judge_mapping_reviews"
    __table_args__ = (
        UniqueConstraint(
            "authority_document_id",
            "source_ordinal",
            "raw_judge_name_normalised",
            name="uq_judge_mapping_reviews_evidence",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    authority_document_id: Mapped[str] = mapped_column(
        ForeignKey("authority_documents.id", ondelete="CASCADE"),
        nullable=False,
    )
    court_id: Mapped[str | None] = mapped_column(
        ForeignKey("courts.id", ondelete="SET NULL"), nullable=True, index=True
    )
    raw_judge_name: Mapped[str] = mapped_column(String(255), nullable=False)
    raw_judge_name_normalised: Mapped[str] = mapped_column(String(255), nullable=False)
    source_ordinal: Mapped[int] = mapped_column(Integer, nullable=False)
    reason: Mapped[str] = mapped_column(String(32), nullable=False, index=True)
    candidate_judge_ids_json: Mapped[list[str] | None] = mapped_column(JSON, nullable=True)
    status: Mapped[str] = mapped_column(String(24), nullable=False, default="open", index=True)
    resolver_version: Mapped[str] = mapped_column(String(64), nullable=False)
    resolved_judge_id: Mapped[str | None] = mapped_column(
        ForeignKey("judges.id", ondelete="SET NULL"), nullable=True, index=True
    )
    resolution_note: Mapped[str | None] = mapped_column(Text, nullable=True)
    resolved_by_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    resolved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    record_version: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )


class JudgeAppointment(Base):
    """Career history per judge — every court a judge has served on.

    MOD-TS-001-B (Slice A, 2026-04-25). The Judge.court_id FK only
    captures the current appointment; this table captures the full
    timeline so a judge profile page can render the elevations + prior
    courts. Source-attributed per the bench-aware drafting hard rules
    (no rows without source_url).
    """

    __tablename__ = "judge_appointments"
    __table_args__ = (
        UniqueConstraint(
            "judge_id",
            "court_id",
            "role",
            "start_date",
            name="uq_judge_appointments_unique",
        ),
        Index("ix_judge_appointments_timeline", "judge_id", "start_date"),
    )

    id: Mapped[str] = mapped_column(
        String(36),
        primary_key=True,
        default=lambda: str(uuid4()),
    )
    judge_id: Mapped[str] = mapped_column(
        ForeignKey("judges.id", ondelete="CASCADE"),
        nullable=False,
    )
    court_id: Mapped[str] = mapped_column(
        ForeignKey("courts.id", ondelete="RESTRICT"),
        nullable=False,
        index=True,
    )
    # Free string rather than enum so HCs can introduce roles
    # ("acting_chief_justice", "additional_judge") without a migration.
    # Loader / backfill code is responsible for normalising input.
    role: Mapped[str] = mapped_column(String(64), nullable=False)
    start_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    # Active appointment = end_date IS NULL. The seeder leaves NULL on
    # the current appointment row + sets a real date on prior rows
    # when the source provides one.
    end_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    source_url: Mapped[str | None] = mapped_column(String(500), nullable=True)
    source_evidence_text: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        nullable=False,
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        onupdate=utcnow,
        nullable=False,
    )


class MatterStatuteReference(Base):
    """Matter → StatuteSection link with relevance label."""

    __tablename__ = "matter_statute_references"
    __table_args__ = (
        UniqueConstraint(
            "matter_id",
            "section_id",
            "relevance",
            name="uq_matter_statute_references_unique",
        ),
    )

    id: Mapped[str] = mapped_column(
        String(36),
        primary_key=True,
        default=lambda: str(uuid4()),
    )
    matter_id: Mapped[str] = mapped_column(
        ForeignKey("matters.id", ondelete="CASCADE"),
        nullable=False,
    )
    section_id: Mapped[str] = mapped_column(
        ForeignKey("statute_sections.id", ondelete="RESTRICT"),
        nullable=False,
        index=True,
    )
    # 'cited' (we rely on it) | 'opposing' (other side relies on it)
    # | 'context' (in scope but not load-bearing). Free string so we
    # can extend without a migration.
    relevance: Mapped[str] = mapped_column(String(32), nullable=False, default="cited")
    added_by_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
            index=True,
)
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        nullable=False,
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        onupdate=utcnow,
        nullable=False,
    )


class MatterAttachmentAnnotation(Base):
    """Sprint Q10 — per-matter annotations on an uploaded attachment.

    Rendered as an overlay by the PDF viewer at
    ``/app/matters/{id}/documents/{attachment_id}/view``. Scoped to
    the owning matter's company_id; callers MUST filter by
    company_id + matter_id before writing / reading.

    ``page`` is 1-based. ``bbox`` is stored as a JSON array
    ``[x0, y0, x1, y1]`` in pdfjs text-layer coordinates (pre-zoom);
    the viewer scales at render time. Nullable when the annotation
    is "about the page" rather than a specific rectangle (plain
    page-level note).
    """

    __tablename__ = "matter_attachment_annotations"
    __table_args__ = (
        ForeignKeyConstraint(
            ["matter_id", "company_id"],
            ["matters.id", "matters.company_id"],
            name="fk_matter_attachment_annotations_matter_company",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["created_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_matter_attachment_annotations_created_by_membership_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        Index(
            "ix_fk_matter_attachment_annotations_created_by_memb_2d464d5e",
            "created_by_membership_id",
            "company_id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    matter_id: Mapped[str] = mapped_column(String(36), nullable=False)
    matter_attachment_id: Mapped[str] = mapped_column(
        ForeignKey("matter_attachments.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    created_by_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
    )
    kind: Mapped[str] = mapped_column(
        String(24),
        nullable=False,
        default=MatterAttachmentAnnotationKind.HIGHLIGHT,
    )
    page: Mapped[int] = mapped_column(Integer, nullable=False)
    bbox_json: Mapped[str | None] = mapped_column(Text, nullable=True)
    quoted_text: Mapped[str | None] = mapped_column(Text, nullable=True)
    body: Mapped[str | None] = mapped_column(Text, nullable=True)
    color: Mapped[str | None] = mapped_column(String(24), nullable=True)
    is_archived: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False,
        server_default=false(),
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=utcnow,
        onupdate=utcnow,
    )


class MatterDeadline(Base):
    """Generic deadline on a matter (Sprint 13 partial / BG-041).

    Hearings, drafts, contracts, intake, and post-hearing follow-ups
    all write to this single table so "what is due this week for
    tenant X" is one query, not four joined ones.
    """

    __tablename__ = "matter_deadlines"
    __table_args__ = (
        ForeignKeyConstraint(
            ["matter_id", "company_id"],
            ["matters.id", "matters.company_id"],
            name="fk_matter_deadline_matter_company",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["ip_docket_id", "company_id"],
            ["ip_docket_records.id", "ip_docket_records.company_id"],
            name="fk_matter_deadline_ip_docket_company",
            ondelete="CASCADE",
        ),
        UniqueConstraint("id", "company_id", name="uq_matter_deadline_id_company"),
        CheckConstraint(
            "(CASE WHEN matter_id IS NOT NULL THEN 1 ELSE 0 END + "
            "CASE WHEN ip_docket_id IS NOT NULL THEN 1 ELSE 0 END) = 1",
            name="ck_matter_deadline_exactly_one_target",
        ),
        ForeignKeyConstraint(
            [
                "neutralized_by_ip_lifecycle_event_id",
                "company_id",
                "ip_docket_id",
                "neutralized_by_ip_lifecycle_version",
            ],
            [
                "ip_docket_events.id",
                "ip_docket_events.company_id",
                "ip_docket_events.docket_id",
                "ip_docket_events.resulting_lifecycle_version",
            ],
            name="fk_matter_deadline_neutralized_event_company",
            ondelete="RESTRICT",
        ),
        CheckConstraint(
            "(neutralized_by_ip_lifecycle_event_id IS NULL AND "
            "neutralized_by_ip_lifecycle_version IS NULL AND neutralized_at IS NULL) OR "
            "(neutralized_by_ip_lifecycle_event_id IS NOT NULL AND "
            "neutralized_by_ip_lifecycle_version IS NOT NULL AND neutralized_at IS NOT NULL "
            "AND company_id IS NOT NULL)",
            name="ck_matter_deadline_ip_lifecycle_provenance_complete",
        ),
        CheckConstraint(
            "neutralized_by_ip_lifecycle_version IS NULL OR "
            "neutralized_by_ip_lifecycle_version > 0",
            name="ck_matter_deadline_ip_lifecycle_version_positive",
        ),
        CheckConstraint(
            "neutralized_by_ip_lifecycle_event_id IS NULL OR status = 'cancelled'",
            name="ck_matter_deadline_ip_lifecycle_terminal_state",
        ),
        CheckConstraint(
            "neutralized_by_ip_lifecycle_event_id IS NULL OR ip_docket_id IS NOT NULL",
            name="ck_matter_deadline_ip_lifecycle_provenance_target",
        ),
        Index(
            "ix_matter_deadlines_ip_lifecycle_event",
            "neutralized_by_ip_lifecycle_event_id",
            "company_id",
            "ip_docket_id",
            "neutralized_by_ip_lifecycle_version",
        ),
        Index("ix_matter_deadlines_matter_status_due", "matter_id", "status", "due_on"),
        Index("ix_fk_matter_deadlines_ip_docket_id_co_0d6c68e8", "ip_docket_id", "company_id"),
        ForeignKeyConstraint(
            ["assignee_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_matter_deadlines_assignee_membership_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        ForeignKeyConstraint(
            ["created_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_matter_deadlines_created_by_membership_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        Index(
            "ix_fk_matter_deadlines_assignee_member_ca87dffa",
            "assignee_membership_id",
            "company_id",
        ),
        Index(
            "ix_fk_matter_deadlines_created_by_memb_9a59cac2",
            "created_by_membership_id",
            "company_id",
        ),
        Index(
            "ix_matter_deadlines_company_status_due",
            "company_id",
            "status",
            "due_on",
            "id",
        ),
        Index(
            "ix_matter_deadlines_company_due",
            "company_id",
            "due_on",
            "id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str | None] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"), nullable=True
    )
    matter_id: Mapped[str | None] = mapped_column(
        ForeignKey("matters.id", ondelete="CASCADE"),
        nullable=True,
    )
    ip_docket_id: Mapped[str | None] = mapped_column(
        ForeignKey("ip_docket_records.id", ondelete="CASCADE"),
        nullable=True,
    )
    source: Mapped[str] = mapped_column(String(32), nullable=False)
    kind: Mapped[str] = mapped_column(String(64), nullable=False)
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    due_on: Mapped[date] = mapped_column(Date, nullable=False, index=True)
    status: Mapped[str] = mapped_column(
        String(24), nullable=False, default=MatterDeadlineStatus.OPEN
    )
    assignee_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
    )
    source_ref_type: Mapped[str | None] = mapped_column(String(32), nullable=True)
    source_ref_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    created_by_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=utcnow,
        onupdate=utcnow,
    )
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    cancelled_by_matter_disposal: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=False,
        server_default=false(),
    )
    neutralized_by_ip_lifecycle_event_id: Mapped[str | None] = mapped_column(
        String(36), nullable=True
    )
    neutralized_by_ip_lifecycle_version: Mapped[int | None] = mapped_column(Integer, nullable=True)
    neutralized_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class MatterIntakeRequest(Base):
    __tablename__ = "matter_intake_requests"
    __table_args__ = (
        CheckConstraint(
            "status IN ('new', 'triaging', 'in_progress', 'completed', 'rejected')",
            name="ck_matter_intake_requests_status",
        ),
        CheckConstraint(
            "priority IN ('low', 'medium', 'high', 'urgent')",
            name="ck_matter_intake_requests_priority",
        ),
        ForeignKeyConstraint(
            ["assigned_to_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_matter_intake_requests_assigned_to_membership_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        ForeignKeyConstraint(
            ["linked_matter_id", "company_id"],
            ["matters.id", "matters.company_id"],
            name="fk_matter_intake_requests_linked_matter_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        ForeignKeyConstraint(
            ["submitted_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_matter_intake_requests_submitted_by_membership_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        Index(
            "ix_fk_matter_intake_requests_assigned_to_mem_5b35196b",
            "assigned_to_membership_id",
            "company_id",
        ),
        Index(
            "ix_fk_matter_intake_requests_linked_matter_i_112963b1",
            "linked_matter_id",
            "company_id",
        ),
        Index(
            "ix_fk_matter_intake_requests_submitted_by_me_6b4e77d0",
            "submitted_by_membership_id",
            "company_id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    submitted_by_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
    )
    assigned_to_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
    )
    linked_matter_id: Mapped[str | None] = mapped_column(
        ForeignKey("matters.id", ondelete="SET NULL"),
        nullable=True,
    )

    title: Mapped[str] = mapped_column(String(255), nullable=False)
    category: Mapped[str] = mapped_column(String(80), nullable=False)
    priority: Mapped[str] = mapped_column(
        String(16), nullable=False, default=MatterIntakePriority.MEDIUM
    )
    status: Mapped[str] = mapped_column(
        String(24), nullable=False, default=MatterIntakeStatus.NEW, index=True
    )

    requester_name: Mapped[str] = mapped_column(String(255), nullable=False)
    requester_email: Mapped[str | None] = mapped_column(String(320), nullable=True)
    business_unit: Mapped[str | None] = mapped_column(String(120), nullable=True)
    description: Mapped[str] = mapped_column(Text, nullable=False)
    desired_by: Mapped[date | None] = mapped_column(Date, nullable=True)
    triage_notes: Mapped[str | None] = mapped_column(Text, nullable=True)

    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow, onupdate=utcnow
    )

    company: Mapped[Any] = relationship("Company")
    submitted_by: Mapped[Any | None] = relationship(
        "CompanyMembership",
        foreign_keys=[submitted_by_membership_id]
    )
    assigned_to: Mapped[Any | None] = relationship(
        "CompanyMembership",
        foreign_keys=[assigned_to_membership_id]
    )
    linked_matter: Mapped[Matter | None] = relationship(foreign_keys=[linked_matter_id])


class PortalUser(Base):
    """A non-Membership identity scoped to one tenant.

    Distinct from ``CompanyMembership``: portal users never inherit a
    role-based capability and never get a /app session. Their access is
    gated entirely through ``MatterPortalGrant`` rows.
    """

    __tablename__ = "portal_users"
    __table_args__ = (
        UniqueConstraint(
            "id",
            "company_id",
            name="uq_portal_user_id_company",
        ),
        UniqueConstraint(
            "company_id",
            "email",
            name="uq_portal_user_company_email",
        ),
        ForeignKeyConstraint(
            ["invited_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_portal_users_invited_by_membership_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        Index(
            "ix_fk_portal_users_invited_by_memb_c7cf0c0a",
            "invited_by_membership_id",
            "company_id",
        ),
    )

    id: Mapped[str] = mapped_column(
        String(36),
        primary_key=True,
        default=lambda: str(uuid4()),
    )
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=False,
    )
    email: Mapped[str] = mapped_column(String(320), nullable=False)
    full_name: Mapped[str] = mapped_column(String(255), nullable=False)
    role: Mapped[str] = mapped_column(String(32), nullable=False)
    is_active: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=True,
        server_default=true(),
    )
    sessions_valid_after: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
    )
    invited_by_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        nullable=False,
    )
    last_signed_in_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
    )

    company: Mapped[Any] = relationship("Company")
    magic_links: Mapped[list[PortalMagicLink]] = relationship(
        back_populates="portal_user",
        cascade="all, delete-orphan",
    )
    grants: Mapped[list[MatterPortalGrant]] = relationship(
        back_populates="portal_user",
        cascade="all, delete-orphan",
    )


class PortalMagicLink(Base):
    """One-shot, hash-only magic-link token bound to a PortalUser.

    The plaintext token is returned to the caller exactly once (when
    the link is generated for AutoMail dispatch); only the SHA-256
    hash lives in the DB so a hot dump cannot replay sessions.
    """

    __tablename__ = "portal_magic_links"

    id: Mapped[str] = mapped_column(
        String(36),
        primary_key=True,
        default=lambda: str(uuid4()),
    )
    portal_user_id: Mapped[str] = mapped_column(
        ForeignKey("portal_users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    token_hash: Mapped[str] = mapped_column(
        String(64),
        nullable=False,
        unique=True,
    )
    expires_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        index=True,
    )
    consumed_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
    )
    requested_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        nullable=False,
    )
    requested_ip: Mapped[str | None] = mapped_column(
        String(64),
        nullable=True,
    )
    requested_user_agent: Mapped[str | None] = mapped_column(
        String(255),
        nullable=True,
    )

    portal_user: Mapped[PortalUser] = relationship(back_populates="magic_links")


class MatterPortalGrant(Base):
    """Canonical explicit Matter-or-IP scope for a ``PortalUser``.

    The physical table name remains for compatibility. A live grant owns
    exactly one target and never derives access from a Client association.
    """

    __tablename__ = "matter_portal_grants"
    __table_args__ = (
        UniqueConstraint("id", "company_id", name="uq_portal_grant_id_company"),
        ForeignKeyConstraint(
            ["portal_user_id", "company_id"],
            ["portal_users.id", "portal_users.company_id"],
            name="fk_portal_grant_user_company",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["matter_id", "company_id"],
            ["matters.id", "matters.company_id"],
            name="fk_portal_grant_matter_company",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["ip_docket_record_id", "company_id"],
            ["ip_docket_records.id", "ip_docket_records.company_id"],
            name="fk_portal_grant_ip_docket_company",
            ondelete="CASCADE",
        ),
        CheckConstraint(
            "(CASE WHEN matter_id IS NOT NULL THEN 1 ELSE 0 END + "
            "CASE WHEN ip_docket_record_id IS NOT NULL THEN 1 ELSE 0 END) = 1",
            name="ck_portal_grant_exactly_one_target",
        ),
        CheckConstraint(
            "row_version > 0",
            name="ck_portal_grant_row_version_positive",
        ),
        CheckConstraint(
            "expires_at IS NULL OR expires_at > granted_at",
            name="ck_portal_grant_expiry_after_grant",
        ),
        CheckConstraint(
            "revoked_at IS NULL OR ip_docket_record_id IS NULL OR "
            "(revoked_by_label_snapshot IS NOT NULL AND revoked_reason IS NOT NULL)",
            name="ck_portal_grant_revocation_evidence",
        ),
        Index(
            "uq_portal_grant_user_matter_active",
            "portal_user_id",
            "matter_id",
            unique=True,
            postgresql_where=text("matter_id IS NOT NULL AND revoked_at IS NULL"),
            sqlite_where=text("matter_id IS NOT NULL AND revoked_at IS NULL"),
        ),
        Index(
            "uq_portal_grant_user_ip_active",
            "portal_user_id",
            "ip_docket_record_id",
            unique=True,
            postgresql_where=text("ip_docket_record_id IS NOT NULL AND revoked_at IS NULL"),
            sqlite_where=text("ip_docket_record_id IS NOT NULL AND revoked_at IS NULL"),
        ),
        ForeignKeyConstraint(
            ["granted_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_matter_portal_grants_granted_by_membership_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        ForeignKeyConstraint(
            ["revoked_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_matter_portal_grants_revoked_by_membership_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        Index(
            "ix_fk_matter_portal_grants_granted_by_memb_47d2f18f",
            "granted_by_membership_id",
            "company_id",
        ),
        Index(
            "ix_fk_matter_portal_grants_revoked_by_memb_03a56dff",
            "revoked_by_membership_id",
            "company_id",
        ),
    )

    id: Mapped[str] = mapped_column(
        String(36),
        primary_key=True,
        default=lambda: str(uuid4()),
    )
    company_id: Mapped[str] = mapped_column(String(36), nullable=False, index=True)
    portal_user_id: Mapped[str] = mapped_column(
        String(36),
        nullable=False,
    )
    matter_id: Mapped[str | None] = mapped_column(
        String(36),
        nullable=True,
    )
    ip_docket_record_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    role: Mapped[str] = mapped_column(String(32), nullable=False)
    scope_json: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    granted_by_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
)
    granted_by_label_snapshot: Mapped[str] = mapped_column(String(255), nullable=False)
    granted_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        nullable=False,
    )
    revoked_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
    )
    expires_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True, index=True
    )
    revoked_by_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
    )
    revoked_by_label_snapshot: Mapped[str | None] = mapped_column(String(255), nullable=True)
    revoked_reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    row_version: Mapped[int] = mapped_column(Integer, nullable=False, default=1, server_default="1")

    portal_user: Mapped[PortalUser] = relationship(back_populates="grants")


class PortalPublication(Base):
    """Approved portal projection over one canonical report or document version."""

    __tablename__ = "portal_publications"
    __table_args__ = (
        ForeignKeyConstraint(
            ["portal_user_id", "company_id"],
            ["portal_users.id", "portal_users.company_id"],
            name="fk_portal_publication_user_company",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["report_artifact_id", "company_id"],
            ["report_artifacts.id", "report_artifacts.company_id"],
            name="fk_portal_publication_report_company",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["document_version_id", "company_id"],
            ["ip_document_versions.id", "ip_document_versions.company_id"],
            name="fk_portal_publication_document_version_company",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["approved_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_portal_publication_approver_company",
            ondelete="NO ACTION",
        ),
        UniqueConstraint("id", "company_id", name="uq_portal_publication_id_company"),
        CheckConstraint(
            "(CASE WHEN report_artifact_id IS NOT NULL THEN 1 ELSE 0 END + "
            "CASE WHEN document_version_id IS NOT NULL THEN 1 ELSE 0 END) = 1",
            name="ck_portal_publication_exactly_one_content",
        ),
        CheckConstraint(
            "status IN ('scheduled', 'published', 'revoked')",
            name="ck_portal_publication_status",
        ),
        CheckConstraint(
            "status <> 'scheduled' OR scheduled_for IS NOT NULL",
            name="ck_portal_publication_schedule_required",
        ),
        CheckConstraint(
            "status <> 'revoked' OR "
            "(revoked_at IS NOT NULL AND revoked_by_label_snapshot IS NOT NULL "
            "AND revocation_reason IS NOT NULL)",
            name="ck_portal_publication_revocation_evidence",
        ),
        Index(
            "ix_portal_publications_user_status",
            "portal_user_id",
            "status",
            "scheduled_for",
        ),
        ForeignKeyConstraint(
            ["revoked_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_portal_publications_revoked_by_membership_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        Index(
            "ix_fk_portal_publications_revoked_by_memb_d39722f7",
            "revoked_by_membership_id",
            "company_id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True
    )
    portal_user_id: Mapped[str] = mapped_column(String(36), nullable=False)
    report_artifact_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    document_version_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    status: Mapped[str] = mapped_column(String(24), nullable=False)
    scheduled_for: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True, index=True
    )
    published_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    delivery_intent_id: Mapped[str | None] = mapped_column(
        ForeignKey("notification_delivery_intents.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    approved_by_membership_id: Mapped[str | None] = mapped_column(
        String(36), nullable=True
    )
    approved_by_label_snapshot: Mapped[str] = mapped_column(String(255), nullable=False)
    approved_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    revoked_by_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"), nullable=True
    )
    revoked_by_label_snapshot: Mapped[str | None] = mapped_column(String(255), nullable=True)
    revocation_reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    access_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    last_accessed_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )


class PortalPublicationTarget(Base):
    """Grant and record-version evidence for each published IP target."""

    __tablename__ = "portal_publication_targets"
    __table_args__ = (
        ForeignKeyConstraint(
            ["publication_id", "company_id"],
            ["portal_publications.id", "portal_publications.company_id"],
            name="fk_portal_publication_target_publication_company",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["ip_docket_record_id", "company_id"],
            ["ip_docket_records.id", "ip_docket_records.company_id"],
            name="fk_portal_publication_target_docket_company",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["portal_grant_id", "company_id"],
            ["matter_portal_grants.id", "matter_portal_grants.company_id"],
            name="fk_portal_publication_target_grant_company",
            ondelete="RESTRICT",
        ),
        UniqueConstraint(
            "publication_id",
            "ip_docket_record_id",
            name="uq_portal_publication_target_docket",
        ),
        CheckConstraint("docket_version > 0", name="ck_portal_publication_docket_version"),
        CheckConstraint("lifecycle_version >= 0", name="ck_portal_publication_lifecycle_version"),
        CheckConstraint(
            "access_policy_version >= 0",
            name="ck_portal_publication_access_policy_version",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(String(36), nullable=False, index=True)
    publication_id: Mapped[str] = mapped_column(String(36), nullable=False)
    portal_grant_id: Mapped[str] = mapped_column(String(36), nullable=False)
    ip_docket_record_id: Mapped[str] = mapped_column(String(36), nullable=False)
    docket_version: Mapped[int] = mapped_column(Integer, nullable=False)
    lifecycle_version: Mapped[int] = mapped_column(Integer, nullable=False)
    access_policy_version: Mapped[int] = mapped_column(Integer, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )


class UserMatterRecentView(Base):
    """Per-membership most recent open/edit timestamp for each matter (AISH-01)."""

    __tablename__ = "user_matter_recent_views"
    __table_args__ = (
        ForeignKeyConstraint(
            ["matter_id", "company_id"],
            ["matters.id", "matters.company_id"],
            name="fk_user_matter_recent_views_matter_company",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_user_matter_recent_views_membership_company",
            ondelete="CASCADE",
        ),
        Index(
            "ix_user_matter_recent_views_lookup",
            "company_id",
            "membership_id",
            "last_opened_at",
            "matter_id",
        ),
        Index(
            "ix_user_matter_recent_views_matter_company",
            "matter_id",
            "company_id",
        ),
    )

    company_id: Mapped[str] = mapped_column(String(36), primary_key=True, nullable=False)
    membership_id: Mapped[str] = mapped_column(String(36), primary_key=True, nullable=False)
    matter_id: Mapped[str] = mapped_column(String(36), primary_key=True, nullable=False)
    last_opened_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        nullable=False,
    )


class SharedClientSpace(Base):
    __tablename__ = "shared_client_spaces"
    __table_args__ = (
        UniqueConstraint("id", "company_id", name="uq_shared_client_spaces_id_company"),
        UniqueConstraint(
            "company_id",
            "space_slug",
            name="uq_shared_client_spaces_company_slug",
        ),
        ForeignKeyConstraint(
            ["matter_id", "company_id"],
            ["matters.id", "matters.company_id"],
            name="fk_shared_spaces_matter_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        ForeignKeyConstraint(
            ["vault_id", "company_id"],
            ["vaults.id", "vaults.company_id"],
            name="fk_shared_spaces_vault_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        ForeignKeyConstraint(
            ["client_id", "company_id"],
            ["clients.id", "clients.company_id"],
            name="fk_shared_spaces_client_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        ForeignKeyConstraint(
            ["created_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_shared_spaces_creator_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        Index("ix_fk_shared_spaces_matter_company", "matter_id", "company_id"),
        Index("ix_fk_shared_spaces_vault_company", "vault_id", "company_id"),
        Index("ix_fk_shared_spaces_client_company", "client_id", "company_id"),
        Index(
            "ix_fk_shared_spaces_creator_company",
            "created_by_membership_id",
            "company_id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=False,
    )
    matter_id: Mapped[str | None] = mapped_column(
        ForeignKey("matters.id", ondelete="SET NULL"),
        nullable=True,
    )
    vault_id: Mapped[str | None] = mapped_column(
        ForeignKey("vaults.id", ondelete="SET NULL"),
        nullable=True,
    )
    client_id: Mapped[str | None] = mapped_column(
        ForeignKey("clients.id", ondelete="SET NULL"),
        nullable=True,
    )
    created_by_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
    )
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    space_slug: Mapped[str] = mapped_column(String(96), nullable=False)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    status: Mapped[str] = mapped_column(String(24), nullable=False, default="active")
    allow_client_uploads: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=True,
        server_default=true(),
    )
    allow_shared_ai_qa: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=True,
        server_default=true(),
    )
    require_portal_mfa: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=False,
        server_default=false(),
    )
    shared_items_json: Mapped[dict[str, Any]] = mapped_column(jsonb_type(), nullable=False)
    participants_json: Mapped[list[dict[str, Any]]] = mapped_column(
        jsonb_type(),
        nullable=False,
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        nullable=False,
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        onupdate=utcnow,
        nullable=False,
    )


class EthicalWallCustodianPolicy(Base):
    __tablename__ = "ethical_wall_custodian_policies"
    __table_args__ = (
        UniqueConstraint("ethical_wall_id", name="uq_ethical_wall_custodian_wall"),
        ForeignKeyConstraint(
            ["primary_custodian_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_wall_custodian_primary_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        ForeignKeyConstraint(
            ["secondary_custodian_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_wall_custodian_secondary_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        Index("ix_ethical_wall_custodian_company", "company_id", "approval_status"),
        Index(
            "ix_fk_wall_custodian_primary_company",
            "primary_custodian_membership_id",
            "company_id",
        ),
        Index(
            "ix_fk_wall_custodian_secondary_company",
            "secondary_custodian_membership_id",
            "company_id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=False,
    )
    ethical_wall_id: Mapped[str] = mapped_column(
        ForeignKey("ethical_walls.id", ondelete="CASCADE"),
        nullable=False,
    )
    primary_custodian_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
    )
    secondary_custodian_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
    )
    enforce_on_owners: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=False,
        server_default=false(),
    )
    approval_status: Mapped[str] = mapped_column(
        String(32),
        nullable=False,
        default="pending_second_custodian",
    )
    second_approved_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        nullable=False,
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        onupdate=utcnow,
        nullable=False,
    )


class MatterCourtCard(Base):
    """User-configured court-wise monitoring card displaying actor-visible matter counts."""

    __tablename__ = "matter_court_cards"
    __table_args__ = (
        UniqueConstraint("id", "company_id", name="uq_matter_court_cards_id_company"),
        ForeignKeyConstraint(
            ["created_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_matter_court_cards_creator_membership_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        Index("ix_matter_court_cards_company_position", "company_id", "position"),
        Index(
            "ix_fk_matter_court_cards_creator_membership_company",
            "created_by_membership_id",
            "company_id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=False,
    )
    created_by_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
    )
    title: Mapped[str] = mapped_column(String(160), nullable=False)
    court_name: Mapped[str | None] = mapped_column(String(255), nullable=True)
    forum_level: Mapped[str | None] = mapped_column(String(40), nullable=True)
    practice_area: Mapped[str | None] = mapped_column(String(120), nullable=True)
    position: Mapped[int] = mapped_column(Integer, nullable=False, default=0, server_default="0")
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        nullable=False,
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        onupdate=utcnow,
        nullable=False,
    )


class TrackedCaseBulkImportJob(Base):
    """Server-side bulk import job pulling eCourts order/judgment files into a Matter."""

    __tablename__ = "tracked_case_bulk_import_jobs"
    __table_args__ = (
        UniqueConstraint("id", "company_id", name="uq_tc_bulk_import_jobs_id_company"),
        ForeignKeyConstraint(
            ["tracked_case_id", "company_id"],
            ["tracked_cases.id", "tracked_cases.company_id"],
            name="fk_tc_bulk_import_jobs_tracked_case_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        ForeignKeyConstraint(
            ["matter_id", "company_id"],
            ["matters.id", "matters.company_id"],
            name="fk_tc_bulk_import_jobs_matter_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        ForeignKeyConstraint(
            ["initiated_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_tc_bulk_import_jobs_actor_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        Index("ix_tc_bulk_import_jobs_company_bookmark", "company_id", "bookmark_id", "created_at"),
        Index("ix_tc_bulk_import_jobs_company_matter", "company_id", "matter_id", "created_at"),
        Index("ix_tc_bulk_import_jobs_bookmark", "bookmark_id"),
        Index("ix_fk_tc_bulk_import_jobs_tracked_case_company", "tracked_case_id", "company_id"),
        Index("ix_fk_tc_bulk_import_jobs_matter_company", "matter_id", "company_id"),
        Index(
            "ix_fk_tc_bulk_import_jobs_actor_company",
            "initiated_by_membership_id",
            "company_id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=False,
    )
    bookmark_id: Mapped[str | None] = mapped_column(
        ForeignKey("tracked_case_bookmarks.id", ondelete="SET NULL"),
        nullable=True,
    )
    tracked_case_id: Mapped[str] = mapped_column(
        ForeignKey("tracked_cases.id", ondelete="CASCADE"),
        nullable=False,
    )
    matter_id: Mapped[str] = mapped_column(
        ForeignKey("matters.id", ondelete="CASCADE"),
        nullable=False,
    )
    initiated_by_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
    )
    status: Mapped[str] = mapped_column(
        String(40), nullable=False, default="queued", server_default="queued"
    )
    total_files: Mapped[int] = mapped_column(Integer, nullable=False, default=0, server_default="0")
    processed_files: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    imported_files: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    duplicate_files: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    failed_files: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    review_required_files: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    error_summary: Mapped[str | None] = mapped_column(Text, nullable=True)
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )


class TrackedCaseBulkImportItem(Base):
    """Per-file outcome, deduplication key, and provenance for a bulk order import job."""

    __tablename__ = "tracked_case_bulk_import_items"
    __table_args__ = (
        UniqueConstraint("id", "company_id", name="uq_tc_bulk_import_items_id_company"),
        ForeignKeyConstraint(
            ["job_id", "company_id"],
            ["tracked_case_bulk_import_jobs.id", "tracked_case_bulk_import_jobs.company_id"],
            name="fk_tc_bulk_import_items_job_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        ForeignKeyConstraint(
            ["matter_id", "company_id"],
            ["matters.id", "matters.company_id"],
            name="fk_tc_bulk_import_items_matter_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        ForeignKeyConstraint(
            ["linked_hearing_id", "company_id"],
            ["matter_hearings.id", "matter_hearings.company_id"],
            name="fk_tc_bulk_import_items_hearing_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        Index("ix_tc_bulk_import_items_job", "job_id", "created_at"),
        Index("ix_tc_bulk_import_items_dedup", "company_id", "matter_id", "dedup_key"),
        Index("ix_tc_bulk_import_items_sha256", "company_id", "matter_id", "file_sha256"),
        Index("ix_tc_bulk_import_items_update", "tracked_case_update_id"),
        Index("ix_tc_bulk_import_items_attachment", "attachment_id"),
        Index("ix_tc_bulk_import_items_court_order", "linked_court_order_id"),
        Index("ix_fk_tc_bulk_import_items_job_company", "job_id", "company_id"),
        Index("ix_fk_tc_bulk_import_items_matter_company", "matter_id", "company_id"),
        Index("ix_fk_tc_bulk_import_items_hearing_company", "linked_hearing_id", "company_id"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=False,
    )
    job_id: Mapped[str] = mapped_column(
        ForeignKey("tracked_case_bulk_import_jobs.id", ondelete="CASCADE"),
        nullable=False,
    )
    matter_id: Mapped[str] = mapped_column(
        ForeignKey("matters.id", ondelete="CASCADE"),
        nullable=False,
    )
    tracked_case_update_id: Mapped[str | None] = mapped_column(
        ForeignKey("tracked_case_updates.id", ondelete="SET NULL"),
        nullable=True,
    )
    source_record_key: Mapped[str] = mapped_column(String(240), nullable=False)
    dedup_key: Mapped[str] = mapped_column(String(320), nullable=False)
    provider_name: Mapped[str] = mapped_column(String(80), nullable=False)
    source_order_id: Mapped[str | None] = mapped_column(String(240), nullable=True)
    source_url: Mapped[str | None] = mapped_column(String(1024), nullable=True)
    source_title: Mapped[str] = mapped_column(String(300), nullable=False)
    source_order_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    date_review_required: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=false()
    )
    status: Mapped[str] = mapped_column(
        String(40), nullable=False, default="pending", server_default="pending"
    )
    attachment_id: Mapped[str | None] = mapped_column(
        ForeignKey("matter_attachments.id", ondelete="SET NULL"),
        nullable=True,
    )
    linked_court_order_id: Mapped[str | None] = mapped_column(
        ForeignKey("matter_court_orders.id", ondelete="SET NULL"),
        nullable=True,
    )
    linked_hearing_id: Mapped[str | None] = mapped_column(
        ForeignKey("matter_hearings.id", ondelete="SET NULL"),
        nullable=True,
    )
    sequence_index: Mapped[int | None] = mapped_column(Integer, nullable=True)
    file_sha256: Mapped[str | None] = mapped_column(String(64), nullable=True)
    provider_status_code: Mapped[int | None] = mapped_column(Integer, nullable=True)
    error_message: Mapped[str | None] = mapped_column(Text, nullable=True)
    retrieved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )


class WorkspaceAlertState(Base):
    """Persisted read/acknowledge/dismiss state and deduplicated metadata for Active Alerts."""

    __tablename__ = "workspace_alert_states"
    __table_args__ = (
        UniqueConstraint("id", "company_id", name="uq_workspace_alert_states_id_company"),
        UniqueConstraint("company_id", "alert_key", name="uq_workspace_alert_states_company_key"),
        ForeignKeyConstraint(
            ["matter_id", "company_id"],
            ["matters.id", "matters.company_id"],
            name="fk_workspace_alert_states_matter_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        ForeignKeyConstraint(
            ["tracked_case_id", "company_id"],
            ["tracked_cases.id", "tracked_cases.company_id"],
            name="fk_workspace_alert_states_tracked_case_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        ForeignKeyConstraint(
            ["acknowledged_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_workspace_alert_states_ack_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        ForeignKeyConstraint(
            ["dismissed_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_workspace_alert_states_dismiss_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        Index("ix_workspace_alert_states_company_updated", "company_id", "updated_at"),
        Index("ix_fk_workspace_alert_states_matter_company", "matter_id", "company_id"),
        Index("ix_fk_workspace_alert_states_tracked_case_company", "tracked_case_id", "company_id"),
        Index(
            "ix_fk_workspace_alert_states_ack_company",
            "acknowledged_by_membership_id",
            "company_id",
        ),
        Index(
            "ix_fk_workspace_alert_states_dismiss_company",
            "dismissed_by_membership_id",
            "company_id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=False,
    )
    alert_key: Mapped[str] = mapped_column(String(240), nullable=False)
    event_type: Mapped[str] = mapped_column(String(60), nullable=False)
    matter_id: Mapped[str | None] = mapped_column(
        ForeignKey("matters.id", ondelete="SET NULL"),
        nullable=True,
    )
    tracked_case_id: Mapped[str | None] = mapped_column(
        ForeignKey("tracked_cases.id", ondelete="SET NULL"),
        nullable=True,
    )
    title: Mapped[str] = mapped_column(String(300), nullable=False)
    summary: Mapped[str | None] = mapped_column(Text, nullable=True)
    matched_party: Mapped[str | None] = mapped_column(String(255), nullable=True)
    match_confidence: Mapped[str] = mapped_column(
        String(32), nullable=False, default="confirmed", server_default="confirmed"
    )
    match_reason: Mapped[str | None] = mapped_column(String(400), nullable=True)
    court_name: Mapped[str | None] = mapped_column(String(255), nullable=True)
    forum_state: Mapped[str | None] = mapped_column(String(120), nullable=True)
    case_number: Mapped[str | None] = mapped_column(String(160), nullable=True)
    cnr_number: Mapped[str | None] = mapped_column(String(64), nullable=True)
    source_name: Mapped[str | None] = mapped_column(String(120), nullable=True)
    source_url: Mapped[str | None] = mapped_column(String(1024), nullable=True)
    order_pdf_url: Mapped[str | None] = mapped_column(String(1024), nullable=True)
    event_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    last_checked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    is_read: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=false()
    )
    acknowledged_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    acknowledged_by_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
    )
    dismissed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    dismissed_by_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )


class WorkspaceAlertPartyAlias(Base):
    """Verified party aliases and muted party/case rules for Active Alerts matching."""

    __tablename__ = "workspace_alert_party_aliases"
    __table_args__ = (
        UniqueConstraint("id", "company_id", name="uq_workspace_alert_party_aliases_id_company"),
        UniqueConstraint(
            "company_id",
            "normalized_alias",
            "rule_kind",
            name="uq_workspace_alert_party_aliases_company_norm_kind",
        ),
        ForeignKeyConstraint(
            ["matter_id", "company_id"],
            ["matters.id", "matters.company_id"],
            name="fk_workspace_alert_party_aliases_matter_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        ForeignKeyConstraint(
            ["created_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_workspace_alert_party_aliases_actor_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        Index("ix_workspace_alert_party_aliases_company_kind", "company_id", "rule_kind"),
        Index("ix_fk_workspace_alert_party_aliases_matter_company", "matter_id", "company_id"),
        Index(
            "ix_fk_workspace_alert_party_aliases_actor_company",
            "created_by_membership_id",
            "company_id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=False,
    )
    matter_id: Mapped[str | None] = mapped_column(
        ForeignKey("matters.id", ondelete="SET NULL"),
        nullable=True,
    )
    rule_kind: Mapped[str] = mapped_column(
        String(32), nullable=False, default="alias", server_default="alias"
    )
    canonical_party: Mapped[str] = mapped_column(String(255), nullable=False)
    alias_name: Mapped[str] = mapped_column(String(255), nullable=False)
    normalized_alias: Mapped[str] = mapped_column(String(255), nullable=False)
    created_by_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )


class CourtVcEndpoint(Base):
    """Court, bench, and courtroom virtual-hearing link registry with version history."""

    __tablename__ = "court_vc_endpoints"
    __table_args__ = (
        ForeignKeyConstraint(
            ["created_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_court_vc_endpoints_actor_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        Index(
            "ix_court_vc_endpoints_lookup",
            "normalized_court_name",
            "bench_name",
            "courtroom_number",
            "is_active",
        ),
        Index("ix_court_vc_endpoints_company_active", "company_id", "is_active"),
        Index("ix_court_vc_endpoints_forum_catalog", "forum_catalog_entry_id"),
        Index("ix_court_vc_endpoints_superseded_by", "superseded_by_id"),
        Index(
            "ix_fk_court_vc_endpoints_actor_company",
            "created_by_membership_id",
            "company_id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str | None] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=True,
    )
    forum_catalog_entry_id: Mapped[str | None] = mapped_column(
        ForeignKey("forum_catalog_entries.id", ondelete="SET NULL"),
        nullable=True,
    )
    court_name: Mapped[str] = mapped_column(String(255), nullable=False)
    normalized_court_name: Mapped[str] = mapped_column(String(255), nullable=False)
    bench_name: Mapped[str | None] = mapped_column(String(255), nullable=True)
    courtroom_number: Mapped[str | None] = mapped_column(String(80), nullable=True)
    platform_name: Mapped[str] = mapped_column(String(80), nullable=False)
    meeting_url: Mapped[str | None] = mapped_column(String(2048), nullable=True)
    meeting_id: Mapped[str | None] = mapped_column(String(120), nullable=True)
    access_instructions: Mapped[str | None] = mapped_column(Text, nullable=True)
    is_portal_only: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=false()
    )
    source_name: Mapped[str] = mapped_column(String(160), nullable=False)
    source_url: Mapped[str | None] = mapped_column(String(2048), nullable=True)
    source_published_on: Mapped[date | None] = mapped_column(Date, nullable=True)
    last_verified_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    verification_status: Mapped[str] = mapped_column(
        String(40), nullable=False, default="manual_unverified", server_default="manual_unverified"
    )
    effective_from: Mapped[date | None] = mapped_column(Date, nullable=True)
    effective_to: Mapped[date | None] = mapped_column(Date, nullable=True)
    is_active: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, server_default=true()
    )
    superseded_by_id: Mapped[str | None] = mapped_column(
        ForeignKey("court_vc_endpoints.id", ondelete="SET NULL"),
        nullable=True,
    )
    created_by_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )


class OfficialCauseListSnapshot(Base):
    """Versioned official court cause-list fetch/ingest record per court and listing date."""

    __tablename__ = "official_cause_list_snapshots"
    __table_args__ = (
        UniqueConstraint("id", "company_id", name="uq_official_cl_snapshots_id_company"),
        Index(
            "ix_official_cl_snapshots_lookup",
            "company_id",
            "normalized_court_name",
            "listing_date",
            "is_latest",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=False,
    )
    court_name: Mapped[str] = mapped_column(String(255), nullable=False)
    normalized_court_name: Mapped[str] = mapped_column(String(255), nullable=False)
    bench_name: Mapped[str | None] = mapped_column(String(255), nullable=True)
    listing_date: Mapped[date] = mapped_column(Date, nullable=False)
    list_type: Mapped[str] = mapped_column(
        String(40), nullable=False, default="daily", server_default="daily"
    )
    version_number: Mapped[int] = mapped_column(
        Integer, nullable=False, default=1, server_default="1"
    )
    is_latest: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, server_default=true()
    )
    source_name: Mapped[str] = mapped_column(String(160), nullable=False)
    source_url: Mapped[str | None] = mapped_column(String(2048), nullable=True)
    source_title: Mapped[str | None] = mapped_column(String(300), nullable=True)
    published_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    retrieved_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )
    connector_status: Mapped[str] = mapped_column(
        String(40), nullable=False, default="matched", server_default="matched"
    )
    status_detail: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )


class OfficialCauseListEntry(Base):
    """Parsed official cause-list item matched (or flagged for review) against CaseOps matters."""

    __tablename__ = "official_cause_list_entries"
    __table_args__ = (
        UniqueConstraint("id", "company_id", name="uq_official_cl_entries_id_company"),
        ForeignKeyConstraint(
            ["snapshot_id", "company_id"],
            ["official_cause_list_snapshots.id", "official_cause_list_snapshots.company_id"],
            name="fk_official_cl_entries_snapshot_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        ForeignKeyConstraint(
            ["matter_id", "company_id"],
            ["matters.id", "matters.company_id"],
            name="fk_official_cl_entries_matter_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        ForeignKeyConstraint(
            ["hearing_id", "company_id"],
            ["matter_hearings.id", "matter_hearings.company_id"],
            name="fk_official_cl_entries_hearing_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        Index("ix_official_cl_entries_company_matter", "company_id", "matter_id", "listing_date"),
        Index("ix_fk_official_cl_entries_snapshot_company", "snapshot_id", "company_id"),
        Index("ix_fk_official_cl_entries_matter_company", "matter_id", "company_id"),
        Index("ix_fk_official_cl_entries_hearing_company", "hearing_id", "company_id"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=False,
    )
    snapshot_id: Mapped[str] = mapped_column(
        ForeignKey("official_cause_list_snapshots.id", ondelete="CASCADE"),
        nullable=False,
    )
    matter_id: Mapped[str | None] = mapped_column(
        ForeignKey("matters.id", ondelete="SET NULL"),
        nullable=True,
    )
    hearing_id: Mapped[str | None] = mapped_column(
        ForeignKey("matter_hearings.id", ondelete="SET NULL"),
        nullable=True,
    )
    listing_date: Mapped[date] = mapped_column(Date, nullable=False)
    cnr_number: Mapped[str | None] = mapped_column(String(64), nullable=True)
    case_type: Mapped[str | None] = mapped_column(String(80), nullable=True)
    case_number: Mapped[str | None] = mapped_column(String(160), nullable=True)
    case_year: Mapped[int | None] = mapped_column(Integer, nullable=True)
    case_title: Mapped[str | None] = mapped_column(String(360), nullable=True)
    item_number: Mapped[str | None] = mapped_column(String(80), nullable=True)
    court_number: Mapped[str | None] = mapped_column(String(120), nullable=True)
    judge_name: Mapped[str | None] = mapped_column(String(255), nullable=True)
    match_status: Mapped[str] = mapped_column(
        String(40), nullable=False, default="no_match", server_default="no_match"
    )
    match_reason: Mapped[str | None] = mapped_column(String(400), nullable=True)
    manual_override_json: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )


class MatterPortfolioReportPreference(Base):
    """Per-user persisted ON/OFF column selection for the Matter Portfolio report."""

    __tablename__ = "matter_portfolio_report_preferences"
    __table_args__ = (
        UniqueConstraint("id", "company_id", name="uq_matter_portfolio_report_prefs_id_company"),
        UniqueConstraint(
            "company_id",
            "membership_id",
            name="uq_matter_portfolio_report_prefs_company_member",
        ),
        ForeignKeyConstraint(
            ["membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_matter_portfolio_report_prefs_member_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        Index(
            "ix_fk_matter_portfolio_report_prefs_member_company",
            "membership_id",
            "company_id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=False,
    )
    membership_id: Mapped[str] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="CASCADE"),
        nullable=False,
    )
    selected_columns_json: Mapped[str] = mapped_column(Text, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )


__all__ = [
    "AffidavitIntelligenceRun",
    "AffidavitQuestion",
    "AffidavitStatement",
    "Bench",
    "BenchAlias",
    "CaseTrackingSupportMatrix",
    "CauseListExport",
    "Court",
    "CourtVcEndpoint",
    "DocumentProcessingJob",
    "EthicalWall",
    "EthicalWallCustodianPolicy",
    "ForumCatalogAlias",
    "ForumCatalogEntry",
    "HearingPack",
    "HearingPackItem",
    "HearingReminder",
    "HearingReminderDeliveryIntent",
    "Judge",
    "JudgeAlias",
    "JudgeAppointment",
    "JudgeAuthorityAffinity",
    "JudgeDecisionIndex",
    "JudgeMappingReview",
    "JudgeStatuteFocus",
    "Matter",
    "MatterAccessGrant",
    "MatterActivity",
    "MatterAttachment",
    "MatterAttachmentAnnotation",
    "MatterAttachmentChunk",
    "MatterBillingProfile",
    "MatterBillingRate",
    "MatterBulkImportJob",
    "MatterBulkImportRow",
    "MatterBulkUpdateOperation",
    "MatterCauseListEntry",
    "MatterClientAssignment",
    "MatterComplianceExtractionRun",
    "MatterComplianceItem",
    "MatterConflictCheck",
    "MatterCourtCard",
    "MatterCourtOrder",
    "MatterCourtSyncJob",
    "MatterCourtSyncRun",
    "MatterDeadline",
    "MatterFileQAEntry",
    "MatterHearing",
    "MatterIntakeRequest",
    "MatterInvoice",
    "MatterInvoiceExport",
    "MatterInvoiceLineItem",
    "MatterInvoicePaymentAttempt",
    "MatterNextHearingHistory",
    "MatterNextHearingSuggestion",
    "MatterNote",
    "MatterOutsideCounselAssignment",
    "MatterPortalGrant",
    "MatterPortfolioReportPreference",
    "MatterProceedingSignal",
    "MatterStatuteReference",
    "MatterStrategyEntry",
    "MatterTag",
    "MatterTagAssignment",
    "MatterTask",
    "MatterTimeEntry",
    "MockHearingQuestion",
    "MockHearingResponse",
    "MockHearingSession",
    "OfficialCauseListEntry",
    "OfficialCauseListSnapshot",
    "OutsideCounsel",
    "OutsideCounselSpendRecord",
    "PortalMagicLink",
    "PortalPublication",
    "PortalPublicationTarget",
    "PortalUser",
    "SharedClientSpace",
    "TrackedCase",
    "TrackedCaseBackfillCursor",
    "TrackedCaseBookmark",
    "TrackedCaseBulkImportItem",
    "TrackedCaseBulkImportJob",
    "TrackedCasePollRun",
    "TrackedCaseProviderOperation",
    "TrackedCaseProviderSnapshot",
    "TrackedCaseUpdate",
    "UserMatterRecentView",
    "WorkspaceAlertPartyAlias",
    "WorkspaceAlertState",
]
