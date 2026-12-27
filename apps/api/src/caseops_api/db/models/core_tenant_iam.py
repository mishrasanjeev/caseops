"""Tenant, IAM, employee, client, security-policy, legal-hold, and retention models."""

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
    UniqueConstraint,
    date,
    datetime,
    false,
    jsonb_type,
    mapped_column,
    relationship,
    timedelta,
    true,
    utcnow,
    uuid4,
)
from caseops_api.db.models._enums import (
    ClientKycStatus,
    ClientType,
    DataRetentionPolicyStatus,
    DataRetentionPolicyVersionStatus,
    EmployeeEmploymentStatus,
    EmployeeImportJobStatus,
    EmployeeImportRowStatus,
    LegalHoldStatus,
    TeamKind,
    TenantDataOperationStatus,
)


class Company(Base):
    __tablename__ = "companies"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    slug: Mapped[str] = mapped_column(String(80), unique=True, nullable=False)
    company_type: Mapped[str] = mapped_column(String(40), nullable=False)
    tenant_key: Mapped[str] = mapped_column(String(80), unique=True, nullable=False)
    primary_contact_email: Mapped[str | None] = mapped_column(String(320), nullable=True)
    billing_contact_name: Mapped[str | None] = mapped_column(String(255), nullable=True)
    billing_contact_email: Mapped[str | None] = mapped_column(String(320), nullable=True)
    headquarters: Mapped[str | None] = mapped_column(String(255), nullable=True)
    timezone: Mapped[str] = mapped_column(String(64), default="Asia/Calcutta", nullable=False)
    website_url: Mapped[str | None] = mapped_column(String(500), nullable=True)
    practice_summary: Mapped[str | None] = mapped_column(Text, nullable=True)
    is_active: Mapped[bool] = mapped_column(default=True, nullable=False, server_default=true())
    # ADP-01 storage governance. Null means no firm quota is enforced;
    # this preserves legacy tenants until an admin sets a limit.
    storage_quota_bytes: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    # Sprint 8c: when true, matter visibility for non-owners is gated
    # on team membership (plus existing ethical-wall + grant rules).
    # Default false means teams are metadata-only; flipping this on is
    # a deliberate governance decision per-tenant.
    team_scoping_enabled: Mapped[bool] = mapped_column(
        Boolean,
        default=False,
        nullable=False,
        server_default=false(),
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        nullable=False,
    )

    memberships: Mapped[list[CompanyMembership]] = relationship(
        back_populates="company",
        cascade="all, delete-orphan",
    )
    matters: Mapped[list[Any]] = relationship(
        "Matter",
        back_populates="company",
        cascade="all, delete-orphan",
    )
    contracts: Mapped[list[Any]] = relationship(
        "Contract",
        back_populates="company",
        cascade="all, delete-orphan",
    )
    outside_counsel_profiles: Mapped[list[Any]] = relationship(
        "OutsideCounsel",
        back_populates="company",
        cascade="all, delete-orphan",
    )
    clients: Mapped[list[Client]] = relationship(
        back_populates="company",
        cascade="all, delete-orphan",
    )
    outside_counsel_assignments: Mapped[list[Any]] = relationship(
        "MatterOutsideCounselAssignment",
        back_populates="company",
        cascade="all, delete-orphan",
        overlaps="matter,outside_counsel_assignments",
    )
    outside_counsel_spend_records: Mapped[list[Any]] = relationship(
        "OutsideCounselSpendRecord",
        back_populates="company",
        cascade="all, delete-orphan",
        overlaps="matter,outside_counsel_spend_records",
    )
    court_sync_jobs: Mapped[list[Any]] = relationship(
        "MatterCourtSyncJob",
        back_populates="company",
        cascade="all, delete-orphan",
        overlaps="court_sync_jobs,matter",
    )
    document_processing_jobs: Mapped[list[Any]] = relationship(
        "DocumentProcessingJob",
        back_populates="company",
        cascade="all, delete-orphan",
    )
    employee_import_jobs: Mapped[list[EmployeeBulkImportJob]] = relationship(
        back_populates="company",
        cascade="all, delete-orphan",
    )
    matter_import_jobs: Mapped[list[Any]] = relationship(
        "MatterBulkImportJob",
        back_populates="company",
        cascade="all, delete-orphan",
    )
    custom_roles: Mapped[list[CustomRole]] = relationship(
        back_populates="company",
        cascade="all, delete-orphan",
        foreign_keys="CustomRole.company_id",
    )


class User(Base):
    __tablename__ = "users"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    email: Mapped[str] = mapped_column(String(320), unique=True, nullable=False)
    full_name: Mapped[str] = mapped_column(String(255), nullable=False)
    password_hash: Mapped[str] = mapped_column(String(512), nullable=False)
    sessions_valid_after: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    is_active: Mapped[bool] = mapped_column(default=True, nullable=False, server_default=true())
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        nullable=False,
    )

    memberships: Mapped[list[CompanyMembership]] = relationship(
        back_populates="user",
        cascade="all, delete-orphan",
    )


