"""Communications, notices, notifications, mailbox/calendar/Drive connectors, and outbox models."""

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
    true,
    utcnow,
    uuid4,
)
from caseops_api.db.models._enums import (
    CalendarConnectionStatus,
    CalendarEventCandidateStatus,
    CalendarEventSyncStatus,
    CalendarProvider,
    CommunicationDirection,
    CommunicationStatus,
    ConnectorHealthStatus,
    DomainConsumerEffectState,
    DomainOutboxState,
    DriveConnectionStatus,
    DriveProvider,
    EmailCalendarCandidateStatus,
    InAppNotificationStatus,
    InboundEmailAliasStatus,
    InboundEmailEventStatus,
    MailboxAttachmentCandidateStatus,
    MailboxConnectionStatus,
    MailboxImportStatus,
    MailboxProvider,
    MailboxWebhookStatus,
    NotificationDeliveryStatus,
    NotificationDigestFrequency,
    ReviewCandidateStatus,
)


class EmailSuppression(Base):
    """Tenant-scoped suppression list, populated by SendGrid webhook
    events (bounce / dropped / spam_report / unsubscribe /
    group_unsubscribe) and consulted before every outbound matter email
    or hearing-reminder send. The auth-flow mailers (account setup,
    password reset, portal access) explicitly DO NOT consult this list:
    a user who unsubscribed from matter mail must still be able to
    reset their password.

    Tenant scoping rationale: a recipient who hard-bounced or
    unsubscribed inside one law firm's mail flow has not necessarily
    opted out of another firm's. Each ``company_id`` keeps its own
    list. SendGrid maintains a global suppression too, but trusting
    only the global list crosses tenant boundaries — the app-level
    list is what gates `services.communications.send_matter_email`
    and the hearing-reminder worker.

    Idempotency: ``(company_id, recipient_email)`` is unique, so
    re-applying a webhook event for the same address is a no-op (the
    handler upserts ``last_event_at`` + reason).
    """

    __tablename__ = "email_suppressions"
    __table_args__ = (
        UniqueConstraint(
            "company_id",
            "recipient_email",
            name="uq_email_suppressions_tenant_address",
        ),
        ForeignKeyConstraint(
            ["recovered_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_email_suppressions_recovered_by_membership_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        Index(
            "ix_fk_email_suppressions_recovered_by_me_8233f391",
            "recovered_by_membership_id",
            "company_id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=False,
    )
    # Stored lowercase to match SendGrid event payloads; the upsert
    # path normalises before insert/lookup.
    recipient_email: Mapped[str] = mapped_column(String(320), nullable=False, index=True)
    reason: Mapped[str] = mapped_column(String(24), nullable=False)
    # Free-text excerpt of the SendGrid `reason` / `response` fields
    # so an admin tool can show "why" without reaching into raw event
    # JSON. Capped at 500 chars to keep the table light.
    detail: Mapped[str | None] = mapped_column(String(500), nullable=True)
    # `sg_message_id` of the event that introduced the suppression.
    # Useful for audit + dedupe; nullable for `manual` insertions.
    source_message_id: Mapped[str | None] = mapped_column(String(120), nullable=True)
    provider: Mapped[str] = mapped_column(String(40), nullable=False, default="sendgrid")
    first_event_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )
    last_event_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )
    recovery_action: Mapped[str | None] = mapped_column(String(500), nullable=True)
    recovered_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    recovered_by_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
    )
    fallback_sent: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=false()
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )


class UserCalendarConnection(Base):
    __tablename__ = "user_calendar_connections"
    __table_args__ = (
        ForeignKeyConstraint(
            ["membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_user_calendar_connections_membership_company",
            ondelete="CASCADE",
        ),
        UniqueConstraint(
            "company_id",
            "membership_id",
            "provider",
            name="uq_calendar_connections_company_membership_provider",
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
    provider: Mapped[str] = mapped_column(
        String(24),
        nullable=False,
        default=CalendarProvider.OUTLOOK,
    )
    provider_account_id: Mapped[str | None] = mapped_column(String(255), nullable=True)
    display_email: Mapped[str | None] = mapped_column(String(320), nullable=True)
    status: Mapped[str] = mapped_column(
        String(24),
        nullable=False,
        default=CalendarConnectionStatus.CONNECTED,
        index=True,
    )
    encrypted_token_ref: Mapped[str | None] = mapped_column(Text, nullable=True)
    scopes_json: Mapped[list[str] | None] = mapped_column(JSON, nullable=True)
    connected_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    last_sync_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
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

    company: Mapped[Any] = relationship("Company", overlaps="membership")
    membership: Mapped[Any] = relationship("CompanyMembership", overlaps="company")
    event_syncs: Mapped[list[CalendarEventSync]] = relationship(
        back_populates="connection",
        cascade="all, delete-orphan",
    )


class TenantOutlookConfiguration(Base):
    __tablename__ = "tenant_outlook_configurations"
    __table_args__ = (
        UniqueConstraint(
            "company_id",
            "provider",
            name="uq_tenant_outlook_configurations_company_provider",
        ),
        ForeignKeyConstraint(
            ["created_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_tenant_outlook_configurations_created_by_membership_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        ForeignKeyConstraint(
            ["updated_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_tenant_outlook_configurations_updated_by_membership_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        Index(
            "ix_fk_tenant_outlook_configurations_created_by_memb_8b859fe4",
            "created_by_membership_id",
            "company_id",
        ),
        Index(
            "ix_fk_tenant_outlook_configurations_updated_by_memb_c3264b6b",
            "updated_by_membership_id",
            "company_id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=False,
    )
    provider: Mapped[str] = mapped_column(
        String(24),
        nullable=False,
        default=CalendarProvider.OUTLOOK,
    )
    client_id: Mapped[str | None] = mapped_column(String(255), nullable=True)
    encrypted_client_secret_ref: Mapped[str | None] = mapped_column(Text, nullable=True)
    tenant_id: Mapped[str] = mapped_column(
        String(255),
        nullable=False,
        default="organizations",
    )
    redirect_uri: Mapped[str | None] = mapped_column(String(500), nullable=True)
    scopes_json: Mapped[list[str] | None] = mapped_column(JSON, nullable=True)
    oauth_consent_model_approved: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=False,
        server_default=false(),
    )
    scopes_approved: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=False,
        server_default=false(),
    )
    # Legacy mixed-revision columns. They are intentionally retained so an
    # older binary can roll forward safely, but current readiness never reads
    # or writes these operator-entered internal acknowledgements. Retry,
    # disable and redaction controls are executable, versioned code policy.
    durable_runbook_approved: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=False,
        server_default=false(),
    )
    rollback_approved: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=False,
        server_default=false(),
    )
    redaction_rules_approved: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=False,
        server_default=false(),
    )
    enabled: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=True,
        server_default=true(),
    )
    last_test_status: Mapped[str] = mapped_column(
        String(24),
        nullable=False,
        default="not_run",
    )
    last_tested_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    last_error_redacted: Mapped[str | None] = mapped_column(Text, nullable=True)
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

    company: Mapped[Any] = relationship("Company")
    created_by_membership: Mapped[Any | None] = relationship(
        "CompanyMembership",
        foreign_keys=[created_by_membership_id],
    )
    updated_by_membership: Mapped[Any | None] = relationship(
        "CompanyMembership",
        foreign_keys=[updated_by_membership_id],
    )


class TenantGoogleWorkspaceConfiguration(Base):
    __tablename__ = "tenant_google_workspace_configurations"
    __table_args__ = (
        UniqueConstraint(
            "company_id",
            name="uq_tenant_google_workspace_configurations_company",
        ),
        ForeignKeyConstraint(
            ["created_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_tenant_google_workspace_configurations_created_by_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        ForeignKeyConstraint(
            ["updated_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_tenant_google_workspace_configurations_updated_by_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        Index(
            "ix_fk_tenant_google_workspace_configur_created_by_memb_5e98944d",
            "created_by_membership_id",
            "company_id",
        ),
        Index(
            "ix_fk_tenant_google_workspace_configur_updated_by_memb_a3e209eb",
            "updated_by_membership_id",
            "company_id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=False,
    )
    client_id: Mapped[str | None] = mapped_column(String(255), nullable=True)
    encrypted_client_secret_ref: Mapped[str | None] = mapped_column(Text, nullable=True)
    calendar_redirect_uri: Mapped[str | None] = mapped_column(String(500), nullable=True)
    gmail_redirect_uri: Mapped[str | None] = mapped_column(String(500), nullable=True)
    drive_redirect_uri: Mapped[str | None] = mapped_column(String(500), nullable=True)
    scopes_json: Mapped[list[str] | None] = mapped_column(JSON, nullable=True)
    oauth_consent_model_approved: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=False,
        server_default=false(),
    )
    scopes_approved: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=False,
        server_default=false(),
    )
    # Legacy mixed-revision columns; see TenantOutlookConfiguration. Current
    # readiness derives webhook/disable and redaction controls from versioned
    # configuration and executable checks instead of these stored booleans.
    webhook_runbook_approved: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=False,
        server_default=false(),
    )
    redaction_rules_approved: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=False,
        server_default=false(),
    )
    calendar_enabled: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=True,
        server_default=true(),
    )
    gmail_enabled: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=True,
        server_default=true(),
    )
    drive_enabled: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=True,
        server_default=true(),
    )
    enabled: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=True,
        server_default=true(),
    )
    last_test_status: Mapped[str] = mapped_column(
        String(24),
        nullable=False,
        default="not_run",
    )
    last_tested_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    last_error_redacted: Mapped[str | None] = mapped_column(Text, nullable=True)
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

    company: Mapped[Any] = relationship("Company")
    created_by_membership: Mapped[Any | None] = relationship(
        "CompanyMembership",
        foreign_keys=[created_by_membership_id],
    )
    updated_by_membership: Mapped[Any | None] = relationship(
        "CompanyMembership",
        foreign_keys=[updated_by_membership_id],
    )


