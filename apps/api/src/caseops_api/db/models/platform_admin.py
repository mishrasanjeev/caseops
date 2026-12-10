"""Platform-admin, reporting console, audit log/export, and production-readiness models."""

from __future__ import annotations

from caseops_api.db.models._common import (
    JSON,
    Any,
    Base,
    BigInteger,
    Boolean,
    CheckConstraint,
    DateTime,
    ForeignKey,
    ForeignKeyConstraint,
    Index,
    Integer,
    Mapped,
    String,
    Text,
    UniqueConstraint,
    datetime,
    false,
    mapped_column,
    relationship,
    text,
    utcnow,
    uuid4,
)
from caseops_api.db.models._enums import AuditExportJobStatus, AuditResult


class PlatformAdminMembership(Base):
    __tablename__ = "platform_admin_memberships"
    __table_args__ = (
        UniqueConstraint("user_id", name="uq_platform_admin_memberships_user"),
        Index(
            "uq_platform_admin_memberships_one_active",
            "status",
            unique=True,
            sqlite_where=text("status = 'active'"),
            postgresql_where=text("status = 'active'"),
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    user_id: Mapped[str] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
    )
    role: Mapped[str] = mapped_column(String(40), nullable=False, default="super_admin")
    capabilities_json: Mapped[list] = mapped_column(JSON, nullable=False, default=list)
    status: Mapped[str] = mapped_column(String(24), nullable=False, default="active", index=True)
    mfa_required: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False,
        server_default=false(),
    )
    mfa_enforced_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_by_platform_admin_id: Mapped[str | None] = mapped_column(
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

    user: Mapped[Any] = relationship("User")


class PlatformReportAdmin(Base):
    __tablename__ = "platform_report_admins"
    __table_args__ = (
        Index(
            "uq_report_admin_one_manager_per_root",
            "root_platform_admin_id",
            unique=True,
            sqlite_where=text("role = 'manager' AND status IN ('pending', 'active')"),
            postgresql_where=text("role = 'manager' AND status IN ('pending', 'active')"),
        ),
        CheckConstraint("role IN ('manager', 'viewer')", name="ck_report_admin_role"),
        CheckConstraint(
            "status IN ('pending', 'active', 'revoked')", name="ck_report_admin_status"
        ),
        CheckConstraint(
            "(role = 'manager' AND created_by_report_admin_id IS NULL) OR "
            "(role = 'viewer' AND created_by_report_admin_id IS NOT NULL)",
            name="ck_report_admin_provenance",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id"), unique=True, nullable=False)
    root_platform_admin_id: Mapped[str] = mapped_column(
        ForeignKey("platform_admin_memberships.id"), nullable=False, index=True
    )
    created_by_report_admin_id: Mapped[str | None] = mapped_column(
        ForeignKey("platform_report_admins.id"), index=True
    )
    role: Mapped[str] = mapped_column(String(24), nullable=False)
    status: Mapped[str] = mapped_column(String(24), nullable=False, default="pending")
    auth_epoch: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    initializes_password: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False,
        server_default=false(),
    )
    removed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    encrypted_totp_secret: Mapped[str | None] = mapped_column(Text)
    mfa_status: Mapped[str] = mapped_column(String(24), nullable=False, default="not_enrolled")
    last_totp_counter: Mapped[int | None] = mapped_column(BigInteger)
    recovery_code_hashes: Mapped[list] = mapped_column(JSON, nullable=False, default=list)
    mfa_failures: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    mfa_locked_until: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    login_failures: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    login_locked_until: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )


class PlatformConsoleSession(Base):
    __tablename__ = "platform_console_sessions"
    __table_args__ = (
        CheckConstraint(
            "purpose IN ('mfa_enrollment_required', 'mfa_challenge_required', 'authenticated')",
            name="ck_console_session_purpose",
        ),
        Index("ix_console_sessions_admin_expiry", "report_admin_id", "expires_at"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    report_admin_id: Mapped[str] = mapped_column(
        ForeignKey("platform_report_admins.id"), nullable=False
    )
    secret_hash: Mapped[str] = mapped_column(String(64), unique=True, nullable=False)
    csrf_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    credential_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    factor_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    auth_epoch: Mapped[int] = mapped_column(Integer, nullable=False)
    purpose: Mapped[str] = mapped_column(String(32), nullable=False)
    issued_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class PlatformConsoleToken(Base):
    __tablename__ = "platform_console_tokens"
    __table_args__ = (
        CheckConstraint("purpose IN ('invite', 'password_reset')", name="ck_console_token_purpose"),
        Index("ix_console_tokens_admin_purpose", "report_admin_id", "purpose"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    report_admin_id: Mapped[str] = mapped_column(
        ForeignKey("platform_report_admins.id"), nullable=False
    )
    token_hash: Mapped[str] = mapped_column(String(64), nullable=False, unique=True)
    purpose: Mapped[str] = mapped_column(String(24), nullable=False)
    auth_epoch: Mapped[int] = mapped_column(Integer, nullable=False)
    credential_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    consumed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )


class PlatformConsoleDelivery(Base):
    __tablename__ = "platform_console_deliveries"
    __table_args__ = (
        CheckConstraint(
            "status IN ('pending', 'accepted', 'failed', 'outcome_unknown')",
            name="ck_console_delivery_status",
        ),
        Index("ix_console_deliveries_status_expiry", "status", "claim_expires_at"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    token_id: Mapped[str] = mapped_column(
        ForeignKey("platform_console_tokens.id"), nullable=False, unique=True
    )
    status: Mapped[str] = mapped_column(String(24), nullable=False, default="pending")
    claim_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    claim_expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    provider_message_id: Mapped[str | None] = mapped_column(String(255))
    error_code: Mapped[str | None] = mapped_column(String(64))
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class PlatformReportAuditEvent(Base):
    __tablename__ = "platform_report_audit_events"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    report_admin_id: Mapped[str | None] = mapped_column(
        ForeignKey("platform_report_admins.id"), index=True
    )
    actor_user_id: Mapped[str | None] = mapped_column(ForeignKey("users.id"), index=True)
    action: Mapped[str] = mapped_column(String(100), nullable=False, index=True)
    target_id: Mapped[str | None] = mapped_column(String(120))
    result: Mapped[str] = mapped_column(String(24), nullable=False, default="success")
    reason: Mapped[str | None] = mapped_column(String(500))
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )


class PlatformAdminAuditEvent(Base):
    __tablename__ = "platform_admin_audit_events"
    __table_args__ = (
        ForeignKeyConstraint(
            ["actor_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_platform_admin_audit_events_actor_membership_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        Index(
            "ix_fk_platform_admin_audit_events_actor_membershi_44a14e6d",
            "actor_membership_id",
            "company_id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    platform_admin_id: Mapped[str | None] = mapped_column(
        ForeignKey("platform_admin_memberships.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    actor_user_id: Mapped[str | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    actor_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
    )
    company_id: Mapped[str | None] = mapped_column(
        ForeignKey("companies.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    action: Mapped[str] = mapped_column(String(100), nullable=False, index=True)
    target_type: Mapped[str] = mapped_column(String(80), nullable=False)
    target_id: Mapped[str | None] = mapped_column(String(120), nullable=True)
    result: Mapped[str] = mapped_column(String(24), nullable=False, default="success")
    reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    metadata_json: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )


class ConnectorSecretRotationEvidence(Base):
    __tablename__ = "connector_secret_rotation_evidence"
    __table_args__ = (
        UniqueConstraint(
            "provider",
            "affected_app",
            "credential_label",
            name="uq_connector_secret_rotation_scope",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    provider: Mapped[str] = mapped_column(String(120), nullable=False)
    affected_app: Mapped[str] = mapped_column(String(160), nullable=False, index=True)
    credential_label: Mapped[str] = mapped_column(String(160), nullable=False)
    status: Mapped[str] = mapped_column(String(32), nullable=False, default="blocked", index=True)
    old_credential_revoked: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False,
        server_default=false(),
    )
    validation_performed: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False,
        server_default=false(),
    )
    rotation_completed_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    evidence_ref: Mapped[str | None] = mapped_column(String(500), nullable=True)
    residual_risk: Mapped[str | None] = mapped_column(Text, nullable=True)
    operator_notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    last_evidence_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False, index=True
    )
    recorded_by_platform_admin_id: Mapped[str | None] = mapped_column(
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

    recorded_by_platform_admin: Mapped[PlatformAdminMembership | None] = relationship()


class PlatformOperationalReadinessEvidence(Base):
    __tablename__ = "platform_operational_readiness_evidence"
    __table_args__ = (UniqueConstraint("category", "gate_code", name="uq_platform_readiness_gate"),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    category: Mapped[str] = mapped_column(String(80), nullable=False)
    gate_code: Mapped[str] = mapped_column(String(120), nullable=False, index=True)
    label: Mapped[str] = mapped_column(String(255), nullable=False)
    status: Mapped[str] = mapped_column(String(32), nullable=False, default="blocked", index=True)
    readiness_classification: Mapped[str] = mapped_column(
        String(40), nullable=False, default="founder-only"
    )
    blocker_reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    evidence_ref: Mapped[str | None] = mapped_column(String(500), nullable=True)
    evidence_json: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    last_evidence_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True, index=True
    )
    owner_label: Mapped[str | None] = mapped_column(String(160), nullable=True)
    recorded_by_platform_admin_id: Mapped[str | None] = mapped_column(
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

    recorded_by_platform_admin: Mapped[PlatformAdminMembership | None] = relationship()


class ProductionBillingSignoff(Base):
    __tablename__ = "production_billing_signoffs"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    status: Mapped[str] = mapped_column(String(24), nullable=False, default="in_progress")
    signed_off_by_platform_admin_id: Mapped[str | None] = mapped_column(
        ForeignKey("platform_admin_memberships.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    signed_off_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False, index=True
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )

    signed_off_by_platform_admin: Mapped[PlatformAdminMembership | None] = relationship()


class ProductionBillingSignoffEvidence(Base):
    __tablename__ = "production_billing_signoff_evidence"
    __table_args__ = (
        UniqueConstraint("signoff_id", "check_code", name="uq_prod_billing_signoff_check"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    signoff_id: Mapped[str] = mapped_column(
        ForeignKey("production_billing_signoffs.id", ondelete="CASCADE"),
        nullable=False,
    )
    check_code: Mapped[str] = mapped_column(String(120), nullable=False, index=True)
    result_status: Mapped[str] = mapped_column(String(24), nullable=False, default="pending")
    evidence_ref: Mapped[str | None] = mapped_column(String(500), nullable=True)
    evidence_json: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    operator_notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    recorded_by_platform_admin_id: Mapped[str | None] = mapped_column(
        ForeignKey("platform_admin_memberships.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    recorded_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False, index=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )

    signoff: Mapped[ProductionBillingSignoff] = relationship()
    recorded_by_platform_admin: Mapped[PlatformAdminMembership | None] = relationship()


class AuditEvent(Base):
    """Append-only tenant audit trail (PRD §15.4, §17.2).

    The application NEVER updates or deletes rows in this table. Cloud SQL
    / Postgres can add a role-level restriction on top, but at the code
    level the invariant holds via discipline: only `services/audit.py`
    writes here, and it only INSERTs.
    """

    __tablename__ = "audit_events"
    __table_args__ = (
        Index(
            "ix_audit_events_source_proof_seek",
            "company_id", "target_id", "ip_docket_id", "action", "target_type", "id",
        ),
        Index(
            "ix_audit_events_typed_source_proof_seek",
            "target_type", "target_id", "company_id", "ip_docket_id", "action", "id",
        ),
        Index(
            "ix_audit_events_source_provenance",
            "company_id",
            "action",
            "target_type",
            "target_id",
            "ip_docket_id",
        ),
        Index("ix_audit_events_company_created", "company_id", "created_at"),
        ForeignKeyConstraint(
            ["actor_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_audit_events_actor_membership_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        ForeignKeyConstraint(
            ["ip_docket_id", "company_id"],
            ["ip_docket_records.id", "ip_docket_records.company_id"],
            name="fk_audit_events_ip_docket_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        ForeignKeyConstraint(
            ["matter_id", "company_id"],
            ["matters.id", "matters.company_id"],
            name="fk_audit_events_matter_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        Index(
            "ix_fk_audit_events_actor_membershi_69310c25",
            "actor_membership_id",
            "company_id",
        ),
        Index(
            "ix_fk_audit_events_ip_docket_id_co_367202e4",
            "ip_docket_id",
            "company_id",
        ),
        Index(
            "ix_fk_audit_events_matter_id_compa_68a4e828",
            "matter_id",
            "company_id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    actor_type: Mapped[str] = mapped_column(String(24), nullable=False)
    actor_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
)
    actor_label: Mapped[str | None] = mapped_column(String(255), nullable=True)
    matter_id: Mapped[str | None] = mapped_column(
        ForeignKey("matters.id", ondelete="SET NULL"),
        nullable=True,
)
    ip_docket_id: Mapped[str | None] = mapped_column(
        ForeignKey("ip_docket_records.id", ondelete="SET NULL"),
        nullable=True,
    )
    action: Mapped[str] = mapped_column(String(80), nullable=False, index=True)
    target_type: Mapped[str] = mapped_column(String(80), nullable=False)
    target_id: Mapped[str | None] = mapped_column(String(120), nullable=True, index=True)
    result: Mapped[str] = mapped_column(String(24), nullable=False, default=AuditResult.SUCCESS)
    metadata_json: Mapped[str | None] = mapped_column(Text, nullable=True)
    request_id: Mapped[str | None] = mapped_column(String(120), nullable=True)
    ip: Mapped[str | None] = mapped_column(String(64), nullable=True)
    user_agent: Mapped[str | None] = mapped_column(String(500), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        nullable=False,
    )


class AuditExportJob(Base):
    """Background job row for async audit exports (§10.4).

    The sync streaming endpoint still ships small exports inline. For
    large tenants — millions of rows — the client POSTs to
    ``/api/admin/audit/export/async`` which enqueues a job; a worker
    writes the artifact to storage; the client polls ``jobs/{id}``
    and downloads once ``status == completed``.
    """

    __tablename__ = "audit_export_jobs"
    __table_args__ = (
        Index("ix_audit_export_jobs_company_status", "company_id", "status"),
        CheckConstraint(
            "status IN ('pending', 'running', 'completed', 'failed')",
            name="ck_audit_export_jobs_status",
        ),
        ForeignKeyConstraint(
            ["requested_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_audit_export_jobs_requested_by_membership_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        Index(
            "ix_fk_audit_export_jobs_requested_by_me_e514b769",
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
    status: Mapped[str] = mapped_column(
        String(24), nullable=False, default=AuditExportJobStatus.PENDING
    )
    format: Mapped[str] = mapped_column(String(16), nullable=False, default="jsonl")
    since: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    until: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    action_filter: Mapped[str | None] = mapped_column(String(120), nullable=True)
    row_limit: Mapped[int | None] = mapped_column(Integer, nullable=True)
    storage_key: Mapped[str | None] = mapped_column(String(500), nullable=True)
    row_count: Mapped[int | None] = mapped_column(Integer, nullable=True)
    size_bytes: Mapped[int | None] = mapped_column(Integer, nullable=True)
    error: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow
    )
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


__all__ = [
    "AuditEvent",
    "AuditExportJob",
    "ConnectorSecretRotationEvidence",
    "PlatformAdminAuditEvent",
    "PlatformAdminMembership",
    "PlatformConsoleDelivery",
    "PlatformConsoleSession",
    "PlatformConsoleToken",
    "PlatformOperationalReadinessEvidence",
    "PlatformReportAdmin",
    "PlatformReportAuditEvent",
    "ProductionBillingSignoff",
    "ProductionBillingSignoffEvidence",
]