class CompanyMembership(Base):
    __tablename__ = "company_memberships"
    __table_args__ = (
        UniqueConstraint("company_id", "user_id", name="uq_company_membership"),
        UniqueConstraint(
            "id",
            "company_id",
            name="uq_company_memberships_id_company_id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=False,
    )
    user_id: Mapped[str] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    role: Mapped[str] = mapped_column(String(20), nullable=False)
    custom_role_id: Mapped[str | None] = mapped_column(
        ForeignKey(
            "custom_roles.id",
            name="company_memberships_custom_role_id_fkey",
            ondelete="SET NULL",
            use_alter=True,
        ),
        nullable=True,
        index=True,
    )
    is_active: Mapped[bool] = mapped_column(default=True, nullable=False, server_default=true())
    sessions_valid_after: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        nullable=False,
    )

    company: Mapped[Company] = relationship(back_populates="memberships")
    user: Mapped[User] = relationship(back_populates="memberships")
    assigned_matters: Mapped[list[Any]] = relationship(
        "Matter",
        back_populates="assignee_membership",
        foreign_keys="Matter.assignee_membership_id",
    )
    responsible_matters: Mapped[list[Any]] = relationship(
        "Matter",
        back_populates="responsible_lawyer_membership",
        foreign_keys="Matter.responsible_lawyer_membership_id",
    )
    created_tasks: Mapped[list[Any]] = relationship(
        "MatterTask",
        back_populates="created_by_membership",
        foreign_keys="MatterTask.created_by_membership_id",
    )
    owned_tasks: Mapped[list[Any]] = relationship(
        "MatterTask",
        back_populates="owner_membership",
        foreign_keys="MatterTask.owner_membership_id",
    )
    authored_notes: Mapped[list[Any]] = relationship(
        "MatterNote", back_populates="author_membership"
    )
    activity_events: Mapped[list[Any]] = relationship(
        "MatterActivity", back_populates="actor_membership"
    )
    court_sync_runs: Mapped[list[Any]] = relationship(
        "MatterCourtSyncRun",
        back_populates="triggered_by_membership",
        foreign_keys="MatterCourtSyncRun.triggered_by_membership_id",
    )
    requested_court_sync_jobs: Mapped[list[Any]] = relationship(
        "MatterCourtSyncJob",
        back_populates="requested_by_membership",
        foreign_keys="MatterCourtSyncJob.requested_by_membership_id",
    )
    uploaded_attachments: Mapped[list[Any]] = relationship(
        "MatterAttachment",
        back_populates="uploaded_by_membership",
        foreign_keys="MatterAttachment.uploaded_by_membership_id",
    )
    logged_time_entries: Mapped[list[Any]] = relationship(
        "MatterTimeEntry", back_populates="author_membership"
    )
    issued_invoices: Mapped[list[Any]] = relationship(
        "MatterInvoice",
        back_populates="issued_by_membership",
        foreign_keys="MatterInvoice.issued_by_membership_id",
    )
    initiated_payment_attempts: Mapped[list[Any]] = relationship(
        "MatterInvoicePaymentAttempt",
        back_populates="initiated_by_membership",
        foreign_keys="MatterInvoicePaymentAttempt.initiated_by_membership_id",
    )
    owned_contracts: Mapped[list[Any]] = relationship(
        "Contract",
        back_populates="owner_membership",
        foreign_keys="Contract.owner_membership_id",
    )
    contract_obligations: Mapped[list[Any]] = relationship(
        "ContractObligation",
        back_populates="owner_membership",
        foreign_keys="ContractObligation.owner_membership_id",
    )
    authored_contract_clauses: Mapped[list[Any]] = relationship(
        "ContractClause",
        back_populates="created_by_membership",
        foreign_keys="ContractClause.created_by_membership_id",
    )
    authored_contract_playbook_rules: Mapped[list[Any]] = relationship(
        "ContractPlaybookRule",
        back_populates="created_by_membership",
        foreign_keys="ContractPlaybookRule.created_by_membership_id",
    )
    uploaded_contract_attachments: Mapped[list[Any]] = relationship(
        "ContractAttachment",
        back_populates="uploaded_by_membership",
        foreign_keys="ContractAttachment.uploaded_by_membership_id",
    )
    contract_activity_events: Mapped[list[Any]] = relationship(
        "ContractActivity",
        back_populates="actor_membership",
        foreign_keys="ContractActivity.actor_membership_id",
    )
    requested_document_processing_jobs: Mapped[list[Any]] = relationship(
        "DocumentProcessingJob",
        back_populates="requested_by_membership",
        foreign_keys="DocumentProcessingJob.requested_by_membership_id",
    )
    created_outside_counsel_assignments: Mapped[list[Any]] = relationship(
        "MatterOutsideCounselAssignment",
        back_populates="assigned_by_membership",
        foreign_keys="MatterOutsideCounselAssignment.assigned_by_membership_id",
    )
    recorded_outside_counsel_spend_records: Mapped[list[Any]] = relationship(
        "OutsideCounselSpendRecord",
        back_populates="recorded_by_membership",
        foreign_keys="OutsideCounselSpendRecord.recorded_by_membership_id",
    )
    employee_profile: Mapped[EmployeeProfile | None] = relationship(
        back_populates="membership",
        uselist=False,
        foreign_keys="[EmployeeProfile.membership_id, EmployeeProfile.company_id]",
        overlaps="company",
    )
    custom_role: Mapped[CustomRole | None] = relationship(
        back_populates="assigned_memberships",
        foreign_keys=[custom_role_id],
    )


class CustomRole(Base):
    """Tenant-scoped custom role template over approved server capabilities."""

    __tablename__ = "custom_roles"
    __table_args__ = (
        UniqueConstraint("company_id", "slug", name="uq_custom_roles_company_slug"),
        ForeignKeyConstraint(
            ["created_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_custom_roles_created_by_membership_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        ForeignKeyConstraint(
            ["updated_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_custom_roles_updated_by_membership_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        Index(
            "ix_fk_custom_roles_created_by_memb_23504eac",
            "created_by_membership_id",
            "company_id",
        ),
        Index(
            "ix_fk_custom_roles_updated_by_memb_b6594aee",
            "updated_by_membership_id",
            "company_id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=False,
    )
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    slug: Mapped[str] = mapped_column(String(140), nullable=False)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    base_role: Mapped[str | None] = mapped_column(String(20), nullable=True)
    permissions_json: Mapped[list[str]] = mapped_column(JSON, nullable=False, default=list)
    is_system: Mapped[bool] = mapped_column(
        Boolean,
        default=False,
        nullable=False,
        server_default=false(),
    )
    is_active: Mapped[bool] = mapped_column(
        Boolean,
        default=True,
        nullable=False,
        server_default=true(),
    )
    revoked_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True),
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

    company: Mapped[Company] = relationship(
        back_populates="custom_roles",
        foreign_keys=[company_id],
    )
    assigned_memberships: Mapped[list[CompanyMembership]] = relationship(
        back_populates="custom_role",
        foreign_keys="CompanyMembership.custom_role_id",
    )
    created_by_membership: Mapped[CompanyMembership | None] = relationship(
        foreign_keys=[created_by_membership_id],
    )
    updated_by_membership: Mapped[CompanyMembership | None] = relationship(
        foreign_keys=[updated_by_membership_id],
    )


class EmployeeProfile(Base):
    """Tenant-scoped employee metadata layered beside CompanyMembership.

    Membership remains the auth/RBAC object. This profile stores HR-facing
    directory fields and account setup state without changing the canonical
    fixed-role membership model.
    """

    __tablename__ = "employee_profiles"
    __table_args__ = (
        ForeignKeyConstraint(
            ["membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_employee_profiles_membership_company",
            ondelete="CASCADE",
        ),
        UniqueConstraint(
            "company_id",
            "membership_id",
            name="uq_employee_profiles_company_membership",
        ),
        UniqueConstraint(
            "company_id",
            "employee_code",
            name="uq_employee_profiles_company_employee_code",
        ),
        CheckConstraint(
            "employment_status IN ('invited', 'active', 'inactive', 'offboarding')",
            name="ck_employee_profiles_employment_status",
        ),
        ForeignKeyConstraint(
            ["manager_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_employee_profiles_manager_membership_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        Index(
            "ix_fk_employee_profiles_manager_members_f02c03aa",
            "manager_membership_id",
            "company_id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=False,
    )
    membership_id: Mapped[str] = mapped_column(
        String(36),
        nullable=False,
        index=True,
    )
    mobile: Mapped[str | None] = mapped_column(String(40), nullable=True)
    designation: Mapped[str | None] = mapped_column(String(160), nullable=True)
    department: Mapped[str | None] = mapped_column(String(160), nullable=True, index=True)
    employee_code: Mapped[str | None] = mapped_column(String(80), nullable=True)
    manager_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
    )
    joined_on: Mapped[date | None] = mapped_column(Date, nullable=True)
    employment_status: Mapped[str] = mapped_column(
        String(24),
        nullable=False,
        default=EmployeeEmploymentStatus.INVITED,
        index=True,
    )
    last_login_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
    )
    setup_sent_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
    )
    setup_completed_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
    )
    password_reset_sent_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
    )
    force_password_change: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=True,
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

    company: Mapped[Company] = relationship(overlaps="employee_profile,membership")
    membership: Mapped[CompanyMembership] = relationship(
        back_populates="employee_profile",
        foreign_keys=[membership_id, company_id],
        overlaps="company",
    )
    manager_membership: Mapped[CompanyMembership | None] = relationship(
        foreign_keys=[manager_membership_id],
    )