class CalendarEventSync(Base):
    __tablename__ = "calendar_event_syncs"
    __table_args__ = (
        UniqueConstraint(
            "calendar_connection_id",
            "source_type",
            "source_id",
            name="uq_calendar_event_sync_connection_source",
        ),
        ForeignKeyConstraint(
            [
                "neutralized_by_ip_lifecycle_event_id",
                "company_id",
                "neutralized_ip_docket_id",
                "neutralized_by_ip_lifecycle_version",
            ],
            [
                "ip_docket_events.id",
                "ip_docket_events.company_id",
                "ip_docket_events.docket_id",
                "ip_docket_events.resulting_lifecycle_version",
            ],
            name="fk_calendar_event_sync_neutralized_event_company",
            ondelete="RESTRICT",
        ),
        CheckConstraint(
            "(neutralized_by_ip_lifecycle_event_id IS NULL AND "
            "neutralized_by_ip_lifecycle_version IS NULL AND neutralized_at IS NULL) OR "
            "(neutralized_by_ip_lifecycle_event_id IS NOT NULL AND "
            "neutralized_by_ip_lifecycle_version IS NOT NULL AND neutralized_at IS NOT NULL "
            "AND company_id IS NOT NULL)",
            name="ck_calendar_event_sync_ip_lifecycle_provenance_complete",
        ),
        CheckConstraint(
            "neutralized_by_ip_lifecycle_version IS NULL OR "
            "neutralized_by_ip_lifecycle_version > 0",
            name="ck_calendar_event_sync_ip_lifecycle_version_positive",
        ),
        CheckConstraint(
            "neutralized_by_ip_lifecycle_event_id IS NULL OR "
            "sync_status IN ('delete_pending', 'deleted')",
            name="ck_calendar_event_sync_ip_lifecycle_terminal_state",
        ),
        CheckConstraint(
            "drift_status IN ('unchecked', 'matches', 'moved', 'missing', 'unknown')",
            name="ck_calendar_event_sync_drift_status",
        ),
        CheckConstraint(
            "(reconciliation_candidate_id IS NULL AND "
            "reconciliation_snapshot_sha256 IS NULL AND "
            "reconciliation_provider_revision IS NULL) OR "
            "(reconciliation_candidate_id IS NOT NULL AND "
            "reconciliation_snapshot_sha256 IS NOT NULL AND "
            "reconciliation_provider_revision IS NOT NULL)",
            name="ck_calendar_event_sync_reconciliation_claim_complete",
        ),
        CheckConstraint(
            "(neutralized_by_ip_lifecycle_event_id IS NULL AND "
            "neutralized_ip_docket_id IS NULL) OR "
            "(neutralized_by_ip_lifecycle_event_id IS NOT NULL AND "
            "neutralized_ip_docket_id IS NOT NULL)",
            name="ck_calendar_event_sync_ip_lifecycle_provenance_target",
        ),
        Index(
            "ix_calendar_event_syncs_ip_lifecycle_event",
            "neutralized_by_ip_lifecycle_event_id",
            "company_id",
            "neutralized_ip_docket_id",
            "neutralized_by_ip_lifecycle_version",
        ),
        Index(
            "ix_calendar_event_syncs_reconciliation_candidate_id",
            "reconciliation_candidate_id",
        ),
        Index("ix_calendar_event_syncs_company_drift", "company_id", "drift_status"),
        Index(
            "ix_calendar_event_syncs_company_status_next_attempt",
            "company_id",
            "sync_status",
            "next_attempt_at",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=False,
    )
    calendar_connection_id: Mapped[str] = mapped_column(
        ForeignKey("user_calendar_connections.id", ondelete="CASCADE"),
        nullable=False,
    )
    source_type: Mapped[str] = mapped_column(String(40), nullable=False, index=True)
    source_id: Mapped[str] = mapped_column(String(36), nullable=False, index=True)
    provider_event_id: Mapped[str | None] = mapped_column(String(255), nullable=True)
    sync_status: Mapped[str] = mapped_column(
        String(24),
        nullable=False,
        default=CalendarEventSyncStatus.PENDING,
        index=True,
    )
    last_error: Mapped[str | None] = mapped_column(Text, nullable=True)
    last_synced_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    attempts: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    max_attempts: Mapped[int] = mapped_column(Integer, nullable=False, default=3)
    next_attempt_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    dead_letter_reason: Mapped[str | None] = mapped_column(String(120), nullable=True)
    # UJ-62-EXC-03: whether the projected copy still matches the CaseOps source.
    # `unknown` exists on purpose — when the provider cannot be read we must not
    # report `matches`, because unverified is not verified.
    drift_status: Mapped[str] = mapped_column(
        String(16), nullable=False, default="unchecked", server_default="unchecked"
    )
    drift_checked_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    # Content-free: a reason, never a title or a date from the record.
    drift_detail: Mapped[str | None] = mapped_column(String(200), nullable=True)
    reconciliation_candidate_id: Mapped[str | None] = mapped_column(
        ForeignKey(
            "calendar_projection_reconciliation_candidates.id",
            ondelete="RESTRICT",
            use_alter=True,
            name="fk_calendar_event_sync_reconciliation_candidate",
        ),
        nullable=True,
    )
    reconciliation_snapshot_sha256: Mapped[str | None] = mapped_column(String(64), nullable=True)
    reconciliation_provider_revision: Mapped[str | None] = mapped_column(String(500), nullable=True)
    durable_last_attempt_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    neutralized_by_ip_lifecycle_event_id: Mapped[str | None] = mapped_column(
        String(36), nullable=True
    )
    neutralized_ip_docket_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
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

    company: Mapped[Any] = relationship("Company")
    connection: Mapped[UserCalendarConnection] = relationship(back_populates="event_syncs")


class CalendarProjectionReconciliationCandidate(Base):
    """Immutable, content-minimised evidence for one external calendar drift.

    CaseOps remains authoritative for the underlying deadline/hearing/task.
    This row records only the projected event identity, its expected date and
    the provider's observable state; it never stores the provider event title,
    body, attendees or location.  A later human decision is therefore tied to
    exactly what the checker observed, rather than a mutable sync-row detail.
    """

    __tablename__ = "calendar_projection_reconciliation_candidates"
    __table_args__ = (
        ForeignKeyConstraint(
            ["detected_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_cal_proj_recon_cand_detected_by_company",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["decided_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_cal_proj_recon_cand_decided_by_company",
            ondelete="RESTRICT",
        ),
        UniqueConstraint(
            "calendar_event_sync_id",
            "snapshot_sha256",
            name="uq_calendar_projection_reconciliation_snapshot",
        ),
        CheckConstraint(
            "drift_status IN ('moved', 'missing', 'unknown')",
            name="ck_calendar_projection_reconciliation_drift_status",
        ),
        CheckConstraint(
            "status IN ('pending', 'accepted', 'rejected', 'superseded')",
            name="ck_calendar_projection_reconciliation_status",
        ),
        CheckConstraint(
            "snapshot_schema_version > 0 AND length(snapshot_sha256) = 64",
            name="ck_calendar_projection_reconciliation_snapshot_identity",
        ),
        CheckConstraint(
            "(status IN ('pending', 'superseded') AND decided_at IS NULL "
            "AND decided_by_membership_id IS NULL AND decision_evidence_reference IS NULL) OR "
            "(status IN ('accepted', 'rejected') AND decided_at IS NOT NULL "
            "AND decided_by_membership_id IS NOT NULL AND decision_evidence_reference IS NOT NULL)",
            name="ck_calendar_projection_reconciliation_decision_evidence",
        ),
        Index(
            "ix_calendar_projection_reconciliation_company_status",
            "company_id",
            "status",
        ),
        Index(
            "ix_calendar_projection_reconciliation_sync",
            "calendar_event_sync_id",
            "created_at",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"), nullable=False
    )
    calendar_event_sync_id: Mapped[str] = mapped_column(
        ForeignKey("calendar_event_syncs.id", ondelete="RESTRICT"),
        nullable=False,
    )
    calendar_connection_id: Mapped[str] = mapped_column(
        ForeignKey("user_calendar_connections.id", ondelete="RESTRICT"),
        nullable=False,
    )
    source_type: Mapped[str] = mapped_column(String(40), nullable=False)
    source_id: Mapped[str] = mapped_column(String(36), nullable=False)
    ip_docket_id: Mapped[str | None] = mapped_column(String(36), nullable=True, index=True)
    drift_status: Mapped[str] = mapped_column(String(16), nullable=False)
    snapshot_schema_version: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    expected_snapshot_json: Mapped[dict] = mapped_column(JSON, nullable=False)
    observed_snapshot_json: Mapped[dict] = mapped_column(JSON, nullable=False)
    snapshot_sha256: Mapped[str] = mapped_column(String(64), nullable=False)
    status: Mapped[str] = mapped_column(String(16), nullable=False, default="pending", index=True)
    detected_by_membership_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    decided_by_membership_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    decision_evidence_reference: Mapped[str | None] = mapped_column(String(500), nullable=True)
    decided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )

    company: Mapped[Any] = relationship("Company")
    calendar_event_sync: Mapped[CalendarEventSync] = relationship(
        foreign_keys=[calendar_event_sync_id]
    )


class UserMailboxConnection(Base):
    __tablename__ = "user_mailbox_connections"
    __table_args__ = (
        ForeignKeyConstraint(
            ["membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_user_mailbox_connections_membership_company",
            ondelete="CASCADE",
        ),
        UniqueConstraint(
            "company_id",
            "membership_id",
            "provider",
            name="uq_mailbox_connections_company_membership_provider",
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
    provider: Mapped[str] = mapped_column(
        String(24),
        nullable=False,
        default=MailboxProvider.GMAIL,
    )
    provider_account_id: Mapped[str | None] = mapped_column(String(255), nullable=True)
    display_email: Mapped[str | None] = mapped_column(String(320), nullable=True)
    status: Mapped[str] = mapped_column(
        String(24),
        nullable=False,
        default=MailboxConnectionStatus.CONNECTED,
        index=True,
    )
    encrypted_token_ref: Mapped[str | None] = mapped_column(Text, nullable=True)
    scopes_json: Mapped[list[str] | None] = mapped_column(JSON, nullable=True)
    last_history_id: Mapped[str | None] = mapped_column(String(120), nullable=True)
    watch_resource_id: Mapped[str | None] = mapped_column(String(255), nullable=True)
    watch_expires_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
    )
    last_import_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    connected_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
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

    company: Mapped[Any] = relationship("Company", overlaps="membership")
    membership: Mapped[Any] = relationship("CompanyMembership", overlaps="company")
    message_imports: Mapped[list[MailboxMessageImport]] = relationship(
        back_populates="connection",
        cascade="all, delete-orphan",
    )


class UserDriveConnection(Base):
    __tablename__ = "user_drive_connections"
    __table_args__ = (
        ForeignKeyConstraint(
            ["membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_user_drive_connections_membership_company",
            ondelete="CASCADE",
        ),
        UniqueConstraint(
            "company_id",
            "membership_id",
            "provider",
            name="uq_drive_connections_company_membership_provider",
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
    provider: Mapped[str] = mapped_column(
        String(24),
        nullable=False,
        default=DriveProvider.GOOGLE_DRIVE,
    )
    provider_account_id: Mapped[str | None] = mapped_column(String(255), nullable=True)
    display_email: Mapped[str | None] = mapped_column(String(320), nullable=True)
    status: Mapped[str] = mapped_column(
        String(24),
        nullable=False,
        default=DriveConnectionStatus.CONNECTED,
        index=True,
    )
    encrypted_token_ref: Mapped[str | None] = mapped_column(Text, nullable=True)
    scopes_json: Mapped[list[str] | None] = mapped_column(JSON, nullable=True)
    connected_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    last_list_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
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

    company: Mapped[Any] = relationship("Company", overlaps="membership")
    membership: Mapped[Any] = relationship("CompanyMembership", overlaps="company")


class MailboxMessageImport(Base):
    __tablename__ = "mailbox_message_imports"
    __table_args__ = (
        UniqueConstraint(
            "mailbox_connection_id",
            "provider_message_id",
            name="uq_mailbox_message_import_connection_message",
        ),
        ForeignKeyConstraint(
            ["matter_id", "company_id"],
            ["matters.id", "matters.company_id"],
            name="fk_mailbox_message_imports_matter_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        Index(
            "ix_fk_mailbox_message_imports_matter_id_compa_aad7dd97",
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
    mailbox_connection_id: Mapped[str] = mapped_column(
        ForeignKey("user_mailbox_connections.id", ondelete="CASCADE"),
        nullable=False,
    )
    matter_id: Mapped[str | None] = mapped_column(
        ForeignKey("matters.id", ondelete="SET NULL"),
        nullable=True,
    )
    communication_id: Mapped[str | None] = mapped_column(
        ForeignKey("communications.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    provider_message_id: Mapped[str] = mapped_column(String(255), nullable=False, index=True)
    provider_thread_id: Mapped[str | None] = mapped_column(String(255), nullable=True)
    history_id: Mapped[str | None] = mapped_column(String(120), nullable=True)
    subject: Mapped[str | None] = mapped_column(String(500), nullable=True)
    sender_email_hash: Mapped[str | None] = mapped_column(String(64), nullable=True)
    sender_name: Mapped[str | None] = mapped_column(String(255), nullable=True)
    occurred_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    snippet: Mapped[str | None] = mapped_column(String(1000), nullable=True)
    labels_json: Mapped[list[str] | None] = mapped_column(JSON, nullable=True)
    attachment_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    status: Mapped[str] = mapped_column(
        String(24),
        nullable=False,
        default=MailboxImportStatus.UNMATCHED,
        index=True,
    )
    last_error_redacted: Mapped[str | None] = mapped_column(Text, nullable=True)
    attempts: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    max_attempts: Mapped[int] = mapped_column(Integer, nullable=False, default=3)
    next_attempt_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    dead_letter_reason: Mapped[str | None] = mapped_column(String(120), nullable=True)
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
    connection: Mapped[UserMailboxConnection] = relationship(back_populates="message_imports")
    matter: Mapped[Any | None] = relationship("Matter", foreign_keys=[matter_id])
    communication: Mapped[Communication | None] = relationship()
    attachment_candidates: Mapped[list[MailboxAttachmentCandidate]] = relationship(
        back_populates="message_import",
        cascade="all, delete-orphan",
    )


class MailboxAttachmentCandidate(Base):
    __tablename__ = "mailbox_attachment_candidates"
    __table_args__ = (
        UniqueConstraint(
            "message_import_id",
            "provider_attachment_ref_hash",
            name="uq_mailbox_attachment_candidate_message_ref",
        ),
        ForeignKeyConstraint(
            ["matter_id", "company_id"],
            ["matters.id", "matters.company_id"],
            name="fk_mailbox_attachment_candidates_matter_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        Index(
            "ix_fk_mailbox_attachment_candidates_matter_id_compa_c8c04a82",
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
    message_import_id: Mapped[str] = mapped_column(
        ForeignKey("mailbox_message_imports.id", ondelete="CASCADE"),
        nullable=False,
    )
    matter_id: Mapped[str | None] = mapped_column(
        ForeignKey("matters.id", ondelete="SET NULL"),
        nullable=True,
    )
    provider_attachment_ref_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    encrypted_provider_attachment_ref: Mapped[str | None] = mapped_column(Text, nullable=True)
    filename: Mapped[str | None] = mapped_column(String(255), nullable=True)
    content_type: Mapped[str | None] = mapped_column(String(255), nullable=True)
    size_bytes: Mapped[int | None] = mapped_column(Integer, nullable=True)
    imported_attachment_id: Mapped[str | None] = mapped_column(
        ForeignKey("matter_attachments.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    last_error_redacted: Mapped[str | None] = mapped_column(Text, nullable=True)
    status: Mapped[str] = mapped_column(
        String(24),
        nullable=False,
        default=MailboxAttachmentCandidateStatus.NEEDS_REVIEW,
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

    message_import: Mapped[MailboxMessageImport] = relationship(
        back_populates="attachment_candidates"
    )
    matter: Mapped[Any | None] = relationship("Matter", foreign_keys=[matter_id])
    imported_attachment: Mapped[Any | None] = relationship("MatterAttachment")


class MailboxWebhookEvent(Base):
    __tablename__ = "mailbox_webhook_events"
    __table_args__ = (
        UniqueConstraint(
            "provider",
            "history_id",
            "email_address_hash",
            name="uq_mailbox_webhook_provider_history_address",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str | None] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=True,
        index=True,
    )
    mailbox_connection_id: Mapped[str | None] = mapped_column(
        ForeignKey("user_mailbox_connections.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    provider: Mapped[str] = mapped_column(
        String(24),
        nullable=False,
        default=MailboxProvider.GMAIL,
    )
    history_id: Mapped[str] = mapped_column(String(120), nullable=False, index=True)
    email_address_hash: Mapped[str | None] = mapped_column(String(64), nullable=True, index=True)
    raw_payload_hash: Mapped[str | None] = mapped_column(String(64), nullable=True)
    status: Mapped[str] = mapped_column(
        String(24),
        nullable=False,
        default=MailboxWebhookStatus.QUEUED,
        index=True,
    )
    last_error_redacted: Mapped[str | None] = mapped_column(Text, nullable=True)
    attempts: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    max_attempts: Mapped[int] = mapped_column(Integer, nullable=False, default=3)
    processed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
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

    company: Mapped[Any | None] = relationship("Company")
    connection: Mapped[UserMailboxConnection | None] = relationship()


class ConnectorHealthRecord(Base):
    __tablename__ = "connector_health_records"
    __table_args__ = (
        UniqueConstraint(
            "company_id",
            "provider",
            "account_ref_hash",
            name="uq_connector_health_tenant_provider_account",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=False,
    )
    provider: Mapped[str] = mapped_column(String(32), nullable=False, index=True)
    account_ref_hash: Mapped[str] = mapped_column(String(64), nullable=False, default="tenant")
    account_label: Mapped[str | None] = mapped_column(String(120), nullable=True)
    configured_state: Mapped[str] = mapped_column(
        String(32),
        nullable=False,
        default=ConnectorHealthStatus.MISSING_CONFIG,
        index=True,
    )
    connected_state: Mapped[str] = mapped_column(
        String(32),
        nullable=False,
        default=ConnectorHealthStatus.DISABLED,
        index=True,
    )
    last_success_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    last_failure_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    error_category: Mapped[str | None] = mapped_column(String(80), nullable=True)
    required_scopes_json: Mapped[list[str] | None] = mapped_column(JSON, nullable=True)
    granted_scopes_json: Mapped[list[str] | None] = mapped_column(JSON, nullable=True)
    token_expires_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    token_refresh_status: Mapped[str | None] = mapped_column(String(40), nullable=True)
    webhook_status: Mapped[str | None] = mapped_column(String(40), nullable=True)
    polling_status: Mapped[str | None] = mapped_column(String(40), nullable=True)
    rate_limit_status: Mapped[str | None] = mapped_column(String(40), nullable=True)
    next_retry_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    disabled_reason: Mapped[str | None] = mapped_column(String(160), nullable=True)
    last_checked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    operational_alerts_json: Mapped[list[str] | None] = mapped_column(JSON, nullable=True)
    setup_actions_json: Mapped[list[str] | None] = mapped_column(JSON, nullable=True)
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


class TenantMicrosoft365Configuration(Base):
    __tablename__ = "tenant_microsoft365_configurations"
    __table_args__ = (
        UniqueConstraint("company_id", name="uq_tenant_microsoft365_config_company"),
        ForeignKeyConstraint(
            ["created_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_tenant_microsoft365_configurations_created_by_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        Index(
            "ix_fk_tenant_microsoft365_configuratio_created_by_memb_3cce969c",
            "created_by_membership_id",
            "company_id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=False,
    )
    client_id: Mapped[str | None] = mapped_column(String(255), nullable=True)
    encrypted_client_secret_ref: Mapped[str | None] = mapped_column(Text, nullable=True)
    tenant_id: Mapped[str | None] = mapped_column(String(255), nullable=True)
    redirect_uri: Mapped[str | None] = mapped_column(String(500), nullable=True)
    scopes_json: Mapped[list[str] | None] = mapped_column(JSON, nullable=True)
    admin_consent_approved: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=False,
        server_default=false(),
    )
    scopes_approved: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=False,
        server_default=false(),
    )
    mail_enabled: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=True,
        server_default=true(),
    )
    calendar_enabled: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=True,
        server_default=true(),
    )
    drive_enabled: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=True,
        server_default=true(),
    )
    enabled: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=True,
        server_default=true(),
    )
    last_test_status: Mapped[str] = mapped_column(String(24), nullable=False, default="not_run")
    last_tested_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    last_error_redacted: Mapped[str | None] = mapped_column(Text, nullable=True)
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


class DriveSyncControl(Base):
    __tablename__ = "drive_sync_controls"
    __table_args__ = (
        UniqueConstraint("company_id", "provider", name="uq_drive_sync_controls_tenant_provider"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=False,
    )
    provider: Mapped[str] = mapped_column(
        String(32),
        nullable=False,
        default=DriveProvider.GOOGLE_DRIVE,
        index=True,
    )
    allowed_folders_json: Mapped[list[str] | None] = mapped_column(JSON, nullable=True)
    blocked_folders_json: Mapped[list[str] | None] = mapped_column(JSON, nullable=True)
    max_file_size_bytes: Mapped[int] = mapped_column(
        Integer, nullable=False, default=25 * 1024 * 1024
    )
    allowed_mime_types_json: Mapped[list[str] | None] = mapped_column(JSON, nullable=True)
    mode: Mapped[str] = mapped_column(String(32), nullable=False, default="review_import")
    auto_import_enabled: Mapped[bool] = mapped_column(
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

    company: Mapped[Any] = relationship("Company")


class DriveFileCandidate(Base):
    __tablename__ = "drive_file_candidates"
    __table_args__ = (
        UniqueConstraint(
            "company_id",
            "provider",
            "provider_file_id",
            "provider_version",
            name="uq_drive_file_candidates_provider_version",
        ),
        ForeignKeyConstraint(
            ["linked_matter_id", "company_id"],
            ["matters.id", "matters.company_id"],
            name="fk_drive_file_candidates_linked_matter_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        ForeignKeyConstraint(
            ["suggested_matter_id", "company_id"],
            ["matters.id", "matters.company_id"],
            name="fk_drive_file_candidates_suggested_matter_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        Index(
            "ix_fk_drive_file_candidates_linked_matter_i_09cca96d",
            "linked_matter_id",
            "company_id",
        ),
        Index(
            "ix_fk_drive_file_candidates_suggested_matte_6db8a751",
            "suggested_matter_id",
            "company_id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=False,
    )
    drive_connection_id: Mapped[str | None] = mapped_column(
        ForeignKey("user_drive_connections.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    provider: Mapped[str] = mapped_column(
        String(32),
        nullable=False,
        default=DriveProvider.GOOGLE_DRIVE,
        index=True,
    )
    provider_file_id: Mapped[str] = mapped_column(String(255), nullable=False, index=True)
    provider_version: Mapped[str] = mapped_column(String(120), nullable=False, default="metadata")
    name: Mapped[str] = mapped_column(String(500), nullable=False)
    mime_type: Mapped[str | None] = mapped_column(String(255), nullable=True)
    size_bytes: Mapped[int | None] = mapped_column(Integer, nullable=True)
    owner_display: Mapped[str | None] = mapped_column(String(255), nullable=True)
    modified_time: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    folder_path: Mapped[str | None] = mapped_column(String(1000), nullable=True)
    web_url: Mapped[str | None] = mapped_column(String(1000), nullable=True)
    suggested_matter_id: Mapped[str | None] = mapped_column(
        ForeignKey("matters.id", ondelete="SET NULL"),
        nullable=True,
    )
    confidence: Mapped[float | None] = mapped_column(Float, nullable=True)
    status: Mapped[str] = mapped_column(
        String(32),
        nullable=False,
        default=ReviewCandidateStatus.NEW,
        index=True,
    )
    imported_attachment_id: Mapped[str | None] = mapped_column(
        ForeignKey("matter_attachments.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    linked_matter_id: Mapped[str | None] = mapped_column(
        ForeignKey("matters.id", ondelete="SET NULL"),
        nullable=True,
    )
    provenance_json: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    last_error_redacted: Mapped[str | None] = mapped_column(Text, nullable=True)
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
    connection: Mapped[UserDriveConnection | None] = relationship()
    suggested_matter: Mapped[Any | None] = relationship(
        "Matter", foreign_keys=[suggested_matter_id]
    )
    linked_matter: Mapped[Any | None] = relationship("Matter", foreign_keys=[linked_matter_id])
    imported_attachment: Mapped[Any | None] = relationship("MatterAttachment")


class CalendarEventCandidate(Base):
    __tablename__ = "calendar_event_candidates"
    __table_args__ = (
        UniqueConstraint(
            "company_id",
            "provider",
            "provider_event_id",
            name="uq_calendar_event_candidates_provider_event",
        ),
        ForeignKeyConstraint(
            ["linked_hearing_id", "company_id"],
            ["matter_hearings.id", "matter_hearings.company_id"],
            name="fk_calendar_event_candidates_linked_hearing_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        ForeignKeyConstraint(
            ["linked_matter_id", "company_id"],
            ["matters.id", "matters.company_id"],
            name="fk_calendar_event_candidates_linked_matter_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        ForeignKeyConstraint(
            ["reviewed_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_calendar_event_candidates_reviewed_by_membership_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        ForeignKeyConstraint(
            ["suggested_matter_id", "company_id"],
            ["matters.id", "matters.company_id"],
            name="fk_calendar_event_candidates_suggested_matter_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        Index(
            "ix_fk_calendar_event_candidates_linked_hearing__9579612b",
            "linked_hearing_id",
            "company_id",
        ),
        Index(
            "ix_fk_calendar_event_candidates_linked_matter_i_37c6050c",
            "linked_matter_id",
            "company_id",
        ),
        Index(
            "ix_fk_calendar_event_candidates_reviewed_by_mem_3414c016",
            "reviewed_by_membership_id",
            "company_id",
        ),
        Index(
            "ix_fk_calendar_event_candidates_suggested_matte_89ed4f18",
            "suggested_matter_id",
            "company_id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=False,
    )
    calendar_connection_id: Mapped[str | None] = mapped_column(
        ForeignKey("user_calendar_connections.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    provider: Mapped[str] = mapped_column(String(32), nullable=False, index=True)
    provider_event_id: Mapped[str] = mapped_column(String(255), nullable=False, index=True)
    i_cal_uid: Mapped[str | None] = mapped_column(String(255), nullable=True)
    title: Mapped[str] = mapped_column(String(500), nullable=False)
    starts_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    ends_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    location: Mapped[str | None] = mapped_column(String(500), nullable=True)
    organizer_display: Mapped[str | None] = mapped_column(String(255), nullable=True)
    provider_status: Mapped[str | None] = mapped_column(String(40), nullable=True)
    suggested_matter_id: Mapped[str | None] = mapped_column(
        ForeignKey("matters.id", ondelete="SET NULL"),
        nullable=True,
    )
    linked_matter_id: Mapped[str | None] = mapped_column(
        ForeignKey("matters.id", ondelete="SET NULL"),
        nullable=True,
    )
    linked_hearing_id: Mapped[str | None] = mapped_column(
        ForeignKey("matter_hearings.id", ondelete="SET NULL"),
        nullable=True,
    )
    confidence: Mapped[float | None] = mapped_column(Float, nullable=True)
    status: Mapped[str] = mapped_column(
        String(32),
        nullable=False,
        default=CalendarEventCandidateStatus.NEW,
        index=True,
    )
    conflict_reason: Mapped[str | None] = mapped_column(String(160), nullable=True)
    provenance_json: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    sync_history_json: Mapped[list[dict] | None] = mapped_column(JSON, nullable=True)
    reviewed_by_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
    )
    reviewed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    last_error_redacted: Mapped[str | None] = mapped_column(Text, nullable=True)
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
    connection: Mapped[UserCalendarConnection | None] = relationship()
    suggested_matter: Mapped[Any | None] = relationship(
        "Matter", foreign_keys=[suggested_matter_id]
    )
    linked_matter: Mapped[Any | None] = relationship("Matter", foreign_keys=[linked_matter_id])
    linked_hearing: Mapped[Any | None] = relationship(
        "MatterHearing",
        foreign_keys=[linked_hearing_id],
    )
    reviewed_by_membership: Mapped[Any | None] = relationship(
        "CompanyMembership",
        foreign_keys=[reviewed_by_membership_id],
    )


class InboundEmailAlias(Base):
    __tablename__ = "inbound_email_aliases"
    __table_args__ = (
        ForeignKeyConstraint(
            ["matter_id", "company_id"],
            ["matters.id", "matters.company_id"],
            name="fk_inbound_email_aliases_matter_company",
            ondelete="CASCADE",
        ),
        UniqueConstraint("company_id", "alias_address", name="uq_inbound_alias_tenant_address"),
        ForeignKeyConstraint(
            ["created_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_inbound_email_aliases_created_by_membership_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        Index(
            "ix_fk_inbound_email_aliases_created_by_memb_ee0ff0a5",
            "created_by_membership_id",
            "company_id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=False,
    )
    matter_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    alias_type: Mapped[str] = mapped_column(String(24), nullable=False, default="tenant")
    alias_address: Mapped[str] = mapped_column(String(320), nullable=False, index=True)
    status: Mapped[str] = mapped_column(
        String(24),
        nullable=False,
        default=InboundEmailAliasStatus.DISABLED,
        index=True,
    )
    allowed_senders_json: Mapped[list[str] | None] = mapped_column(JSON, nullable=True)
    allowed_domains_json: Mapped[list[str] | None] = mapped_column(JSON, nullable=True)
    retention_days: Mapped[int] = mapped_column(Integer, nullable=False, default=30)
    spam_security_status: Mapped[str] = mapped_column(
        String(40), nullable=False, default="provider_unverified"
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

    company: Mapped[Any] = relationship("Company", overlaps="matter")
    matter: Mapped[Any | None] = relationship("Matter", overlaps="company")
    created_by_membership: Mapped[Any | None] = relationship(
        "CompanyMembership",
        foreign_keys=[created_by_membership_id],
    )


class InboundEmailEvent(Base):
    __tablename__ = "inbound_email_events"
    __table_args__ = (
        UniqueConstraint(
            "company_id",
            "provider_message_id",
            name="uq_inbound_email_event_tenant_provider_message",
        ),
        ForeignKeyConstraint(
            ["linked_matter_id", "company_id"],
            ["matters.id", "matters.company_id"],
            name="fk_inbound_email_events_linked_matter_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        ForeignKeyConstraint(
            ["matched_matter_id", "company_id"],
            ["matters.id", "matters.company_id"],
            name="fk_inbound_email_events_matched_matter_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        Index(
            "ix_fk_inbound_email_events_linked_matter_i_a352d04a",
            "linked_matter_id",
            "company_id",
        ),
        Index(
            "ix_fk_inbound_email_events_matched_matter__324eb21e",
            "matched_matter_id",
            "company_id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=False,
    )
    alias_id: Mapped[str | None] = mapped_column(
        ForeignKey("inbound_email_aliases.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    matched_matter_id: Mapped[str | None] = mapped_column(
        ForeignKey("matters.id", ondelete="SET NULL"),
        nullable=True,
    )
    provider: Mapped[str] = mapped_column(String(40), nullable=False, default="local_safe")
    provider_message_id: Mapped[str] = mapped_column(String(255), nullable=False, index=True)
    from_address_hash: Mapped[str | None] = mapped_column(String(64), nullable=True)
    from_display: Mapped[str | None] = mapped_column(String(255), nullable=True)
    to_addresses_json: Mapped[list[str] | None] = mapped_column(JSON, nullable=True)
    cc_addresses_json: Mapped[list[str] | None] = mapped_column(JSON, nullable=True)
    subject: Mapped[str | None] = mapped_column(String(500), nullable=True)
    received_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    snippet: Mapped[str | None] = mapped_column(String(1000), nullable=True)
    attachment_metadata_json: Mapped[list[dict] | None] = mapped_column(JSON, nullable=True)
    status: Mapped[str] = mapped_column(
        String(32),
        nullable=False,
        default=InboundEmailEventStatus.NEW,
        index=True,
    )
    redacted_failure_reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    linked_matter_id: Mapped[str | None] = mapped_column(
        ForeignKey("matters.id", ondelete="SET NULL"),
        nullable=True,
    )
    communication_id: Mapped[str | None] = mapped_column(
        ForeignKey("communications.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    provenance_json: Mapped[dict | None] = mapped_column(JSON, nullable=True)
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
    alias: Mapped[InboundEmailAlias | None] = relationship()
    matched_matter: Mapped[Any | None] = relationship("Matter", foreign_keys=[matched_matter_id])
    linked_matter: Mapped[Any | None] = relationship("Matter", foreign_keys=[linked_matter_id])
    communication: Mapped[Communication | None] = relationship()


class TenantNotificationPreference(Base):
    __tablename__ = "tenant_notification_preferences"
    __table_args__ = (
        UniqueConstraint("company_id", name="uq_tenant_notification_preferences_company"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=False,
    )
    channels_json: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    event_categories_json: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    digest_frequency: Mapped[str] = mapped_column(
        String(24),
        nullable=False,
        default=NotificationDigestFrequency.IMMEDIATE,
    )
    quiet_hours_json: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    escalation_rules_json: Mapped[list[dict] | None] = mapped_column(JSON, nullable=True)
    external_delivery_policy: Mapped[str] = mapped_column(
        String(32), nullable=False, default="disabled_until_configured"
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


class UserNotificationPreference(Base):
    __tablename__ = "user_notification_preferences"
    __table_args__ = (
        ForeignKeyConstraint(
            ["membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_user_notification_prefs_membership_company",
            ondelete="CASCADE",
        ),
        UniqueConstraint(
            "company_id",
            "membership_id",
            name="uq_user_notification_preferences_membership",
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
    channels_json: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    event_categories_json: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    digest_frequency: Mapped[str] = mapped_column(
        String(24),
        nullable=False,
        default=NotificationDigestFrequency.IMMEDIATE,
    )
    quiet_hours_json: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    escalation_rules_json: Mapped[list[dict] | None] = mapped_column(JSON, nullable=True)
    opt_out_categories_json: Mapped[list[str] | None] = mapped_column(JSON, nullable=True)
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

    company: Mapped[Any] = relationship("Company", overlaps="membership")
    membership: Mapped[Any] = relationship("CompanyMembership", overlaps="company")


class NotificationPhoneContact(Base):
    """Verified phone destinations per tenant membership (supports multiple numbers).

    SMS and WhatsApp delivery are strictly opt-in: a send needs a verified
    number plus an un-withdrawn, timestamped consent for that channel. Each
    number is personal data scoped to the membership, so consent given inside
    one workspace never authorizes delivery for another.
    """

    __tablename__ = "notification_phone_contacts"
    __table_args__ = (
        UniqueConstraint(
            "company_id",
            "membership_id",
            "phone_number",
            name="uq_notification_phone_contact_membership_phone",
        ),
        ForeignKeyConstraint(
            ["company_id", "membership_id"],
            ["company_memberships.company_id", "company_memberships.id"],
            name="fk_notification_phone_contact_membership",
            ondelete="CASCADE",
        ),
        CheckConstraint(
            "verification_attempts >= 0",
            name="ck_notification_phone_contact_attempts",
        ),
        Index("ix_notification_phone_contacts_phone", "phone_number"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=False,
    )
    membership_id: Mapped[str] = mapped_column(String(36), nullable=False, index=True)
    # E.164 with the leading plus, for example +919812345678.
    phone_number: Mapped[str] = mapped_column(String(20), nullable=False)
    label: Mapped[str | None] = mapped_column(String(80), nullable=True)
    is_primary: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=False,
        server_default=false(),
    )
    verified_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    verification_code_hash: Mapped[str | None] = mapped_column(String(64), nullable=True)
    verification_channel: Mapped[str | None] = mapped_column(String(16), nullable=True)
    verification_expires_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    verification_attempts: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    verification_sent_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    sms_consent_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    sms_opted_out_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    whatsapp_consent_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    whatsapp_opted_out_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    consent_text_version: Mapped[str | None] = mapped_column(String(16), nullable=True)
    opt_out_source: Mapped[str | None] = mapped_column(String(32), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )


class NotificationRule(Base):
    __tablename__ = "notification_rules"
    __table_args__ = (
        ForeignKeyConstraint(
            ["created_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_notification_rules_created_by_membership_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        Index(
            "ix_fk_notification_rules_created_by_memb_bd4126c3",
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
    scope_type: Mapped[str] = mapped_column(String(24), nullable=False, index=True)
    scope_id: Mapped[str | None] = mapped_column(String(36), nullable=True, index=True)
    event_type: Mapped[str] = mapped_column(String(80), nullable=False, index=True)
    channels_json: Mapped[list[str] | None] = mapped_column(JSON, nullable=True)
    offset_minutes: Mapped[int | None] = mapped_column(Integer, nullable=True)
    enabled: Mapped[bool] = mapped_column(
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

    company: Mapped[Any] = relationship("Company")
    created_by_membership: Mapped[Any | None] = relationship(
        "CompanyMembership",
        foreign_keys=[created_by_membership_id],
    )


class InAppNotification(Base):
    __tablename__ = "in_app_notifications"
    __table_args__ = (
        ForeignKeyConstraint(
            ["matter_id", "company_id"],
            ["matters.id", "matters.company_id"],
            name="fk_in_app_notifications_matter_company",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["recipient_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_in_app_notifications_recipient_company",
            ondelete="CASCADE",
        ),
        Index(
            "ix_inapp_company_recipient_created_id",
            "company_id",
            "recipient_membership_id",
            "created_at",
            "id",
        ),
        UniqueConstraint(
            "recipient_membership_id",
            "event_type",
            "source_type",
            "source_id",
            name="uq_in_app_notification_recipient_source",
        ),
        CheckConstraint(
            "status IN ('unread', 'read', 'dismissed')",
            name="ck_in_app_notifications_status",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=False,
    )
    recipient_membership_id: Mapped[str] = mapped_column(String(36), nullable=False)
    event_type: Mapped[str] = mapped_column(String(80), nullable=False, index=True)
    source_type: Mapped[str] = mapped_column(String(40), nullable=False)
    source_id: Mapped[str] = mapped_column(String(120), nullable=False)
    matter_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    body: Mapped[str | None] = mapped_column(Text, nullable=True)
    status: Mapped[str] = mapped_column(
        String(24),
        nullable=False,
        default=InAppNotificationStatus.UNREAD,
        index=True,
    )
    metadata_json: Mapped[dict | None] = mapped_column(jsonb_type(), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        nullable=False,
    )
    read_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    company: Mapped[Any] = relationship("Company", overlaps="matter,recipient_membership")
    recipient_membership: Mapped[Any] = relationship(
        "CompanyMembership",
        overlaps="company,matter",
    )
    matter: Mapped[Any | None] = relationship("Matter", overlaps="company,recipient_membership")


class NotificationDeliveryIntent(Base):
    __tablename__ = "notification_delivery_intents"
    __table_args__ = (
        Index("ix_notification_intent_inapp_id", "in_app_notification_id", "id"),
        UniqueConstraint(
            "company_id",
            "idempotency_key",
            name="uq_notification_delivery_intent_idempotency",
        ),
        CheckConstraint(
            "(CASE WHEN recipient_membership_id IS NOT NULL THEN 1 ELSE 0 END + "
            "CASE WHEN recipient_portal_user_id IS NOT NULL THEN 1 ELSE 0 END + "
            "CASE WHEN recipient_external_ref IS NOT NULL THEN 1 ELSE 0 END) = 1",
            name="ck_notification_delivery_exactly_one_recipient",
        ),
        ForeignKeyConstraint(
            ["matter_id", "company_id"],
            ["matters.id", "matters.company_id"],
            name="fk_notification_delivery_intents_matter_company",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["ip_docket_id", "company_id"],
            ["ip_docket_records.id", "ip_docket_records.company_id"],
            name="fk_notification_delivery_ip_docket_company",
            ondelete="RESTRICT",
        ),
        CheckConstraint(
            "matter_id IS NULL OR ip_docket_id IS NULL",
            name="ck_notification_delivery_at_most_one_work_target",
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
            name="fk_notification_delivery_neutralized_event_company",
            ondelete="RESTRICT",
        ),
        CheckConstraint(
            "(neutralized_by_ip_lifecycle_event_id IS NULL AND "
            "neutralized_by_ip_lifecycle_version IS NULL AND neutralized_at IS NULL) OR "
            "(neutralized_by_ip_lifecycle_event_id IS NOT NULL AND "
            "neutralized_by_ip_lifecycle_version IS NOT NULL AND neutralized_at IS NOT NULL "
            "AND company_id IS NOT NULL)",
            name="ck_notification_delivery_ip_lifecycle_provenance_complete",
        ),
        CheckConstraint(
            "neutralized_by_ip_lifecycle_version IS NULL OR "
            "neutralized_by_ip_lifecycle_version > 0",
            name="ck_notification_delivery_ip_lifecycle_version_positive",
        ),
        CheckConstraint(
            "neutralized_by_ip_lifecycle_event_id IS NULL OR status IN ('blocked', 'cancelled')",
            name="ck_notification_delivery_ip_lifecycle_terminal_state",
        ),
        CheckConstraint(
            "neutralized_by_ip_lifecycle_event_id IS NULL OR ip_docket_id IS NOT NULL",
            name="ck_notification_delivery_ip_lifecycle_provenance_target",
        ),
        Index(
            "ix_notification_intents_ip_lifecycle_event",
            "neutralized_by_ip_lifecycle_event_id",
            "company_id",
            "ip_docket_id",
            "neutralized_by_ip_lifecycle_version",
        ),
        ForeignKeyConstraint(
            ["escalation_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_notification_delivery_intents_escalation_membership_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        ForeignKeyConstraint(
            ["recipient_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_notification_delivery_intents_recipient_membership_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        ForeignKeyConstraint(
            ["recipient_portal_user_id", "company_id"],
            ["portal_users.id", "portal_users.company_id"],
            name="fk_notification_delivery_intents_recipient_portal_user_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        Index(
            "ix_fk_notification_delivery_intents_escalation_memb_880e2db8",
            "escalation_membership_id",
            "company_id",
        ),
        Index(
            "ix_fk_notification_delivery_intents_recipient_membe_c9c14d2b",
            "recipient_membership_id",
            "company_id",
        ),
        Index(
            "ix_fk_notification_delivery_intents_recipient_porta_aa1bc82c",
            "recipient_portal_user_id",
            "company_id",
        ),
        Index(
            "ix_notification_delivery_intents_status_attempt",
            "status",
            "next_attempt_at",
            "scheduled_for",
            "created_at",
            "id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=False,
    )
    recipient_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
    )
    recipient_portal_user_id: Mapped[str | None] = mapped_column(
        ForeignKey("portal_users.id", ondelete="SET NULL"), nullable=True
    )
    recipient_external_ref: Mapped[str | None] = mapped_column(String(120), nullable=True)
    destination_version: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    matter_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    ip_docket_id: Mapped[str | None] = mapped_column(
        String(36),
        nullable=True,
    )
    notification_rule_id: Mapped[str | None] = mapped_column(
        ForeignKey("notification_rules.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    in_app_notification_id: Mapped[str | None] = mapped_column(
        ForeignKey("in_app_notifications.id", ondelete="SET NULL"),
        nullable=True,
    )
    channel: Mapped[str] = mapped_column(String(24), nullable=False, index=True)
    event_type: Mapped[str] = mapped_column(String(80), nullable=False, index=True)
    source_type: Mapped[str] = mapped_column(String(40), nullable=False, index=True)
    source_id: Mapped[str] = mapped_column(String(120), nullable=False, index=True)
    idempotency_key: Mapped[str] = mapped_column(String(64), nullable=False)
    status: Mapped[str] = mapped_column(
        String(24),
        nullable=False,
        default=NotificationDeliveryStatus.QUEUED,
    )
    attempts: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    max_attempts: Mapped[int] = mapped_column(Integer, nullable=False, default=3)
    next_attempt_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
        index=True,
    )
    scheduled_for: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True, index=True
    )
    critical: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=false()
    )
    escalation_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
    )
    confidentiality_mode: Mapped[str] = mapped_column(String(24), nullable=False, default="minimal")
    last_error_redacted: Mapped[str | None] = mapped_column(Text, nullable=True)
    dead_letter_reason: Mapped[str | None] = mapped_column(String(160), nullable=True)
    delivered_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    failed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    title: Mapped[str | None] = mapped_column(String(255), nullable=True)
    body: Mapped[str | None] = mapped_column(String(500), nullable=True)
    metadata_json: Mapped[dict | None] = mapped_column(jsonb_type(), nullable=True)
    schedule_source_type: Mapped[str | None] = mapped_column(String(40), nullable=True)
    schedule_source_id: Mapped[str | None] = mapped_column(String(120), nullable=True)
    recipient_snapshot_json: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    provider_event_id: Mapped[str | None] = mapped_column(String(255), nullable=True)
    dispatch_owner: Mapped[str] = mapped_column(
        String(32), nullable=False, default="durable_intent"
    )
    comparison_status: Mapped[str] = mapped_column(String(32), nullable=False, default="not_run")
    suppression_reason: Mapped[str | None] = mapped_column(String(160), nullable=True)
    fallback_intent_id: Mapped[str | None] = mapped_column(
        ForeignKey("notification_delivery_intents.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    superseded_by_intent_id: Mapped[str | None] = mapped_column(
        ForeignKey("notification_delivery_intents.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    recovery_of_intent_id: Mapped[str | None] = mapped_column(
        ForeignKey("notification_delivery_intents.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    provider_state_occurred_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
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

    company: Mapped[Any] = relationship("Company", overlaps="matter")
    recipient_membership: Mapped[Any | None] = relationship(
        "CompanyMembership", foreign_keys=[recipient_membership_id]
    )
    matter: Mapped[Any | None] = relationship("Matter", overlaps="company")
    notification_rule: Mapped[NotificationRule | None] = relationship()
    in_app_notification: Mapped[InAppNotification | None] = relationship()


class NotificationDeliveryEvent(Base):
    __tablename__ = "notification_delivery_events"
    __table_args__ = (
        UniqueConstraint(
            "company_id",
            "provider",
            "provider_event_id",
            name="uq_notification_delivery_provider_event",
        ),
        Index("ix_notification_delivery_events_intent_time", "intent_id", "occurred_at"),
        UniqueConstraint(
            "company_id",
            "provider",
            "idempotency_key",
            name="uq_notification_delivery_event_idempotency",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"), nullable=False
    )
    intent_id: Mapped[str] = mapped_column(
        ForeignKey("notification_delivery_intents.id", ondelete="CASCADE"), nullable=False
    )
    event_type: Mapped[str] = mapped_column(String(80), nullable=False)
    provider: Mapped[str | None] = mapped_column(String(40), nullable=True)
    provider_event_id: Mapped[str | None] = mapped_column(String(255), nullable=True)
    idempotency_key: Mapped[str] = mapped_column(String(64), nullable=False)
    status: Mapped[str] = mapped_column(String(32), nullable=False)
    applied_to_state: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, server_default=true()
    )
    error_redacted: Mapped[str | None] = mapped_column(String(500), nullable=True)
    metadata_json: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    occurred_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )
    received_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )


class CompanyNotice(Base):
    """Tenant-owned notice metadata with an optional document.

    Notices used to exist only as ``MatterAttachment`` rows, which made both a
    matter and a file mandatory.  This model is the standalone source of truth
    for the company-wide notice register; legacy attachment notices remain
    readable through the notice service during the transition.
    """

    __tablename__ = "company_notices"
    __table_args__ = (
        CheckConstraint(
            "direction IN ('received', 'sent')",
            name="ck_company_notices_direction",
        ),
        CheckConstraint(
            "amount_minor IS NULL OR amount_minor >= 0",
            name="ck_company_notices_amount_nonnegative",
        ),
        CheckConstraint(
            "dispute_amount_minor IS NULL OR dispute_amount_minor >= 0",
            name="ck_company_notices_dispute_amount_nonnegative",
        ),
        CheckConstraint(
            "recovered_amount_minor IS NULL OR recovered_amount_minor >= 0",
            name="ck_company_notices_recovered_amount_nonnegative",
        ),
        CheckConstraint(
            "length(currency) = 3",
            name="ck_company_notices_currency_length",
        ),
        CheckConstraint(
            "reply_sent_on IS NULL OR (reply_sent = true AND reply_required = true)",
            name="ck_company_notices_reply_sent_date_state",
        ),
        CheckConstraint(
            "(direction = 'received' AND sent_on IS NULL) OR "
            "(direction = 'sent' AND received_on IS NULL "
            "AND received_from IS NULL AND reply_due_on IS NULL "
            "AND reply_required = false AND reply_sent = false "
            "AND reply_sent_on IS NULL)",
            name="ck_company_notices_direction_fields_consistent",
        ),
        CheckConstraint(
            "reply_sent = false OR reply_required = true",
            name="ck_company_notices_reply_sent_requires_required",
        ),
        CheckConstraint(
            "reply_due_on IS NULL OR reply_required = true",
            name="ck_company_notices_reply_due_requires_required",
        ),
        CheckConstraint(
            "(storage_key IS NULL AND original_filename IS NULL "
            "AND content_type IS NULL AND size_bytes IS NULL "
            "AND sha256_hex IS NULL) OR "
            "(storage_key IS NOT NULL AND original_filename IS NOT NULL "
            "AND size_bytes IS NOT NULL AND size_bytes >= 0 "
            "AND sha256_hex IS NOT NULL)",
            name="ck_company_notices_file_metadata_state",
        ),
        ForeignKeyConstraint(
            ["owner_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_company_notices_owner_membership_company",
        ),
        ForeignKeyConstraint(
            ["created_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_company_notices_creator_membership_company",
        ),
        UniqueConstraint(
            "id",
            "company_id",
            name="uq_company_notices_id_company_id",
        ),
        UniqueConstraint("storage_key", name="uq_company_notices_storage_key"),
        Index(
            "ix_company_notices_company_created",
            "company_id",
            "created_at",
            "id",
        ),
        Index(
            "ix_company_notices_company_status_reply_due",
            "company_id",
            "status",
            "reply_due_on",
            "id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=False,
    )
    owner_membership_id: Mapped[str | None] = mapped_column(
        String(36),
        nullable=True,
    )
    created_by_membership_id: Mapped[str] = mapped_column(
        String(36),
        nullable=False,
    )
    direction: Mapped[str] = mapped_column(
        String(16),
        nullable=False,
        default="received",
        index=True,
    )
    subject: Mapped[str] = mapped_column(String(500), nullable=False)
    notice_type: Mapped[str | None] = mapped_column(String(120), nullable=True)
    status: Mapped[str] = mapped_column(String(80), nullable=False, default="Open", index=True)
    authority: Mapped[str | None] = mapped_column(String(255), nullable=True)
    received_from: Mapped[str | None] = mapped_column(String(255), nullable=True)
    department: Mapped[str | None] = mapped_column(String(160), nullable=True)
    mode: Mapped[str | None] = mapped_column(String(80), nullable=True)
    internal_spoc: Mapped[str | None] = mapped_column(String(160), nullable=True)
    response: Mapped[str | None] = mapped_column(Text, nullable=True)
    internal_remarks: Mapped[str | None] = mapped_column(Text, nullable=True)
    counsel_engaged: Mapped[str | None] = mapped_column(String(255), nullable=True)
    received_on: Mapped[date | None] = mapped_column(Date, nullable=True, index=True)
    sent_on: Mapped[date | None] = mapped_column(Date, nullable=True, index=True)
    reply_due_on: Mapped[date | None] = mapped_column(Date, nullable=True, index=True)
    reply_required: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=False,
        server_default=false(),
    )
    reply_sent: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=False,
        server_default=false(),
    )
    reply_sent_on: Mapped[date | None] = mapped_column(Date, nullable=True)
    summary: Mapped[str | None] = mapped_column(Text, nullable=True)
    remarks: Mapped[str | None] = mapped_column(Text, nullable=True)
    currency: Mapped[str] = mapped_column(String(3), nullable=False, default="INR")
    amount_minor: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    dispute_amount_minor: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    recovered_amount_minor: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    original_filename: Mapped[str | None] = mapped_column(String(255), nullable=True)
    storage_key: Mapped[str | None] = mapped_column(String(500), nullable=True)
    content_type: Mapped[str | None] = mapped_column(String(255), nullable=True)
    size_bytes: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    sha256_hex: Mapped[str | None] = mapped_column(String(64), nullable=True)
    last_emailed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    last_emailed_to: Mapped[str | None] = mapped_column(String(320), nullable=True)
    last_email_status: Mapped[str | None] = mapped_column(String(32), nullable=True)
    last_email_error: Mapped[str | None] = mapped_column(Text, nullable=True)
    last_email_communication_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        nullable=False,
        index=True,
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        onupdate=utcnow,
        nullable=False,
    )

    company: Mapped[Any] = relationship("Company")
    owner_membership: Mapped[Any | None] = relationship(
        "CompanyMembership", foreign_keys=[owner_membership_id]
    )
    created_by_membership: Mapped[Any | None] = relationship(
        "CompanyMembership", foreign_keys=[created_by_membership_id]
    )
    matter_links: Mapped[list[CompanyNoticeMatterLink]] = relationship(
        back_populates="notice",
        cascade="all, delete-orphan",
        order_by="CompanyNoticeMatterLink.created_at.asc()",
        overlaps="company,matter",
    )


class CompanyNoticeMatterLink(Base):
    """Many-to-many link between a standalone notice and tenant matters."""

    __tablename__ = "company_notice_matter_links"
    __table_args__ = (
        ForeignKeyConstraint(
            ["notice_id", "company_id"],
            ["company_notices.id", "company_notices.company_id"],
            name="fk_company_notice_links_notice_company",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["matter_id", "company_id"],
            ["matters.id", "matters.company_id"],
            name="fk_company_notice_links_matter_company",
            ondelete="RESTRICT",
        ),
        UniqueConstraint(
            "notice_id",
            "matter_id",
            name="uq_company_notice_matter_link",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    notice_id: Mapped[str] = mapped_column(
        String(36),
        nullable=False,
    )
    matter_id: Mapped[str] = mapped_column(
        String(36),
        nullable=False,
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        nullable=False,
    )

    company: Mapped[Any] = relationship(
        "Company",
        overlaps="matter,matter_links,notice",
    )
    notice: Mapped[CompanyNotice] = relationship(
        back_populates="matter_links",
        overlaps="company,matter",
    )
    matter: Mapped[Any] = relationship(
        "Matter",
        overlaps="company,matter_links,notice",
    )


class TenantEnterpriseIdentityConfiguration(Base):
    __tablename__ = "tenant_enterprise_identity_configurations"
    __table_args__ = (
        UniqueConstraint("company_id", name="uq_tenant_enterprise_identity_company"),
        ForeignKeyConstraint(
            ["updated_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_tenant_enterprise_identity_configurations_updated_by_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        Index(
            "ix_fk_tenant_enterprise_identity_confi_updated_by_memb_194db02f",
            "updated_by_membership_id",
            "company_id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=False,
    )
    idp_label: Mapped[str | None] = mapped_column(String(160), nullable=True)
    oidc_status: Mapped[str] = mapped_column(String(32), nullable=False, default="disabled")
    saml_status: Mapped[str] = mapped_column(String(32), nullable=False, default="planned")
    scim_status: Mapped[str] = mapped_column(String(32), nullable=False, default="planned")
    sso_enforcement_status: Mapped[str] = mapped_column(
        String(32), nullable=False, default="disabled"
    )
    domains_json: Mapped[list | None] = mapped_column(JSON, nullable=True)
    required_evidence_json: Mapped[list | None] = mapped_column(JSON, nullable=True)
    last_test_status: Mapped[str] = mapped_column(String(32), nullable=False, default="not_run")
    last_tested_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    not_enabled_reason: Mapped[str] = mapped_column(
        Text,
        nullable=False,
        default="SSO, SAML, and SCIM are readiness-only until an IdP UAT pass is recorded.",
    )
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

    company: Mapped[Any] = relationship("Company")
    updated_by_membership: Mapped[Any | None] = relationship(
        "CompanyMembership",
        foreign_keys=[updated_by_membership_id],
    )


class Communication(Base):
    """One row per recorded communication event with a client or
    matter contact. Slice 1 supports manual logging via the
    matter cockpit's Communications tab; slice 2 will add the
    SendGrid send + template + delivery webhook on the same row."""

    __tablename__ = "communications"
    __table_args__ = (
        UniqueConstraint(
            "company_id",
            "matter_id",
            "external_message_id",
            name="uq_communications_message_scope",
        ),
        # The client must belong to the communication's own firm; the
        # database refuses another firm's client whoever writes the row.
        # Deleting a client a communication names is refused. Not SET NULL:
        # with this key a plain SET NULL would also clear company_id, and
        # SQLite has no column-list form. NO ACTION rather than RESTRICT:
        # both refuse that delete, but NO ACTION checks at the end of the
        # statement, so deleting a whole firm cascades on SQLite whatever
        # order its tables were created in.
        ForeignKeyConstraint(
            ["matter_id", "company_id"],
            ["matters.id", "matters.company_id"],
            name="fk_communications_matter_company",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["client_id", "company_id"],
            ["clients.id", "clients.company_id"],
            name="fk_communications_client_company",
            ondelete="NO ACTION",
        ),
        Index("ix_communications_company_client", "company_id", "client_id"),
        Index("ix_communications_matter_id_occurred_at", "matter_id", "occurred_at"),
        CheckConstraint(
            "direction IN ('outbound', 'inbound')",
            name="ck_communications_direction",
        ),
        CheckConstraint(
            "status IN ('logged', 'queued', 'sent', 'delivered', 'opened', 'bounced', 'failed')",
            name="ck_communications_status",
        ),
        ForeignKeyConstraint(
            ["created_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_communications_created_by_membership_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        Index(
            "ix_fk_communications_created_by_memb_410f3bec",
            "created_by_membership_id",
            "company_id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=False,
    )
    matter_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    client_id: Mapped[str | None] = mapped_column(String(36), nullable=True, index=True)
    direction: Mapped[str] = mapped_column(
        String(12),
        nullable=False,
        default=CommunicationDirection.OUTBOUND,
    )
    channel: Mapped[str] = mapped_column(String(20), nullable=False)
    subject: Mapped[str | None] = mapped_column(String(400), nullable=True)
    body: Mapped[str] = mapped_column(Text, nullable=False)
    recipient_name: Mapped[str | None] = mapped_column(String(255), nullable=True)
    recipient_email: Mapped[str | None] = mapped_column(String(320), nullable=True)
    recipient_phone: Mapped[str | None] = mapped_column(String(64), nullable=True)
    status: Mapped[str] = mapped_column(
        String(24),
        nullable=False,
        default=CommunicationStatus.LOGGED,
    )
    occurred_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=utcnow,
    )
    delivered_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
    )
    opened_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
    )
    external_message_id: Mapped[str | None] = mapped_column(
        String(120),
        nullable=True,
    )
    metadata_json: Mapped[dict | None] = mapped_column(JSON, nullable=True)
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


class EmailCalendarCandidate(Base):
    """Reviewable calendar-event candidate detected from imported email metadata.

    ADP-19 keeps this durable and matter-scoped so extraction remains
    idempotent and approval can create an internal CaseOps calendar item
    without touching any provider calendar.
    """

    __tablename__ = "email_calendar_candidates"
    __table_args__ = (
        ForeignKeyConstraint(
            ["matter_id", "company_id"],
            ["matters.id", "matters.company_id"],
            name="fk_email_calendar_candidates_matter_company",
            ondelete="CASCADE",
        ),
        UniqueConstraint(
            "company_id",
            "matter_id",
            "communication_id",
            "normalized_key",
            name="uq_email_calendar_candidate_source_key",
        ),
        ForeignKeyConstraint(
            ["created_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_email_calendar_candidates_created_by_membership_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        ForeignKeyConstraint(
            ["created_deadline_id", "company_id"],
            ["matter_deadlines.id", "matter_deadlines.company_id"],
            name="fk_email_calendar_candidates_created_deadline_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        ForeignKeyConstraint(
            ["reviewed_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_email_calendar_candidates_reviewed_by_membership_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        Index(
            "ix_fk_email_calendar_candidates_created_by_memb_adbbf4fe",
            "created_by_membership_id",
            "company_id",
        ),
        Index(
            "ix_fk_email_calendar_candidates_created_deadlin_ea63d385",
            "created_deadline_id",
            "company_id",
        ),
        Index(
            "ix_fk_email_calendar_candidates_reviewed_by_mem_dfcf563f",
            "reviewed_by_membership_id",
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
    communication_id: Mapped[str] = mapped_column(
        ForeignKey("communications.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    thread_key: Mapped[str | None] = mapped_column(String(180), nullable=True)
    normalized_key: Mapped[str] = mapped_column(String(96), nullable=False)
    detected_title: Mapped[str] = mapped_column(String(255), nullable=False)
    detected_start_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        index=True,
    )
    detected_end_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
    )
    detected_location: Mapped[str | None] = mapped_column(String(255), nullable=True)
    source_preview: Mapped[str | None] = mapped_column(String(280), nullable=True)
    confidence_band: Mapped[str] = mapped_column(String(24), nullable=False)
    status: Mapped[str] = mapped_column(
        String(32),
        nullable=False,
        default=EmailCalendarCandidateStatus.NEEDS_REVIEW,
        index=True,
    )
    duplicate_of_candidate_id: Mapped[str | None] = mapped_column(
        ForeignKey("email_calendar_candidates.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    created_deadline_id: Mapped[str | None] = mapped_column(
        ForeignKey("matter_deadlines.id", ondelete="SET NULL"),
        nullable=True,
    )
    created_by_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
    )
    reviewed_by_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
    )
    reviewed_at: Mapped[datetime | None] = mapped_column(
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


class EmailTemplate(Base):
    """Per-tenant email template catalogue.

    The Compose & send action on the matter Communications tab picks
    a template here, fills its declared variables, renders subject +
    body via simple ``{{var}}`` substitution, and dispatches via
    SendGrid. The resulting communications row carries
    ``external_message_id`` so the SendGrid event webhook can update
    its ``status`` from QUEUED → SENT → DELIVERED / OPENED / BOUNCED.
    """

    __tablename__ = "email_templates"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=False,
    )
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    kind: Mapped[str] = mapped_column(String(40), nullable=False)
    description: Mapped[str | None] = mapped_column(String(400), nullable=True)
    subject_template: Mapped[str] = mapped_column(String(400), nullable=False)
    body_template: Mapped[str] = mapped_column(Text, nullable=False)
    variables_json: Mapped[list | None] = mapped_column(JSON, nullable=True)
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

    __table_args__ = (
        UniqueConstraint(
            "company_id",
            "name",
            name="uq_email_templates_company_name",
        ),
        ForeignKeyConstraint(
            ["created_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_email_templates_created_by_membership_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        Index(
            "ix_fk_email_templates_created_by_memb_5531f31f",
            "created_by_membership_id",
            "company_id",
        ),
    )


class DomainOutboxEvent(Base):
    """Neutral transactional event plus bounded delivery-control state."""

    __tablename__ = "domain_outbox_events"
    __table_args__ = (
        UniqueConstraint("id", "company_id", name="uq_domain_outbox_id_company"),
        UniqueConstraint("company_id", "event_key", name="uq_domain_outbox_company_event_key"),
        Index(
            "ix_domain_outbox_claim",
            "state",
            "next_attempt_at",
            "lease_expires_at",
            "created_at",
        ),
        Index(
            "ix_domain_outbox_company_state",
            "company_id",
            "state",
            "created_at",
        ),
        Index(
            "ix_domain_outbox_dead_letter_resolution",
            "company_id",
            "state",
            "dead_letter_resolution",
            "dead_lettered_at",
        ),
        Index(
            "ix_domain_outbox_aggregate",
            "company_id",
            "aggregate_type",
            "aggregate_id",
            "aggregate_version",
        ),
        Index(
            "ix_domain_outbox_correlation",
            "company_id",
            "correlation_id",
        ),
        CheckConstraint(
            "state IN ('queued', 'processing', 'retry_scheduled', 'succeeded', 'dead_letter')",
            name="ck_domain_outbox_state",
        ),
        CheckConstraint(
            "confidentiality IN ('internal', 'confidential', 'privileged')",
            name="ck_domain_outbox_confidentiality",
        ),
        CheckConstraint(
            "schema_version > 0",
            name="ck_domain_outbox_schema_version_positive",
        ),
        CheckConstraint(
            "aggregate_version >= 0",
            name="ck_domain_outbox_aggregate_version_nonnegative",
        ),
        CheckConstraint(
            "length(payload_hash) = 64",
            name="ck_domain_outbox_payload_hash_length",
        ),
        CheckConstraint(
            "source_command_id IS NOT NULL OR source_event_id IS NOT NULL",
            name="ck_domain_outbox_source_reference",
        ),
        CheckConstraint(
            "attempts >= 0 AND max_attempts > 0 AND attempts <= max_attempts",
            name="ck_domain_outbox_attempts",
        ),
        CheckConstraint(
            "fence_version >= 0",
            name="ck_domain_outbox_fence_nonnegative",
        ),
        CheckConstraint(
            "(state = 'processing' AND lease_owner IS NOT NULL AND "
            "lease_token IS NOT NULL AND lease_expires_at IS NOT NULL) OR "
            "(state <> 'processing' AND lease_owner IS NULL AND "
            "lease_token IS NULL AND lease_expires_at IS NULL)",
            name="ck_domain_outbox_lease_state",
        ),
        CheckConstraint(
            "state <> 'retry_scheduled' OR next_attempt_at IS NOT NULL",
            name="ck_domain_outbox_retry_time",
        ),
        CheckConstraint(
            "(state = 'succeeded' AND completed_at IS NOT NULL) OR "
            "(state <> 'succeeded' AND completed_at IS NULL)",
            name="ck_domain_outbox_completed_state",
        ),
        CheckConstraint(
            "(state = 'dead_letter' AND dead_lettered_at IS NOT NULL AND "
            "dead_letter_reason IS NOT NULL) OR "
            "(state <> 'dead_letter' AND dead_lettered_at IS NULL)",
            name="ck_domain_outbox_dead_letter_state",
        ),
        CheckConstraint(
            "json_array_length(expected_consumers_json) > 0",
            name="ck_domain_outbox_expected_consumers_nonempty",
        ),
        CheckConstraint(
            "(state = 'dead_letter' AND dead_letter_resolution IN "
            "('pending', 'ignored', 'resolved')) OR "
            "(state <> 'dead_letter' AND dead_letter_resolution IS NULL)",
            name="ck_domain_outbox_dead_letter_resolution_state",
        ),
        CheckConstraint(
            "(dead_letter_resolution = 'pending' AND "
            "dead_letter_resolved_at IS NULL) OR "
            "(dead_letter_resolution IN ('ignored', 'resolved') AND "
            "dead_letter_resolved_at IS NOT NULL) OR "
            "dead_letter_resolution IS NULL",
            name="ck_domain_outbox_dead_letter_resolution_time",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="RESTRICT"), nullable=False
    )
    event_key: Mapped[str] = mapped_column(String(200), nullable=False)
    event_type: Mapped[str] = mapped_column(String(120), nullable=False)
    schema_version: Mapped[int] = mapped_column(Integer, nullable=False)
    aggregate_type: Mapped[str] = mapped_column(String(80), nullable=False)
    aggregate_id: Mapped[str] = mapped_column(String(160), nullable=False)
    aggregate_version: Mapped[int] = mapped_column(Integer, nullable=False)
    occurred_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    effective_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    source_command_id: Mapped[str | None] = mapped_column(String(160), nullable=True)
    source_event_id: Mapped[str | None] = mapped_column(String(160), nullable=True)
    producer: Mapped[str] = mapped_column(String(120), nullable=False)
    producer_revision: Mapped[str | None] = mapped_column(String(64), nullable=True)
    confidentiality: Mapped[str] = mapped_column(String(24), nullable=False)
    correlation_id: Mapped[str] = mapped_column(String(160), nullable=False)
    causation_id: Mapped[str | None] = mapped_column(String(160), nullable=True)
    payload_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    payload_json: Mapped[dict] = mapped_column(JSON, nullable=False)
    expected_consumers_json: Mapped[list[str]] = mapped_column(JSON, nullable=False)
    state: Mapped[str] = mapped_column(String(24), nullable=False, default=DomainOutboxState.QUEUED)
    attempts: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    max_attempts: Mapped[int] = mapped_column(Integer, nullable=False, default=5)
    next_attempt_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    lease_owner: Mapped[str | None] = mapped_column(String(120), nullable=True)
    lease_token: Mapped[str | None] = mapped_column(String(64), nullable=True)
    lease_expires_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    fence_version: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    last_error_redacted: Mapped[str | None] = mapped_column(String(500), nullable=True)
    dead_letter_reason: Mapped[str | None] = mapped_column(String(160), nullable=True)
    dead_letter_resolution: Mapped[str | None] = mapped_column(String(16), nullable=True)
    dead_letter_resolved_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    dead_lettered_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow, onupdate=utcnow
    )


class DomainConsumerEffect(Base):
    """Per-consumer idempotency/checkpoint state for one outbox event."""

    __tablename__ = "domain_consumer_effects"
    __table_args__ = (
        ForeignKeyConstraint(
            ["outbox_event_id", "company_id"],
            ["domain_outbox_events.id", "domain_outbox_events.company_id"],
            name="fk_domain_consumer_effect_outbox_company",
            ondelete="RESTRICT",
        ),
        UniqueConstraint("id", "company_id", name="uq_domain_consumer_effect_id_company"),
        UniqueConstraint(
            "company_id",
            "outbox_event_id",
            "consumer_name",
            name="uq_domain_consumer_effect_event_consumer",
        ),
        UniqueConstraint(
            "company_id",
            "consumer_name",
            "effect_key",
            name="uq_domain_consumer_effect_key",
        ),
        Index(
            "ix_domain_consumer_effect_claim",
            "state",
            "lease_expires_at",
            "updated_at",
        ),
        Index(
            "ix_domain_consumer_effect_company_consumer",
            "company_id",
            "consumer_name",
            "state",
        ),
        Index(
            "ix_domain_consumer_effect_event",
            "outbox_event_id",
            "company_id",
            "state",
        ),
        CheckConstraint(
            "state IN ('processing', 'completed', 'failed')",
            name="ck_domain_consumer_effect_state",
        ),
        CheckConstraint(
            "attempts > 0",
            name="ck_domain_consumer_effect_attempts_positive",
        ),
        CheckConstraint(
            "fence_version > 0 AND outbox_fence_version > 0",
            name="ck_domain_consumer_effect_fences_positive",
        ),
        CheckConstraint(
            "(state = 'processing' AND lease_owner IS NOT NULL AND "
            "lease_token IS NOT NULL AND lease_expires_at IS NOT NULL AND "
            "completed_at IS NULL AND failed_at IS NULL) OR "
            "(state = 'completed' AND lease_owner IS NULL AND lease_token IS NULL "
            "AND lease_expires_at IS NULL AND completed_at IS NOT NULL AND "
            "failed_at IS NULL) OR "
            "(state = 'failed' AND lease_owner IS NULL AND lease_token IS NULL "
            "AND lease_expires_at IS NULL AND completed_at IS NULL AND "
            "failed_at IS NOT NULL)",
            name="ck_domain_consumer_effect_lease_state",
        ),
        CheckConstraint(
            "(result_type IS NULL AND result_id IS NULL) OR "
            "(result_type IS NOT NULL AND result_id IS NOT NULL)",
            name="ck_domain_consumer_effect_result_reference",
        ),
        CheckConstraint(
            "result_hash IS NULL OR length(result_hash) = 64",
            name="ck_domain_consumer_effect_result_hash_length",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="RESTRICT"), nullable=False
    )
    outbox_event_id: Mapped[str] = mapped_column(String(36), nullable=False)
    consumer_name: Mapped[str] = mapped_column(String(120), nullable=False)
    consumer_version: Mapped[str] = mapped_column(String(64), nullable=False)
    effect_key: Mapped[str] = mapped_column(String(200), nullable=False)
    state: Mapped[str] = mapped_column(
        String(16), nullable=False, default=DomainConsumerEffectState.PROCESSING
    )
    attempts: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    outbox_fence_version: Mapped[int] = mapped_column(Integer, nullable=False)
    lease_owner: Mapped[str | None] = mapped_column(String(120), nullable=True)
    lease_token: Mapped[str | None] = mapped_column(String(64), nullable=True)
    lease_expires_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    fence_version: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    result_type: Mapped[str | None] = mapped_column(String(80), nullable=True)
    result_id: Mapped[str | None] = mapped_column(String(160), nullable=True)
    result_hash: Mapped[str | None] = mapped_column(String(64), nullable=True)
    last_error_redacted: Mapped[str | None] = mapped_column(String(500), nullable=True)
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    failed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow, onupdate=utcnow
    )


class EnterpriseConnectorConfig(Base):
    __tablename__ = "enterprise_connector_configs"
    __table_args__ = (
        UniqueConstraint(
            "id",
            "company_id",
            name="uq_enterprise_connector_configs_id_company",
        ),
        UniqueConstraint(
            "company_id",
            "provider_key",
            name="uq_enterprise_connector_company_provider",
        ),
        ForeignKeyConstraint(
            ["configured_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_ent_connector_configurer_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        Index(
            "ix_fk_ent_connector_configurer_company",
            "configured_by_membership_id",
            "company_id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=False,
    )
    configured_by_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
    )
    provider_key: Mapped[str] = mapped_column(String(48), nullable=False)
    display_name: Mapped[str] = mapped_column(String(160), nullable=False)
    status: Mapped[str] = mapped_column(String(32), nullable=False, default="configured")
    endpoint_url: Mapped[str | None] = mapped_column(String(512), nullable=True)
    tenant_external_id: Mapped[str | None] = mapped_column(String(160), nullable=True)
    mirror_ethical_walls: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=True,
        server_default=true(),
    )
    settings_json: Mapped[dict[str, Any]] = mapped_column(jsonb_type(), nullable=False)
    last_synced_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    last_error: Mapped[str | None] = mapped_column(String(500), nullable=True)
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
    "CalendarEventCandidate",
    "CalendarEventSync",
    "CalendarProjectionReconciliationCandidate",
    "Communication",
    "CompanyNotice",
    "CompanyNoticeMatterLink",
    "ConnectorHealthRecord",
    "DomainConsumerEffect",
    "DomainOutboxEvent",
    "DriveFileCandidate",
    "DriveSyncControl",
    "EmailCalendarCandidate",
    "EmailSuppression",
    "EmailTemplate",
    "EnterpriseConnectorConfig",
    "InAppNotification",
    "InboundEmailAlias",
    "InboundEmailEvent",
    "MailboxAttachmentCandidate",
    "MailboxMessageImport",
    "MailboxWebhookEvent",
    "NotificationDeliveryEvent",
    "NotificationDeliveryIntent",
    "NotificationPhoneContact",
    "NotificationRule",
    "TenantEnterpriseIdentityConfiguration",
    "TenantGoogleWorkspaceConfiguration",
    "TenantMicrosoft365Configuration",
    "TenantNotificationPreference",
    "TenantOutlookConfiguration",
    "UserCalendarConnection",
    "UserDriveConnection",
    "UserMailboxConnection",
    "UserNotificationPreference",
]