class AccountSetupToken(Base):
    """Single-use account setup/reset token.

    Only the SHA-256 hash is stored. The plaintext token is returned once to
    the mailer/debug response path and cannot be reconstructed from this row.
    """

    __tablename__ = "account_setup_tokens"
    __table_args__ = (
        ForeignKeyConstraint(
            ["membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_account_setup_tokens_membership_company",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["created_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_account_setup_tokens_created_by_membership_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        Index(
            "ix_fk_account_setup_tokens_created_by_memb_46201049",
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
    user_id: Mapped[str] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    membership_id: Mapped[str] = mapped_column(String(36), nullable=False)
    token_hash: Mapped[str] = mapped_column(
        String(64),
        nullable=False,
        unique=True,
    )
    purpose: Mapped[str] = mapped_column(String(32), nullable=False, index=True)
    expires_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        index=True,
    )
    used_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
        index=True,
    )
    created_by_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        nullable=False,
    )

    company: Mapped[Company] = relationship(overlaps="membership")
    user: Mapped[User] = relationship()
    membership: Mapped[CompanyMembership] = relationship(
        foreign_keys=[membership_id, company_id],
        overlaps="company",
    )
    created_by_membership: Mapped[CompanyMembership | None] = relationship(
        foreign_keys=[created_by_membership_id],
    )


class PasswordResetChallenge(Base):
    """Short-lived password reset challenge for Email 6-digit codes and WhatsApp resets.

    Stores only keyed hashes (``destination_ref``, ``code_hash``, ``poll_key_hash``)
    so neither raw phone numbers nor plaintext reset secrets rest in SQL.
    Unmatched anti-enumeration challenges keep ``company_id``, ``user_id``, and
    ``membership_id`` NULL and stay pending until expiry.
    """

    __tablename__ = "password_reset_challenges"
    __table_args__ = (
        UniqueConstraint("poll_key_hash", name="uq_password_reset_challenges_poll_key_hash"),
        ForeignKeyConstraint(
            ["membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_password_reset_challenges_membership_company",
            ondelete="CASCADE",
        ),
        CheckConstraint(
            "channel IN ('email', 'whatsapp')",
            name="ck_password_reset_challenges_channel",
        ),
        CheckConstraint(
            "verification_mode IN ('outbound_code', 'inbound_whatsapp')",
            name="ck_password_reset_challenges_mode",
        ),
        CheckConstraint(
            "attempts >= 0",
            name="ck_password_reset_challenges_attempts",
        ),
        Index(
            "ix_password_reset_challenges_membership_company",
            "membership_id",
            "company_id",
        ),
        Index(
            "ix_password_reset_challenges_dest_mode",
            "destination_ref",
            "channel",
            "verification_mode",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str | None] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=True,
        index=True,
    )
    user_id: Mapped[str | None] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=True,
        index=True,
    )
    membership_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    channel: Mapped[str] = mapped_column(String(16), nullable=False)
    verification_mode: Mapped[str] = mapped_column(String(24), nullable=False)
    destination_ref: Mapped[str] = mapped_column(String(64), nullable=False)
    code_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    poll_key_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    attempts: Mapped[int] = mapped_column(Integer, nullable=False, default=0, server_default="0")
    verified_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    expires_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        index=True,
    )
    used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        nullable=False,
    )


class EmployeeBulkImportJob(Base):
    """Tenant-scoped employee import preview/commit job."""

    __tablename__ = "employee_bulk_import_jobs"
    __table_args__ = (
        ForeignKeyConstraint(
            ["created_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_employee_bulk_import_jobs_created_by_membership_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        Index(
            "ix_fk_employee_bulk_import_jobs_created_by_memb_17faa744",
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
    file_size_bytes: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    status: Mapped[str] = mapped_column(
        String(24),
        nullable=False,
        default=EmployeeImportJobStatus.PREVIEWED,
        index=True,
    )
    total_rows: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    valid_rows: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    invalid_rows: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    created_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    failed_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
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
    committed_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
    )
    cancelled_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
    )

    company: Mapped[Company] = relationship(back_populates="employee_import_jobs")
    created_by_membership: Mapped[CompanyMembership | None] = relationship(
        foreign_keys=[created_by_membership_id],
    )
    rows: Mapped[list[EmployeeBulkImportRow]] = relationship(
        back_populates="job",
        cascade="all, delete-orphan",
        order_by="EmployeeBulkImportRow.row_number",
    )


class EmployeeBulkImportRow(Base):
    """One parsed row in a tenant-scoped employee import job."""

    __tablename__ = "employee_bulk_import_rows"
    __table_args__ = (
        ForeignKeyConstraint(
            ["created_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_employee_bulk_import_rows_created_membership_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        Index(
            "ix_fk_employee_bulk_import_rows_created_members_cd8e6ddc",
            "created_membership_id",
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
        ForeignKey("employee_bulk_import_jobs.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    row_number: Mapped[int] = mapped_column(Integer, nullable=False)
    raw_json: Mapped[dict[str, object]] = mapped_column(JSON, nullable=False, default=dict)
    normalized_json: Mapped[dict[str, object]] = mapped_column(
        JSON,
        nullable=False,
        default=dict,
    )
    errors_json: Mapped[list[str]] = mapped_column(JSON, nullable=False, default=list)
    status: Mapped[str] = mapped_column(
        String(24),
        nullable=False,
        default=EmployeeImportRowStatus.INVALID,
        index=True,
    )
    created_membership_id: Mapped[str | None] = mapped_column(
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

    company: Mapped[Company] = relationship()
    job: Mapped[EmployeeBulkImportJob] = relationship(back_populates="rows")
    created_membership: Mapped[CompanyMembership | None] = relationship(
        foreign_keys=[created_membership_id],
    )


class UserMFASetting(Base):
    __tablename__ = "user_mfa_settings"
    __table_args__ = (UniqueConstraint("user_id", name="uq_user_mfa_settings_user"),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    user_id: Mapped[str] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
    )
    status: Mapped[str] = mapped_column(String(24), nullable=False, default="not_enrolled")
    encrypted_totp_secret: Mapped[str | None] = mapped_column(Text, nullable=True)
    secret_displayed_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    enrolled_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    verified_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    disabled_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    last_challenge_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    recovery_codes_generated_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )

    user: Mapped[User] = relationship()


class UserMFARecoveryCode(Base):
    __tablename__ = "user_mfa_recovery_codes"
    __table_args__ = (
        UniqueConstraint("user_id", "code_hash", name="uq_user_mfa_recovery_code_hash"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    user_id: Mapped[str] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
    )
    code_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    status: Mapped[str] = mapped_column(String(24), nullable=False, default="active", index=True)
    used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )

    user: Mapped[User] = relationship()


class UserMFAStepUp(Base):
    __tablename__ = "user_mfa_step_ups"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    user_id: Mapped[str] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    membership_id: Mapped[str] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    purpose: Mapped[str] = mapped_column(String(80), nullable=False, index=True)
    method: Mapped[str] = mapped_column(String(24), nullable=False)
    source_token_issued_at: Mapped[float | None] = mapped_column(Float, nullable=True)
    completed_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False, index=True
    )
    expires_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, index=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )

    user: Mapped[User] = relationship()
    membership: Mapped[CompanyMembership] = relationship()


class TenantSecurityPolicy(Base):
    __tablename__ = "tenant_security_policies"
    __table_args__ = (
        UniqueConstraint("company_id", name="uq_tenant_security_policy_company"),
        ForeignKeyConstraint(
            ["updated_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_tenant_security_policies_updated_by_membership_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        Index(
            "ix_fk_tenant_security_policies_updated_by_memb_48896e3f",
            "updated_by_membership_id",
            "company_id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=False,
    )
    tenant_admin_mfa_required: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=False,
        server_default=false(),
    )
    all_users_mfa_required: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=False,
        server_default=false(),
    )
    mfa_grace_period_days: Mapped[int] = mapped_column(Integer, nullable=False, default=7)
    mfa_enforced_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    updated_by_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )

    company: Mapped[Company] = relationship()
    updated_by_membership: Mapped[CompanyMembership | None] = relationship(
        foreign_keys=[updated_by_membership_id],
    )


class Client(Base):
    """A law-firm client (MOD-TS-009). Tenant-scoped by ``company_id``.

    The legacy ``Matter.client_name`` free-text column is kept in
    place for back-compat; new matters should link via
    :class:`MatterClientAssignment` instead. Neither is authoritative
    by itself — the cockpit renders the linked client if present,
    falling back to the free-text name.
    """

    __tablename__ = "clients"
    __table_args__ = (
        UniqueConstraint(
            "company_id",
            "name",
            "client_type",
            name="uq_clients_tenant_name_type",
        ),
        UniqueConstraint("id", "company_id", name="uq_clients_id_company"),
        ForeignKeyConstraint(
            ["created_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_clients_created_by_membership_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        ForeignKeyConstraint(
            ["kyc_verified_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_clients_kyc_verified_by_membership_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        Index(
            "ix_fk_clients_created_by_memb_9ed6429f",
            "created_by_membership_id",
            "company_id",
        ),
        Index(
            "ix_fk_clients_kyc_verified_by_32f78cdf",
            "kyc_verified_by_membership_id",
            "company_id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=False,
    )
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    client_type: Mapped[str] = mapped_column(
        String(24),
        nullable=False,
        default=ClientType.INDIVIDUAL,
    )
    primary_contact_name: Mapped[str | None] = mapped_column(String(255), nullable=True)
    primary_contact_email: Mapped[str | None] = mapped_column(String(320), nullable=True)
    primary_contact_phone: Mapped[str | None] = mapped_column(String(40), nullable=True)
    # Strict Ledger #4 (BUG-022, 2026-04-22): full street address.
    # Hari's bug said "address" — the original schema only had
    # city/state/country, so a typed door-no + street was silently
    # discarded. Optional + nullable to preserve back-compat.
    address_line_1: Mapped[str | None] = mapped_column(String(255), nullable=True)
    address_line_2: Mapped[str | None] = mapped_column(String(255), nullable=True)
    city: Mapped[str | None] = mapped_column(String(255), nullable=True)
    state: Mapped[str | None] = mapped_column(String(120), nullable=True)
    postal_code: Mapped[str | None] = mapped_column(String(20), nullable=True)
    country: Mapped[str | None] = mapped_column(String(120), nullable=True, default="India")
    pan: Mapped[str | None] = mapped_column(String(20), nullable=True)
    gstin: Mapped[str | None] = mapped_column(String(20), nullable=True)
    internal_notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    kyc_status: Mapped[str] = mapped_column(
        String(24),
        nullable=False,
        default=ClientKycStatus.REQUIRED,
    )
    # Phase B M11 slice 3 — KYC audit trail. Without these the
    # status badge has no provenance: under a compliance audit the
    # workspace owner needs to point at WHO verified the client and
    # WHEN. Documents stored as JSON so a later "secure storage URL
    # per doc" extension does not need another migration.
    kyc_submitted_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
    )
    kyc_verified_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
    )
    kyc_verified_by_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
    )
    kyc_rejection_reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    kyc_documents_json: Mapped[list | None] = mapped_column(JSON, nullable=True)
    is_active: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=True,
        server_default=true(),
    )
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

    company: Mapped[Company] = relationship(back_populates="clients")
    assignments: Mapped[list[Any]] = relationship(
        "MatterClientAssignment",
        back_populates="client",
        cascade="all, delete-orphan",
    )


class Team(Base):
    __tablename__ = "teams"
    __table_args__ = (
        UniqueConstraint("company_id", "slug", name="uq_team_company_slug"),
        UniqueConstraint("id", "company_id", name="uq_teams_id_company_id"),
        CheckConstraint(
            "kind IN ('team', 'department', 'practice_area')",
            name="ck_teams_kind",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=False,
    )
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    slug: Mapped[str] = mapped_column(String(80), nullable=False)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    kind: Mapped[str] = mapped_column(String(24), nullable=False, default=TeamKind.TEAM)
    department: Mapped[str | None] = mapped_column(String(120), nullable=True)
    practice_area: Mapped[str | None] = mapped_column(String(120), nullable=True)
    is_active: Mapped[bool] = mapped_column(
        Boolean,
        default=True,
        nullable=False,
        server_default=true(),
    )

    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow, onupdate=utcnow
    )

    memberships: Mapped[list[TeamMembership]] = relationship(
        back_populates="team",
        cascade="all, delete-orphan",
    )


class TeamMembership(Base):
    __tablename__ = "team_memberships"
    __table_args__ = (UniqueConstraint("team_id", "membership_id", name="uq_team_membership"),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    team_id: Mapped[str] = mapped_column(
        ForeignKey("teams.id", ondelete="CASCADE"),
        nullable=False,
    )
    membership_id: Mapped[str] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    is_lead: Mapped[bool] = mapped_column(
        Boolean,
        default=False,
        nullable=False,
        server_default=false(),
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow
    )

    team: Mapped[Team] = relationship(back_populates="memberships")
    membership: Mapped[CompanyMembership] = relationship()


class DataRetentionPolicy(Base):
    """Tenant-scoped identity for a versioned shared retention policy."""

    __tablename__ = "data_retention_policies"
    __table_args__ = (
        UniqueConstraint("id", "company_id", name="uq_data_retention_policy_id_company"),
        UniqueConstraint("company_id", "key", name="uq_data_retention_policy_company_key"),
        CheckConstraint(
            "status IN ('active', 'retired')",
            name="ck_data_retention_policy_status",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="RESTRICT"), nullable=False
    )
    key: Mapped[str] = mapped_column(String(160), nullable=False)
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    status: Mapped[str] = mapped_column(
        String(16), nullable=False, default=DataRetentionPolicyStatus.ACTIVE
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )
    retired_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class DataRetentionPolicyVersion(Base):
    """Immutable policy terms once they leave the candidate state."""

    __tablename__ = "data_retention_versions"
    __table_args__ = (
        ForeignKeyConstraint(
            ["policy_id", "company_id"],
            ["data_retention_policies.id", "data_retention_policies.company_id"],
            name="fk_data_retention_version_policy_company",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["proposed_by_membership_id", "proposed_by_membership_company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_data_retention_version_proposer_company",
            ondelete="SET NULL",
        ),
        ForeignKeyConstraint(
            ["reviewed_by_membership_id", "reviewed_by_membership_company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_data_retention_version_reviewer_company",
            ondelete="SET NULL",
        ),
        UniqueConstraint("id", "company_id", name="uq_data_retention_version_id_company"),
        UniqueConstraint(
            "policy_id",
            "company_id",
            "version",
            name="uq_data_retention_version_policy_company_number",
        ),
        CheckConstraint("version > 0", name="ck_data_retention_version_positive"),
        CheckConstraint(
            "status IN ('candidate', 'approved', 'active', 'retired', 'disabled')",
            name="ck_data_retention_version_status",
        ),
        CheckConstraint(
            "sensitivity IN ('internal', 'confidential', 'privileged')",
            name="ck_data_retention_version_sensitivity",
        ),
        CheckConstraint(
            "retention_days IS NULL OR retention_days > 0",
            name="ck_data_retention_version_retention_days_positive",
        ),
        CheckConstraint(
            "(retention_days IS NOT NULL AND "
            "indefinite_retention_approval_ref IS NULL) OR "
            "(retention_days IS NULL AND "
            "indefinite_retention_approval_ref IS NOT NULL)",
            name="ck_data_retention_version_explicit_indefinite_approval",
        ),
        CheckConstraint(
            "length(policy_hash) = 64",
            name="ck_data_retention_version_policy_hash_length",
        ),
        CheckConstraint(
            "proposed_by_membership_id IS NULL OR reviewed_by_membership_id IS NULL "
            "OR proposed_by_membership_id <> reviewed_by_membership_id",
            name="ck_data_retention_version_reviewer_distinct",
        ),
        CheckConstraint(
            "(proposed_by_membership_id IS NULL AND "
            "proposed_by_membership_company_id IS NULL) OR "
            "(proposed_by_membership_id IS NOT NULL AND "
            "proposed_by_membership_company_id = company_id)",
            name="ck_data_retention_version_proposer_company_complete",
        ),
        CheckConstraint(
            "(reviewed_by_membership_id IS NULL AND "
            "reviewed_by_membership_company_id IS NULL) OR "
            "(reviewed_by_membership_id IS NOT NULL AND "
            "reviewed_by_membership_company_id = company_id)",
            name="ck_data_retention_version_reviewer_company_complete",
        ),
        Index(
            "ix_data_retention_versions_company_status",
            "company_id",
            "status",
            "created_at",
        ),
        Index(
            "ix_data_retention_versions_proposer_company",
            "proposed_by_membership_id",
            "proposed_by_membership_company_id",
        ),
        Index(
            "ix_data_retention_versions_reviewer_company",
            "reviewed_by_membership_id",
            "reviewed_by_membership_company_id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(String(36), nullable=False)
    policy_id: Mapped[str] = mapped_column(String(36), nullable=False)
    version: Mapped[int] = mapped_column(Integer, nullable=False)
    status: Mapped[str] = mapped_column(
        String(16), nullable=False, default=DataRetentionPolicyVersionStatus.CANDIDATE
    )
    data_class_selector_json: Mapped[list] = mapped_column(JSON, nullable=False)
    purpose: Mapped[str] = mapped_column(String(255), nullable=False)
    legal_policy_basis: Mapped[str] = mapped_column(String(512), nullable=False)
    sensitivity: Mapped[str] = mapped_column(String(24), nullable=False)
    retention_days: Mapped[int | None] = mapped_column(Integer, nullable=True)
    indefinite_retention_approval_ref: Mapped[str | None] = mapped_column(
        String(512), nullable=True
    )
    disposition: Mapped[str] = mapped_column(String(80), nullable=False)
    hold_behavior: Mapped[str] = mapped_column(String(80), nullable=False)
    source_license_limits: Mapped[str | None] = mapped_column(Text, nullable=True)
    region: Mapped[str | None] = mapped_column(String(80), nullable=True)
    subprocessor: Mapped[str | None] = mapped_column(String(255), nullable=True)
    policy_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    proposed_by_membership_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    proposed_by_membership_company_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    proposer_label_snapshot: Mapped[str] = mapped_column(String(255), nullable=False)
    reviewed_by_membership_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    reviewed_by_membership_company_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    reviewer_label_snapshot: Mapped[str | None] = mapped_column(String(255), nullable=True)
    approved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    activated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    retired_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )


class LegalHold(Base):
    """Preservation state; release never deletes the original hold record."""

    __tablename__ = "legal_holds"
    __table_args__ = (
        ForeignKeyConstraint(
            ["created_by_membership_id", "created_by_membership_company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_legal_hold_creator_company",
            ondelete="SET NULL",
        ),
        ForeignKeyConstraint(
            ["approved_by_membership_id", "approved_by_membership_company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_legal_hold_approver_company",
            ondelete="SET NULL",
        ),
        UniqueConstraint("id", "company_id", name="uq_legal_hold_id_company"),
        UniqueConstraint("company_id", "key", name="uq_legal_hold_company_key"),
        CheckConstraint(
            "status IN ('draft', 'active', 'released', 'cancelled')",
            name="ck_legal_hold_status",
        ),
        CheckConstraint(
            "(status = 'active' AND activated_at IS NOT NULL AND "
            "created_by_membership_id IS NOT NULL AND "
            "created_by_membership_company_id = company_id AND "
            "approved_by_membership_id IS NOT NULL AND "
            "approved_by_membership_company_id = company_id) OR "
            "status <> 'active'",
            name="ck_legal_hold_activation_approval",
        ),
        CheckConstraint(
            "(status = 'released' AND released_at IS NOT NULL) OR status <> 'released'",
            name="ck_legal_hold_release_state",
        ),
        CheckConstraint(
            "created_by_membership_id IS NULL OR approved_by_membership_id IS NULL "
            "OR created_by_membership_id <> approved_by_membership_id",
            name="ck_legal_hold_approver_distinct",
        ),
        CheckConstraint(
            "(created_by_membership_id IS NULL AND "
            "created_by_membership_company_id IS NULL) OR "
            "(created_by_membership_id IS NOT NULL AND "
            "created_by_membership_company_id = company_id)",
            name="ck_legal_hold_creator_company_complete",
        ),
        CheckConstraint(
            "(approved_by_membership_id IS NULL AND "
            "approved_by_membership_company_id IS NULL) OR "
            "(approved_by_membership_id IS NOT NULL AND "
            "approved_by_membership_company_id = company_id)",
            name="ck_legal_hold_approver_company_complete",
        ),
        Index("ix_legal_holds_company_status", "company_id", "status", "created_at"),
        Index("ix_legal_holds_register_page", "company_id", "created_at", "id"),
        Index(
            "ix_legal_holds_creator_company",
            "created_by_membership_id",
            "created_by_membership_company_id",
        ),
        Index(
            "ix_legal_holds_approver_company",
            "approved_by_membership_id",
            "approved_by_membership_company_id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="RESTRICT"), nullable=False
    )
    key: Mapped[str] = mapped_column(String(160), nullable=False)
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    authority_reference: Mapped[str] = mapped_column(String(512), nullable=False)
    reason_redacted: Mapped[str | None] = mapped_column(Text, nullable=True)
    status: Mapped[str] = mapped_column(String(16), nullable=False, default=LegalHoldStatus.DRAFT)
    created_by_membership_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    created_by_membership_company_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    creator_label_snapshot: Mapped[str] = mapped_column(String(255), nullable=False)
    approved_by_membership_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    approved_by_membership_company_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    approver_label_snapshot: Mapped[str | None] = mapped_column(String(255), nullable=True)
    activated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    released_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    release_reason_redacted: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )


class AccessReviewCampaign(Base):
    """Frozen grant inventory; only matter_access owns effective access."""

    __tablename__ = "access_review_campaigns"
    __table_args__ = (
        UniqueConstraint("id", "company_id", name="uq_access_review_company"),
        ForeignKeyConstraint(
            ["matter_id", "company_id"],
            ["matters.id", "matters.company_id"],
            name="fk_review_matter_company",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["ip_docket_id", "company_id"],
            ["ip_docket_records.id", "ip_docket_records.company_id"],
            name="fk_review_ip_company",
            ondelete="RESTRICT",
        ),
        CheckConstraint(
            "(matter_id IS NOT NULL AND ip_docket_id IS NULL) OR "
            "(matter_id IS NULL AND ip_docket_id IS NOT NULL)",
            name="ck_review_one_target",
        ),
        CheckConstraint("status IN ('open', 'finalized') AND version >= 1", name="ck_review_state"),
        Index("ix_review_matter_company", "matter_id", "company_id"),
        Index("ix_review_ip_company", "ip_docket_id", "company_id"),
        Index("ix_review_page", "company_id", "created_at", "id"),
    )
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(ForeignKey("companies.id", ondelete="RESTRICT"))
    matter_id: Mapped[str | None] = mapped_column(String(36))
    ip_docket_id: Mapped[str | None] = mapped_column(String(36))
    title: Mapped[str] = mapped_column(String(200))
    reason: Mapped[str] = mapped_column(String(1000))
    trigger: Mapped[str] = mapped_column(String(40))
    creator_user_id: Mapped[str] = mapped_column(String(36))
    snapshot_json: Mapped[dict] = mapped_column(jsonb_type())
    snapshot_hash: Mapped[str] = mapped_column(String(64))
    status: Mapped[str] = mapped_column(String(20), default="open")
    version: Mapped[int] = mapped_column(Integer, default=1)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    finalized_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class AccessReviewDecision(Base):
    """Append-only independent review, not a permission or a nominated approval."""

    __tablename__ = "access_review_decisions"
    __table_args__ = (
        ForeignKeyConstraint(
            ["campaign_id", "company_id"],
            ["access_review_campaigns.id", "access_review_campaigns.company_id"],
            name="fk_review_decision_campaign",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["reviewer_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_review_decision_reviewer",
            ondelete="RESTRICT",
        ),
        UniqueConstraint("campaign_id", "grant_id", name="uq_review_decision_grant"),
        CheckConstraint("decision IN ('keep', 'revoke')", name="ck_review_decision"),
        Index("ix_review_decision_campaign", "campaign_id", "company_id"),
        Index("ix_review_decision_reviewer", "reviewer_membership_id", "company_id"),
    )
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="RESTRICT"), index=True
    )
    campaign_id: Mapped[str] = mapped_column(String(36))
    grant_id: Mapped[str] = mapped_column(String(36))
    decision: Mapped[str] = mapped_column(String(10))
    reason: Mapped[str] = mapped_column(String(1000))
    reviewer_user_id: Mapped[str] = mapped_column(String(36))
    reviewer_membership_id: Mapped[str] = mapped_column(String(36))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class LegalHoldReleaseRequest(Base):
    """Immutable, expiring release proposal; LegalHold alone owns preservation state."""

    __tablename__ = "legal_hold_release_requests"
    __table_args__ = (
        ForeignKeyConstraint(
            ["legal_hold_id", "company_id"],
            ["legal_holds.id", "legal_holds.company_id"],
            name="fk_hold_release_request_hold_company",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["dry_run_id", "company_id"],
            ["tenant_data_operations.id", "tenant_data_operations.company_id"],
            name="fk_hold_release_request_dry_run_company",
            ondelete="RESTRICT",
        ),
        UniqueConstraint("company_id", "idempotency_key", name="uq_hold_release_request_key"),
        CheckConstraint("expires_at > created_at", name="ck_hold_release_request_expiry"),
        CheckConstraint("length(request_hash) = 64", name="ck_hold_release_request_hash"),
        Index("ix_hold_release_request_hold_company", "legal_hold_id", "company_id"),
        Index("ix_hold_release_request_page", "company_id", "legal_hold_id", "created_at", "id"),
        Index("ix_hold_release_request_dry_run_company", "dry_run_id", "company_id"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(ForeignKey("companies.id", ondelete="RESTRICT"))
    legal_hold_id: Mapped[str] = mapped_column(String(36), nullable=False)
    dry_run_id: Mapped[str] = mapped_column(String(36), nullable=False)
    idempotency_key: Mapped[str] = mapped_column(String(100), nullable=False)
    requester_user_id: Mapped[str] = mapped_column(String(36), nullable=False)
    requester_membership_id: Mapped[str] = mapped_column(String(36), nullable=False)
    requester_label_snapshot: Mapped[str] = mapped_column(String(255), nullable=False)
    reason_reference: Mapped[str] = mapped_column(String(512), nullable=False)
    request_json: Mapped[dict] = mapped_column(JSON, nullable=False)
    request_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)


class LegalHoldItem(Base):
    """An opaque target selector belonging to a legal hold."""

    __tablename__ = "legal_hold_items"
    __table_args__ = (
        ForeignKeyConstraint(
            ["legal_hold_id", "company_id"],
            ["legal_holds.id", "legal_holds.company_id"],
            name="fk_legal_hold_item_hold_company",
            ondelete="RESTRICT",
        ),
        UniqueConstraint("id", "company_id", name="uq_legal_hold_item_id_company"),
        UniqueConstraint(
            "legal_hold_id",
            "company_id",
            "data_class_id",
            "target_type",
            "target_reference_hash",
            name="uq_legal_hold_item_target",
        ),
        CheckConstraint(
            "length(target_reference_hash) = 64",
            name="ck_legal_hold_item_target_hash_length",
        ),
        Index(
            "ix_legal_hold_items_company_target",
            "company_id",
            "data_class_id",
            "target_type",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(String(36), nullable=False)
    legal_hold_id: Mapped[str] = mapped_column(String(36), nullable=False)
    data_class_id: Mapped[str] = mapped_column(String(160), nullable=False)
    target_type: Mapped[str] = mapped_column(String(80), nullable=False)
    target_reference_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    target_label_redacted: Mapped[str | None] = mapped_column(String(255), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )


class TenantDataOperation(Base):
    """Immutable manifest identity for an explicitly dry-run-only operation."""

    __tablename__ = "tenant_data_operations"
    __table_args__ = (
        ForeignKeyConstraint(
            ["requested_by_membership_id", "requested_by_membership_company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_tenant_data_operation_requester_company",
            ondelete="SET NULL",
        ),
        ForeignKeyConstraint(
            ["retention_policy_version_id", "company_id"],
            ["data_retention_versions.id", "data_retention_versions.company_id"],
            name="fk_tenant_data_operation_policy_version_company",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["approves_operation_id", "company_id"],
            ["tenant_data_operations.id", "tenant_data_operations.company_id"],
            name="fk_tenant_data_operation_approves_operation_company",
            ondelete="RESTRICT",
        ),
        UniqueConstraint("id", "company_id", name="uq_tenant_data_operation_id_company"),
        # NULLs do not collide, so every dry run is unaffected; two execute rows
        # citing one manifest do collide, which is the point.
        UniqueConstraint(
            "approves_operation_id",
            "company_id",
            name="uq_tenant_data_operation_approves_operation",
        ),
        CheckConstraint(
            "operation_type IN ('tenant_export', 'retention_purge', "
            "'tenant_offboarding', 'restore_validation')",
            name="ck_tenant_data_operation_type",
        ),
        CheckConstraint(
            "execution_mode IN ('dry_run', 'execute')",
            name="ck_tenant_data_operation_execution_mode",
        ),
        # Replaces the former dry-run-only fence. Dropping that constraint
        # outright would have removed the last-resort guarantee on the one table
        # that governs export and purge, leaving every control in application
        # code. Execute is instead expressible only with a second person's
        # recorded approval - the same rule ck_legal_hold_activation_approval
        # already enforces for holds.
        # A dry run may never be APPROVED - that is what stops an approved
        # execute being relabelled a simulation while keeping its signature.
        # It MAY be 'requested' or 'rejected': that is where an approval request
        # lives. The first version of this predicate forbade those too, which
        # made both states unreachable by any row and left a rejection with
        # nowhere to go except deleting the manifest.
        CheckConstraint(
            "execution_mode <> 'dry_run' "
            "OR approval_status IN ('not_requested', 'requested', 'rejected')",
            name="ck_tenant_data_operation_dry_run_unapproved",
        ),
        CheckConstraint(
            "execution_mode <> 'execute' OR ("
            "approval_status = 'approved' "
            "AND approved_at IS NOT NULL "
            "AND approved_by_membership_id IS NOT NULL "
            "AND approved_by_membership_company_id = company_id "
            "AND requested_by_membership_id IS NOT NULL "
            "AND requested_by_membership_company_id = company_id)",
            name="ck_tenant_data_operation_execute_requires_approval",
        ),
        # An execute row must name the dry run whose manifest was reviewed.
        # Without this an execute row could exist with no originating manifest
        # at all, bypassing review entirely, and no approval could be traced to
        # what its approver actually saw.
        CheckConstraint(
            "execution_mode <> 'execute' OR approves_operation_id IS NOT NULL",
            name="ck_tenant_data_operation_execute_cites_manifest",
        ),
        CheckConstraint(
            "execution_mode <> 'dry_run' OR approves_operation_id IS NULL",
            name="ck_tenant_data_operation_dry_run_approves_nothing",
        ),
        CheckConstraint(
            "requested_by_membership_id IS NULL "
            "OR approved_by_membership_id IS NULL "
            "OR requested_by_membership_id <> approved_by_membership_id",
            name="ck_tenant_data_operation_approver_distinct",
        ),
        CheckConstraint(
            "(approved_by_membership_id IS NULL AND approved_by_membership_company_id IS NULL) "
            "OR (approved_by_membership_id IS NOT NULL "
            "AND approved_by_membership_company_id = company_id)",
            name="ck_tenant_data_operation_approver_company_complete",
        ),
        CheckConstraint(
            "status IN ('planned', 'dry_run_complete', 'blocked', 'cancelled')",
            name="ck_tenant_data_operation_status",
        ),
        CheckConstraint(
            "approval_status IN ('not_requested', 'requested', 'approved', 'rejected')",
            name="ck_tenant_data_operation_approval_status",
        ),
        # A refusal that does not say why is not evidence of anything. Tying
        # the reason to the state in both directions also stops a stale reason
        # from an earlier refusal riding along on a row that is no longer
        # rejected.
        CheckConstraint(
            "(approval_status = 'rejected' AND rejection_reason IS NOT NULL) "
            "OR (approval_status <> 'rejected' AND rejection_reason IS NULL)",
            name="ck_tenant_data_operation_rejection_reason",
        ),
        CheckConstraint(
            "length(request_scope_hash) = 64",
            name="ck_tenant_data_operation_scope_hash_length",
        ),
        CheckConstraint(
            "manifest_hash IS NULL OR length(manifest_hash) = 64",
            name="ck_tenant_data_operation_manifest_hash_length",
        ),
        CheckConstraint(
            "(status = 'dry_run_complete' AND dry_run_completed_at IS NOT NULL "
            "AND manifest_hash IS NOT NULL) OR status <> 'dry_run_complete'",
            name="ck_tenant_data_operation_completion_manifest",
        ),
        CheckConstraint(
            "(requested_by_membership_id IS NULL AND "
            "requested_by_membership_company_id IS NULL) OR "
            "(requested_by_membership_id IS NOT NULL AND "
            "requested_by_membership_company_id = company_id)",
            name="ck_tenant_data_operation_requester_company_complete",
        ),
        Index(
            "ix_tenant_data_operations_company_status",
            "company_id",
            "status",
            "created_at",
        ),
        Index(
            "ix_tenant_data_operations_requester_company",
            "requested_by_membership_id",
            "requested_by_membership_company_id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="RESTRICT"), nullable=False
    )
    operation_type: Mapped[str] = mapped_column(String(40), nullable=False)
    execution_mode: Mapped[str] = mapped_column(String(16), nullable=False, default="dry_run")
    status: Mapped[str] = mapped_column(
        String(24), nullable=False, default=TenantDataOperationStatus.PLANNED
    )
    approval_status: Mapped[str] = mapped_column(
        String(24), nullable=False, default="not_requested"
    )
    request_scope_json: Mapped[dict] = mapped_column(JSON, nullable=False)
    request_scope_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    request_evidence_ref: Mapped[str] = mapped_column(String(512), nullable=False)
    retention_policy_version_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    manifest_json: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    manifest_hash: Mapped[str | None] = mapped_column(String(64), nullable=True)
    requested_by_membership_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    requested_by_membership_company_id: Mapped[str | None] = mapped_column(
        String(36), nullable=True
    )
    requester_label_snapshot: Mapped[str] = mapped_column(String(255), nullable=False)
    approved_by_membership_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    approved_by_membership_company_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    approver_label_snapshot: Mapped[str | None] = mapped_column(String(255), nullable=True)
    approved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    dry_run_completed_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    blocked_reason: Mapped[str | None] = mapped_column(String(255), nullable=True)
    # Distinct from blocked_reason: "a legal hold stopped this" and "a human
    # refused this" are different states with different remedies, and a single
    # column would let one overwrite the other.
    rejection_reason: Mapped[str | None] = mapped_column(String(500), nullable=True)
    approves_operation_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )


class TenantDataOperationItem(Base):
    """Opaque dry-run item/checkpoint; it can never authorize execution."""

    __tablename__ = "tenant_data_operation_items"
    __table_args__ = (
        ForeignKeyConstraint(
            ["operation_id", "company_id"],
            ["tenant_data_operations.id", "tenant_data_operations.company_id"],
            name="fk_tenant_data_operation_item_operation_company",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["legal_hold_id", "company_id"],
            ["legal_holds.id", "legal_holds.company_id"],
            name="fk_tenant_data_operation_item_hold_company",
            ondelete="RESTRICT",
        ),
        UniqueConstraint("id", "company_id", name="uq_tenant_data_operation_item_id_company"),
        UniqueConstraint(
            "operation_id",
            "company_id",
            "data_class_id",
            "target_type",
            "target_reference_hash",
            name="uq_tenant_data_operation_item_target",
        ),
        CheckConstraint(
            "item_status IN ('pending', 'eligible', 'held', 'blocked')",
            name="ck_tenant_data_operation_item_status",
        ),
        CheckConstraint(
            "length(target_reference_hash) = 64",
            name="ck_tenant_data_operation_item_target_hash_length",
        ),
        CheckConstraint(
            "candidate_record_count >= 0 AND estimated_bytes >= 0",
            name="ck_tenant_data_operation_item_counts_nonnegative",
        ),
        CheckConstraint(
            "safe_to_execute = false",
            name="ck_tenant_data_operation_item_never_execute",
        ),
        CheckConstraint(
            "(item_status = 'held' AND legal_hold_id IS NOT NULL) OR item_status <> 'held'",
            name="ck_tenant_data_operation_item_hold_evidence",
        ),
        Index(
            "ix_tenant_data_operation_items_company_operation",
            "company_id",
            "operation_id",
            "item_status",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(String(36), nullable=False)
    operation_id: Mapped[str] = mapped_column(String(36), nullable=False)
    data_class_id: Mapped[str] = mapped_column(String(160), nullable=False)
    target_type: Mapped[str] = mapped_column(String(80), nullable=False)
    target_reference_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    item_status: Mapped[str] = mapped_column(String(16), nullable=False, default="pending")
    candidate_record_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    estimated_bytes: Mapped[int] = mapped_column(BigInteger, nullable=False, default=0)
    legal_hold_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    safe_to_execute: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=False,
        server_default=false(),
    )
    detail_redacted: Mapped[str | None] = mapped_column(String(500), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )


class TenantDataDispositionCheckpoint(Base):
    """Content-minimized subsystem evidence for an approved data operation.

    IPLF-071 owns this record. It never authorizes execution by itself: the
    referenced ``TenantDataOperation`` must already be a separately approved
    execute row. Raw target identifiers and deleted content are intentionally
    absent; the canonical operation and private event retain the audit links.
    """

    __tablename__ = "tenant_data_disposition_checkpoints"
    __table_args__ = (
        ForeignKeyConstraint(
            ["operation_id", "company_id"],
            ["tenant_data_operations.id", "tenant_data_operations.company_id"],
            name="fk_data_disposition_checkpoint_operation_company",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["private_event_id", "company_id"],
            ["private_projection_events.id", "private_projection_events.company_id"],
            name="fk_data_disposition_checkpoint_private_event_company",
            ondelete="RESTRICT",
        ),
        UniqueConstraint(
            "operation_id",
            "subsystem",
            "target_type",
            "target_reference_hash",
            name="uq_data_disposition_checkpoint_target",
        ),
        CheckConstraint(
            "status IN ('pending', 'running', 'completed', 'exception', 'failed')",
            name="ck_data_disposition_checkpoint_status",
        ),
        CheckConstraint(
            "outcome_type IS NULL OR outcome_type IN ('receipt', 'deletion_delay_exception')",
            name="ck_data_disposition_checkpoint_outcome_type",
        ),
        CheckConstraint(
            "length(target_reference_hash) = 64",
            name="ck_data_disposition_checkpoint_target_hash",
        ),
        CheckConstraint(
            "evidence_sha256 IS NULL OR length(evidence_sha256) = 64",
            name="ck_data_disposition_checkpoint_evidence_hash",
        ),
        CheckConstraint(
            "attempt_count >= 0",
            name="ck_data_disposition_checkpoint_attempt_count",
        ),
        CheckConstraint(
            "status NOT IN ('completed', 'exception') OR ("
            "private_event_id IS NOT NULL AND attempt_count > 0 "
            "AND evidence_json IS NOT NULL)",
            name="ck_data_disposition_checkpoint_terminal_evidence",
        ),
        CheckConstraint(
            "(status = 'completed' AND outcome_type = 'receipt' "
            "AND provider_receipt_ref IS NOT NULL AND evidence_sha256 IS NOT NULL "
            "AND completed_at IS NOT NULL AND exception_code IS NULL) "
            "OR status <> 'completed'",
            name="ck_data_disposition_checkpoint_completed_shape",
        ),
        CheckConstraint(
            "(status = 'exception' AND outcome_type = 'deletion_delay_exception' "
            "AND exception_code IS NOT NULL AND evidence_sha256 IS NOT NULL "
            "AND completed_at IS NOT NULL AND provider_receipt_ref IS NULL "
            "AND provider_name IS NOT NULL) "
            "OR status <> 'exception'",
            name="ck_data_disposition_checkpoint_exception_shape",
        ),
        Index(
            "ix_data_disposition_checkpoint_company_status",
            "company_id",
            "status",
            "next_attempt_at",
            "created_at",
        ),
        Index(
            "ix_data_disposition_checkpoint_operation",
            "operation_id",
            "company_id",
            "subsystem",
        ),
        Index(
            "ix_fk_data_disposition_checkpoint_private_event",
            "private_event_id",
            "company_id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(String(36), nullable=False)
    operation_id: Mapped[str] = mapped_column(String(36), nullable=False)
    subsystem: Mapped[str] = mapped_column(String(80), nullable=False)
    target_type: Mapped[str] = mapped_column(String(80), nullable=False)
    target_reference_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    status: Mapped[str] = mapped_column(String(16), nullable=False, default="pending")
    outcome_type: Mapped[str | None] = mapped_column(String(40), nullable=True)
    provider_name: Mapped[str | None] = mapped_column(String(80), nullable=True)
    provider_receipt_ref: Mapped[str | None] = mapped_column(String(255), nullable=True)
    exception_code: Mapped[str | None] = mapped_column(String(120), nullable=True)
    expected_resolution_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    private_event_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    attempt_count: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    next_attempt_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    evidence_json: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    evidence_sha256: Mapped[str | None] = mapped_column(String(64), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow, onupdate=utcnow
    )
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class EnterpriseIamPolicy(Base):
    __tablename__ = "enterprise_iam_policies"
    __table_args__ = (
        UniqueConstraint("company_id", name="uq_enterprise_iam_policies_company"),
        ForeignKeyConstraint(
            ["updated_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_enterprise_iam_updater_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        Index(
            "ix_fk_enterprise_iam_updater_company",
            "updated_by_membership_id",
            "company_id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=False,
    )
    updated_by_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
    )
    sso_protocol: Mapped[str] = mapped_column(String(24), nullable=False, default="disabled")
    idp_provider: Mapped[str | None] = mapped_column(String(48), nullable=True)
    idp_entity_id: Mapped[str | None] = mapped_column(String(512), nullable=True)
    idp_sso_url: Mapped[str | None] = mapped_column(String(512), nullable=True)
    idp_x509_cert_pem: Mapped[str | None] = mapped_column(Text, nullable=True)
    oidc_issuer_url: Mapped[str | None] = mapped_column(String(512), nullable=True)
    oidc_client_id: Mapped[str | None] = mapped_column(String(255), nullable=True)
    verified_domains_json: Mapped[list[str]] = mapped_column(jsonb_type(), nullable=False)
    enforce_sso_only: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=False,
        server_default=false(),
    )
    scim_enabled: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=False,
        server_default=false(),
    )
    scim_token_sha256: Mapped[str | None] = mapped_column(String(64), nullable=True)
    scim_last_sync_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
    )
    cmek_enabled: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=False,
        server_default=false(),
    )
    cmek_kms_key_uri: Mapped[str | None] = mapped_column(String(512), nullable=True)
    data_residency_region: Mapped[str] = mapped_column(
        String(32),
        nullable=False,
        default="asia-south1",
    )
    dlp_policy_json: Mapped[dict[str, Any]] = mapped_column(jsonb_type(), nullable=False)
    ip_allowlist_cidrs_json: Mapped[list[str]] = mapped_column(jsonb_type(), nullable=False)
    siem_config_json: Mapped[dict[str, Any]] = mapped_column(jsonb_type(), nullable=False)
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


class DpdpComplianceJob(Base):
    __tablename__ = "dpdp_compliance_jobs"
    __table_args__ = (
        UniqueConstraint("id", "company_id", name="uq_dpdp_compliance_jobs_id_company"),
        ForeignKeyConstraint(
            ["requested_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_dpdp_jobs_requester_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        ForeignKeyConstraint(
            ["approved_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_dpdp_jobs_approver_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        Index("ix_dpdp_compliance_jobs_company_status", "company_id", "status"),
        Index(
            "ix_fk_dpdp_jobs_requester_company",
            "requested_by_membership_id",
            "company_id",
        ),
        Index(
            "ix_fk_dpdp_jobs_approver_company",
            "approved_by_membership_id",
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
    approved_by_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
    )
    job_type: Mapped[str] = mapped_column(String(32), nullable=False)
    data_principal_identifier: Mapped[str] = mapped_column(String(255), nullable=False)
    status: Mapped[str] = mapped_column(
        String(32),
        nullable=False,
        default="pending_approval",
    )
    legal_hold_checked: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=True,
        server_default=true(),
    )
    blocking_hold_ids_json: Mapped[list[str] | None] = mapped_column(
        jsonb_type(),
        nullable=True,
    )
    manifest_json: Mapped[dict[str, Any]] = mapped_column(jsonb_type(), nullable=False)
    receipt_sha256: Mapped[str | None] = mapped_column(String(64), nullable=True)
    executed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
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


__all__ = [
    "AccessReviewCampaign",
    "AccessReviewDecision",
    "AccountSetupToken",
    "Client",
    "Company",
    "CompanyMembership",
    "CustomRole",
    "DataRetentionPolicy",
    "DataRetentionPolicyVersion",
    "DpdpComplianceJob",
    "EmployeeBulkImportJob",
    "EmployeeBulkImportRow",
    "EmployeeProfile",
    "EnterpriseIamPolicy",
    "LegalHold",
    "LegalHoldItem",
    "LegalHoldReleaseRequest",
    "PasswordResetChallenge",
    "Team",
    "TeamMembership",
    "TenantDataDispositionCheckpoint",
    "TenantDataOperation",
    "TenantDataOperationItem",
    "TenantSecurityPolicy",
    "User",
    "UserMFARecoveryCode",
    "UserMFASetting",
    "UserMFAStepUp",
]
