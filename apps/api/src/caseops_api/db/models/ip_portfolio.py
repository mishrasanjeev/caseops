"""IP portfolio, trademarks, patents, rules/calendars, deadlines, and bulk-import models."""

from __future__ import annotations

from caseops_api.db.models._common import (
    JSON,
    Base,
    BigInteger,
    Boolean,
    CheckConstraint,
    Date,
    DateTime,
    Decimal,
    Float,
    ForeignKey,
    ForeignKeyConstraint,
    Index,
    Integer,
    Mapped,
    Numeric,
    String,
    Text,
    UniqueConstraint,
    date,
    datetime,
    false,
    jsonb_type,
    mapped_column,
    text,
    true,
    utcnow,
    uuid4,
    version_identity_key,
)
from caseops_api.db.models._enums import DocumentProcessingStatus


class IpWorkflowDefinition(Base):
    """Company-owned identity for an inert, versioned IP lifecycle workflow."""

    __tablename__ = "ip_workflow_definitions"
    __table_args__ = (
        UniqueConstraint("id", "company_id", name="uq_ip_workflow_definition_id_company"),
        UniqueConstraint("company_id", "key", name="uq_ip_workflow_definition_company_key"),
        CheckConstraint(
            "aggregate_type = 'ip_docket_record'",
            name="ck_ip_workflow_definition_aggregate_type",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="RESTRICT"), nullable=False
    )
    key: Mapped[str] = mapped_column(String(160), nullable=False)
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    aggregate_type: Mapped[str] = mapped_column(
        String(64), nullable=False, default="ip_docket_record"
    )
    initial_state: Mapped[str] = mapped_column(String(64), nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )
    retired_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class IpWorkflowVersion(Base):
    """Immutable workflow contract shape; IPLF-027B owns activation and UX."""

    __tablename__ = "ip_workflow_versions"
    __table_args__ = (
        ForeignKeyConstraint(
            ["definition_id", "company_id"],
            ["ip_workflow_definitions.id", "ip_workflow_definitions.company_id"],
            name="fk_ip_workflow_version_definition_company",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["proposed_by_membership_id", "proposed_by_membership_company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_ip_workflow_version_proposer_company",
            ondelete="SET NULL",
        ),
        ForeignKeyConstraint(
            ["reviewed_by_membership_id", "reviewed_by_membership_company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_ip_workflow_version_reviewer_company",
            ondelete="SET NULL",
        ),
        ForeignKeyConstraint(
            [
                "legal_approved_by_membership_id",
                "legal_approved_by_membership_company_id",
            ],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_ip_workflow_version_legal_approver_company",
            ondelete="SET NULL",
        ),
        UniqueConstraint("id", "company_id", name="uq_ip_workflow_version_id_company"),
        UniqueConstraint(
            "definition_id",
            "company_id",
            "version",
            name="uq_ip_workflow_version_definition_company_number",
        ),
        UniqueConstraint(
            "id",
            "company_id",
            "definition_id",
            "version",
            name="uq_ip_workflow_version_pin",
        ),
        CheckConstraint("version > 0", name="ck_ip_workflow_version_positive"),
        CheckConstraint("schema_version > 0", name="ck_ip_workflow_schema_version_positive"),
        CheckConstraint(
            "status IN ('candidate', 'approved', 'active', 'retired', 'disabled')",
            name="ck_ip_workflow_version_status",
        ),
        CheckConstraint(
            "effective_until IS NULL OR effective_from IS NULL OR "
            "effective_until >= effective_from",
            name="ck_ip_workflow_version_effective_range",
        ),
        CheckConstraint(
            "proposed_by_membership_id IS NULL OR reviewed_by_membership_id IS NULL "
            "OR proposed_by_membership_id <> reviewed_by_membership_id",
            name="ck_ip_workflow_version_reviewer_distinct",
        ),
        CheckConstraint(
            "proposed_by_membership_id IS NULL OR legal_approved_by_membership_id IS NULL "
            "OR proposed_by_membership_id <> legal_approved_by_membership_id",
            name="ck_ip_workflow_version_legal_approver_distinct",
        ),
        CheckConstraint(
            "(proposed_by_membership_id IS NULL AND "
            "proposed_by_membership_company_id IS NULL) OR "
            "(proposed_by_membership_id IS NOT NULL AND "
            "proposed_by_membership_company_id = company_id)",
            name="ck_ip_workflow_version_proposer_company_complete",
        ),
        CheckConstraint(
            "(reviewed_by_membership_id IS NULL AND "
            "reviewed_by_membership_company_id IS NULL) OR "
            "(reviewed_by_membership_id IS NOT NULL AND "
            "reviewed_by_membership_company_id = company_id)",
            name="ck_ip_workflow_version_reviewer_company_complete",
        ),
        CheckConstraint(
            "(legal_approved_by_membership_id IS NULL AND "
            "legal_approved_by_membership_company_id IS NULL) OR "
            "(legal_approved_by_membership_id IS NOT NULL AND "
            "legal_approved_by_membership_company_id = company_id)",
            name="ck_ip_workflow_version_legal_approver_company_complete",
        ),
        CheckConstraint(
            "length(content_hash) = 64 AND length(source_hash) = 64",
            name="ck_ip_workflow_version_hash_lengths",
        ),
        CheckConstraint(
            "(status = 'candidate' AND approved_at IS NULL AND activated_at IS NULL "
            "AND retired_at IS NULL) OR "
            "(status = 'approved' AND approved_at IS NOT NULL AND activated_at IS NULL "
            "AND retired_at IS NULL) OR "
            "(status = 'active' AND approved_at IS NOT NULL AND activated_at IS NOT NULL "
            "AND retired_at IS NULL) OR "
            "(status = 'retired' AND approved_at IS NOT NULL AND retired_at IS NOT NULL) OR "
            "(status = 'disabled' AND retired_at IS NOT NULL)",
            name="ck_ip_workflow_version_status_timestamps",
        ),
        CheckConstraint(
            "status NOT IN ('approved', 'active', 'retired') OR "
            "(proposer_membership_id_snapshot IS NOT NULL AND "
            "proposer_user_id_snapshot IS NOT NULL AND proposer_label_snapshot IS NOT NULL "
            "AND proposer_authority_snapshot_json IS NOT NULL AND "
            "reviewer_membership_id_snapshot IS NOT NULL AND "
            "reviewer_user_id_snapshot IS NOT NULL AND reviewer_label_snapshot IS NOT NULL "
            "AND reviewer_authority_snapshot_json IS NOT NULL AND "
            "legal_approver_membership_id_snapshot IS NOT NULL AND "
            "legal_approver_user_id_snapshot IS NOT NULL "
            "AND legal_approver_label_snapshot IS NOT NULL "
            "AND legal_approver_authority_snapshot_json IS NOT NULL "
            "AND fixtures_passed_at IS NOT NULL)",
            name="ck_ip_workflow_version_approved_evidence",
        ),
        Index("ix_ip_workflow_versions_company_status", "company_id", "status"),
        Index(
            "ix_ip_workflow_versions_proposed_by_membership_id",
            "proposed_by_membership_id",
            "proposed_by_membership_company_id",
        ),
        Index(
            "ix_ip_workflow_versions_reviewed_by_membership_id",
            "reviewed_by_membership_id",
            "reviewed_by_membership_company_id",
        ),
        Index(
            "ix_ip_workflow_versions_legal_approved_by_membership_id",
            "legal_approved_by_membership_id",
            "legal_approved_by_membership_company_id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(String(36), nullable=False)
    definition_id: Mapped[str] = mapped_column(String(36), nullable=False)
    version: Mapped[int] = mapped_column(Integer, nullable=False)
    status: Mapped[str] = mapped_column(String(24), nullable=False, default="candidate")
    schema_version: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    transition_table_json: Mapped[list | dict] = mapped_column(JSON, nullable=False)
    fixture_set_json: Mapped[list | dict] = mapped_column(JSON, nullable=False)
    source_reference: Mapped[str | None] = mapped_column(String(512), nullable=True)
    source_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    content_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    engine_compatibility: Mapped[str] = mapped_column(String(80), nullable=False)
    effective_from: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    effective_until: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    proposed_by_membership_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    proposed_by_membership_company_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    proposer_membership_id_snapshot: Mapped[str | None] = mapped_column(String(36), nullable=True)
    proposer_user_id_snapshot: Mapped[str | None] = mapped_column(String(36), nullable=True)
    proposer_label_snapshot: Mapped[str | None] = mapped_column(String(255), nullable=True)
    proposer_authority_snapshot_json: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    reviewed_by_membership_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    reviewed_by_membership_company_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    reviewer_membership_id_snapshot: Mapped[str | None] = mapped_column(String(36), nullable=True)
    reviewer_user_id_snapshot: Mapped[str | None] = mapped_column(String(36), nullable=True)
    reviewer_label_snapshot: Mapped[str | None] = mapped_column(String(255), nullable=True)
    reviewer_authority_snapshot_json: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    legal_approved_by_membership_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    legal_approved_by_membership_company_id: Mapped[str | None] = mapped_column(
        String(36), nullable=True
    )
    legal_approver_membership_id_snapshot: Mapped[str | None] = mapped_column(
        String(36), nullable=True
    )
    legal_approver_user_id_snapshot: Mapped[str | None] = mapped_column(String(36), nullable=True)
    legal_approver_label_snapshot: Mapped[str | None] = mapped_column(String(255), nullable=True)
    legal_approver_authority_snapshot_json: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    fixtures_passed_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    approved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    activated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    retired_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )


class IpPortfolioSavedView(Base):
    __tablename__ = "ip_portfolio_saved_views"
    __table_args__ = (
        ForeignKeyConstraint(
            ["membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_ip_portfolio_view_membership_company",
            ondelete="CASCADE",
        ),
        UniqueConstraint("id", "company_id", name="uq_ip_portfolio_view_id_company"),
        ForeignKeyConstraint(
            ["team_id", "company_id"],
            ["teams.id", "teams.company_id"],
            name="fk_ip_portfolio_view_team_company",
            ondelete="CASCADE",
        ),
        UniqueConstraint(
            "company_id",
            "membership_id",
            "name",
            name="uq_ip_portfolio_view_member_name",
        ),
        Index("ix_ip_portfolio_views_membership", "membership_id"),
        CheckConstraint(
            "(scope = 'personal' AND team_id IS NULL) OR (scope = 'team' AND team_id IS NOT NULL)",
            name="ck_ip_portfolio_view_scope_owner",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"), nullable=False
    )
    membership_id: Mapped[str] = mapped_column(String(36), nullable=False)
    scope: Mapped[str] = mapped_column(String(16), nullable=False, default="personal")
    team_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    filters_json: Mapped[dict[str, object]] = mapped_column(JSON, nullable=False, default=dict)
    columns_json: Mapped[list[str]] = mapped_column(JSON, nullable=False, default=list)
    is_default: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False,
        server_default=false(),
    )
    version: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )


class IpPortfolioExportJob(Base):
    __tablename__ = "ip_portfolio_export_jobs"
    __table_args__ = (
        ForeignKeyConstraint(
            ["requested_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_ip_portfolio_export_requester_company",
            ondelete="RESTRICT",
        ),
        UniqueConstraint("id", "company_id", name="uq_ip_portfolio_export_id_company"),
        Index(
            "ix_ip_portfolio_exports_company_requester_created",
            "company_id",
            "requested_by_membership_id",
            "created_at",
        ),
        Index("ix_ip_portfolio_exports_requester", "requested_by_membership_id"),
        Index(
            "ix_ip_portfolio_exports_requester_status",
            "company_id", "requested_by_membership_id", "status", "id",
        ),
        Index(
            "ix_ip_portfolio_exports_queue",
            "dispatch_protocol_version", "status", "created_at", "id",
        ),
        Index(
            "ix_ip_portfolio_exports_recovery",
            "dispatch_protocol_version", "status", "worker_claim_expires_at", "created_at", "id",
        ),
        CheckConstraint(
            "dispatch_protocol_version IN (0, 1)",
            name="ck_ip_portfolio_export_dispatch_protocol",
        ),
        CheckConstraint(
            "dispatch_protocol_version = 0 OR "
            "(status = 'running' AND worker_claim_token IS NOT NULL "
            "AND worker_claim_expires_at IS NOT NULL) OR "
            "(status <> 'running' AND worker_claim_token IS NULL "
            "AND worker_claim_expires_at IS NULL)",
            name="ck_ip_portfolio_export_claim_state",
        ),
        CheckConstraint(
            "status IN ('pending', 'running', 'completed', 'failed')",
            name="ck_ip_portfolio_export_status",
        ),
        CheckConstraint("format IN ('csv')", name="ck_ip_portfolio_export_format"),
        CheckConstraint(
            "row_limit > 0 AND row_limit <= 50000",
            name="ck_ip_portfolio_export_row_limit",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"), nullable=False
    )
    requested_by_membership_id: Mapped[str] = mapped_column(String(36), nullable=False)
    status: Mapped[str] = mapped_column(String(24), nullable=False, default="pending")
    # Zero deliberately identifies old writers that cannot fence finalization.
    dispatch_protocol_version: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default=text("0")
    )
    worker_claim_token: Mapped[str | None] = mapped_column(String(36), nullable=True)
    worker_claim_expires_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    format: Mapped[str] = mapped_column(String(12), nullable=False, default="csv")
    filters_json: Mapped[dict[str, object]] = mapped_column(JSON, nullable=False, default=dict)
    columns_json: Mapped[list[str]] = mapped_column(JSON, nullable=False, default=list)
    row_limit: Mapped[int] = mapped_column(Integer, nullable=False, default=10000)
    storage_key: Mapped[str | None] = mapped_column(String(1024), nullable=True)
    row_count: Mapped[int | None] = mapped_column(Integer, nullable=True)
    size_bytes: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    error: Mapped[str | None] = mapped_column(Text, nullable=True)
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )


class IpDocketRecord(Base):
    __tablename__ = "ip_docket_records"
    __table_args__ = (
        ForeignKeyConstraint(
            ["matter_id", "company_id"],
            ["matters.id", "matters.company_id"],
            name="fk_ip_docket_matter_company",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["created_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_ip_docket_creator_company",
            ondelete="NO ACTION",
        ),
        ForeignKeyConstraint(
            ["successor_docket_id", "company_id"],
            ["ip_docket_records.id", "ip_docket_records.company_id"],
            name="fk_ip_docket_successor_company",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["workflow_definition_id", "company_id"],
            ["ip_workflow_definitions.id", "ip_workflow_definitions.company_id"],
            name="fk_ip_docket_workflow_definition_company",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            [
                "workflow_version_id",
                "company_id",
                "workflow_definition_id",
                "workflow_version_number",
            ],
            [
                "ip_workflow_versions.id",
                "ip_workflow_versions.company_id",
                "ip_workflow_versions.definition_id",
                "ip_workflow_versions.version",
            ],
            name="fk_ip_docket_workflow_version_pin",
            ondelete="RESTRICT",
        ),
        UniqueConstraint("id", "company_id", name="uq_ip_docket_id_company"),
        UniqueConstraint(
            "company_id",
            "primary_identifier",
            name="uq_ip_docket_company_identifier",
        ),
        Index("ix_ip_docket_company_status", "company_id", "status"),
        Index(
            "ix_ip_docket_records_company_active_updated",
            "company_id",
            "is_active",
            "updated_at",
            "id",
        ),
        CheckConstraint(
            "(status IN ('archived', 'abandoned', 'transferred', 'retired', 'closed') "
            "AND is_active = false) OR "
            "(status NOT IN ('archived', 'abandoned', 'transferred', 'retired', "
            "'closed') AND is_active = true)",
            name="ck_ip_docket_status_active_consistent",
        ),
        CheckConstraint(
            "lifecycle_version >= 0",
            name="ck_ip_docket_lifecycle_version_nonnegative",
        ),
        CheckConstraint(
            "access_policy_version >= 0",
            name="ck_ip_docket_access_policy_version_nonnegative",
        ),
        CheckConstraint(
            "successor_docket_id IS NULL OR successor_docket_id <> id",
            name="ck_ip_docket_successor_not_self",
        ),
        CheckConstraint(
            "(workflow_definition_id IS NULL AND workflow_version_id IS NULL AND "
            "workflow_version_number IS NULL) OR "
            "(workflow_definition_id IS NOT NULL AND workflow_version_id IS NOT NULL "
            "AND workflow_version_number IS NOT NULL)",
            name="ck_ip_docket_workflow_pin_complete",
        ),
        CheckConstraint(
            "workflow_version_number IS NULL OR workflow_version_number > 0",
            name="ck_ip_docket_workflow_version_positive",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"), nullable=False
    )
    matter_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    record_type: Mapped[str] = mapped_column(String(32), nullable=False)
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    primary_identifier: Mapped[str | None] = mapped_column(String(120), nullable=True)
    status: Mapped[str] = mapped_column(String(32), nullable=False, default="draft")
    is_active: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=True,
        server_default=true(),
    )
    lifecycle_version: Mapped[int] = mapped_column(
        Integer,
        nullable=False,
        default=0,
        server_default="0",
    )
    lifecycle_effective_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    lifecycle_reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    lifecycle_outcome: Mapped[str | None] = mapped_column(String(120), nullable=True)
    lifecycle_source: Mapped[str | None] = mapped_column(String(80), nullable=True)
    lifecycle_evidence_ref: Mapped[str | None] = mapped_column(String(512), nullable=True)
    successor_docket_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    workflow_definition_id: Mapped[str | None] = mapped_column(
        String(36), nullable=True
    )
    workflow_version_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    workflow_version_number: Mapped[int | None] = mapped_column(Integer, nullable=True, index=True)
    archived_by_matter_disposal: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False,
        server_default=false(),
    )
    restricted: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False,
        server_default=false(),
    )
    access_policy_version: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    current_version: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    created_by_membership_id: Mapped[str | None] = mapped_column(
        String(36), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )


class IpDocketEvent(Base):
    """Append-only legal event; delivery/audit state remains with shared owners."""

    __tablename__ = "ip_docket_events"
    __table_args__ = (
        ForeignKeyConstraint(
            ["docket_id", "company_id"],
            ["ip_docket_records.id", "ip_docket_records.company_id"],
            name="fk_ip_docket_event_docket_company",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["application_id", "company_id"],
            ["trademark_applications.id", "trademark_applications.company_id"],
            name="fk_ip_docket_event_application_company",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["proceeding_id", "company_id"],
            ["ip_proceedings.id", "ip_proceedings.company_id"],
            name="fk_ip_docket_event_proceeding_company",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["recordal_id", "company_id"],
            ["ip_post_registration_recordals.id", "ip_post_registration_recordals.company_id"],
            name="fk_ip_docket_event_recordal_company",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["foreign_associate_instruction_id", "company_id"],
            [
                "ip_foreign_associate_instructions.id",
                "ip_foreign_associate_instructions.company_id",
            ],
            name="fk_ip_docket_event_foreign_associate_instruction_company",
            ondelete="RESTRICT",
            use_alter=True,
        ),
        ForeignKeyConstraint(
            ["responsible_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_ip_docket_event_responsible_company",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["entered_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_ip_docket_event_entered_by_company",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["supersedes_event_id", "company_id"],
            ["ip_docket_events.id", "ip_docket_events.company_id"],
            name="fk_ip_docket_event_supersedes_company",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["reconciles_event_id", "company_id"],
            ["ip_docket_events.id", "ip_docket_events.company_id"],
            name="fk_ip_docket_event_reconciles_company",
            ondelete="RESTRICT",
        ),
        UniqueConstraint("id", "company_id", name="uq_ip_docket_event_id_company"),
        UniqueConstraint(
            "id",
            "company_id",
            "docket_id",
            "resulting_lifecycle_version",
            name="uq_ip_docket_event_lifecycle_provenance",
        ),
        UniqueConstraint(
            "company_id",
            "docket_id",
            "sequence",
            name="uq_ip_docket_event_company_docket_sequence",
        ),
        Index(
            "ix_ip_docket_events_company_effective",
            "company_id",
            "docket_id",
            "effective_at",
        ),
        Index(
            "ix_ip_docket_events_company_candidate",
            "company_id",
            "candidate_status",
        ),
        Index(
            "ix_ip_docket_events_company_recordal_sequence",
            "company_id",
            "recordal_id",
            "sequence",
        ),
        Index(
            "ix_ip_docket_events_company_foreign_associate_sequence",
            "company_id",
            "foreign_associate_instruction_id",
            "sequence",
        ),
        CheckConstraint(
            "NOT (application_id IS NOT NULL AND proceeding_id IS NOT NULL)",
            name="ck_ip_docket_event_single_legal_target",
        ),
        CheckConstraint(
            "recordal_id IS NULL OR event_kind = 'post_registration_recordal_transaction'",
            name="ck_ip_docket_event_recordal_kind",
        ),
        CheckConstraint(
            "foreign_associate_instruction_id IS NULL OR "
            "event_kind = 'foreign_associate_instruction_transaction'",
            name="ck_ip_docket_event_foreign_associate_kind",
        ),
        CheckConstraint(
            "sequence > 0",
            name="ck_ip_docket_event_sequence_positive",
        ),
        CheckConstraint(
            "source <> 'manual' OR (reason IS NOT NULL AND length(trim(reason)) > 0)",
            name="ck_ip_docket_event_manual_reason",
        ),
        CheckConstraint(
            "supersedes_event_id IS NULL OR "
            "(correction_reason IS NOT NULL AND length(trim(correction_reason)) > 0)",
            name="ck_ip_docket_event_correction_reason",
        ),
        CheckConstraint(
            "supersedes_event_id IS NULL OR supersedes_event_id <> id",
            name="ck_ip_docket_event_supersedes_not_self",
        ),
        CheckConstraint(
            "reconciles_event_id IS NULL OR reconciles_event_id <> id",
            name="ck_ip_docket_event_reconciles_not_self",
        ),
        CheckConstraint(
            "resulting_lifecycle_version IS NULL OR "
            "(resulting_lifecycle_version > 0 AND "
            "event_kind = 'lifecycle_transition' AND candidate_status = 'confirmed')",
            name="ck_ip_docket_event_lifecycle_provenance_source",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(String(36), nullable=False)
    docket_id: Mapped[str] = mapped_column(String(36), nullable=False, index=True)
    sequence: Mapped[int] = mapped_column(Integer, nullable=False)
    application_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    proceeding_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    recordal_id: Mapped[str | None] = mapped_column(String(36), nullable=True, index=True)
    foreign_associate_instruction_id: Mapped[str | None] = mapped_column(
        String(36), nullable=True, index=True
    )
    event_kind: Mapped[str] = mapped_column(String(64), nullable=False)
    source: Mapped[str] = mapped_column(String(40), nullable=False)
    source_reference: Mapped[str | None] = mapped_column(String(255), nullable=True)
    effective_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    entered_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow
    )
    responsible_membership_id: Mapped[str] = mapped_column(String(36), nullable=False)
    entered_by_membership_id: Mapped[str] = mapped_column(String(36), nullable=False)
    reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    evidence_refs_json: Mapped[list[str]] = mapped_column(JSON, nullable=False, default=list)
    document_refs_json: Mapped[list[str]] = mapped_column(JSON, nullable=False, default=list)
    resulting_stage: Mapped[str | None] = mapped_column(String(64), nullable=True)
    resulting_deadline_refs_json: Mapped[list[str]] = mapped_column(
        JSON, nullable=False, default=list
    )
    before_phase: Mapped[str | None] = mapped_column(String(64), nullable=True)
    after_phase: Mapped[str | None] = mapped_column(String(64), nullable=True)
    resulting_lifecycle_version: Mapped[int | None] = mapped_column(Integer, nullable=True)
    candidate_status: Mapped[str] = mapped_column(
        String(24), nullable=False, default="confirmed", server_default="confirmed"
    )
    supersedes_event_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    correction_reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    reconciles_event_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    reconciliation_decision: Mapped[str | None] = mapped_column(String(40), nullable=True)
    payload_json: Mapped[dict[str, object]] = mapped_column(JSON, nullable=False, default=dict)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )


class IpMatterLink(Base):
    """Effective-dated reference between independently owned IP and Matter lifecycles."""

    __tablename__ = "ip_matter_links"
    __table_args__ = (
        ForeignKeyConstraint(
            ["docket_id", "company_id"],
            ["ip_docket_records.id", "ip_docket_records.company_id"],
            name="fk_ip_matter_link_docket_company",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["matter_id", "company_id"],
            ["matters.id", "matters.company_id"],
            name="fk_ip_matter_link_matter_company",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["created_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_ip_matter_link_creator_company",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["retired_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_ip_matter_link_retirer_company",
            ondelete="RESTRICT",
        ),
        UniqueConstraint("id", "company_id", name="uq_ip_matter_link_id_company"),
        Index(
            "uq_ip_matter_links_active_role",
            "company_id",
            "docket_id",
            "matter_id",
            "relation_role",
            unique=True,
            postgresql_where=text("retired_at IS NULL"),
            sqlite_where=text("retired_at IS NULL"),
        ),
        Index(
            "uq_ip_matter_links_active_operational",
            "company_id",
            "docket_id",
            unique=True,
            postgresql_where=text("retired_at IS NULL AND relation_role = 'operational'"),
            sqlite_where=text("retired_at IS NULL AND relation_role = 'operational'"),
        ),
        Index(
            "ix_ip_matter_links_company_docket_effective",
            "company_id",
            "docket_id",
            "effective_from",
        ),
        Index(
            "ix_ip_matter_links_company_matter_effective",
            "company_id",
            "matter_id",
            "effective_from",
        ),
        CheckConstraint(
            "relation_role IN ('operational', 'litigation', 'advisory', 'appeal', "
            "'enforcement', 'billing', 'other')",
            name="ck_ip_matter_link_relation_role",
        ),
        CheckConstraint(
            "source IN ('manual', 'system', 'migration')",
            name="ck_ip_matter_link_source",
        ),
        CheckConstraint(
            "retired_at IS NULL OR retired_at >= effective_from",
            name="ck_ip_matter_link_effective_range",
        ),
        CheckConstraint(
            "(retired_at IS NULL AND retired_by_membership_id IS NULL AND "
            "retirement_reason IS NULL) OR "
            "(retired_at IS NOT NULL AND retired_by_membership_id IS NOT NULL AND "
            "retirement_reason IS NOT NULL)",
            name="ck_ip_matter_link_retirement_contract",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(String(36), nullable=False)
    docket_id: Mapped[str] = mapped_column(String(36), nullable=False, index=True)
    matter_id: Mapped[str] = mapped_column(String(36), nullable=False, index=True)
    relation_role: Mapped[str] = mapped_column(String(32), nullable=False)
    effective_from: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    retired_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    source: Mapped[str] = mapped_column(String(24), nullable=False)
    source_reference: Mapped[str | None] = mapped_column(String(512), nullable=True)
    reason: Mapped[str] = mapped_column(Text, nullable=False)
    retirement_reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_by_membership_id: Mapped[str | None] = mapped_column(
        String(36), nullable=True
    )
    retired_by_membership_id: Mapped[str | None] = mapped_column(
        String(36), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )


class IpAsset(Base):
    __tablename__ = "ip_assets"
    __table_args__ = (
        ForeignKeyConstraint(
            ["docket_id", "company_id"],
            ["ip_docket_records.id", "ip_docket_records.company_id"],
            name="fk_ip_asset_docket_company",
            ondelete="CASCADE",
        ),
        UniqueConstraint("id", "company_id", name="uq_ip_asset_id_company"),
        UniqueConstraint("company_id", "docket_id", name="uq_ip_asset_company_docket"),
        Index("ix_ip_assets_company_kind", "company_id", "asset_kind"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(String(36), nullable=False)
    docket_id: Mapped[str] = mapped_column(String(36), nullable=False, index=True)
    asset_kind: Mapped[str] = mapped_column(String(40), nullable=False)
    jurisdiction: Mapped[str] = mapped_column(String(40), nullable=False)
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    version: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )


class IpPatentFamily(Base):
    __tablename__ = "ip_patent_families"
    __table_args__ = (
        ForeignKeyConstraint(
            ["docket_id", "company_id"],
            ["ip_docket_records.id", "ip_docket_records.company_id"],
            name="fk_patent_family_docket_company",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["asset_id", "company_id"],
            ["ip_assets.id", "ip_assets.company_id"],
            name="fk_patent_family_asset_company",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["client_id", "company_id"],
            ["clients.id", "clients.company_id"],
            name="fk_patent_family_client_company",
            ondelete="RESTRICT",
        ),
        UniqueConstraint("id", "company_id", name="uq_patent_family_id_company"),
        UniqueConstraint("company_id", "docket_id", name="uq_patent_family_company_docket"),
        UniqueConstraint("company_id", "asset_id", name="uq_patent_family_company_asset"),
        Index("ix_patent_families_company_client", "company_id", "client_id", "id"),
        Index("ix_patent_families_company_cursor", "company_id", "id"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(String(36), nullable=False)
    docket_id: Mapped[str] = mapped_column(String(36), nullable=False)
    asset_id: Mapped[str] = mapped_column(String(36), nullable=False)
    client_id: Mapped[str] = mapped_column(String(36), nullable=False)


class IpPatentFamilyVersion(Base):
    """Append-only disclosure facts; the existing docket owns current version and ACL."""

    __tablename__ = "ip_patent_family_versions"
    __table_args__ = (
        ForeignKeyConstraint(
            ["family_id", "company_id"],
            ["ip_patent_families.id", "ip_patent_families.company_id"],
            name="fk_patent_family_version_family_company",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["client_id", "company_id"],
            ["clients.id", "clients.company_id"],
            name="fk_patent_family_version_client_company",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["created_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_patent_family_version_actor_company",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["source_document_version_id", "company_id", "source_document_id"],
            [
                "ip_document_versions.id",
                "ip_document_versions.company_id",
                "ip_document_versions.document_id",
            ],
            name="fk_patent_family_version_document_company",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["source_registry_snapshot_id", "company_id"],
            ["ip_registry_snapshots.id", "ip_registry_snapshots.company_id"],
            name="fk_patent_family_version_registry_company",
            ondelete="RESTRICT",
        ),
        UniqueConstraint("id", "company_id", name="uq_patent_family_version_id_company"),
        UniqueConstraint(
            "company_id",
            "family_id",
            "version",
            name="uq_patent_family_version_number",
        ),
        CheckConstraint("version > 0", name="ck_patent_family_version_positive"),
        CheckConstraint(
            "(source_document_version_id IS NULL AND source_document_id IS NULL "
            "AND source_registry_snapshot_id IS NULL "
            "AND source_sha256 IS NULL AND source_normalized_sha256 IS NULL) OR "
            "(source_document_version_id IS NOT NULL AND source_document_id IS NOT NULL "
            "AND source_registry_snapshot_id IS NULL "
            "AND source_sha256 IS NOT NULL AND length(source_sha256) = 64 "
            "AND source_normalized_sha256 IS NULL) OR "
            "(source_document_version_id IS NULL AND source_document_id IS NULL "
            "AND source_registry_snapshot_id IS NOT NULL "
            "AND source_sha256 IS NOT NULL AND source_normalized_sha256 IS NOT NULL "
            "AND length(source_sha256) = 64 AND length(source_normalized_sha256) = 64)",
            name="ck_patent_family_version_source_pin",
        ),
        Index("ix_patent_family_versions_company_created", "company_id", "created_at", "id"),
        Index("ix_patent_family_versions_company_client", "company_id", "client_id"),
        Index("ix_patent_family_versions_company_actor", "company_id", "created_by_membership_id"),
        Index(
            "ix_patent_family_versions_company_document",
            "company_id",
            "source_document_version_id",
            "source_document_id",
        ),
        Index(
            "ix_patent_family_versions_company_registry",
            "company_id",
            "source_registry_snapshot_id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(String(36), nullable=False)
    family_id: Mapped[str] = mapped_column(String(36), nullable=False)
    version: Mapped[int] = mapped_column(Integer, nullable=False)
    client_id: Mapped[str] = mapped_column(String(36), nullable=False)
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    disclosure_date: Mapped[date] = mapped_column(Date, nullable=False)
    disclosure_narrative: Mapped[str] = mapped_column(Text, nullable=False)
    source_document_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    source_document_version_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    source_registry_snapshot_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    source_sha256: Mapped[str | None] = mapped_column(String(64), nullable=True)
    source_normalized_sha256: Mapped[str | None] = mapped_column(String(64), nullable=True)
    created_by_membership_id: Mapped[str] = mapped_column(String(36), nullable=False)
    reason: Mapped[str] = mapped_column(String(1000), nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        nullable=False,
    )


Index(
    "ix_patent_family_versions_identity_key",
    version_identity_key(
        IpPatentFamilyVersion.company_id,
        IpPatentFamilyVersion.family_id,
        IpPatentFamilyVersion.version,
    ),
    info={"caseops_postgresql_only": True},
).ddl_if(dialect="postgresql")


class IpPatentApplication(Base):
    __tablename__ = "ip_patent_applications"
    __table_args__ = (
        ForeignKeyConstraint(
            ["docket_id", "company_id"],
            ["ip_docket_records.id", "ip_docket_records.company_id"],
            name="fk_patent_application_docket_company",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["asset_id", "company_id"],
            ["ip_assets.id", "ip_assets.company_id"],
            name="fk_patent_application_asset_company",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["family_id", "company_id"],
            ["ip_patent_families.id", "ip_patent_families.company_id"],
            name="fk_patent_application_family_company",
            ondelete="RESTRICT",
        ),
        UniqueConstraint("id", "company_id", name="uq_patent_application_id_company"),
        UniqueConstraint("company_id", "docket_id", name="uq_patent_application_docket"),
        UniqueConstraint("company_id", "asset_id", name="uq_patent_application_asset"),
        Index("ix_patent_applications_company_family", "company_id", "family_id", "id"),
        Index("ix_patent_applications_company_cursor", "company_id", "id"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(String(36), nullable=False)
    docket_id: Mapped[str] = mapped_column(String(36), nullable=False)
    asset_id: Mapped[str] = mapped_column(String(36), nullable=False)
    family_id: Mapped[str] = mapped_column(String(36), nullable=False)
    work_sequence: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    prosecution_phase: Mapped[str] = mapped_column(
        String(32),
        nullable=False,
        default="disclosure",
        server_default="disclosure",
    )


class IpPatentApplicationVersion(Base):
    __tablename__ = "ip_patent_application_versions"
    __table_args__ = (
        ForeignKeyConstraint(
            ["application_id", "company_id"],
            ["ip_patent_applications.id", "ip_patent_applications.company_id"],
            name="fk_patent_app_version_application",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["source_document_version_id", "company_id", "source_document_id"],
            [
                "ip_document_versions.id",
                "ip_document_versions.company_id",
                "ip_document_versions.document_id",
            ],
            name="fk_patent_app_version_source",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["created_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_patent_app_version_actor",
            ondelete="RESTRICT",
        ),
        UniqueConstraint("id", "company_id", name="uq_patent_app_version_id_company"),
        UniqueConstraint("id", "company_id", "application_id", name="uq_patent_app_version_owner"),
        UniqueConstraint(
            "company_id", "application_id", "version", name="uq_patent_app_version_number"
        ),
        CheckConstraint("version > 0", name="ck_patent_app_version_positive"),
        CheckConstraint("length(source_sha256) = 64", name="ck_patent_app_version_hash"),
        CheckConstraint(
            "publication_date IS NULL OR filing_date IS NULL OR publication_date >= filing_date",
            name="ck_patent_app_version_dates",
        ),
        Index(
            "ix_patent_app_versions_source",
            "company_id",
            "source_document_version_id",
            "source_document_id",
        ),
        Index("ix_patent_app_versions_actor", "company_id", "created_by_membership_id"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(String(36), nullable=False)
    application_id: Mapped[str] = mapped_column(String(36), nullable=False)
    version: Mapped[int] = mapped_column(Integer, nullable=False)
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    application_kind: Mapped[str] = mapped_column(String(32), nullable=False)
    jurisdiction: Mapped[str] = mapped_column(String(2), nullable=False)
    office: Mapped[str] = mapped_column(String(80), nullable=False)
    filing_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    publication_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    source_pending_identifier_allocation: Mapped[bool] = mapped_column(Boolean, nullable=False)
    source_document_id: Mapped[str] = mapped_column(String(36), nullable=False)
    source_document_version_id: Mapped[str] = mapped_column(String(36), nullable=False)
    source_sha256: Mapped[str] = mapped_column(String(64), nullable=False)
    created_by_membership_id: Mapped[str] = mapped_column(String(36), nullable=False)
    reason: Mapped[str] = mapped_column(String(1000), nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )


Index(
    "ix_patent_application_versions_identity_key",
    version_identity_key(
        IpPatentApplicationVersion.company_id,
        IpPatentApplicationVersion.application_id,
        IpPatentApplicationVersion.version,
    ),
    info={"caseops_postgresql_only": True},
).ddl_if(dialect="postgresql")


class IpPatentApplicationIdentifier(Base):
    """Immutable identifier evidence belonging to one exact application version."""

    __tablename__ = "ip_patent_application_identifiers"
    __table_args__ = (
        ForeignKeyConstraint(
            ["application_version_id", "company_id", "application_id"],
            [
                "ip_patent_application_versions.id",
                "ip_patent_application_versions.company_id",
                "ip_patent_application_versions.application_id",
            ],
            name="fk_patent_app_identifier_version",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["source_document_version_id", "company_id", "source_document_id"],
            [
                "ip_document_versions.id",
                "ip_document_versions.company_id",
                "ip_document_versions.document_id",
            ],
            name="fk_patent_app_identifier_source",
            ondelete="RESTRICT",
        ),
        UniqueConstraint("id", "company_id", name="uq_patent_app_identifier_id_company"),
        UniqueConstraint(
            "company_id",
            "application_version_id",
            "ordinal",
            name="uq_patent_app_identifier_ordinal",
        ),
        CheckConstraint("ordinal >= 0 AND ordinal < 20", name="ck_patent_app_identifier_ordinal"),
        CheckConstraint("length(source_sha256) = 64", name="ck_patent_app_identifier_hash"),
        Index(
            "ix_patent_app_identifiers_version_owner",
            "company_id",
            "application_version_id",
            "application_id",
        ),
        Index(
            "ix_patent_app_identifiers_source",
            "company_id",
            "source_document_version_id",
            "source_document_id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(String(36), nullable=False)
    application_id: Mapped[str] = mapped_column(String(36), nullable=False)
    application_version_id: Mapped[str] = mapped_column(String(36), nullable=False)
    ordinal: Mapped[int] = mapped_column(Integer, nullable=False)
    identifier_kind: Mapped[str] = mapped_column(String(20), nullable=False)
    raw_value: Mapped[str] = mapped_column(String(120), nullable=False)
    source_document_id: Mapped[str] = mapped_column(String(36), nullable=False)
    source_document_version_id: Mapped[str] = mapped_column(String(36), nullable=False)
    source_sha256: Mapped[str] = mapped_column(String(64), nullable=False)


class IpPatentApplicationIdentity(Base):
    """Current duplicate-detection projection; historical raw identifiers remain immutable."""

    __tablename__ = "ip_patent_application_identities"
    __table_args__ = (
        ForeignKeyConstraint(
            ["application_version_id", "company_id", "application_id"],
            [
                "ip_patent_application_versions.id",
                "ip_patent_application_versions.company_id",
                "ip_patent_application_versions.application_id",
            ],
            name="fk_patent_app_identity_version",
            ondelete="RESTRICT",
        ),
        UniqueConstraint("company_id", "identity_sha256", name="uq_patent_app_identity_scope"),
        CheckConstraint("length(identity_sha256) = 64", name="ck_patent_app_identity_hash"),
        Index("ix_patent_app_identities_application", "company_id", "application_id"),
        Index("ix_patent_app_identities_lookup", "company_id", "value_key", "application_id"),
        Index(
            "ix_patent_app_identities_version_owner",
            "company_id",
            "application_version_id",
            "application_id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(String(36), nullable=False)
    application_id: Mapped[str] = mapped_column(String(36), nullable=False)
    application_version_id: Mapped[str] = mapped_column(String(36), nullable=False)
    identity_sha256: Mapped[str] = mapped_column(String(64), nullable=False)
    jurisdiction: Mapped[str] = mapped_column(String(2), nullable=False)
    office_key: Mapped[str] = mapped_column(String(320), nullable=False)
    identifier_kind: Mapped[str] = mapped_column(String(20), nullable=False)
    value_key: Mapped[str] = mapped_column(String(480), nullable=False)


class TrademarkApplication(Base):
    __tablename__ = "trademark_applications"
    __table_args__ = (
        ForeignKeyConstraint(
            ["docket_id", "company_id"],
            ["ip_docket_records.id", "ip_docket_records.company_id"],
            name="fk_tm_application_docket_company",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["asset_id", "company_id"],
            ["ip_assets.id", "ip_assets.company_id"],
            name="fk_tm_application_asset_company",
            ondelete="CASCADE",
        ),
        UniqueConstraint("id", "company_id", name="uq_tm_application_id_company"),
        Index("ix_tm_applications_company_phase", "company_id", "filing_phase"),
        Index("ix_tm_applications_company_asset", "company_id", "asset_id"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(String(36), nullable=False)
    docket_id: Mapped[str] = mapped_column(String(36), nullable=False)
    asset_id: Mapped[str] = mapped_column(String(36), nullable=False, index=True)
    office: Mapped[str] = mapped_column(String(80), nullable=False)
    jurisdiction: Mapped[str] = mapped_column(String(40), nullable=False)
    filing_phase: Mapped[str] = mapped_column(String(32), nullable=False, default="draft")
    is_active: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=True,
        server_default=true(),
    )
    lifecycle_version: Mapped[int] = mapped_column(
        Integer,
        nullable=False,
        default=0,
        server_default="0",
    )
    source_pending_identifier_allocation: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False,
        server_default=false(),
    )
    version: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )


class IpFilingTransaction(Base):
    """Append-only evidence for one human-controlled trademark filing attempt."""

    __tablename__ = "ip_filing_transactions"
    __table_args__ = (
        ForeignKeyConstraint(
            ["docket_id", "company_id"],
            ["ip_docket_records.id", "ip_docket_records.company_id"],
            name="fk_ip_filing_transaction_docket_company",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["application_id", "company_id"],
            ["trademark_applications.id", "trademark_applications.company_id"],
            name="fk_ip_filing_transaction_application_company",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["related_transaction_id", "company_id"],
            ["ip_filing_transactions.id", "ip_filing_transactions.company_id"],
            name="fk_ip_filing_transaction_related_company",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["filing_event_id", "company_id"],
            ["ip_docket_events.id", "ip_docket_events.company_id"],
            name="fk_ip_filing_transaction_event_company",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["recorded_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_ip_filing_transaction_recorder_company",
            ondelete="RESTRICT",
        ),
        UniqueConstraint("id", "company_id", name="uq_ip_filing_transaction_id_company"),
        UniqueConstraint(
            "company_id",
            "application_id",
            "idempotency_key",
            name="uq_ip_filing_transaction_idempotency",
        ),
        Index(
            "ix_ip_filing_transactions_company_application",
            "company_id",
            "application_id",
            "occurred_at",
        ),
        Index(
            "ix_ip_filing_transactions_attempt",
            "company_id",
            "application_id",
            "attempt_key",
            "occurred_at",
        ),
        Index(
            "uq_ip_filing_transaction_one_acceptance",
            "company_id",
            "application_id",
            unique=True,
            postgresql_where=text("transaction_kind = 'accepted'"),
            sqlite_where=text("transaction_kind = 'accepted'"),
        ),
        Index(
            "uq_ip_filing_transaction_attempt_submission",
            "company_id",
            "application_id",
            "attempt_key",
            unique=True,
            postgresql_where=text("transaction_kind IN ('submitted', 'resubmitted')"),
            sqlite_where=text("transaction_kind IN ('submitted', 'resubmitted')"),
        ),
        CheckConstraint(
            "transaction_kind IN ('submitted', 'fee_paid', "
            "'acknowledgement_received', 'defect_recorded', 'rejected', "
            "'resubmitted', 'accepted')",
            name="ck_ip_filing_transaction_kind",
        ),
        CheckConstraint(
            "(transaction_kind = 'submitted' AND related_transaction_id IS NULL) OR "
            "(transaction_kind = 'fee_paid') OR "
            "(transaction_kind NOT IN ('submitted', 'fee_paid') "
            "AND related_transaction_id IS NOT NULL)",
            name="ck_ip_filing_transaction_related_shape",
        ),
        CheckConstraint(
            "(transaction_kind = 'accepted' AND filing_event_id IS NOT NULL "
            "AND authorized_confirmation IS NOT NULL) OR "
            "(transaction_kind <> 'accepted' AND filing_event_id IS NULL "
            "AND authorized_confirmation IS NULL)",
            name="ck_ip_filing_transaction_acceptance_shape",
        ),
        CheckConstraint(
            "length(request_fingerprint) = 64",
            name="ck_ip_filing_transaction_fingerprint",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(String(36), nullable=False)
    docket_id: Mapped[str] = mapped_column(String(36), nullable=False)
    application_id: Mapped[str] = mapped_column(String(36), nullable=False)
    transaction_kind: Mapped[str] = mapped_column(String(40), nullable=False)
    attempt_key: Mapped[str] = mapped_column(String(120), nullable=False)
    idempotency_key: Mapped[str] = mapped_column(String(120), nullable=False)
    request_fingerprint: Mapped[str] = mapped_column(String(64), nullable=False)
    related_transaction_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    filing_event_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    external_reference: Mapped[str] = mapped_column(String(255), nullable=False)
    evidence_reference: Mapped[str] = mapped_column(String(500), nullable=False)
    occurred_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    authorized_confirmation: Mapped[str | None] = mapped_column(String(500), nullable=True)
    details_json: Mapped[dict] = mapped_column(JSON, nullable=False, default=dict)
    recorded_by_membership_id: Mapped[str] = mapped_column(String(36), nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )


class IpFilingTransactionCorrection(Base):
    """Append-only correction lineage for immutable trademark filing transactions.

    ``ip_filing_transactions`` remains strictly append-only (enforced by DB
    triggers). Any factual correction to a pre-filing transaction appends a
    correction row here so the original record and every subsequent edit stay
    fully preserved and auditable.
    """

    __tablename__ = "ip_filing_transaction_corrections"
    __table_args__ = (
        ForeignKeyConstraint(
            ["transaction_id", "company_id"],
            ["ip_filing_transactions.id", "ip_filing_transactions.company_id"],
            name="fk_ip_filing_txn_corr_transaction_company",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["docket_id", "company_id"],
            ["ip_docket_records.id", "ip_docket_records.company_id"],
            name="fk_ip_filing_txn_corr_docket_company",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["application_id", "company_id"],
            ["trademark_applications.id", "trademark_applications.company_id"],
            name="fk_ip_filing_txn_corr_application_company",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["corrected_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_ip_filing_txn_corr_actor_company",
            ondelete="RESTRICT",
        ),
        UniqueConstraint(
            "id", "company_id", name="uq_ip_filing_txn_correction_id_company"
        ),
        Index(
            "ix_ip_filing_txn_corrections_company_txn_created",
            "company_id",
            "transaction_id",
            "created_at",
        ),
        Index(
            "ix_ip_filing_txn_corrections_docket_company",
            "docket_id",
            "company_id",
        ),
        Index(
            "ix_ip_filing_txn_corrections_application_company",
            "application_id",
            "company_id",
        ),
        Index(
            "ix_ip_filing_txn_corrections_actor_company",
            "corrected_by_membership_id",
            "company_id",
        ),
        CheckConstraint(
            "length(trim(correction_reason)) >= 5",
            name="ck_ip_filing_txn_corr_reason_nonblank",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(String(36), nullable=False)
    docket_id: Mapped[str] = mapped_column(String(36), nullable=False)
    application_id: Mapped[str] = mapped_column(String(36), nullable=False)
    transaction_id: Mapped[str] = mapped_column(String(36), nullable=False)
    external_reference: Mapped[str] = mapped_column(String(255), nullable=False)
    evidence_reference: Mapped[str] = mapped_column(String(500), nullable=False)
    occurred_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    correction_reason: Mapped[str] = mapped_column(String(500), nullable=False)
    details_json: Mapped[dict] = mapped_column(jsonb_type(), nullable=False, default=dict)
    corrected_by_membership_id: Mapped[str] = mapped_column(String(36), nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )


class TrademarkApplicationScope(Base):
    __tablename__ = "trademark_application_scopes"
    __table_args__ = (
        ForeignKeyConstraint(
            ["application_id", "company_id"],
            ["trademark_applications.id", "trademark_applications.company_id"],
            name="fk_tm_scope_application_company",
            ondelete="CASCADE",
        ),
        CheckConstraint(
            "effective_until IS NULL OR effective_until >= effective_from",
            name="ck_tm_scope_effective_range",
        ),
        UniqueConstraint(
            "application_id",
            "class_number",
            "effective_from",
            name="uq_tm_scope_application_class_effective",
        ),
        Index("ix_tm_scopes_company_application", "company_id", "application_id"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(String(36), nullable=False)
    application_id: Mapped[str] = mapped_column(String(36), nullable=False)
    class_number: Mapped[int] = mapped_column(Integer, nullable=False)
    specification: Mapped[str] = mapped_column(Text, nullable=False)
    effective_from: Mapped[date] = mapped_column(Date, nullable=False)
    effective_until: Mapped[date | None] = mapped_column(Date, nullable=True)
    source: Mapped[str] = mapped_column(String(120), nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )


class TrademarkRepresentation(Base):
    __tablename__ = "trademark_representations"
    __table_args__ = (
        ForeignKeyConstraint(
            ["application_id", "company_id"],
            ["trademark_applications.id", "trademark_applications.company_id"],
            name="fk_tm_representation_application_company",
            ondelete="CASCADE",
        ),
        UniqueConstraint("application_id", "version", name="uq_tm_representation_version"),
        Index("ix_tm_representations_company_application", "company_id", "application_id"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(String(36), nullable=False)
    application_id: Mapped[str] = mapped_column(String(36), nullable=False)
    version: Mapped[int] = mapped_column(Integer, nullable=False)
    representation_kind: Mapped[str] = mapped_column(String(40), nullable=False)
    display_text: Mapped[str | None] = mapped_column(String(500), nullable=True)
    document_reference: Mapped[str | None] = mapped_column(String(500), nullable=True)
    content_sha256: Mapped[str] = mapped_column(String(64), nullable=False)
    metadata_json: Mapped[dict] = mapped_column(JSON, nullable=False, default=dict)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )


class IpProceeding(Base):
    __tablename__ = "ip_proceedings"
    __table_args__ = (
        ForeignKeyConstraint(
            ["docket_id", "company_id"],
            ["ip_docket_records.id", "ip_docket_records.company_id"],
            name="fk_ip_proceeding_docket_company",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["application_id", "company_id"],
            ["trademark_applications.id", "trademark_applications.company_id"],
            name="fk_ip_proceeding_application_company",
            ondelete="RESTRICT",
        ),
        UniqueConstraint("id", "company_id", name="uq_ip_proceeding_id_company"),
        UniqueConstraint(
            "id",
            "company_id",
            "docket_id",
            name="uq_ip_proceeding_id_company_docket",
        ),
        Index("ix_ip_proceedings_company_kind", "company_id", "proceeding_kind"),
        CheckConstraint(
            "origin_kind IN ('linked_application', 'registry_event', 'watch_hit', 'manual_intake')",
            name="ck_ip_proceeding_origin_kind",
        ),
        CheckConstraint(
            "proceeding_kind <> 'opposition' OR side IN ('applicant', 'opponent')",
            name="ck_ip_opposition_represented_side",
        ),
        CheckConstraint(
            "proceeding_kind <> 'opposition' OR stage IN ("
            "'draft', 'notice_filed', 'service_pending', 'counterstatement_due', "
            "'counterstatement_filed', 'opponent_evidence_due', "
            "'opponent_evidence_filed', 'applicant_evidence_due', "
            "'applicant_evidence_filed', 'reply_evidence_due', "
            "'reply_evidence_filed', 'hearing_pending', 'hearing_scheduled', "
            "'reserved_for_order', 'decided', 'appeal_pending', 'appealed', "
            "'withdrawn', 'closed')",
            name="ck_ip_opposition_canonical_stage",
        ),
        CheckConstraint(
            "length(trim(stage_template_version)) > 0",
            name="ck_ip_proceeding_stage_template_version",
        ),
        CheckConstraint(
            "proceeding_kind <> 'opposition' OR "
            "(side = 'applicant' AND "
            "stage_template_version = 'opposition-applicant-v1') OR "
            "(side = 'opponent' AND "
            "stage_template_version = 'opposition-opponent-v1')",
            name="ck_ip_opposition_role_stage_template",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(String(36), nullable=False)
    docket_id: Mapped[str] = mapped_column(String(36), nullable=False)
    application_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    proceeding_kind: Mapped[str] = mapped_column(String(40), nullable=False)
    side: Mapped[str] = mapped_column(String(24), nullable=False)
    office: Mapped[str] = mapped_column(String(80), nullable=False)
    jurisdiction: Mapped[str] = mapped_column(String(40), nullable=False)
    stage: Mapped[str] = mapped_column(String(40), nullable=False, default="draft")
    origin_kind: Mapped[str] = mapped_column(
        String(32), nullable=False, default="manual_intake", server_default="manual_intake"
    )
    stage_template_version: Mapped[str] = mapped_column(
        String(80), nullable=False, default="generic-v1", server_default="generic-v1"
    )
    source_pending_identifier_allocation: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=false()
    )
    version: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )


class IpIdentifier(Base):
    __tablename__ = "ip_identifiers"
    __table_args__ = (
        ForeignKeyConstraint(
            ["docket_id", "company_id"],
            ["ip_docket_records.id", "ip_docket_records.company_id"],
            name="fk_ip_identifier_docket_company",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["application_id", "company_id"],
            ["trademark_applications.id", "trademark_applications.company_id"],
            name="fk_ip_identifier_application_company",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["proceeding_id", "company_id"],
            ["ip_proceedings.id", "ip_proceedings.company_id"],
            name="fk_ip_identifier_proceeding_company",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["supersedes_identifier_id", "company_id"],
            ["ip_identifiers.id", "ip_identifiers.company_id"],
            name="fk_ip_identifier_supersedes_company",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["superseded_by_identifier_id", "company_id"],
            ["ip_identifiers.id", "ip_identifiers.company_id"],
            name="fk_ip_identifier_superseded_by_company",
            ondelete="RESTRICT",
        ),
        CheckConstraint(
            "(application_id IS NOT NULL AND proceeding_id IS NULL) OR "
            "(application_id IS NULL AND proceeding_id IS NOT NULL)",
            name="ck_ip_identifier_single_owner",
        ),
        CheckConstraint(
            "effective_until IS NULL OR effective_until >= effective_from",
            name="ck_ip_identifier_effective_range",
        ),
        CheckConstraint(
            "superseded_by_identifier_id IS NULL OR superseded_by_identifier_id <> id",
            name="ck_ip_identifier_superseded_by_not_self",
        ),
        UniqueConstraint("id", "company_id", name="uq_ip_identifier_id_company"),
        Index(
            "ix_ip_identifiers_company_search",
            "company_id",
            "identifier_kind",
            "normalized_value",
        ),
        Index(
            "ix_ip_identifiers_company_normalized",
            "company_id",
            "normalized_value",
        ),
        Index("ix_ip_identifiers_company_docket", "company_id", "docket_id"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(String(36), nullable=False)
    docket_id: Mapped[str] = mapped_column(String(36), nullable=False, index=True)
    application_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    proceeding_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    identifier_kind: Mapped[str] = mapped_column(String(40), nullable=False)
    raw_value: Mapped[str] = mapped_column(String(160), nullable=False)
    normalized_value: Mapped[str] = mapped_column(String(160), nullable=False)
    office: Mapped[str] = mapped_column(String(80), nullable=False)
    jurisdiction: Mapped[str] = mapped_column(String(40), nullable=False)
    source: Mapped[str] = mapped_column(String(120), nullable=False)
    effective_from: Mapped[date] = mapped_column(Date, nullable=False)
    effective_until: Mapped[date | None] = mapped_column(Date, nullable=True)
    is_primary: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False,
        server_default=false(),
    )
    reconciliation_status: Mapped[str] = mapped_column(
        String(32), nullable=False, default="confirmed"
    )
    supersedes_identifier_id: Mapped[str | None] = mapped_column(
        String(36), nullable=True
    )
    # Direction matters: ``supersedes_identifier_id`` belongs on a new
    # correction and points backward. This field belongs on the retired row
    # and points forward to the surviving identifier selected by reconciliation.
    superseded_by_identifier_id: Mapped[str | None] = mapped_column(
        String(36), nullable=True
    )
    correction_reason: Mapped[str | None] = mapped_column(String(500), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )


class IpPartyAndRole(Base):
    __tablename__ = "ip_parties_and_roles"
    __table_args__ = (
        ForeignKeyConstraint(
            ["docket_id", "company_id"],
            ["ip_docket_records.id", "ip_docket_records.company_id"],
            name="fk_ip_party_docket_company",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["client_id", "company_id"],
            ["clients.id", "clients.company_id"],
            name="fk_ip_party_client_company",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["proceeding_id", "company_id"],
            ["ip_proceedings.id", "ip_proceedings.company_id"],
            name="fk_ip_party_proceeding_company",
            ondelete="CASCADE",
        ),
        CheckConstraint(
            "effective_until IS NULL OR effective_until >= effective_from",
            name="ck_ip_party_effective_range",
        ),
        Index("ix_ip_parties_company_docket", "company_id", "docket_id"),
        Index("ix_ip_parties_proceeding_company", "proceeding_id", "company_id"),
        Index("uq_ip_party_owner", "id", "company_id", "docket_id", unique=True),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(String(36), nullable=False)
    docket_id: Mapped[str] = mapped_column(String(36), nullable=False, index=True)
    proceeding_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    client_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    party_name: Mapped[str] = mapped_column(String(255), nullable=False)
    role_kind: Mapped[str] = mapped_column(String(40), nullable=False)
    effective_from: Mapped[date] = mapped_column(Date, nullable=False)
    effective_until: Mapped[date | None] = mapped_column(Date, nullable=True)
    source: Mapped[str] = mapped_column(String(120), nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )


class IpPatentPartyDetail(Base):
    __tablename__ = "ip_patent_party_details"
    __table_args__ = (
        ForeignKeyConstraint(
            ["id", "company_id", "docket_id"],
            [
                "ip_parties_and_roles.id",
                "ip_parties_and_roles.company_id",
                "ip_parties_and_roles.docket_id",
            ],
            name="fk_patent_party_owner",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["supersedes_party_id", "company_id", "docket_id"],
            [
                "ip_patent_party_details.id",
                "ip_patent_party_details.company_id",
                "ip_patent_party_details.docket_id",
            ],
            name="fk_patent_party_predecessor",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["source_document_version_id", "company_id", "source_document_id"],
            [
                "ip_document_versions.id",
                "ip_document_versions.company_id",
                "ip_document_versions.document_id",
            ],
            name="fk_patent_party_source",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["created_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_patent_party_actor",
            ondelete="RESTRICT",
        ),
        UniqueConstraint("id", "company_id", "docket_id", name="uq_patent_party_detail_owner"),
        UniqueConstraint("company_id", "docket_id", "sequence", name="uq_patent_party_sequence"),
        UniqueConstraint("company_id", "supersedes_party_id", name="uq_patent_party_successor"),
        CheckConstraint(
            "sequence > 0 AND anchor_version > 0 AND lifecycle_version >= 0",
            name="ck_patent_party_versions",
        ),
        CheckConstraint(
            "supersedes_party_id IS NULL OR supersedes_party_id <> id",
            name="ck_patent_party_no_self",
        ),
        CheckConstraint(
            "length(source_sha256) = 64 AND length(fact_sha256) = 64", name="ck_patent_party_hashes"
        ),
        Index("ix_patent_party_predecessor", "company_id", "supersedes_party_id", "docket_id"),
        Index(
            "ix_patent_party_source",
            "company_id",
            "source_document_version_id",
            "source_document_id",
        ),
        Index("ix_patent_party_actor", "company_id", "created_by_membership_id"),
        Index("ix_patent_party_fact", "company_id", "docket_id", "fact_sha256"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    company_id: Mapped[str] = mapped_column(String(36), nullable=False)
    docket_id: Mapped[str] = mapped_column(String(36), nullable=False)
    sequence: Mapped[int] = mapped_column(Integer, nullable=False)
    anchor_version: Mapped[int] = mapped_column(Integer, nullable=False)
    lifecycle_version: Mapped[int] = mapped_column(Integer, nullable=False)
    supersedes_party_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    address_json: Mapped[dict[str, object]] = mapped_column(JSON, nullable=False)
    source_document_id: Mapped[str] = mapped_column(String(36), nullable=False)
    source_document_version_id: Mapped[str] = mapped_column(String(36), nullable=False)
    source_sha256: Mapped[str] = mapped_column(String(64), nullable=False)
    fact_sha256: Mapped[str] = mapped_column(String(64), nullable=False)
    created_by_membership_id: Mapped[str] = mapped_column(String(36), nullable=False)
    reason: Mapped[str] = mapped_column(String(1000), nullable=False)


class IpRelationship(Base):
    __tablename__ = "ip_relationships"
    __table_args__ = (
        ForeignKeyConstraint(
            ["source_docket_id", "company_id"],
            ["ip_docket_records.id", "ip_docket_records.company_id"],
            name="fk_ip_relationship_source_company",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["target_docket_id", "company_id"],
            ["ip_docket_records.id", "ip_docket_records.company_id"],
            name="fk_ip_relationship_target_company",
            ondelete="CASCADE",
        ),
        CheckConstraint(
            "source_docket_id <> target_docket_id",
            name="ck_ip_relationship_distinct_dockets",
        ),
        CheckConstraint(
            "effective_until IS NULL OR effective_until >= effective_from",
            name="ck_ip_relationship_effective_range",
        ),
        UniqueConstraint(
            "company_id",
            "source_docket_id",
            "target_docket_id",
            "relationship_kind",
            "effective_from",
            name="uq_ip_relationship_effective",
        ),
        Index("ix_ip_relationships_company_target", "company_id", "target_docket_id"),
        Index(
            "uq_ip_relationship_patent_owner",
            "id",
            "company_id",
            "source_docket_id",
            "target_docket_id",
            unique=True,
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(String(36), nullable=False)
    source_docket_id: Mapped[str] = mapped_column(String(36), nullable=False, index=True)
    target_docket_id: Mapped[str] = mapped_column(String(36), nullable=False, index=True)
    relationship_kind: Mapped[str] = mapped_column(String(40), nullable=False)
    effective_from: Mapped[date] = mapped_column(Date, nullable=False)
    effective_until: Mapped[date | None] = mapped_column(Date, nullable=True)
    source: Mapped[str] = mapped_column(String(120), nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )


class IpPatentPriorityDetail(Base):
    """Append-only evidence for canonical IP relationships, never a second edge owner."""

    __tablename__ = "ip_patent_priority_details"
    __table_args__ = (
        ForeignKeyConstraint(
            ["relationship_id", "company_id", "source_docket_id", "target_docket_id"],
            [
                "ip_relationships.id",
                "ip_relationships.company_id",
                "ip_relationships.source_docket_id",
                "ip_relationships.target_docket_id",
            ],
            name="fk_patent_priority_relationship_owner",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["supersedes_priority_id", "company_id", "source_docket_id"],
            [
                "ip_patent_priority_details.id",
                "ip_patent_priority_details.company_id",
                "ip_patent_priority_details.source_docket_id",
            ],
            name="fk_patent_priority_predecessor_owner",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["source_document_version_id", "company_id", "source_document_id"],
            [
                "ip_document_versions.id",
                "ip_document_versions.company_id",
                "ip_document_versions.document_id",
            ],
            name="fk_patent_priority_document_owner",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["created_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_patent_priority_actor_company",
            ondelete="RESTRICT",
        ),
        UniqueConstraint(
            "id", "company_id", "source_docket_id", name="uq_patent_priority_detail_owner"
        ),
        UniqueConstraint("company_id", "sequence", name="uq_patent_priority_sequence"),
        UniqueConstraint(
            "company_id", "supersedes_priority_id", name="uq_patent_priority_successor"
        ),
        CheckConstraint(
            "sequence > 0 AND application_version > 0 AND parent_version > 0 "
            "AND lifecycle_version >= 0 AND parent_lifecycle_version >= 0",
            name="ck_patent_priority_versions",
        ),
        CheckConstraint(
            "supersedes_priority_id IS NULL OR supersedes_priority_id <> id",
            name="ck_patent_priority_predecessor_distinct",
        ),
        CheckConstraint(
            "NOT withdrawn OR supersedes_priority_id IS NOT NULL",
            name="ck_patent_priority_withdrawal_predecessor",
        ),
        CheckConstraint(
            "length(source_sha256) = 64 AND length(fact_sha256) = 64",
            name="ck_patent_priority_hashes",
        ),
        Index(
            "ix_patent_priorities_company_source_sequence",
            "company_id",
            "source_docket_id",
            "sequence",
        ),
        Index(
            "ix_patent_priorities_company_target_sequence",
            "company_id",
            "target_docket_id",
            "sequence",
        ),
        Index(
            "ix_patent_priorities_relationship_owner",
            "relationship_id",
            "company_id",
            "source_docket_id",
            "target_docket_id",
        ),
        Index(
            "ix_patent_priorities_predecessor_owner",
            "supersedes_priority_id",
            "company_id",
            "source_docket_id",
        ),
        Index(
            "ix_patent_priorities_source_version",
            "source_document_version_id",
            "company_id",
            "source_document_id",
        ),
        Index("ix_patent_priorities_actor_company", "created_by_membership_id", "company_id"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(String(36), nullable=False)
    relationship_id: Mapped[str] = mapped_column(String(36), nullable=False)
    source_docket_id: Mapped[str] = mapped_column(String(36), nullable=False)
    target_docket_id: Mapped[str] = mapped_column(String(36), nullable=False)
    sequence: Mapped[int] = mapped_column(Integer, nullable=False)
    application_version: Mapped[int] = mapped_column(Integer, nullable=False)
    parent_version: Mapped[int] = mapped_column(Integer, nullable=False)
    lifecycle_version: Mapped[int] = mapped_column(Integer, nullable=False)
    parent_lifecycle_version: Mapped[int] = mapped_column(Integer, nullable=False)
    supersedes_priority_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    withdrawn: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False,
        server_default=false(),
    )
    review_flags_json: Mapped[list[str]] = mapped_column(JSON, nullable=False)
    source_document_id: Mapped[str] = mapped_column(String(36), nullable=False)
    source_document_version_id: Mapped[str] = mapped_column(String(36), nullable=False)
    source_sha256: Mapped[str] = mapped_column(String(64), nullable=False)
    fact_sha256: Mapped[str] = mapped_column(String(64), nullable=False)
    created_by_membership_id: Mapped[str] = mapped_column(String(36), nullable=False)
    reason: Mapped[str] = mapped_column(String(1000), nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )


class TrademarkInternationalRegistration(Base):
    """Type-specific Madrid record for an IR or one independently owned designation."""

    __tablename__ = "trademark_international_registrations"
    __table_args__ = (
        ForeignKeyConstraint(
            ["docket_id", "company_id"],
            ["ip_docket_records.id", "ip_docket_records.company_id"],
            name="fk_tm_international_docket_company",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["parent_registration_id", "company_id"],
            [
                "trademark_international_registrations.id",
                "trademark_international_registrations.company_id",
            ],
            name="fk_tm_international_parent_company",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["basic_application_id", "company_id"],
            ["trademark_applications.id", "trademark_applications.company_id"],
            name="fk_tm_international_basic_application_company",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["created_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_tm_international_creator_company",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["updated_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_tm_international_updater_company",
            ondelete="RESTRICT",
        ),
        UniqueConstraint("id", "company_id", name="uq_tm_international_id_company"),
        UniqueConstraint(
            "company_id",
            "docket_id",
            name="uq_tm_international_company_docket",
        ),
        Index(
            "uq_tm_international_company_ir_number",
            "company_id",
            "ir_number",
            unique=True,
            postgresql_where=text(
                "record_kind = 'international_registration' AND ir_number IS NOT NULL"
            ),
            sqlite_where=text(
                "record_kind = 'international_registration' AND ir_number IS NOT NULL"
            ),
        ),
        Index(
            "uq_tm_international_designation_member",
            "company_id",
            "parent_registration_id",
            "designated_member_code",
            "designation_effective_date",
            unique=True,
            postgresql_where=text("record_kind = 'international_designation'"),
            sqlite_where=text("record_kind = 'international_designation'"),
        ),
        Index(
            "ix_tm_international_company_parent",
            "company_id",
            "parent_registration_id",
        ),
        Index(
            "ix_tm_international_company_status",
            "company_id",
            "record_kind",
            "wipo_status",
            "national_status",
        ),
        CheckConstraint(
            "record_kind IN ('international_registration', 'international_designation')",
            name="ck_tm_international_record_kind",
        ),
        CheckConstraint(
            "direction IN ('outbound', 'inbound')",
            name="ck_tm_international_direction",
        ),
        CheckConstraint(
            "designation_kind IS NULL OR designation_kind IN ('original', 'subsequent')",
            name="ck_tm_international_designation_kind",
        ),
        CheckConstraint(
            "(record_kind = 'international_registration' AND parent_registration_id IS NULL "
            "AND designated_member_code IS NULL AND jurisdiction IS NULL "
            "AND designation_kind IS NULL AND designation_effective_date IS NULL "
            "AND national_status IS NULL) OR "
            "(record_kind = 'international_designation' AND parent_registration_id IS NOT NULL "
            "AND designated_member_code IS NOT NULL AND jurisdiction IS NOT NULL "
            "AND designation_kind IS NOT NULL AND designation_effective_date IS NOT NULL)",
            name="ck_tm_international_kind_fields",
        ),
        CheckConstraint(
            "record_kind = 'international_registration' OR basic_application_id IS NULL",
            name="ck_tm_international_basic_application_owner",
        ),
        CheckConstraint(
            "parent_registration_id IS NULL OR parent_registration_id <> id",
            name="ck_tm_international_parent_not_self",
        ),
        CheckConstraint("version > 0", name="ck_tm_international_version_positive"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(String(36), nullable=False)
    docket_id: Mapped[str] = mapped_column(String(36), nullable=False, index=True)
    record_kind: Mapped[str] = mapped_column(String(40), nullable=False)
    direction: Mapped[str] = mapped_column(String(16), nullable=False)
    parent_registration_id: Mapped[str | None] = mapped_column(
        String(36), nullable=True, index=True
    )
    basic_application_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    international_application_number: Mapped[str | None] = mapped_column(String(120), nullable=True)
    ir_number: Mapped[str | None] = mapped_column(String(120), nullable=True)
    wipo_reference: Mapped[str] = mapped_column(String(255), nullable=False)
    holder_name: Mapped[str] = mapped_column(String(500), nullable=False)
    mark_name: Mapped[str] = mapped_column(String(500), nullable=False)
    office_of_origin: Mapped[str | None] = mapped_column(String(120), nullable=True)
    designated_member_code: Mapped[str | None] = mapped_column(String(20), nullable=True)
    designated_office: Mapped[str | None] = mapped_column(String(120), nullable=True)
    jurisdiction: Mapped[str | None] = mapped_column(String(40), nullable=True)
    designation_kind: Mapped[str | None] = mapped_column(String(20), nullable=True)
    classes_json: Mapped[list[int]] = mapped_column(JSON, nullable=False, default=list)
    goods_services_json: Mapped[dict[str, str]] = mapped_column(JSON, nullable=False, default=dict)
    priority_claims_json: Mapped[list[dict[str, object]]] = mapped_column(
        JSON, nullable=False, default=list
    )
    form_kind: Mapped[str | None] = mapped_column(String(40), nullable=True)
    wipo_status: Mapped[str | None] = mapped_column(String(120), nullable=True)
    national_status: Mapped[str | None] = mapped_column(String(120), nullable=True)
    local_agent_name: Mapped[str | None] = mapped_column(String(500), nullable=True)
    source_url: Mapped[str] = mapped_column(String(800), nullable=False)
    source_reference: Mapped[str] = mapped_column(String(500), nullable=False)
    source_retrieved_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    application_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    international_registration_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    designation_effective_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    notification_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    publication_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    statement_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    dependency_end_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    renewal_due_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    version: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    created_by_membership_id: Mapped[str] = mapped_column(String(36), nullable=False)
    updated_by_membership_id: Mapped[str] = mapped_column(String(36), nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )


class IpRegistryLink(Base):
    """Tenant-owned match between one IP legal record and an office register."""

    __tablename__ = "ip_registry_links"
    __table_args__ = (
        ForeignKeyConstraint(
            ["docket_id", "company_id"],
            ["ip_docket_records.id", "ip_docket_records.company_id"],
            name="fk_ip_registry_link_docket_company",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["application_id", "company_id"],
            ["trademark_applications.id", "trademark_applications.company_id"],
            name="fk_ip_registry_link_application_company",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["proceeding_id", "company_id"],
            ["ip_proceedings.id", "ip_proceedings.company_id"],
            name="fk_ip_registry_link_proceeding_company",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["created_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_ip_registry_link_creator_company",
            ondelete="RESTRICT",
        ),
        CheckConstraint(
            "(application_id IS NOT NULL AND proceeding_id IS NULL) OR "
            "(application_id IS NULL AND proceeding_id IS NOT NULL)",
            name="ck_ip_registry_link_single_target",
        ),
        CheckConstraint(
            "match_status IN ('candidate', 'confirmed', 'mismatch', 'retired')",
            name="ck_ip_registry_link_match_status",
        ),
        CheckConstraint(
            "freshness_status IN ('never_succeeded', 'current', 'stale', 'failed', 'blocked')",
            name="ck_ip_registry_link_freshness_status",
        ),
        CheckConstraint(
            "match_confidence >= 0 AND match_confidence <= 1",
            name="ck_ip_registry_link_confidence",
        ),
        UniqueConstraint("id", "company_id", name="uq_ip_registry_link_id_company"),
        UniqueConstraint(
            "company_id",
            "docket_id",
            "provider_key",
            "office",
            "jurisdiction",
            "identifier_kind",
            "normalized_identifier",
            name="uq_ip_registry_link_identity",
        ),
        Index(
            "ix_ip_registry_links_company_freshness",
            "company_id",
            "freshness_status",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(String(36), nullable=False)
    docket_id: Mapped[str] = mapped_column(String(36), nullable=False, index=True)
    application_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    proceeding_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    provider_key: Mapped[str] = mapped_column(String(80), nullable=False, index=True)
    office: Mapped[str] = mapped_column(String(80), nullable=False)
    jurisdiction: Mapped[str] = mapped_column(String(40), nullable=False)
    identifier_kind: Mapped[str] = mapped_column(String(40), nullable=False)
    raw_identifier: Mapped[str] = mapped_column(String(160), nullable=False)
    normalized_identifier: Mapped[str] = mapped_column(String(160), nullable=False, index=True)
    source_url: Mapped[str] = mapped_column(String(800), nullable=False)
    match_status: Mapped[str] = mapped_column(String(24), nullable=False, default="candidate")
    match_confidence: Mapped[Decimal] = mapped_column(
        Numeric(5, 4), nullable=False, default=Decimal("0")
    )
    match_evidence_json: Mapped[dict] = mapped_column(JSON, nullable=False, default=dict)
    accepted_state_json: Mapped[dict] = mapped_column(JSON, nullable=False, default=dict)
    terms_version: Mapped[str | None] = mapped_column(String(80), nullable=True)
    capability_version: Mapped[str] = mapped_column(String(80), nullable=False)
    freshness_status: Mapped[str] = mapped_column(
        String(24), nullable=False, default="never_succeeded", index=True
    )
    last_attempted_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    last_successful_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    last_snapshot_id: Mapped[str | None] = mapped_column(String(36), nullable=True, index=True)
    last_normalized_hash: Mapped[str | None] = mapped_column(String(64), nullable=True)
    last_error_redacted: Mapped[str | None] = mapped_column(Text, nullable=True)
    version: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    created_by_membership_id: Mapped[str] = mapped_column(String(36), nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )


class IpRegistrySyncAttempt(Base):
    """Durable, idempotent evidence for one registry fetch or manual intake."""

    __tablename__ = "ip_registry_sync_attempts"
    __table_args__ = (
        ForeignKeyConstraint(
            ["link_id", "company_id"],
            ["ip_registry_links.id", "ip_registry_links.company_id"],
            name="fk_ip_registry_attempt_link_company",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["requested_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_ip_registry_attempt_requester_company",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["replay_of_attempt_id", "company_id"],
            ["ip_registry_sync_attempts.id", "ip_registry_sync_attempts.company_id"],
            name="fk_ip_registry_attempt_replay_company",
            ondelete="RESTRICT",
        ),
        CheckConstraint(
            "status IN ('pending', 'succeeded', 'no_change', 'failed', 'blocked')",
            name="ck_ip_registry_attempt_status",
        ),
        CheckConstraint(
            "response_class IN "
            "('success', 'no_change', 'authentication', 'rate_limit', 'parse_error', "
            "'provider_outage', 'configuration', 'policy', 'unknown')",
            name="ck_ip_registry_attempt_response_class",
        ),
        CheckConstraint("attempts > 0", name="ck_ip_registry_attempt_count"),
        CheckConstraint("cost_minor >= 0", name="ck_ip_registry_attempt_cost"),
        UniqueConstraint("id", "company_id", name="uq_ip_registry_attempt_id_company"),
        UniqueConstraint(
            "company_id",
            "link_id",
            "idempotency_key",
            name="uq_ip_registry_attempt_idempotency",
        ),
        UniqueConstraint(
            "company_id",
            "correlation_id",
            name="uq_ip_registry_attempt_correlation",
        ),
        Index(
            "ix_ip_registry_attempts_company_status",
            "company_id",
            "status",
            "created_at",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(String(36), nullable=False)
    link_id: Mapped[str] = mapped_column(String(36), nullable=False, index=True)
    provider_key: Mapped[str] = mapped_column(String(80), nullable=False, index=True)
    operation_kind: Mapped[str] = mapped_column(String(32), nullable=False)
    idempotency_key: Mapped[str] = mapped_column(String(120), nullable=False)
    correlation_id: Mapped[str] = mapped_column(String(64), nullable=False)
    status: Mapped[str] = mapped_column(String(24), nullable=False, default="pending", index=True)
    response_class: Mapped[str] = mapped_column(String(32), nullable=False, default="unknown")
    external_call: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False,
        server_default=false(),
    )
    attempts: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    replay_of_attempt_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    cost_minor: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    currency: Mapped[str] = mapped_column(String(8), nullable=False, default="INR")
    error_redacted: Mapped[str | None] = mapped_column(Text, nullable=True)
    metadata_json: Mapped[dict] = mapped_column(JSON, nullable=False, default=dict)
    requested_by_membership_id: Mapped[str] = mapped_column(String(36), nullable=False)
    started_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )


class IpRegistrySnapshot(Base):
    """Immutable raw and normalized IP-office observation."""

    __tablename__ = "ip_registry_snapshots"
    __table_args__ = (
        ForeignKeyConstraint(
            ["link_id", "company_id"],
            ["ip_registry_links.id", "ip_registry_links.company_id"],
            name="fk_ip_registry_snapshot_link_company",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["attempt_id", "company_id"],
            ["ip_registry_sync_attempts.id", "ip_registry_sync_attempts.company_id"],
            name="fk_ip_registry_snapshot_attempt_company",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["supersedes_snapshot_id", "company_id"],
            ["ip_registry_snapshots.id", "ip_registry_snapshots.company_id"],
            name="fk_ip_registry_snapshot_supersedes_company",
            ondelete="RESTRICT",
        ),
        CheckConstraint(
            "length(raw_sha256) = 64 AND length(normalized_sha256) = 64",
            name="ck_ip_registry_snapshot_hashes",
        ),
        CheckConstraint(
            "supersedes_snapshot_id IS NULL OR supersedes_snapshot_id <> id",
            name="ck_ip_registry_snapshot_supersedes_not_self",
        ),
        UniqueConstraint("id", "company_id", name="uq_ip_registry_snapshot_id_company"),
        UniqueConstraint("attempt_id", name="uq_ip_registry_snapshot_attempt"),
        UniqueConstraint(
            "company_id",
            "supersedes_snapshot_id",
            name="uq_ip_registry_snapshot_single_successor",
        ),
        UniqueConstraint(
            "company_id",
            "link_id",
            "normalized_sha256",
            "supersedes_snapshot_id",
            name="uq_ip_registry_snapshot_content_lineage",
        ),
        Index(
            "ix_ip_registry_snapshots_company_link_created",
            "company_id",
            "link_id",
            "created_at",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(String(36), nullable=False)
    link_id: Mapped[str] = mapped_column(String(36), nullable=False, index=True)
    attempt_id: Mapped[str] = mapped_column(String(36), nullable=False)
    source_url: Mapped[str] = mapped_column(String(800), nullable=False)
    source_retrieved_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    parser_version: Mapped[str] = mapped_column(String(80), nullable=False)
    schema_version: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    attribution_json: Mapped[dict] = mapped_column(JSON, nullable=False, default=dict)
    terms_version: Mapped[str | None] = mapped_column(String(80), nullable=True)
    raw_sha256: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    normalized_sha256: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    raw_json: Mapped[dict] = mapped_column(JSON, nullable=False)
    normalized_json: Mapped[dict] = mapped_column(JSON, nullable=False)
    supersedes_snapshot_id: Mapped[str | None] = mapped_column(
        String(36), nullable=True, index=True
    )
    correction_reason: Mapped[str | None] = mapped_column(String(500), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )


class IpRegistryDiff(Base):
    """One field-level decision connecting a registry snapshot to legal state."""

    __tablename__ = "ip_registry_diffs"
    __table_args__ = (
        ForeignKeyConstraint(
            ["snapshot_id", "company_id"],
            ["ip_registry_snapshots.id", "ip_registry_snapshots.company_id"],
            name="fk_ip_registry_diff_snapshot_company",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["resolved_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_ip_registry_diff_resolver_company",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["emitted_event_id", "company_id"],
            ["ip_docket_events.id", "ip_docket_events.company_id"],
            name="fk_ip_registry_diff_event_company",
            ondelete="RESTRICT",
        ),
        CheckConstraint(
            "change_kind IN ('added', 'changed', 'removed')",
            name="ck_ip_registry_diff_change_kind",
        ),
        CheckConstraint(
            "risk_level IN ('low', 'high')",
            name="ck_ip_registry_diff_risk",
        ),
        CheckConstraint(
            "resolution_status IN ('pending', 'accepted', 'rejected', 'mapped', 'deferred')",
            name="ck_ip_registry_diff_resolution",
        ),
        CheckConstraint(
            "deadline_recalculation_state IN ('not_applicable', 'required', 'proposed', 'blocked')",
            name="ck_ip_registry_diff_deadline_state",
        ),
        CheckConstraint("version > 0", name="ck_ip_registry_diff_version"),
        UniqueConstraint("id", "company_id", name="uq_ip_registry_diff_id_company"),
        UniqueConstraint("snapshot_id", "field_path", name="uq_ip_registry_diff_field"),
        Index(
            "ix_ip_registry_diffs_company_resolution",
            "company_id",
            "resolution_status",
            "risk_level",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(String(36), nullable=False)
    snapshot_id: Mapped[str] = mapped_column(String(36), nullable=False)
    field_path: Mapped[str] = mapped_column(String(500), nullable=False)
    change_kind: Mapped[str] = mapped_column(String(16), nullable=False)
    before_value_json: Mapped[object | None] = mapped_column(JSON, nullable=True)
    after_value_json: Mapped[object | None] = mapped_column(JSON, nullable=True)
    risk_level: Mapped[str] = mapped_column(String(16), nullable=False)
    risk_reasons_json: Mapped[list] = mapped_column(JSON, nullable=False, default=list)
    policy_version: Mapped[str] = mapped_column(String(80), nullable=False)
    resolution_status: Mapped[str] = mapped_column(
        String(24), nullable=False, default="pending", index=True
    )
    resolution_reason: Mapped[str | None] = mapped_column(String(1000), nullable=True)
    mapped_field_path: Mapped[str | None] = mapped_column(String(500), nullable=True)
    resolved_by_membership_id: Mapped[str | None] = mapped_column(
        String(36), nullable=True
    )
    resolved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    emitted_event_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    deadline_recalculation_state: Mapped[str] = mapped_column(
        String(24), nullable=False, default="not_applicable"
    )
    version: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )


class IpTrackedCaseLink(Base):
    """Reference-only IP link to canonical court/CNR tracking evidence."""

    __tablename__ = "ip_tracked_case_links"
    __table_args__ = (
        ForeignKeyConstraint(
            ["docket_id", "company_id"],
            ["ip_docket_records.id", "ip_docket_records.company_id"],
            name="fk_ip_tracked_case_link_docket_company",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["proceeding_id", "company_id"],
            ["ip_proceedings.id", "ip_proceedings.company_id"],
            name="fk_ip_tracked_case_link_proceeding_company",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["created_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_ip_tracked_case_link_creator_company",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["tracked_case_id", "company_id"],
            ["tracked_cases.id", "tracked_cases.company_id"],
            name="fk_ip_tracked_case_link_case_company",
            ondelete="RESTRICT",
        ),
        CheckConstraint(
            "link_status IN ('active', 'mismatch', 'retired')",
            name="ck_ip_tracked_case_link_status",
        ),
        UniqueConstraint("id", "company_id", name="uq_ip_tracked_case_link_id_company"),
        UniqueConstraint(
            "company_id",
            "docket_id",
            "proceeding_id",
            "tracked_case_id",
            name="uq_ip_tracked_case_reference",
        ),
        Index(
            "ix_ip_tracked_case_links_company_docket",
            "company_id",
            "docket_id",
            "link_status",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(String(36), nullable=False)
    docket_id: Mapped[str] = mapped_column(String(36), nullable=False, index=True)
    proceeding_id: Mapped[str] = mapped_column(String(36), nullable=False)
    tracked_case_id: Mapped[str] = mapped_column(String(36), nullable=False)
    link_status: Mapped[str] = mapped_column(String(24), nullable=False, default="active")
    purpose: Mapped[str] = mapped_column(String(120), nullable=False)
    evidence_reference: Mapped[str] = mapped_column(String(800), nullable=False)
    created_by_membership_id: Mapped[str] = mapped_column(String(36), nullable=False)
    version: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )


class IpJournalPublication(Base):
    """Immutable journal entry evidence used by watch and deadline workflows."""

    __tablename__ = "ip_journal_publications"
    __table_args__ = (
        ForeignKeyConstraint(
            ["application_id", "company_id"],
            ["trademark_applications.id", "trademark_applications.company_id"],
            name="fk_ip_journal_publication_application_company",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["supersedes_publication_id", "company_id"],
            ["ip_journal_publications.id", "ip_journal_publications.company_id"],
            name="fk_ip_journal_publication_supersedes_company",
            ondelete="RESTRICT",
        ),
        UniqueConstraint("id", "company_id", name="uq_ip_journal_publication_id_company"),
        UniqueConstraint(
            "company_id", "source_fingerprint", name="uq_ip_journal_publication_fingerprint"
        ),
        CheckConstraint(
            "publication_kind IN ('advertisement', 'correction', 'readvertisement')",
            name="ck_ip_journal_publication_kind",
        ),
        CheckConstraint(
            "source_status IN ('available', 'unavailable', 'stale')",
            name="ck_ip_journal_publication_source_status",
        ),
        CheckConstraint(
            "supersedes_publication_id IS NULL OR publication_kind <> 'advertisement'",
            name="ck_ip_journal_publication_supersession_kind",
        ),
        Index(
            "ix_ip_journal_publications_company_date",
            "company_id",
            "journal_date",
            "created_at",
        ),
        Index(
            "ix_ip_journal_publications_company_application",
            "company_id",
            "application_number",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(String(36), nullable=False)
    application_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    provider_key: Mapped[str] = mapped_column(String(80), nullable=False)
    journal_number: Mapped[str] = mapped_column(String(80), nullable=False)
    journal_date: Mapped[date] = mapped_column(Date, nullable=False)
    publication_kind: Mapped[str] = mapped_column(String(24), nullable=False)
    application_number: Mapped[str] = mapped_column(String(160), nullable=False)
    mark_text: Mapped[str | None] = mapped_column(String(500), nullable=True)
    device_reference: Mapped[str | None] = mapped_column(String(800), nullable=True)
    proprietor_name: Mapped[str | None] = mapped_column(String(500), nullable=True)
    office: Mapped[str] = mapped_column(String(80), nullable=False)
    jurisdiction: Mapped[str] = mapped_column(String(40), nullable=False)
    class_numbers_json: Mapped[list] = mapped_column(JSON, nullable=False, default=list)
    goods_services_json: Mapped[dict] = mapped_column(JSON, nullable=False, default=dict)
    publication_scope_json: Mapped[dict] = mapped_column(JSON, nullable=False, default=dict)
    source_url: Mapped[str] = mapped_column(String(800), nullable=False)
    source_page: Mapped[str | None] = mapped_column(String(80), nullable=True)
    source_status: Mapped[str] = mapped_column(String(24), nullable=False)
    source_retrieved_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    parser_version: Mapped[str] = mapped_column(String(80), nullable=False)
    attribution_json: Mapped[dict] = mapped_column(JSON, nullable=False, default=dict)
    raw_evidence_json: Mapped[dict] = mapped_column(JSON, nullable=False, default=dict)
    source_fingerprint: Mapped[str] = mapped_column(String(64), nullable=False)
    supersedes_publication_id: Mapped[str | None] = mapped_column(
        String(36), nullable=True
    )
    correction_reason: Mapped[str | None] = mapped_column(String(1000), nullable=True)
    ingestion_delay_hours: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )


class IpJournalIngestionRun(Base):
    __tablename__ = "ip_journal_ingestion_runs"
    __table_args__ = (
        ForeignKeyConstraint(
            ["requested_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_ip_journal_ingestion_actor_company",
            ondelete="RESTRICT",
        ),
        UniqueConstraint("id", "company_id", name="uq_ip_journal_ingestion_id_company"),
        UniqueConstraint(
            "company_id", "idempotency_key", name="uq_ip_journal_ingestion_idempotency"
        ),
        CheckConstraint(
            "status IN ('pending', 'succeeded', 'failed', 'paused_cost_quota')",
            name="ck_ip_journal_ingestion_status",
        ),
        CheckConstraint(
            "length(request_sha256) = 64",
            name="ck_ip_journal_ingestion_request_sha256",
        ),
        Index("ix_ip_journal_ingestion_company_created", "company_id", "created_at"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(String(36), nullable=False)
    provider_key: Mapped[str] = mapped_column(String(80), nullable=False)
    idempotency_key: Mapped[str] = mapped_column(String(120), nullable=False)
    request_sha256: Mapped[str] = mapped_column(String(64), nullable=False)
    status: Mapped[str] = mapped_column(String(32), nullable=False)
    external_call: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False,
        server_default=false(),
    )
    cost_minor: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    currency: Mapped[str] = mapped_column(String(3), nullable=False, default="INR")
    publications_seen: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    publications_created: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    hits_created: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    duplicate_hits: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    publication_ids_json: Mapped[list] = mapped_column(jsonb_type(), nullable=False, default=list)
    hit_ids_json: Mapped[list] = mapped_column(jsonb_type(), nullable=False, default=list)
    stale_source_alert: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False,
        server_default=false(),
    )
    error_redacted: Mapped[str | None] = mapped_column(String(1000), nullable=True)
    requested_by_membership_id: Mapped[str] = mapped_column(String(36), nullable=False)
    started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )


class IpWatchProfile(Base):
    __tablename__ = "ip_watch_profiles"
    __table_args__ = (
        ForeignKeyConstraint(
            ["docket_id", "company_id"],
            ["ip_docket_records.id", "ip_docket_records.company_id"],
            name="fk_ip_watch_profile_docket_company",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["created_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_ip_watch_profile_creator_company",
            ondelete="RESTRICT",
        ),
        UniqueConstraint("id", "company_id", name="uq_ip_watch_profile_id_company"),
        CheckConstraint(
            "frequency IN ('publication', 'daily', 'weekly', 'monthly')",
            name="ck_ip_watch_profile_frequency",
        ),
        CheckConstraint(
            "poll_status IN ('active', 'paused', 'paused_cost_quota', 'disabled')",
            name="ck_ip_watch_profile_poll_status",
        ),
        CheckConstraint("version > 0", name="ck_ip_watch_profile_version"),
        Index("ix_ip_watch_profiles_company_poll", "company_id", "poll_status", "next_poll_at"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(String(36), nullable=False)
    docket_id: Mapped[str] = mapped_column(String(36), nullable=False)
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    provider_key: Mapped[str] = mapped_column(String(80), nullable=False, default="manual-journal")
    word_terms_json: Mapped[list] = mapped_column(JSON, nullable=False, default=list)
    phonetic_terms_json: Mapped[list] = mapped_column(JSON, nullable=False, default=list)
    device_references_json: Mapped[list] = mapped_column(JSON, nullable=False, default=list)
    class_numbers_json: Mapped[list] = mapped_column(JSON, nullable=False, default=list)
    proprietor_terms_json: Mapped[list] = mapped_column(JSON, nullable=False, default=list)
    jurisdictions_json: Mapped[list] = mapped_column(JSON, nullable=False, default=list)
    frequency: Mapped[str] = mapped_column(String(24), nullable=False)
    recipient_membership_ids_json: Mapped[list] = mapped_column(JSON, nullable=False, default=list)
    max_cost_minor_per_period: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    spent_cost_minor_in_period: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    cost_currency: Mapped[str] = mapped_column(String(3), nullable=False, default="INR")
    poll_status: Mapped[str] = mapped_column(String(32), nullable=False, default="active")
    pause_reason: Mapped[str | None] = mapped_column(String(500), nullable=True)
    last_polled_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    next_poll_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    criteria_version: Mapped[str] = mapped_column(String(80), nullable=False)
    version: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    created_by_membership_id: Mapped[str] = mapped_column(String(36), nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )


class IpWatchHit(Base):
    __tablename__ = "ip_watch_hits"
    __table_args__ = (
        ForeignKeyConstraint(
            ["profile_id", "company_id"],
            ["ip_watch_profiles.id", "ip_watch_profiles.company_id"],
            name="fk_ip_watch_hit_profile_company",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["publication_id", "company_id"],
            ["ip_journal_publications.id", "ip_journal_publications.company_id"],
            name="fk_ip_watch_hit_publication_company",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["duplicate_of_hit_id", "company_id"],
            ["ip_watch_hits.id", "ip_watch_hits.company_id"],
            name="fk_ip_watch_hit_duplicate_company",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["reviewed_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_ip_watch_hit_reviewer_company",
            ondelete="RESTRICT",
        ),
        UniqueConstraint("id", "company_id", name="uq_ip_watch_hit_id_company"),
        UniqueConstraint("company_id", "profile_id", "publication_id", name="uq_ip_watch_hit"),
        CheckConstraint(
            "disposition IN ('new', 'reviewing', 'relevant', 'not_relevant', 'monitor', "
            "'client_instruction', 'enforcement_opened', 'closed')",
            name="ck_ip_watch_hit_disposition",
        ),
        CheckConstraint("version > 0", name="ck_ip_watch_hit_version"),
        Index("ix_ip_watch_hits_company_disposition", "company_id", "disposition", "hit_date"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(String(36), nullable=False)
    profile_id: Mapped[str] = mapped_column(String(36), nullable=False, index=True)
    publication_id: Mapped[str] = mapped_column(String(36), nullable=False)
    duplicate_of_hit_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    compared_mark_json: Mapped[dict] = mapped_column(JSON, nullable=False, default=dict)
    candidate_mark_json: Mapped[dict] = mapped_column(JSON, nullable=False, default=dict)
    classes_goods_json: Mapped[dict] = mapped_column(JSON, nullable=False, default=dict)
    similarity_evidence_json: Mapped[dict] = mapped_column(JSON, nullable=False, default=dict)
    ai_advisory: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False,
        server_default=false(),
    )
    advisory_notice: Mapped[str] = mapped_column(String(500), nullable=False)
    source_url: Mapped[str] = mapped_column(String(800), nullable=False)
    source_status: Mapped[str] = mapped_column(String(24), nullable=False)
    source_snapshot_json: Mapped[dict] = mapped_column(JSON, nullable=False, default=dict)
    hit_date: Mapped[date] = mapped_column(Date, nullable=False)
    stale_source_alert: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False,
        server_default=false(),
    )
    deadline_confirmation_state: Mapped[str] = mapped_column(
        String(32), nullable=False, default="pending_confirmation"
    )
    disposition: Mapped[str] = mapped_column(String(32), nullable=False, default="new")
    disposition_reason: Mapped[str | None] = mapped_column(String(2000), nullable=True)
    reviewed_by_membership_id: Mapped[str | None] = mapped_column(
        String(36), nullable=True
    )
    reviewed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    reviewer_decision_json: Mapped[dict] = mapped_column(JSON, nullable=False, default=dict)
    version: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )


class IpWatchHandoff(Base):
    __tablename__ = "ip_watch_handoffs"
    __table_args__ = (
        ForeignKeyConstraint(
            ["hit_id", "company_id"],
            ["ip_watch_hits.id", "ip_watch_hits.company_id"],
            name="fk_ip_watch_handoff_hit_company",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["created_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_ip_watch_handoff_actor_company",
            ondelete="RESTRICT",
        ),
        UniqueConstraint("id", "company_id", name="uq_ip_watch_handoff_id_company"),
        UniqueConstraint("company_id", "hit_id", "handoff_kind", name="uq_ip_watch_handoff_kind"),
        CheckConstraint(
            "handoff_kind IN ('opposition', 'enforcement_matter', 'task', 'deadline', "
            "'client_report_item')",
            name="ck_ip_watch_handoff_kind",
        ),
        CheckConstraint(
            "status IN ('pending', 'completed', 'failed')",
            name="ck_ip_watch_handoff_status",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(String(36), nullable=False)
    hit_id: Mapped[str] = mapped_column(String(36), nullable=False, index=True)
    handoff_kind: Mapped[str] = mapped_column(String(40), nullable=False)
    status: Mapped[str] = mapped_column(String(24), nullable=False, default="pending")
    target_type: Mapped[str | None] = mapped_column(String(80), nullable=True)
    target_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    source_snapshot_json: Mapped[dict] = mapped_column(JSON, nullable=False, default=dict)
    reviewer_decision_json: Mapped[dict] = mapped_column(JSON, nullable=False, default=dict)
    request_json: Mapped[dict] = mapped_column(JSON, nullable=False, default=dict)
    error_redacted: Mapped[str | None] = mapped_column(String(1000), nullable=True)
    created_by_membership_id: Mapped[str] = mapped_column(String(36), nullable=False)
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )


class IpWorkspaceConfiguration(Base):
    __tablename__ = "ip_workspace_configurations"
    __table_args__ = (
        ForeignKeyConstraint(
            ["updated_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_ip_workspace_config_updater_company",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["provider_terms_accepted_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_ip_workspace_config_terms_actor_company",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["escalation_owner_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_ip_workspace_config_escalation_owner_company",
            ondelete="RESTRICT",
        ),
        UniqueConstraint("id", "company_id", name="uq_ip_workspace_config_id_company"),
        UniqueConstraint("company_id", name="uq_ip_workspace_config_company"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"), nullable=False
    )
    version: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    enabled_asset_types_json: Mapped[list] = mapped_column(JSON, nullable=False, default=list)
    jurisdictions_json: Mapped[list] = mapped_column(JSON, nullable=False, default=list)
    offices_json: Mapped[list] = mapped_column(JSON, nullable=False, default=list)
    timezone: Mapped[str] = mapped_column(String(64), nullable=False)
    holiday_calendar_key: Mapped[str] = mapped_column(String(120), nullable=False)
    working_day_policy_json: Mapped[dict] = mapped_column(JSON, nullable=False, default=dict)
    document_taxonomy_version: Mapped[str] = mapped_column(String(80), nullable=False)
    event_catalog_version: Mapped[str] = mapped_column(String(80), nullable=False)
    deadline_rule_versions_json: Mapped[dict] = mapped_column(JSON, nullable=False, default=dict)
    notification_channels_json: Mapped[list] = mapped_column(JSON, nullable=False, default=list)
    renewal_reminder_policy_json: Mapped[dict] = mapped_column(
        JSON, nullable=False, default=dict, server_default="{}"
    )
    critical_event_policy_json: Mapped[dict] = mapped_column(JSON, nullable=False, default=dict)
    escalation_owner_membership_id: Mapped[str] = mapped_column(
        String(36), nullable=False
    )
    provider_keys_json: Mapped[list] = mapped_column(JSON, nullable=False, default=list)
    provider_terms_version: Mapped[str | None] = mapped_column(String(80), nullable=True)
    provider_terms_accepted_by_membership_id: Mapped[str | None] = mapped_column(
        String(36), nullable=True
    )
    provider_terms_accepted_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    enabled_automations_json: Mapped[list] = mapped_column(JSON, nullable=False, default=list)
    workspace_enabled: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False,
        server_default=false(),
    )
    updated_by_membership_id: Mapped[str] = mapped_column(String(36), nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )


    @property
    def renewal_reminder_cadence_days(self) -> int:
        return (self.renewal_reminder_policy_json or {}).get("cadence_days", 1)

    @property
    def renewal_reminder_delivery_time(self) -> str:
        return (self.renewal_reminder_policy_json or {}).get("delivery_time", "09:00")


class IpWorkspaceTestResult(Base):
    __tablename__ = "ip_workspace_test_results"
    __table_args__ = (
        ForeignKeyConstraint(
            ["configuration_id", "company_id"],
            ["ip_workspace_configurations.id", "ip_workspace_configurations.company_id"],
            name="fk_ip_workspace_test_config_company",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["performed_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_ip_workspace_test_actor_company",
            ondelete="RESTRICT",
        ),
        Index(
            "ix_ip_workspace_tests_company_config",
            "company_id",
            "configuration_id",
            "config_version",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(String(36), nullable=False)
    configuration_id: Mapped[str] = mapped_column(String(36), nullable=False, index=True)
    config_version: Mapped[int] = mapped_column(Integer, nullable=False)
    test_kind: Mapped[str] = mapped_column(String(40), nullable=False)
    feature_id: Mapped[str | None] = mapped_column(String(80), nullable=True)
    provider_key: Mapped[str | None] = mapped_column(String(80), nullable=True)
    status: Mapped[str] = mapped_column(String(24), nullable=False)
    failure_code: Mapped[str | None] = mapped_column(String(80), nullable=True)
    details_json: Mapped[dict] = mapped_column(JSON, nullable=False, default=dict)
    performed_by_membership_id: Mapped[str] = mapped_column(String(36), nullable=False)
    performed_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )


class IpDocumentTaxonomyEntry(Base):
    """Tenant-owned controlled vocabulary for IP documents."""

    __tablename__ = "ip_document_taxonomy_entries"
    __table_args__ = (
        ForeignKeyConstraint(
            ["updated_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_ip_doc_taxonomy_updater_company",
            ondelete="RESTRICT",
        ),
        UniqueConstraint("id", "company_id", name="uq_ip_doc_taxonomy_id_company"),
        UniqueConstraint("company_id", "key", name="uq_ip_doc_taxonomy_company_key"),
        CheckConstraint("version > 0", name="ck_ip_doc_taxonomy_version_positive"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"), nullable=False
    )
    key: Mapped[str] = mapped_column(String(80), nullable=False)
    label: Mapped[str] = mapped_column(String(160), nullable=False)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    sort_order: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    is_seeded: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False,
        server_default=false(),
    )
    is_active: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True,
        server_default=true(),
    )
    version: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    updated_by_membership_id: Mapped[str] = mapped_column(String(36), nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )


class IpDocumentTaxonomyAlias(Base):
    """Normalized import/search alias resolving to one tenant taxonomy entry."""

    __tablename__ = "ip_document_taxonomy_aliases"
    __table_args__ = (
        ForeignKeyConstraint(
            ["taxonomy_entry_id", "company_id"],
            ["ip_document_taxonomy_entries.id", "ip_document_taxonomy_entries.company_id"],
            name="fk_ip_doc_taxonomy_alias_entry_company",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["created_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_ip_doc_taxonomy_alias_creator_company",
            ondelete="RESTRICT",
        ),
        UniqueConstraint("company_id", "normalized_alias", name="uq_ip_doc_taxonomy_alias_company"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(String(36), nullable=False)
    taxonomy_entry_id: Mapped[str] = mapped_column(String(36), nullable=False)
    alias: Mapped[str] = mapped_column(String(160), nullable=False)
    normalized_alias: Mapped[str] = mapped_column(String(160), nullable=False)
    source: Mapped[str] = mapped_column(String(40), nullable=False, default="tenant")
    created_by_membership_id: Mapped[str] = mapped_column(String(36), nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )


class IpDocument(Base):
    """Stable document identity; binary content is held by immutable versions."""

    __tablename__ = "ip_documents"
    __table_args__ = (
        ForeignKeyConstraint(
            ["taxonomy_entry_id", "company_id"],
            ["ip_document_taxonomy_entries.id", "ip_document_taxonomy_entries.company_id"],
            name="fk_ip_document_taxonomy_company",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["created_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_ip_document_creator_company",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["retired_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_ip_document_retired_by_company",
            ondelete="RESTRICT",
        ),
        UniqueConstraint("id", "company_id", name="uq_ip_document_id_company"),
        CheckConstraint("current_version > 0", name="ck_ip_document_current_version_positive"),
        CheckConstraint(
            "confidentiality IN ('internal', 'confidential', 'restricted')",
            name="ck_ip_document_confidentiality",
        ),
        CheckConstraint(
            "(retired_at IS NULL AND retired_by_membership_id IS NULL"
            " AND retirement_reason IS NULL)"
            " OR (retired_at IS NOT NULL AND retired_by_membership_id IS NOT NULL"
            " AND retirement_reason IS NOT NULL)",
            name="ck_ip_document_retirement_complete",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True
    )
    taxonomy_entry_id: Mapped[str] = mapped_column(String(36), nullable=False)
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    confidentiality: Mapped[str] = mapped_column(String(24), nullable=False, default="internal")
    is_privileged: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False,
        server_default=false(),
    )
    current_version: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    created_by_membership_id: Mapped[str] = mapped_column(String(36), nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )
    # Retirement withdraws the document from pickers, validators and current
    # lists; it never deletes the document, its versions, links or bytes.
    retired_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    retired_by_membership_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    retirement_reason: Mapped[str | None] = mapped_column(String(1000), nullable=True)


class IpDocumentVersion(Base):
    """Immutable binary identity and processing evidence for an IP document version."""

    __tablename__ = "ip_document_versions"
    __table_args__ = (
        ForeignKeyConstraint(
            ["document_id", "company_id"],
            ["ip_documents.id", "ip_documents.company_id"],
            name="fk_ip_document_version_document_company",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["uploaded_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_ip_document_version_uploader_company",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["locked_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_ip_document_version_locker_company",
            ondelete="RESTRICT",
        ),
        UniqueConstraint("id", "company_id", name="uq_ip_document_version_id_company"),
        UniqueConstraint(
            "id",
            "company_id",
            "document_id",
            name="uq_ip_document_version_id_company_document",
        ),
        UniqueConstraint("document_id", "version", name="uq_ip_document_version_number"),
        UniqueConstraint("storage_key", name="uq_ip_document_version_storage_key"),
        CheckConstraint("version > 0", name="ck_ip_document_version_positive"),
        CheckConstraint("size_bytes >= 0", name="ck_ip_document_version_size_nonnegative"),
        CheckConstraint("length(sha256_hex) = 64", name="ck_ip_document_version_sha256_length"),
        CheckConstraint(
            "extracted_char_count >= 0",
            name="ck_ip_document_version_extracted_chars_nonnegative",
        ),
        CheckConstraint(
            "ocr_quality_score IS NULL OR (ocr_quality_score >= 0 AND ocr_quality_score <= 1)",
            name="ck_ip_document_version_ocr_quality_range",
        ),
        CheckConstraint(
            "state IN ('draft', 'review', 'approved', 'filed', 'served', 'accepted', "
            "'rejected', 'superseded')",
            name="ck_ip_document_version_state",
        ),
        CheckConstraint(
            "(state IN ('approved', 'filed') AND locked_at IS NOT NULL "
            "AND locked_by_membership_id IS NOT NULL) OR "
            "(state NOT IN ('approved', 'filed'))",
            name="ck_ip_document_version_approval_lock",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(String(36), nullable=False, index=True)
    document_id: Mapped[str] = mapped_column(String(36), nullable=False)
    version: Mapped[int] = mapped_column(Integer, nullable=False)
    original_filename: Mapped[str] = mapped_column(String(255), nullable=False)
    display_name: Mapped[str] = mapped_column(String(255), nullable=False)
    storage_key: Mapped[str] = mapped_column(String(500), nullable=False)
    content_type: Mapped[str | None] = mapped_column(String(255), nullable=True)
    size_bytes: Mapped[int] = mapped_column(BigInteger, nullable=False)
    sha256_hex: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    processing_status: Mapped[str] = mapped_column(
        String(24), nullable=False, default=DocumentProcessingStatus.PENDING
    )
    extracted_char_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    extraction_error: Mapped[str | None] = mapped_column(Text, nullable=True)
    extracted_text: Mapped[str | None] = mapped_column(Text, nullable=True)
    processed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    ocr_quality_score: Mapped[float | None] = mapped_column(Float, nullable=True)
    state: Mapped[str] = mapped_column(String(24), nullable=False, default="draft")
    uploaded_by_membership_id: Mapped[str] = mapped_column(String(36), nullable=False)
    locked_by_membership_id: Mapped[str | None] = mapped_column(
        String(36), nullable=True
    )
    locked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )


class IpDocumentLink(Base):
    """Typed, tenant-safe links without duplicating an IP document binary."""

    __tablename__ = "ip_document_links"
    __table_args__ = (
        ForeignKeyConstraint(
            ["document_id", "company_id"],
            ["ip_documents.id", "ip_documents.company_id"],
            name="fk_ip_document_link_document_company",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["version_id", "company_id", "document_id"],
            [
                "ip_document_versions.id",
                "ip_document_versions.company_id",
                "ip_document_versions.document_id",
            ],
            name="fk_ip_document_link_version_company",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["docket_id", "company_id"],
            ["ip_docket_records.id", "ip_docket_records.company_id"],
            name="fk_ip_document_link_docket_company",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["application_id", "company_id"],
            ["trademark_applications.id", "trademark_applications.company_id"],
            name="fk_ip_document_link_application_company",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["proceeding_id", "company_id"],
            ["ip_proceedings.id", "ip_proceedings.company_id"],
            name="fk_ip_document_link_proceeding_company",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["event_id", "company_id"],
            ["ip_docket_events.id", "ip_docket_events.company_id"],
            name="fk_ip_document_link_event_company",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["deadline_id", "company_id"],
            ["ip_deadlines.id", "ip_deadlines.company_id"],
            name="fk_ip_document_link_deadline_company",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["created_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_ip_document_link_creator_company",
            ondelete="RESTRICT",
        ),
        UniqueConstraint(
            "document_id", "target_type", "target_id", name="uq_ip_document_link_target"
        ),
        CheckConstraint(
            "(CASE WHEN docket_id IS NOT NULL THEN 1 ELSE 0 END + "
            "CASE WHEN application_id IS NOT NULL THEN 1 ELSE 0 END + "
            "CASE WHEN proceeding_id IS NOT NULL THEN 1 ELSE 0 END + "
            "CASE WHEN event_id IS NOT NULL THEN 1 ELSE 0 END + "
            "CASE WHEN deadline_id IS NOT NULL THEN 1 ELSE 0 END) = 1",
            name="ck_ip_document_link_exactly_one_target",
        ),
        CheckConstraint(
            "CASE target_type "
            "WHEN 'docket' THEN CASE WHEN docket_id = target_id THEN 1 ELSE 0 END "
            "WHEN 'application' THEN CASE WHEN application_id = target_id THEN 1 ELSE 0 END "
            "WHEN 'proceeding' THEN CASE WHEN proceeding_id = target_id THEN 1 ELSE 0 END "
            "WHEN 'event' THEN CASE WHEN event_id = target_id THEN 1 ELSE 0 END "
            "WHEN 'deadline' THEN CASE WHEN deadline_id = target_id THEN 1 ELSE 0 END "
            "ELSE 0 END = 1",
            name="ck_ip_document_link_target_consistent",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(String(36), nullable=False, index=True)
    document_id: Mapped[str] = mapped_column(String(36), nullable=False)
    version_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    target_type: Mapped[str] = mapped_column(String(24), nullable=False)
    target_id: Mapped[str] = mapped_column(String(36), nullable=False)
    docket_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    application_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    proceeding_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    event_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    deadline_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    created_by_membership_id: Mapped[str] = mapped_column(String(36), nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )


class IpTrademarkParticularVersion(Base):
    __tablename__ = "ip_trademark_particular_versions"
    __table_args__ = (
        ForeignKeyConstraint(
            ["docket_id", "company_id"],
            ["ip_docket_records.id", "ip_docket_records.company_id"],
            name="fk_ip_tm_version_docket_company",
            ondelete="CASCADE",
        ),
        # Two hops below companies (companies -> ip_docket_records -> versions):
        # DEFERRABLE INITIALLY DEFERRED keeps standalone membership deletes
        # refused (NO ACTION) while letting whole-firm DELETE FROM companies
        # finish its hop-2 cascade on PostgreSQL before the FK check runs.
        ForeignKeyConstraint(
            ["created_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_ip_tm_version_creator_company",
            ondelete="NO ACTION",
            deferrable=True,
            initially="DEFERRED",
        ),
        UniqueConstraint("docket_id", "version", name="uq_ip_tm_docket_version"),
        Index("ix_ip_tm_versions_company_docket", "company_id", "docket_id"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(String(36), nullable=False)
    docket_id: Mapped[str] = mapped_column(String(36), nullable=False)
    version: Mapped[int] = mapped_column(Integer, nullable=False)
    form_key: Mapped[str] = mapped_column(String(80), nullable=False)
    form_version: Mapped[str] = mapped_column(String(40), nullable=False)
    mark_kind: Mapped[str] = mapped_column(String(40), nullable=False)
    representation_json: Mapped[dict] = mapped_column(jsonb_type(), nullable=False)
    classes_json: Mapped[list] = mapped_column(jsonb_type(), nullable=False)
    use_priority_json: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    parties_json: Mapped[list] = mapped_column(jsonb_type(), nullable=False)
    agent_json: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    filing_manifest_json: Mapped[list] = mapped_column(JSON, nullable=False)
    readiness_status: Mapped[str] = mapped_column(String(24), nullable=False)
    readiness_errors_json: Mapped[list] = mapped_column(JSON, nullable=False)
    created_by_membership_id: Mapped[str | None] = mapped_column(
        String(36), nullable=True
    )
    finalized_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )


class IpPortfolioRenewalSeries(Base):
    """Persisted source-date cadence, never a legal deadline or delivery queue."""

    __tablename__ = "ip_portfolio_renewal_series"
    __table_args__ = (
        UniqueConstraint("company_id", "docket_id", name="uq_ip_renewal_series_docket"),
        UniqueConstraint("id", "company_id", "docket_id", name="uq_ip_renewal_series_scope"),
        ForeignKeyConstraint(
            ["docket_id", "company_id"],
            ["ip_docket_records.id", "ip_docket_records.company_id"],
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["docket_id", "source_version"],
            [
                "ip_trademark_particular_versions.docket_id",
                "ip_trademark_particular_versions.version",
            ],
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["recipient_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            ondelete="RESTRICT",
        ),
        CheckConstraint(
            "generation > 0 AND (cadence_days IS NULL OR cadence_days BETWEEN 1 AND 31) "
            "AND ((policy_error IS NULL AND timezone IS NOT NULL AND cadence_days IS NOT NULL "
            "AND delivery_time IS NOT NULL) OR (policy_error IS NOT NULL "
            "AND next_reminder_at IS NULL AND reconcile_after IS NOT NULL))",
            name="ck_ip_renewal_series_policy",
        ),
        ForeignKeyConstraint(
            ["company_id", "last_delivery_key"],
            [
                "notification_delivery_intents.company_id",
                "notification_delivery_intents.idempotency_key",
            ],
            ondelete="RESTRICT",
        ),
        Index("ix_ip_renewal_series_due", "next_reminder_at", "company_id", "id"),
        Index("ix_ip_renewal_series_retry", "reconcile_after", "company_id", "id"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(String(36), nullable=False)
    docket_id: Mapped[str] = mapped_column(String(36), nullable=False)
    source_version: Mapped[int] = mapped_column(Integer, nullable=False)
    generation: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    due_on: Mapped[date] = mapped_column(Date, nullable=False)
    start_on: Mapped[date] = mapped_column(Date, nullable=False)
    recipient_membership_id: Mapped[str] = mapped_column(String(36), nullable=False)
    timezone: Mapped[str | None] = mapped_column(String(64), nullable=True)
    cadence_days: Mapped[int | None] = mapped_column(Integer, nullable=True)
    delivery_time: Mapped[str | None] = mapped_column(String(5), nullable=True)
    policy_version: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    last_delivery_key: Mapped[str | None] = mapped_column(String(64), nullable=True)
    policy_error: Mapped[str | None] = mapped_column(String(80), nullable=True)
    reconcile_after: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    next_reminder_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    cancelled_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    cancellation_reason: Mapped[str | None] = mapped_column(String(80), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow, onupdate=utcnow
    )


class IpPortfolioRenewalOccurrence(Base):
    """Immutable occurrence identity linked to the canonical delivery owner."""

    __tablename__ = "ip_portfolio_renewal_occurrences"
    __table_args__ = (
        UniqueConstraint("series_id", "generation", "local_on", name="uq_ip_renewal_occurrence"),
        ForeignKeyConstraint(
            ["series_id", "company_id", "docket_id"],
            [
                "ip_portfolio_renewal_series.id",
                "ip_portfolio_renewal_series.company_id",
                "ip_portfolio_renewal_series.docket_id",
            ],
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["docket_id", "source_version"],
            [
                "ip_trademark_particular_versions.docket_id",
                "ip_trademark_particular_versions.version",
            ],
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["recipient_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["company_id", "delivery_key"],
            [
                "notification_delivery_intents.company_id",
                "notification_delivery_intents.idempotency_key",
            ],
            ondelete="RESTRICT",
        ),
        CheckConstraint("generation > 0", name="ck_ip_renewal_occurrence_generation"),
        Index("ix_ip_renewal_occurrence_history", "company_id", "docket_id", "local_on"),
        Index("ix_ip_renewal_occurrence_delivery", "company_id", "delivery_key"),
        Index(
            "ix_ip_renewal_occurrence_current",
            "company_id",
            "docket_id",
            "source_version",
            "generation",
            "local_on",
            "created_at",
            "id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(String(36), nullable=False)
    docket_id: Mapped[str] = mapped_column(String(36), nullable=False)
    series_id: Mapped[str] = mapped_column(String(36), nullable=False)
    generation: Mapped[int] = mapped_column(Integer, nullable=False)
    source_version: Mapped[int] = mapped_column(Integer, nullable=False)
    recipient_membership_id: Mapped[str] = mapped_column(String(36), nullable=False)
    due_on: Mapped[date] = mapped_column(Date, nullable=False)
    local_on: Mapped[date] = mapped_column(Date, nullable=False)
    scheduled_for: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    delivery_key: Mapped[str | None] = mapped_column(String(64), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow
    )


class CompanyNoticeIpLink(Base):
    __tablename__ = "company_notice_ip_links"
    __table_args__ = (
        ForeignKeyConstraint(
            ["docket_id", "company_id"],
            ["ip_docket_records.id", "ip_docket_records.company_id"],
            name="fk_notice_ip_link_docket_company",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["notice_id", "company_id"],
            ["company_notices.id", "company_notices.company_id"],
            name="fk_notice_ip_link_notice_company",
            ondelete="CASCADE",
        ),
        UniqueConstraint("notice_id", "docket_id", name="uq_notice_ip_link"),
        Index("ix_notice_ip_links_company", "company_id"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(String(36), nullable=False)
    docket_id: Mapped[str] = mapped_column(String(36), nullable=False)
    notice_id: Mapped[str] = mapped_column(String(36), nullable=False)
    link_kind: Mapped[str] = mapped_column(String(40), nullable=False)
    accepted_effect: Mapped[str | None] = mapped_column(String(80), nullable=True)
    created_by_membership_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )


class IpEvidenceCandidate(Base):
    """Reviewable projection of existing evidence into an IP docket.

    The source row remains owned by Notice, Communication, Drive, or Matter
    Attachment.  This table is only the permission-scoped triage/link record;
    it never copies document bodies or provider credentials.
    """

    __tablename__ = "ip_evidence_candidates"
    __table_args__ = (
        ForeignKeyConstraint(
            ["docket_id", "company_id"],
            ["ip_docket_records.id", "ip_docket_records.company_id"],
            name="fk_ip_evidence_candidate_docket_company",
            ondelete="CASCADE",
        ),
        # Two hops below companies (companies -> ip_docket_records -> candidates):
        # DEFERRABLE INITIALLY DEFERRED keeps standalone membership deletes
        # refused (NO ACTION) while letting whole-firm DELETE FROM companies
        # finish its hop-2 cascade on PostgreSQL before the FK check runs.
        ForeignKeyConstraint(
            ["reviewed_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_ip_evidence_candidate_reviewer_company",
            ondelete="NO ACTION",
            deferrable=True,
            initially="DEFERRED",
        ),
        UniqueConstraint(
            "company_id",
            "docket_id",
            "source_type",
            "source_id",
            name="uq_ip_evidence_candidate_source",
        ),
        Index(
            "ix_ip_evidence_candidates_company_status",
            "company_id",
            "status",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(String(36), nullable=False)
    docket_id: Mapped[str] = mapped_column(String(36), nullable=False, index=True)
    source_type: Mapped[str] = mapped_column(String(40), nullable=False)
    source_id: Mapped[str] = mapped_column(String(120), nullable=False)
    source_fingerprint: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    evidence_kind: Mapped[str] = mapped_column(String(40), nullable=False)
    suggested_link_kind: Mapped[str] = mapped_column(String(40), nullable=False)
    status: Mapped[str] = mapped_column(String(24), nullable=False, default="needs_review")
    accepted_effect: Mapped[str | None] = mapped_column(String(80), nullable=True)
    duplicate_of_candidate_id: Mapped[str | None] = mapped_column(
        ForeignKey("ip_evidence_candidates.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    metadata_json: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    reviewed_by_membership_id: Mapped[str | None] = mapped_column(
        String(36), nullable=True
    )
    reviewed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )


class IpDeadlineCoverage(Base):
    __tablename__ = "ip_deadline_coverages"
    __table_args__ = (
        CheckConstraint(
            "replacement_decision IN ('none', 'pending', 'accepted', 'rejected')",
            name="ck_ip_coverage_replacement_decision",
        ),
        CheckConstraint(
            "replacement_decision <> 'pending' OR pending_replacement_membership_id IS NOT NULL",
            name="ck_ip_coverage_pending_has_subject",
        ),
        CheckConstraint(
            "emergency_until IS NULL OR emergency_escalation_membership_id IS NOT NULL",
            name="ck_ip_coverage_emergency_is_time_boxed",
        ),
        ForeignKeyConstraint(
            ["docket_id", "company_id"],
            ["ip_docket_records.id", "ip_docket_records.company_id"],
            name="fk_ip_deadline_coverage_docket_company",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["matter_deadline_id", "company_id"],
            ["matter_deadlines.id", "matter_deadlines.company_id"],
            name="fk_ip_deadline_coverages_matter_deadline_company",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["pending_replacement_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_ip_coverage_pending_replacement_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        ForeignKeyConstraint(
            ["emergency_escalation_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_ip_coverage_emergency_escalation_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        UniqueConstraint("docket_id", "matter_deadline_id", name="uq_ip_deadline_coverage"),
        Index("ix_ip_deadline_coverage_company", "company_id"),
        Index(
            "ix_fk_ip_deadline_coverages_emergency_escal_ed91fa40",
            "emergency_escalation_membership_id",
            "company_id",
        ),
        Index(
            "ix_fk_ip_deadline_coverages_pending_replace_afda98db",
            "pending_replacement_membership_id",
            "company_id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(String(36), nullable=False)
    docket_id: Mapped[str] = mapped_column(String(36), nullable=False)
    matter_deadline_id: Mapped[str] = mapped_column(String(36), nullable=False)
    responsible_membership_id: Mapped[str] = mapped_column(String(36), nullable=False)
    backup_membership_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    coverage_status: Mapped[str] = mapped_column(String(24), nullable=False, default="accepted")
    calendar_projection_status: Mapped[str] = mapped_column(
        String(24), nullable=False, default="pending"
    )
    accepted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    # CAL-OPS-08: a transfer is proposed, then accepted or rejected. Ownership
    # does not move until it is accepted, or until time-boxed emergency cover
    # is approved.
    pending_replacement_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"), nullable=True
    )
    replacement_decision: Mapped[str] = mapped_column(String(16), nullable=False, default="none")
    replacement_decided_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    replacement_decision_reason: Mapped[str | None] = mapped_column(String(2000), nullable=True)
    emergency_until: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    emergency_escalation_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"), nullable=True
    )
    reassignment_version: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )


class IpDeadlineIncident(Base):
    __tablename__ = "ip_deadline_incidents"
    __table_args__ = (
        ForeignKeyConstraint(
            ["docket_id", "company_id"],
            ["ip_docket_records.id", "ip_docket_records.company_id"],
            name="fk_ip_deadline_incident_docket_company",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["created_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_ip_deadline_incident_creator_company",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["impact_scan_completed_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_ip_deadline_incident_impact_actor_company",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["resolved_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_ip_deadline_incident_resolver_company",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["verified_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_ip_deadline_incident_verifier_company",
            ondelete="RESTRICT",
        ),
        CheckConstraint(
            "status IN ('open', 'contained', 'impact_assessed', 'disproved', 'verified')",
            name="ck_ip_deadline_incident_status",
        ),
        CheckConstraint(
            "defect_scope IN ('record_specific', 'shared_rule', 'shared_source', 'platform_wide')",
            name="ck_ip_deadline_incident_defect_scope",
        ),
        CheckConstraint(
            "status NOT IN ('disproved', 'verified') OR "
            "(resolved_by_membership_id IS NOT NULL AND resolved_at IS NOT NULL "
            "AND resolution_evidence_reference IS NOT NULL)",
            name="ck_ip_deadline_incident_terminal_evidence",
        ),
        Index("ix_ip_deadline_incidents_company_status", "company_id", "status"),
        UniqueConstraint("id", "company_id", name="uq_ip_deadline_incident_id_company"),
        ForeignKeyConstraint(
            ["correction_deadline_id", "company_id"],
            ["matter_deadlines.id", "matter_deadlines.company_id"],
            name="fk_ip_deadline_incidents_correction_deadline_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        ForeignKeyConstraint(
            ["matter_deadline_id", "company_id"],
            ["matter_deadlines.id", "matter_deadlines.company_id"],
            name="fk_ip_deadline_incidents_matter_deadline_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        Index(
            "ix_fk_ip_deadline_incidents_correction_dead_f5e6547e",
            "correction_deadline_id",
            "company_id",
        ),
        Index(
            "ix_fk_ip_deadline_incidents_matter_deadline_58f4645b",
            "matter_deadline_id",
            "company_id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(String(36), nullable=False)
    docket_id: Mapped[str] = mapped_column(String(36), nullable=False)
    matter_deadline_id: Mapped[str | None] = mapped_column(
        ForeignKey("matter_deadlines.id", ondelete="SET NULL"),
        nullable=True,
    )
    severity: Mapped[str] = mapped_column(String(16), nullable=False)
    summary: Mapped[str] = mapped_column(String(500), nullable=False)
    impact_json: Mapped[dict] = mapped_column(JSON, nullable=False)
    evidence_snapshot_json: Mapped[dict] = mapped_column(JSON, nullable=False, default=dict)
    preservation_manifest_sha256: Mapped[str] = mapped_column(
        String(64),
        nullable=False,
        default="0000000000000000000000000000000000000000000000000000000000000000",
        server_default="0000000000000000000000000000000000000000000000000000000000000000",
    )
    defect_scope: Mapped[str] = mapped_column(String(24), nullable=False, default="record_specific")
    defect_fingerprint_sha256: Mapped[str | None] = mapped_column(String(64), nullable=True)
    containment: Mapped[str | None] = mapped_column(Text, nullable=True)
    correction_deadline_id: Mapped[str | None] = mapped_column(
        ForeignKey("matter_deadlines.id", ondelete="SET NULL"),
        nullable=True,
    )
    status: Mapped[str] = mapped_column(String(24), nullable=False, default="open")
    impact_scan_completed_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    impact_scan_completed_by_membership_id: Mapped[str | None] = mapped_column(
        String(36), nullable=True
    )
    corrective_action: Mapped[str | None] = mapped_column(Text, nullable=True)
    root_cause: Mapped[str | None] = mapped_column(Text, nullable=True)
    preventive_action: Mapped[str | None] = mapped_column(Text, nullable=True)
    prevention_verified_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    resolution_evidence_reference: Mapped[str | None] = mapped_column(String(500), nullable=True)
    resolved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    resolved_by_membership_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    verified_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    verified_by_membership_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    version: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    # Nullable only for rows created before UJ-58 actor evidence existed. The
    # command service always sets this for new incidents.
    created_by_membership_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )


class IpDeadlineIncidentImpact(Base):
    """Append-only affected-record result from an incident impact scan."""

    __tablename__ = "ip_deadline_incident_impacts"
    __table_args__ = (
        ForeignKeyConstraint(
            ["incident_id", "company_id"],
            ["ip_deadline_incidents.id", "ip_deadline_incidents.company_id"],
            name="fk_ip_deadline_incident_impact_incident_company",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["assessed_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_ip_deadline_incident_impact_actor_company",
            ondelete="RESTRICT",
        ),
        CheckConstraint(
            "assessment IN ('affected', 'not_affected', 'pending')",
            name="ck_ip_deadline_incident_impact_assessment",
        ),
        UniqueConstraint(
            "incident_id",
            "record_type",
            "record_reference_sha256",
            name="uq_ip_deadline_incident_impact_record",
        ),
        Index("ix_ip_deadline_incident_impact_incident", "incident_id", "assessed_at"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="RESTRICT"), nullable=False, index=True
    )
    incident_id: Mapped[str] = mapped_column(String(36), nullable=False)
    record_type: Mapped[str] = mapped_column(String(40), nullable=False)
    record_reference_sha256: Mapped[str] = mapped_column(String(64), nullable=False)
    relationship: Mapped[str] = mapped_column(String(120), nullable=False)
    assessment: Mapped[str] = mapped_column(String(20), nullable=False)
    scan_method: Mapped[str] = mapped_column(String(80), nullable=False)
    evidence_reference: Mapped[str] = mapped_column(String(500), nullable=False)
    assessed_by_membership_id: Mapped[str] = mapped_column(String(36), nullable=False)
    assessed_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )


class IpDeadlineIncidentAction(Base):
    """Append-only containment, correction, advice, or prevention action."""

    __tablename__ = "ip_deadline_incident_actions"
    __table_args__ = (
        ForeignKeyConstraint(
            ["incident_id", "company_id"],
            ["ip_deadline_incidents.id", "ip_deadline_incidents.company_id"],
            name="fk_ip_deadline_incident_action_incident_company",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["recorded_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_ip_deadline_incident_action_actor_company",
            ondelete="RESTRICT",
        ),
        CheckConstraint(
            "action_status IN ('planned', 'completed', 'not_available')",
            name="ck_ip_deadline_incident_action_status",
        ),
        Index("ix_ip_deadline_incident_action_incident", "incident_id", "recorded_at"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="RESTRICT"), nullable=False, index=True
    )
    incident_id: Mapped[str] = mapped_column(String(36), nullable=False)
    action_type: Mapped[str] = mapped_column(String(40), nullable=False)
    action_status: Mapped[str] = mapped_column(String(20), nullable=False)
    action_reference: Mapped[str] = mapped_column(String(500), nullable=False)
    details: Mapped[str] = mapped_column(Text, nullable=False)
    evidence_reference: Mapped[str] = mapped_column(String(500), nullable=False)
    recorded_by_membership_id: Mapped[str] = mapped_column(String(36), nullable=False)
    recorded_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )


class IpDeadlineIncidentNotificationDecision(Base):
    """Append-only recipient-specific communication decision history."""

    __tablename__ = "ip_deadline_incident_notification_decisions"
    __table_args__ = (
        ForeignKeyConstraint(
            ["incident_id", "company_id"],
            ["ip_deadline_incidents.id", "ip_deadline_incidents.company_id"],
            name="fk_ip_deadline_incident_notice_incident_company",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["decided_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_ip_deadline_incident_notice_actor_company",
            ondelete="RESTRICT",
        ),
        CheckConstraint(
            "recipient_type IN ('client', 'insurer', 'regulator', 'court', 'external_counsel')",
            name="ck_ip_deadline_incident_notice_recipient_type",
        ),
        CheckConstraint(
            "decision IN ('pending', 'notify', 'do_not_notify', 'not_applicable')",
            name="ck_ip_deadline_incident_notice_decision",
        ),
        UniqueConstraint(
            "incident_id",
            "recipient_type",
            "recipient_reference_sha256",
            "decision_version",
            name="uq_ip_deadline_incident_notice_version",
        ),
        Index("ix_ip_deadline_incident_notice_incident", "incident_id", "decided_at"),
        Index("ix_ip_deadline_incident_notices_company_id", "company_id"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="RESTRICT"), nullable=False
    )
    incident_id: Mapped[str] = mapped_column(String(36), nullable=False)
    recipient_type: Mapped[str] = mapped_column(String(24), nullable=False)
    recipient_reference_sha256: Mapped[str] = mapped_column(String(64), nullable=False)
    decision: Mapped[str] = mapped_column(String(20), nullable=False)
    decision_version: Mapped[int] = mapped_column(Integer, nullable=False)
    rationale: Mapped[str] = mapped_column(Text, nullable=False)
    approval_evidence_reference: Mapped[str] = mapped_column(String(500), nullable=False)
    communication_reference: Mapped[str | None] = mapped_column(String(500), nullable=True)
    decided_by_membership_id: Mapped[str] = mapped_column(String(36), nullable=False)
    decided_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )


class IpIncidentKillSwitch(Base):
    """Tenant-level automated-feature stop linked to a platform-wide incident."""

    __tablename__ = "ip_incident_kill_switches"
    __table_args__ = (
        ForeignKeyConstraint(
            ["incident_id", "company_id"],
            ["ip_deadline_incidents.id", "ip_deadline_incidents.company_id"],
            name="fk_ip_incident_kill_switch_incident_company",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["activated_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_ip_incident_kill_switch_activator_company",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["released_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_ip_incident_kill_switch_releaser_company",
            ondelete="RESTRICT",
        ),
        CheckConstraint(
            "status IN ('active', 'released')",
            name="ck_ip_incident_kill_switch_status",
        ),
        UniqueConstraint(
            "incident_id", "feature_id", name="uq_ip_incident_kill_switch_incident_feature"
        ),
        Index(
            "uq_ip_incident_kill_switch_active_feature",
            "company_id",
            "feature_id",
            unique=True,
            sqlite_where=text("status = 'active'"),
            postgresql_where=text("status = 'active'"),
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="RESTRICT"), nullable=False, index=True
    )
    incident_id: Mapped[str] = mapped_column(String(36), nullable=False)
    feature_id: Mapped[str] = mapped_column(String(80), nullable=False)
    status: Mapped[str] = mapped_column(String(16), nullable=False, default="active")
    reason: Mapped[str] = mapped_column(Text, nullable=False)
    activation_evidence_reference: Mapped[str] = mapped_column(String(500), nullable=False)
    activated_by_membership_id: Mapped[str] = mapped_column(String(36), nullable=False)
    activated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )
    release_reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    release_evidence_reference: Mapped[str | None] = mapped_column(String(500), nullable=True)
    released_by_membership_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    released_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    version: Mapped[int] = mapped_column(Integer, nullable=False, default=1)


class IpPostRegistrationRecordal(Base):
    """Typed post-registration recordal; shared owners retain effects and evidence."""

    __tablename__ = "ip_post_registration_recordals"
    __table_args__ = (
        ForeignKeyConstraint(
            ["docket_id", "company_id"],
            ["ip_docket_records.id", "ip_docket_records.company_id"],
            name="fk_ip_recordal_docket_company",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["registry_snapshot_id", "company_id"],
            ["ip_registry_snapshots.id", "ip_registry_snapshots.company_id"],
            name="fk_ip_recordal_registry_snapshot_company",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["created_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_ip_recordal_creator_company",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["updated_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_ip_recordal_updater_company",
            ondelete="RESTRICT",
        ),
        CheckConstraint(
            "recordal_type IN ('renewal', 'restoration', 'assignment', 'transmission', "
            "'name_change', 'address_change', 'address_for_service_change', "
            "'registered_user', 'licence', 'association', 'division', 'limitation', "
            "'disclaimer', 'certified_copy', 'well_known_mark')",
            name="ck_ip_recordal_type",
        ),
        CheckConstraint(
            "status IN ('draft', 'ready', 'filed', 'defective', 'accepted', "
            "'rejected', 'withdrawn')",
            name="ck_ip_recordal_status",
        ),
        CheckConstraint("version > 0", name="ck_ip_recordal_version_positive"),
        CheckConstraint(
            "effective_on IS NULL OR executed_on IS NULL OR effective_on >= executed_on",
            name="ck_ip_recordal_effective_after_execution",
        ),
        UniqueConstraint("id", "company_id", name="uq_ip_recordal_id_company"),
        Index(
            "ix_ip_recordals_company_docket_status",
            "company_id",
            "docket_id",
            "status",
        ),
        Index(
            "ix_ip_recordals_company_type_status",
            "company_id",
            "recordal_type",
            "status",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(String(36), nullable=False)
    docket_id: Mapped[str] = mapped_column(String(36), nullable=False, index=True)
    recordal_type: Mapped[str] = mapped_column(String(40), nullable=False)
    legal_basis: Mapped[str] = mapped_column(Text, nullable=False)
    form_code: Mapped[str] = mapped_column(String(80), nullable=False)
    parties_json: Mapped[list[dict[str, object]]] = mapped_column(
        JSON, nullable=False, default=list
    )
    executed_on: Mapped[date | None] = mapped_column(Date, nullable=True)
    effective_on: Mapped[date | None] = mapped_column(Date, nullable=True)
    affected_registration_refs_json: Mapped[list[str]] = mapped_column(
        JSON, nullable=False, default=list
    )
    affected_classes_json: Mapped[list[int]] = mapped_column(JSON, nullable=False, default=list)
    scope_json: Mapped[dict[str, object]] = mapped_column(JSON, nullable=False, default=dict)
    supporting_instrument_refs_json: Mapped[list[str]] = mapped_column(
        JSON, nullable=False, default=list
    )
    fee_cost_item_refs_json: Mapped[list[str]] = mapped_column(JSON, nullable=False, default=list)
    filing_evidence_refs_json: Mapped[list[str]] = mapped_column(JSON, nullable=False, default=list)
    acceptance_evidence_refs_json: Mapped[list[str]] = mapped_column(
        JSON, nullable=False, default=list
    )
    deadline_rule_key: Mapped[str | None] = mapped_column(String(160), nullable=True)
    registry_snapshot_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    status: Mapped[str] = mapped_column(String(24), nullable=False, default="draft")
    version: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    created_by_membership_id: Mapped[str] = mapped_column(String(36), nullable=False)
    updated_by_membership_id: Mapped[str] = mapped_column(String(36), nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )


class IpTitleInterest(Base):
    __tablename__ = "ip_title_interests"
    __table_args__ = (
        ForeignKeyConstraint(
            ["docket_id", "company_id"],
            ["ip_docket_records.id", "ip_docket_records.company_id"],
            name="fk_ip_title_interest_docket_company",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["source_recordal_id", "company_id"],
            ["ip_post_registration_recordals.id", "ip_post_registration_recordals.company_id"],
            name="fk_ip_title_interest_recordal_company",
            ondelete="RESTRICT",
        ),
        CheckConstraint("version > 0", name="ck_ip_title_interest_version_positive"),
        UniqueConstraint("id", "company_id", name="uq_ip_title_interest_id_company"),
        Index("ix_ip_title_interests_company_docket", "company_id", "docket_id"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(String(36), nullable=False)
    docket_id: Mapped[str] = mapped_column(String(36), nullable=False, index=True)
    interest_type: Mapped[str] = mapped_column(String(32), nullable=False)
    party_name: Mapped[str] = mapped_column(String(255), nullable=False)
    party_role: Mapped[str | None] = mapped_column(String(40), nullable=True)
    executed_on: Mapped[date | None] = mapped_column(Date, nullable=True)
    effective_from: Mapped[date] = mapped_column(Date, nullable=False)
    effective_until: Mapped[date | None] = mapped_column(Date, nullable=True)
    related_docket_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    source_recordal_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    scope_json: Mapped[dict[str, object]] = mapped_column(JSON, nullable=False, default=dict)
    evidence_reference: Mapped[str] = mapped_column(String(500), nullable=False)
    recordal_status: Mapped[str] = mapped_column(String(32), nullable=False, default="not_required")
    registry_recorded_on: Mapped[date | None] = mapped_column(Date, nullable=True)
    conflict_flags_json: Mapped[list] = mapped_column(JSON, nullable=False)
    version: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )


class IpRelatedRightObligation(Base):
    __tablename__ = "ip_related_right_obligations"
    __table_args__ = (
        ForeignKeyConstraint(
            ["docket_id", "company_id"],
            ["ip_docket_records.id", "ip_docket_records.company_id"],
            name="fk_ip_related_obligation_docket_company",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["owner_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_ip_related_obligation_owner_company",
            ondelete="RESTRICT",
        ),
        Index(
            "ix_ip_related_obligations_company_status_due",
            "company_id",
            "status",
            "due_on",
        ),
        Index("uq_ip_related_obligation_scope", "id", "company_id", "docket_id", unique=True),
        ForeignKeyConstraint(
            ["matter_deadline_id", "company_id"],
            ["matter_deadlines.id", "matter_deadlines.company_id"],
            name="fk_ip_related_right_obligations_matter_deadline_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        ForeignKeyConstraint(
            ["title_interest_id", "company_id"],
            ["ip_title_interests.id", "ip_title_interests.company_id"],
            name="fk_ip_related_right_obligations_title_interest_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        Index(
            "ix_fk_ip_related_right_obligations_matter_deadline_4f0ec1ed",
            "matter_deadline_id",
            "company_id",
        ),
        Index(
            "ix_fk_ip_related_right_obligations_title_interest__76b21f45",
            "title_interest_id",
            "company_id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(String(36), nullable=False)
    docket_id: Mapped[str] = mapped_column(String(36), nullable=False)
    title_interest_id: Mapped[str | None] = mapped_column(
        ForeignKey("ip_title_interests.id", ondelete="SET NULL"),
        nullable=True,
    )
    obligation_type: Mapped[str] = mapped_column(String(40), nullable=False)
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    due_on: Mapped[date | None] = mapped_column(Date, nullable=True, index=True)
    owner_membership_id: Mapped[str] = mapped_column(String(36), nullable=False)
    matter_deadline_id: Mapped[str | None] = mapped_column(
        ForeignKey("matter_deadlines.id", ondelete="SET NULL"),
        nullable=True,
    )
    status: Mapped[str] = mapped_column(String(24), nullable=False, default="open")
    evidence_reference: Mapped[str] = mapped_column(String(500), nullable=False)
    completion_evidence_reference: Mapped[str | None] = mapped_column(String(500), nullable=True)
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )


class IpCostItem(Base):
    __tablename__ = "ip_cost_items"
    __table_args__ = (
        ForeignKeyConstraint(
            ["docket_id", "company_id"],
            ["ip_docket_records.id", "ip_docket_records.company_id"],
            name="fk_ip_cost_item_docket_company",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["matter_id", "company_id"],
            ["matters.id", "matters.company_id"],
            name="fk_ip_cost_item_matter_company",
            ondelete="RESTRICT",
        ),
        CheckConstraint("amount_minor >= 0", name="ck_ip_cost_item_amount_nonnegative"),
        CheckConstraint("length(currency) = 3", name="ck_ip_cost_item_currency"),
        CheckConstraint(
            "cost_nature IN ('actual', 'estimate')",
            name="ck_ip_cost_item_cost_nature",
        ),
        CheckConstraint(
            "(billing_link_type IS NULL) = (billing_link_id IS NULL)",
            name="ck_ip_cost_item_billing_link_pair",
        ),
        # UJ-52-EXC-01: a docket with no billing Matter may still record the
        # cost, but only as nonbillable evidence with nothing to link to.
        CheckConstraint(
            "matter_id IS NOT NULL OR (billable = false AND billing_link_type IS NULL "
            "AND reconciliation_status = 'nonbillable' "
            "AND canonical_amount_minor IS NULL "
            "AND reconciliation_difference_minor IS NULL)",
            name="ck_ip_cost_item_matterless_is_nonbillable",
        ),
        CheckConstraint(
            "billable = true OR (billing_link_type IS NULL "
            "AND reconciliation_status = 'nonbillable' "
            "AND canonical_amount_minor IS NULL "
            "AND reconciliation_difference_minor IS NULL)",
            name="ck_ip_cost_item_nonbillable_has_no_billing_link",
        ),
        # UJ-52-EXC-04: an estimate is not an expense and cannot reconcile.
        CheckConstraint(
            "cost_nature = 'actual' OR (billing_link_type IS NULL "
            "AND reconciliation_status IN ('estimate', 'nonbillable') "
            "AND canonical_amount_minor IS NULL "
            "AND reconciliation_difference_minor IS NULL)",
            name="ck_ip_cost_item_estimate_has_no_billing_link",
        ),
        CheckConstraint(
            "reconciliation_status IN ('matched', 'mismatch', 'missing', "
            "'unlinked', 'estimate', 'nonbillable')",
            name="ck_ip_cost_item_reconciliation_status",
        ),
        # UJ-52-EXC-02: preserve original amount/rate/source/time, or none.
        CheckConstraint(
            "(fx_rate IS NULL AND fx_rate_source IS NULL AND fx_converted_at IS NULL"
            " AND base_amount_minor IS NULL AND base_currency IS NULL)"
            " OR (fx_rate IS NOT NULL AND fx_rate_source IS NOT NULL"
            " AND fx_converted_at IS NOT NULL AND base_amount_minor IS NOT NULL"
            " AND base_currency IS NOT NULL)",
            name="ck_ip_cost_item_fx_complete",
        ),
        CheckConstraint(
            "fx_rate IS NULL OR fx_rate > 0",
            name="ck_ip_cost_item_fx_rate_positive",
        ),
        CheckConstraint(
            "base_amount_minor IS NULL OR base_amount_minor >= 0",
            name="ck_ip_cost_item_base_amount_nonnegative",
        ),
        CheckConstraint(
            "base_currency IS NULL OR length(base_currency) = 3",
            name="ck_ip_cost_item_base_currency",
        ),
        CheckConstraint(
            "base_currency IS NULL OR base_currency <> currency",
            name="ck_ip_cost_item_fx_distinct_currency",
        ),
        UniqueConstraint(
            "id",
            "company_id",
            "docket_id",
            name="uq_ip_cost_item_id_company_docket",
        ),
        Index("ix_ip_cost_items_company_docket", "company_id", "docket_id"),
        ForeignKeyConstraint(
            ["reconciled_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_ip_cost_items_reconciled_by_membership_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        Index(
            "ix_fk_ip_cost_items_reconciled_by_m_4ecab073",
            "reconciled_by_membership_id",
            "company_id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(String(36), nullable=False)
    docket_id: Mapped[str] = mapped_column(String(36), nullable=False, index=True)
    # Nullable since IPLF-039F: UJ-52-EXC-01 requires nonbillable legal-cost
    # capture to survive the absence of a billing Matter.
    matter_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    category: Mapped[str] = mapped_column(String(40), nullable=False)
    description: Mapped[str] = mapped_column(String(500), nullable=False)
    # The amount exactly as incurred. When the FX columns below are set this
    # stays the ORIGINAL amount and currency; the conversion is recorded
    # beside it rather than replacing it.
    amount_minor: Mapped[int] = mapped_column(BigInteger, nullable=False)
    currency: Mapped[str] = mapped_column(String(3), nullable=False, default="INR")
    billable: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True,
        server_default=true(),
    )
    cost_nature: Mapped[str] = mapped_column(String(16), nullable=False, default="actual")
    rate_confidential: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False,
        server_default=false(),
    )
    fx_rate: Mapped[Decimal | None] = mapped_column(Numeric(20, 10), nullable=True)
    fx_rate_source: Mapped[str | None] = mapped_column(String(120), nullable=True)
    fx_converted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    base_amount_minor: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    base_currency: Mapped[str | None] = mapped_column(String(3), nullable=True)
    evidence_reference: Mapped[str] = mapped_column(String(500), nullable=False)
    billing_link_type: Mapped[str | None] = mapped_column(String(40), nullable=True)
    billing_link_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    reconciliation_status: Mapped[str] = mapped_column(
        String(24), nullable=False, default="unlinked"
    )
    canonical_amount_minor: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    reconciliation_difference_minor: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    reconciled_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    reconciled_by_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
    )
    created_by_membership_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )


class IpCostItemCorrection(Base):
    """Append-only correction/void lineage for immutable IP cost evidence.

    The source cost is never rewritten. A supersession points to a newly
    inserted cost row; a void has no replacement. One source can have only one
    outgoing correction, while a replacement can itself be corrected later.
    """

    __tablename__ = "ip_cost_item_corrections"
    __table_args__ = (
        ForeignKeyConstraint(
            ["docket_id", "company_id"],
            ["ip_docket_records.id", "ip_docket_records.company_id"],
            name="fk_ip_cost_correction_docket_company",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["source_cost_item_id", "company_id", "docket_id"],
            ["ip_cost_items.id", "ip_cost_items.company_id", "ip_cost_items.docket_id"],
            name="fk_ip_cost_correction_source_scope",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["replacement_cost_item_id", "company_id", "docket_id"],
            ["ip_cost_items.id", "ip_cost_items.company_id", "ip_cost_items.docket_id"],
            name="fk_ip_cost_correction_replacement_scope",
            ondelete="CASCADE",
        ),
        CheckConstraint(
            "action IN ('void', 'supersede')",
            name="ck_ip_cost_correction_action",
        ),
        CheckConstraint(
            "(action = 'void' AND replacement_cost_item_id IS NULL) OR "
            "(action = 'supersede' AND replacement_cost_item_id IS NOT NULL)",
            name="ck_ip_cost_correction_replacement",
        ),
        CheckConstraint(
            "replacement_cost_item_id IS NULL OR replacement_cost_item_id <> source_cost_item_id",
            name="ck_ip_cost_correction_not_self",
        ),
        UniqueConstraint(
            "source_cost_item_id",
            name="uq_ip_cost_correction_source",
        ),
        UniqueConstraint(
            "replacement_cost_item_id",
            name="uq_ip_cost_correction_replacement",
        ),
        Index(
            "ix_ip_cost_corrections_company_docket",
            "company_id",
            "docket_id",
        ),
        Index(
            "ix_ip_cost_corrections_source_scope",
            "source_cost_item_id",
            "company_id",
            "docket_id",
        ),
        Index(
            "ix_ip_cost_corrections_replacement_scope",
            "replacement_cost_item_id",
            "company_id",
            "docket_id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(String(36), nullable=False)
    docket_id: Mapped[str] = mapped_column(String(36), nullable=False, index=True)
    source_cost_item_id: Mapped[str] = mapped_column(String(36), nullable=False)
    action: Mapped[str] = mapped_column(String(16), nullable=False)
    replacement_cost_item_id: Mapped[str | None] = mapped_column(
        String(36), nullable=True
    )
    reason: Mapped[str] = mapped_column(String(1000), nullable=False)
    evidence_reference: Mapped[str] = mapped_column(String(500), nullable=False)
    created_by_membership_id: Mapped[str] = mapped_column(String(36), nullable=False, index=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )


class LegalWorkingCalendar(Base):
    """Shared calendar identity; immutable dated facts live in version rows."""

    __tablename__ = "legal_working_calendars"
    __table_args__ = (
        UniqueConstraint("id", "company_id", name="uq_legal_working_calendar_id_company"),
        UniqueConstraint("company_id", "key", name="uq_legal_working_calendar_company_key"),
        Index(
            "ix_legal_working_calendars_scope",
            "company_id",
            "jurisdiction",
            "office",
        ),
        ForeignKeyConstraint(
            ["created_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_legal_working_calendars_created_by_membership_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        Index(
            "ix_fk_legal_working_calendars_created_by_memb_3d1de07c",
            "created_by_membership_id",
            "company_id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"), nullable=False
    )
    key: Mapped[str] = mapped_column(String(120), nullable=False)
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    jurisdiction: Mapped[str] = mapped_column(String(40), nullable=False)
    office: Mapped[str | None] = mapped_column(String(120), nullable=True)
    created_by_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )


class LegalWorkingCalendarVersion(Base):
    """Append-only legal calendar facts used by reproducible calculations."""

    __tablename__ = "legal_working_calendar_versions"
    __table_args__ = (
        ForeignKeyConstraint(
            ["calendar_id", "company_id"],
            ["legal_working_calendars.id", "legal_working_calendars.company_id"],
            name="fk_legal_calendar_version_calendar_company",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["proposed_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_legal_calendar_version_proposer_company",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["approved_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_legal_calendar_version_approver_company",
            ondelete="RESTRICT",
        ),
        UniqueConstraint("id", "company_id", name="uq_legal_calendar_version_id_company"),
        UniqueConstraint("calendar_id", "version", name="uq_legal_calendar_version_number"),
        CheckConstraint("version > 0", name="ck_legal_calendar_version_positive"),
        CheckConstraint(
            "effective_until IS NULL OR effective_until >= effective_from",
            name="ck_legal_calendar_version_effective_range",
        ),
        CheckConstraint(
            "status IN ('candidate', 'approved', 'active', 'retired', 'disabled')",
            name="ck_legal_calendar_version_status",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(String(36), nullable=False, index=True)
    calendar_id: Mapped[str] = mapped_column(String(36), nullable=False)
    version: Mapped[int] = mapped_column(Integer, nullable=False)
    status: Mapped[str] = mapped_column(String(24), nullable=False, default="candidate")
    timezone: Mapped[str] = mapped_column(String(64), nullable=False)
    weekend_days_json: Mapped[list] = mapped_column(JSON, nullable=False)
    holidays_json: Mapped[list] = mapped_column(JSON, nullable=False)
    exceptional_working_days_json: Mapped[list] = mapped_column(JSON, nullable=False)
    source_priority_json: Mapped[list] = mapped_column(JSON, nullable=False)
    source_reference: Mapped[str] = mapped_column(String(512), nullable=False)
    source_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    effective_from: Mapped[date] = mapped_column(Date, nullable=False)
    effective_until: Mapped[date | None] = mapped_column(Date, nullable=True)
    proposed_by_membership_id: Mapped[str | None] = mapped_column(
        String(36), nullable=True
    )
    proposer_label_snapshot: Mapped[str] = mapped_column(String(255), nullable=False)
    approved_by_membership_id: Mapped[str | None] = mapped_column(
        String(36), nullable=True
    )
    approver_label_snapshot: Mapped[str | None] = mapped_column(String(255), nullable=True)
    approved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )


class IpRuleSet(Base):
    """Stable identity for one company's scoped legal deadline rule.

    IPLF-027B A1: every rule set is owned by exactly one company and its key is
    unique only within that company. ``company_id`` stays nullable for the
    expand phase only; the A1 migration backfills every legacy row and refuses
    ambiguous ownership, every writer sets it, and readers treat a NULL owner
    as not found.
    """

    __tablename__ = "ip_rule_sets"
    __table_args__ = (
        UniqueConstraint("company_id", "key", name="uq_ip_rule_set_company_key"),
        UniqueConstraint("id", "company_id", name="uq_ip_rule_set_id_company"),
        CheckConstraint("rule_kind IN ('deadline', 'form', 'fee')", name="ck_ip_rule_set_kind"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str | None] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"), nullable=True
    )
    key: Mapped[str] = mapped_column(String(160), nullable=False)
    rule_kind: Mapped[str] = mapped_column(String(24), nullable=False)
    jurisdiction: Mapped[str] = mapped_column(String(40), nullable=False)
    office: Mapped[str | None] = mapped_column(String(120), nullable=True)
    right_kind: Mapped[str] = mapped_column(String(40), nullable=False)
    proceeding_kind: Mapped[str | None] = mapped_column(String(40), nullable=True)
    role: Mapped[str | None] = mapped_column(String(40), nullable=True)
    stage: Mapped[str] = mapped_column(String(80), nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )


class IpRuleVersion(Base):
    """Immutable proposal/approval evidence for one legal rule version."""

    __tablename__ = "ip_rule_versions"
    __table_args__ = (
        UniqueConstraint("id", "rule_set_id", name="uq_ip_rule_version_id_set"),
        UniqueConstraint("rule_set_id", "version", name="uq_ip_rule_version_number"),
        CheckConstraint("version > 0", name="ck_ip_rule_version_positive"),
        CheckConstraint(
            "effective_until IS NULL OR effective_until >= effective_from",
            name="ck_ip_rule_version_effective_range",
        ),
        CheckConstraint(
            "status IN ('candidate', 'approved', 'active', 'retired', 'disabled')",
            name="ck_ip_rule_version_status",
        ),
        CheckConstraint(
            "proposed_by_membership_id IS NULL OR legal_approved_by_membership_id IS NULL "
            "OR proposed_by_membership_id <> legal_approved_by_membership_id",
            name="ck_ip_rule_version_legal_approver_distinct",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    rule_set_id: Mapped[str] = mapped_column(
        ForeignKey("ip_rule_sets.id", ondelete="CASCADE"), nullable=False
    )
    version: Mapped[int] = mapped_column(Integer, nullable=False)
    status: Mapped[str] = mapped_column(String(24), nullable=False, default="candidate")
    source_record_id: Mapped[str] = mapped_column(String(120), nullable=False)
    source_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    source_reference: Mapped[str] = mapped_column(String(512), nullable=False)
    effective_from: Mapped[date] = mapped_column(Date, nullable=False)
    effective_until: Mapped[date | None] = mapped_column(Date, nullable=True)
    engine_compatibility: Mapped[str] = mapped_column(String(80), nullable=False)
    fixture_set_json: Mapped[list] = mapped_column(JSON, nullable=False)
    definition_json: Mapped[dict] = mapped_column(JSON, nullable=False)
    proposed_by_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"), nullable=True, index=True
    )
    proposer_label_snapshot: Mapped[str] = mapped_column(String(255), nullable=False)
    reviewed_by_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"), nullable=True, index=True
    )
    reviewer_label_snapshot: Mapped[str | None] = mapped_column(String(255), nullable=True)
    legal_approved_by_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"), nullable=True, index=True
    )
    legal_approver_label_snapshot: Mapped[str | None] = mapped_column(String(255), nullable=True)
    fixtures_passed_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    activated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    disabled_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )


class CompanyIpRulePolicy(Base):
    """Tenant selection policy; cannot make an unapproved rule authoritative."""

    __tablename__ = "company_ip_rule_policies"
    __table_args__ = (
        ForeignKeyConstraint(
            ["active_rule_version_id", "rule_set_id"],
            ["ip_rule_versions.id", "ip_rule_versions.rule_set_id"],
            name="fk_company_ip_policy_version_set",
            ondelete="RESTRICT",
        ),
        # A company can only select a version of a rule set it owns.
        ForeignKeyConstraint(
            ["rule_set_id", "company_id"],
            ["ip_rule_sets.id", "ip_rule_sets.company_id"],
            name="fk_company_ip_policy_rule_set_company",
            ondelete="CASCADE",
        ),
        UniqueConstraint("company_id", "rule_set_id", name="uq_company_ip_rule_policy"),
        CheckConstraint("version > 0", name="ck_company_ip_rule_policy_version_positive"),
        ForeignKeyConstraint(
            ["updated_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_company_ip_rule_policies_updated_by_membership_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        Index(
            "ix_fk_company_ip_rule_policies_updated_by_memb_70cb07f1",
            "updated_by_membership_id",
            "company_id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"), nullable=False
    )
    rule_set_id: Mapped[str] = mapped_column(
        String(36), nullable=False, index=True
    )
    active_rule_version_id: Mapped[str] = mapped_column(String(36), nullable=False)
    auto_confirm_eligible: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False,
        server_default=false(),
    )
    internal_target_policy_json: Mapped[dict] = mapped_column(JSON, nullable=False)
    version: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    updated_by_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"), nullable=True
    )
    updater_label_snapshot: Mapped[str] = mapped_column(String(255), nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )


class IpDeadline(Base):
    """Authoritative legal calculation evidence, not an operational deadline."""

    __tablename__ = "ip_deadlines"
    __table_args__ = (
        ForeignKeyConstraint(
            ["docket_id", "company_id"],
            ["ip_docket_records.id", "ip_docket_records.company_id"],
            name="fk_ip_deadline_docket_company",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["trigger_event_id", "company_id"],
            ["ip_docket_events.id", "ip_docket_events.company_id"],
            name="fk_ip_deadline_trigger_event_company",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["calendar_version_id", "company_id"],
            ["legal_working_calendar_versions.id", "legal_working_calendar_versions.company_id"],
            name="fk_ip_deadline_calendar_version_company",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["supersedes_deadline_id", "company_id"],
            ["ip_deadlines.id", "ip_deadlines.company_id"],
            name="fk_ip_deadline_supersedes_company",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["matter_deadline_id", "company_id"],
            ["matter_deadlines.id", "matter_deadlines.company_id"],
            name="fk_ip_deadlines_matter_deadline_company",
            ondelete="RESTRICT",
        ),
        UniqueConstraint("id", "company_id", name="uq_ip_deadline_id_company"),
        UniqueConstraint("matter_deadline_id", name="uq_ip_deadline_operational_projection"),
        CheckConstraint("version > 0", name="ck_ip_deadline_version_positive"),
        CheckConstraint(
            "state IN ('provisional', 'candidate', 'confirmed', 'overdue', 'completed', "
            "'superseded', 'cancelled')",
            name="ck_ip_deadline_state",
        ),
        CheckConstraint(
            "date_precision IN ('unknown', 'date', 'datetime', 'session')",
            name="ck_ip_deadline_precision",
        ),
        CheckConstraint(
            "state = 'provisional' OR result_on IS NOT NULL OR result_at IS NOT NULL",
            name="ck_ip_deadline_nonprovisional_result",
        ),
        Index("ix_ip_deadlines_company_state_result", "company_id", "state", "result_on"),
        ForeignKeyConstraint(
            ["confirmed_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_ip_deadlines_confirmed_by_membership_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        ForeignKeyConstraint(
            ["created_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_ip_deadlines_created_by_membership_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        Index(
            "ix_fk_ip_deadlines_confirmed_by_me_34a0dfc4",
            "confirmed_by_membership_id",
            "company_id",
        ),
        Index(
            "ix_fk_ip_deadlines_created_by_memb_6498f135",
            "created_by_membership_id",
            "company_id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(String(36), nullable=False)
    docket_id: Mapped[str] = mapped_column(String(36), nullable=False)
    trigger_event_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    rule_version_id: Mapped[str] = mapped_column(
        ForeignKey("ip_rule_versions.id", ondelete="RESTRICT"), nullable=False, index=True
    )
    calendar_version_id: Mapped[str] = mapped_column(String(36), nullable=False)
    matter_deadline_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    supersedes_deadline_id: Mapped[str | None] = mapped_column(
        String(36), nullable=True
    )
    deadline_kind: Mapped[str] = mapped_column(String(40), nullable=False)
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    trigger_kind: Mapped[str] = mapped_column(String(80), nullable=False)
    base_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    duration_value: Mapped[int | None] = mapped_column(Integer, nullable=True)
    duration_unit: Mapped[str | None] = mapped_column(String(32), nullable=True)
    calendar_method: Mapped[str] = mapped_column(String(64), nullable=False)
    timezone: Mapped[str] = mapped_column(String(64), nullable=False)
    date_precision: Mapped[str] = mapped_column(String(16), nullable=False, default="date")
    certainty: Mapped[str] = mapped_column(String(24), nullable=False)
    result_on: Mapped[date | None] = mapped_column(Date, nullable=True, index=True)
    result_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    calculation_inputs_json: Mapped[dict] = mapped_column(JSON, nullable=False)
    calculation_trace_json: Mapped[list] = mapped_column(JSON, nullable=False)
    explanation: Mapped[str] = mapped_column(Text, nullable=False)
    rule_citation: Mapped[str] = mapped_column(String(512), nullable=False)
    engine_version: Mapped[str] = mapped_column(String(80), nullable=False)
    source_version: Mapped[str] = mapped_column(String(120), nullable=False)
    is_critical: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False,
        server_default=false(),
    )
    state: Mapped[str] = mapped_column(String(24), nullable=False, default="candidate")
    version: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    confirmed_by_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"), nullable=True
    )
    confirmer_label_snapshot: Mapped[str | None] = mapped_column(String(255), nullable=True)
    confirmed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    override_reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    override_evidence_ref: Mapped[str | None] = mapped_column(String(512), nullable=True)
    completed_evidence_ref: Mapped[str | None] = mapped_column(String(512), nullable=True)
    created_by_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"), nullable=True
    )
    creator_label_snapshot: Mapped[str] = mapped_column(String(255), nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )


class IpRenewalTerm(Base):
    """Canonical renewal state linked to existing legal and platform owners."""

    __tablename__ = "ip_renewal_terms"
    __table_args__ = (
        ForeignKeyConstraint(
            ["docket_id", "company_id"],
            ["ip_docket_records.id", "ip_docket_records.company_id"],
            name="fk_ip_renewal_term_docket_company",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["registration_event_id", "company_id"],
            ["ip_docket_events.id", "ip_docket_events.company_id"],
            name="fk_ip_renewal_term_registration_event_company",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["renewal_deadline_id", "company_id"],
            ["ip_deadlines.id", "ip_deadlines.company_id"],
            name="fk_ip_renewal_term_deadline_company",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["grace_deadline_id", "company_id"],
            ["ip_deadlines.id", "ip_deadlines.company_id"],
            name="fk_ip_renewal_term_grace_deadline_company",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["filing_event_id", "company_id"],
            ["ip_docket_events.id", "ip_docket_events.company_id"],
            name="fk_ip_renewal_term_filing_event_company",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["acceptance_event_id", "company_id"],
            ["ip_docket_events.id", "ip_docket_events.company_id"],
            name="fk_ip_renewal_term_acceptance_event_company",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["next_term_deadline_id", "company_id"],
            ["ip_deadlines.id", "ip_deadlines.company_id"],
            name="fk_ip_renewal_term_next_deadline_company",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["certificate_document_id", "company_id"],
            ["ip_documents.id", "ip_documents.company_id"],
            name="fk_ip_renewal_term_certificate_company",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["created_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_ip_renewal_term_creator_company",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["updated_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_ip_renewal_term_updater_company",
            ondelete="RESTRICT",
        ),
        UniqueConstraint("id", "company_id", name="uq_ip_renewal_term_id_company"),
        UniqueConstraint(
            "company_id",
            "docket_id",
            "registration_event_id",
            "renewal_deadline_id",
            name="uq_ip_renewal_term_legal_basis",
        ),
        CheckConstraint("term_sequence > 0", name="ck_ip_renewal_term_sequence_positive"),
        CheckConstraint("version > 0", name="ck_ip_renewal_term_version_positive"),
        CheckConstraint(
            "state IN ('due', 'instructed', 'filing_in_progress', 'filed', "
            "'accepted', 'grace', 'overdue', 'completed', 'cancelled')",
            name="ck_ip_renewal_term_state",
        ),
        CheckConstraint(
            "state NOT IN ('filed', 'accepted', 'completed') OR filing_event_id IS NOT NULL",
            name="ck_ip_renewal_term_filed_evidence",
        ),
        CheckConstraint(
            "state NOT IN ('accepted', 'completed') OR acceptance_event_id IS NOT NULL",
            name="ck_ip_renewal_term_acceptance_evidence",
        ),
        CheckConstraint(
            "state <> 'completed' OR (certificate_document_id IS NOT NULL "
            "AND next_term_deadline_id IS NOT NULL AND completed_at IS NOT NULL)",
            name="ck_ip_renewal_term_completion_evidence",
        ),
        Index(
            "ix_ip_renewal_terms_company_state_deadline",
            "company_id",
            "state",
            "renewal_deadline_id",
        ),
        Index("ix_ip_renewal_terms_docket_id", "docket_id", "company_id"),
        Index(
            "ix_ip_renewal_terms_registration_event_id",
            "registration_event_id",
            "company_id",
        ),
        Index(
            "ix_ip_renewal_terms_renewal_deadline_id",
            "renewal_deadline_id",
            "company_id",
        ),
        Index(
            "ix_ip_renewal_terms_grace_deadline_id",
            "grace_deadline_id",
            "company_id",
        ),
        Index("ix_ip_renewal_terms_fee_cost_item_id", "fee_cost_item_id", "company_id"),
        Index("ix_ip_renewal_terms_filing_event_id", "filing_event_id", "company_id"),
        Index(
            "ix_ip_renewal_terms_acceptance_event_id",
            "acceptance_event_id",
            "company_id",
        ),
        Index(
            "ix_ip_renewal_terms_certificate_document_id",
            "certificate_document_id",
            "company_id",
        ),
        Index(
            "ix_ip_renewal_terms_next_term_deadline_id",
            "next_term_deadline_id",
            "company_id",
        ),
        Index(
            "ix_ip_renewal_terms_created_by_membership_id",
            "created_by_membership_id",
            "company_id",
        ),
        Index(
            "ix_ip_renewal_terms_updated_by_membership_id",
            "updated_by_membership_id",
            "company_id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(String(36), nullable=False)
    docket_id: Mapped[str] = mapped_column(String(36), nullable=False)
    term_sequence: Mapped[int] = mapped_column(Integer, nullable=False)
    registration_event_id: Mapped[str] = mapped_column(String(36), nullable=False)
    renewal_deadline_id: Mapped[str] = mapped_column(String(36), nullable=False)
    grace_deadline_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    fee_cost_item_id: Mapped[str | None] = mapped_column(
        ForeignKey("ip_cost_items.id", ondelete="RESTRICT"), nullable=True
    )
    filing_initiated_reference: Mapped[str | None] = mapped_column(String(500), nullable=True)
    filing_event_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    acceptance_event_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    certificate_document_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    next_term_deadline_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    state: Mapped[str] = mapped_column(String(24), nullable=False, default="due")
    version: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_by_membership_id: Mapped[str] = mapped_column(String(36), nullable=False)
    updated_by_membership_id: Mapped[str] = mapped_column(String(36), nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )


class IpClientInstruction(Base):
    """Versioned client authorization; channel evidence stays on Communication."""

    __tablename__ = "ip_client_instructions"
    __table_args__ = (
        ForeignKeyConstraint(
            ["docket_id", "company_id"],
            ["ip_docket_records.id", "ip_docket_records.company_id"],
            name="fk_ip_client_instruction_docket_company",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["renewal_term_id", "company_id"],
            ["ip_renewal_terms.id", "ip_renewal_terms.company_id"],
            name="fk_ip_client_instruction_renewal_company",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["source_portal_user_id", "company_id"],
            ["portal_users.id", "portal_users.company_id"],
            name="fk_ip_client_instruction_portal_user_company",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["source_portal_grant_id", "company_id"],
            ["matter_portal_grants.id", "matter_portal_grants.company_id"],
            name="fk_ip_client_instruction_portal_grant_company",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["portal_publication_id", "company_id"],
            ["portal_publications.id", "portal_publications.company_id"],
            name="fk_ip_client_instruction_publication_company",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["supersedes_instruction_id", "company_id"],
            ["ip_client_instructions.id", "ip_client_instructions.company_id"],
            name="fk_ip_client_instruction_supersedes_company",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["resulting_event_id", "company_id"],
            ["ip_docket_events.id", "ip_docket_events.company_id"],
            name="fk_ip_client_instruction_result_event_company",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["created_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_ip_client_instruction_creator_company",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["acknowledged_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_ip_client_instruction_acknowledger_company",
            ondelete="RESTRICT",
        ),
        UniqueConstraint("id", "company_id", name="uq_ip_client_instruction_id_company"),
        UniqueConstraint(
            "company_id",
            "instruction_thread_key",
            "instruction_version",
            name="uq_ip_client_instruction_thread_version",
        ),
        CheckConstraint(
            "instruction_version > 0",
            name="ck_ip_client_instruction_version_positive",
        ),
        CheckConstraint("row_version > 0", name="ck_ip_client_instruction_row_version_positive"),
        CheckConstraint(
            "decision IN ('renew', 'do_not_renew', 'proceed', 'do_not_proceed', "
            "'defer', 'clarification_required')",
            name="ck_ip_client_instruction_decision",
        ),
        CheckConstraint(
            "instruction_kind IN ('renewal', 'proceeding', 'filing', 'watch', 'general')",
            name="ck_ip_client_instruction_kind",
        ),
        CheckConstraint(
            "status IN ('pending', 'accepted', 'rejected', 'clarification_required', 'superseded')",
            name="ck_ip_client_instruction_status",
        ),
        CheckConstraint(
            "supersedes_instruction_id IS NULL OR supersedes_instruction_id <> id",
            name="ck_ip_client_instruction_supersedes_not_self",
        ),
        CheckConstraint(
            "status NOT IN ('accepted', 'rejected', 'clarification_required') OR "
            "(acknowledged_at IS NOT NULL AND acknowledged_by_membership_id IS NOT NULL)",
            name="ck_ip_client_instruction_acknowledged",
        ),
        CheckConstraint(
            "resulting_event_id IS NULL OR status = 'accepted'",
            name="ck_ip_client_instruction_result_requires_acceptance",
        ),
        CheckConstraint(
            "(source_portal_user_id IS NULL AND source_portal_grant_id IS NULL "
            "AND portal_publication_id IS NULL) OR "
            "(source_portal_user_id IS NOT NULL AND source_portal_grant_id IS NOT NULL "
            "AND portal_publication_id IS NOT NULL)",
            name="ck_ip_client_instruction_portal_source_complete",
        ),
        CheckConstraint(
            "created_by_membership_id IS NOT NULL OR source_portal_user_id IS NOT NULL",
            name="ck_ip_client_instruction_creator_required",
        ),
        Index(
            "ix_ip_client_instructions_company_term_status",
            "company_id",
            "renewal_term_id",
            "status",
        ),
        Index("ix_ip_client_instructions_renewal_term_id", "renewal_term_id"),
        Index("ix_ip_client_instructions_docket_id", "docket_id", "company_id"),
        Index(
            "ix_ip_client_instructions_source_communication_id",
            "source_communication_id",
            "company_id",
        ),
        Index(
            "ix_ip_client_instructions_acknowledged_by_membership_id",
            "acknowledged_by_membership_id",
            "company_id",
        ),
        Index(
            "ix_ip_client_instructions_supersedes_instruction_id",
            "supersedes_instruction_id",
            "company_id",
        ),
        Index(
            "ix_ip_client_instructions_resulting_event_id",
            "resulting_event_id",
            "company_id",
        ),
        Index(
            "ix_ip_client_instructions_created_by_membership_id",
            "created_by_membership_id",
            "company_id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(String(36), nullable=False)
    docket_id: Mapped[str] = mapped_column(String(36), nullable=False)
    renewal_term_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    instruction_thread_key: Mapped[str] = mapped_column(String(120), nullable=False)
    instruction_kind: Mapped[str] = mapped_column(
        String(32), nullable=False, default="renewal", server_default="renewal"
    )
    instruction_version: Mapped[int] = mapped_column(Integer, nullable=False)
    row_version: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    decision: Mapped[str] = mapped_column(String(32), nullable=False)
    status: Mapped[str] = mapped_column(String(32), nullable=False, default="pending")
    scope_json: Mapped[dict[str, object]] = mapped_column(JSON, nullable=False)
    options_json: Mapped[list[dict[str, object]]] = mapped_column(JSON, nullable=False)
    instruction_deadline_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    source_channel: Mapped[str] = mapped_column(String(40), nullable=False)
    source_communication_id: Mapped[str | None] = mapped_column(
        ForeignKey("communications.id", ondelete="RESTRICT"), nullable=True
    )
    source_portal_user_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    source_portal_grant_id: Mapped[str | None] = mapped_column(
        String(36), nullable=True
    )
    portal_publication_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    authority_name: Mapped[str] = mapped_column(String(255), nullable=False)
    authority_reference: Mapped[str | None] = mapped_column(String(255), nullable=True)
    evidence_refs_json: Mapped[list[str]] = mapped_column(JSON, nullable=False, default=list)
    received_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    acknowledged_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    acknowledged_by_membership_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    acknowledgement_reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    supersedes_instruction_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    resulting_event_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    created_by_membership_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    creator_label_snapshot: Mapped[str] = mapped_column(String(255), nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )


class IpForeignAssociateInstruction(Base):
    """Versioned coordination record linking existing legal-operation owners."""

    __tablename__ = "ip_foreign_associate_instructions"
    __table_args__ = (
        ForeignKeyConstraint(
            ["docket_id", "company_id"],
            ["ip_docket_records.id", "ip_docket_records.company_id"],
            name="fk_ip_foreign_associate_docket_company",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["source_client_instruction_id", "company_id"],
            ["ip_client_instructions.id", "ip_client_instructions.company_id"],
            name="fk_ip_foreign_associate_client_instruction_company",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["supersedes_instruction_id", "company_id"],
            [
                "ip_foreign_associate_instructions.id",
                "ip_foreign_associate_instructions.company_id",
            ],
            name="fk_ip_foreign_associate_supersedes_company",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["responsible_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_ip_foreign_associate_responsible_company",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["approved_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_ip_foreign_associate_approver_company",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["privileged_approved_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_ip_foreign_associate_privileged_approver_company",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["created_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_ip_foreign_associate_creator_company",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["updated_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_ip_foreign_associate_updater_company",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            [
                "neutralized_by_ip_lifecycle_event_id",
                "company_id",
                "docket_id",
                "neutralized_by_ip_lifecycle_version",
            ],
            [
                "ip_docket_events.id",
                "ip_docket_events.company_id",
                "ip_docket_events.docket_id",
                "ip_docket_events.resulting_lifecycle_version",
            ],
            name="fk_ip_foreign_associate_neutralized_event_company",
            ondelete="RESTRICT",
        ),
        UniqueConstraint("id", "company_id", name="uq_ip_foreign_associate_id_company"),
        UniqueConstraint(
            "company_id",
            "instruction_thread_key",
            "instruction_version",
            name="uq_ip_foreign_associate_thread_version",
        ),
        CheckConstraint("instruction_version > 0", name="ck_ip_foreign_associate_version_positive"),
        CheckConstraint("row_version > 0", name="ck_ip_foreign_associate_row_version_positive"),
        CheckConstraint(
            "status IN ('draft', 'approved', 'dispatched', 'acknowledged', 'in_progress', "
            "'filing_reported', 'evidence_verified', 'invoiced', 'completed', 'refused', "
            "'superseded', 'cancelled')",
            name="ck_ip_foreign_associate_status",
        ),
        CheckConstraint(
            "source_client_instruction_id IS NOT NULL OR "
            "(client_authority_reference IS NOT NULL AND "
            "length(trim(client_authority_reference)) > 0)",
            name="ck_ip_foreign_associate_client_authority",
        ),
        CheckConstraint(
            "supersedes_instruction_id IS NULL OR supersedes_instruction_id <> id",
            name="ck_ip_foreign_associate_supersedes_not_self",
        ),
        CheckConstraint(
            "status IN ('draft', 'cancelled') OR "
            "(approved_at IS NOT NULL AND approved_by_membership_id IS NOT NULL)",
            name="ck_ip_foreign_associate_approved_state",
        ),
        CheckConstraint(
            "dispatch_communication_id IS NULL OR external_dispatch_reference IS NULL",
            name="ck_ip_foreign_associate_single_dispatch_owner",
        ),
        CheckConstraint(
            "status NOT IN ('dispatched', 'acknowledged', 'in_progress', 'filing_reported', "
            "'evidence_verified', 'invoiced', 'completed', 'refused', 'superseded') OR "
            "(dispatch_communication_id IS NOT NULL OR external_dispatch_reference IS NOT NULL)",
            name="ck_ip_foreign_associate_dispatch_required",
        ),
        CheckConstraint(
            "status NOT IN ('acknowledged', 'in_progress', 'filing_reported', "
            "'evidence_verified', 'invoiced', 'completed') OR "
            "(acknowledged_at IS NOT NULL AND acknowledgement_reference IS NOT NULL)",
            name="ck_ip_foreign_associate_acknowledgement_required",
        ),
        CheckConstraint(
            "(neutralized_by_ip_lifecycle_event_id IS NULL AND "
            "neutralized_by_ip_lifecycle_version IS NULL AND neutralized_at IS NULL) OR "
            "(neutralized_by_ip_lifecycle_event_id IS NOT NULL AND "
            "neutralized_by_ip_lifecycle_version IS NOT NULL AND neutralized_at IS NOT NULL)",
            name="ck_ip_foreign_associate_lifecycle_provenance_complete",
        ),
        CheckConstraint(
            "neutralized_by_ip_lifecycle_version IS NULL OR "
            "neutralized_by_ip_lifecycle_version > 0",
            name="ck_ip_foreign_associate_lifecycle_version_positive",
        ),
        CheckConstraint(
            "neutralized_by_ip_lifecycle_event_id IS NULL OR status = 'cancelled'",
            name="ck_ip_foreign_associate_lifecycle_terminal_state",
        ),
        Index(
            "ix_ip_foreign_associate_company_docket_status",
            "company_id",
            "docket_id",
            "status",
        ),
        Index(
            "ix_ip_foreign_associate_company_response_due",
            "company_id",
            "response_due_at",
            "status",
        ),
        Index("ix_ip_foreign_associate_outside_counsel_id", "outside_counsel_id"),
        Index("ix_ip_foreign_associate_assignment_id", "assignment_id"),
        Index("ix_ip_foreign_associate_dispatch_communication_id", "dispatch_communication_id"),
        Index("ix_ip_foreign_associate_estimate_cost_item_id", "estimate_cost_item_id"),
        Index("ix_ip_foreign_associate_actual_cost_item_id", "actual_cost_item_id"),
        Index("ix_ip_foreign_associate_spend_record_id", "spend_record_id"),
        Index(
            "ix_ip_foreign_associate_ip_lifecycle_event",
            "neutralized_by_ip_lifecycle_event_id",
            "company_id",
            "docket_id",
            "neutralized_by_ip_lifecycle_version",
        ),
        Index(
            "ix_ip_foreign_associate_neutralized_lifecycle_version",
            "neutralized_by_ip_lifecycle_version",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(String(36), nullable=False)
    docket_id: Mapped[str] = mapped_column(String(36), nullable=False, index=True)
    instruction_thread_key: Mapped[str] = mapped_column(String(120), nullable=False)
    instruction_version: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    row_version: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    supersedes_instruction_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    source_client_instruction_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    client_authority_reference: Mapped[str | None] = mapped_column(String(500), nullable=True)
    target_jurisdiction: Mapped[str] = mapped_column(String(80), nullable=False)
    outside_counsel_id: Mapped[str] = mapped_column(
        ForeignKey("outside_counsel.id", ondelete="RESTRICT"), nullable=False
    )
    assignment_id: Mapped[str | None] = mapped_column(
        ForeignKey("matter_outside_counsel_assignments.id", ondelete="RESTRICT"), nullable=True
    )
    responsible_membership_id: Mapped[str] = mapped_column(String(36), nullable=False)
    scope_json: Mapped[dict[str, object]] = mapped_column(JSON, nullable=False, default=dict)
    selected_document_refs_json: Mapped[list[str]] = mapped_column(
        JSON, nullable=False, default=list
    )
    privileged_document_refs_json: Mapped[list[str]] = mapped_column(
        JSON, nullable=False, default=list
    )
    estimate_cost_item_id: Mapped[str] = mapped_column(
        ForeignKey("ip_cost_items.id", ondelete="RESTRICT"), nullable=False
    )
    estimate_terms_json: Mapped[dict[str, object]] = mapped_column(
        JSON, nullable=False, default=dict
    )
    budget_policy_reference: Mapped[str] = mapped_column(String(500), nullable=False)
    approved_by_membership_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    approved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    privileged_approved_by_membership_id: Mapped[str | None] = mapped_column(
        String(36), nullable=True
    )
    privileged_approved_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    dispatch_communication_id: Mapped[str | None] = mapped_column(
        ForeignKey("communications.id", ondelete="RESTRICT"), nullable=True
    )
    external_dispatch_reference: Mapped[str | None] = mapped_column(String(500), nullable=True)
    external_delivery_reference: Mapped[str | None] = mapped_column(String(500), nullable=True)
    external_delivered_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    dispatched_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    acknowledged_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    acknowledgement_reference: Mapped[str | None] = mapped_column(String(500), nullable=True)
    response_due_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    filing_identifier: Mapped[str | None] = mapped_column(String(255), nullable=True)
    filing_reported_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    filing_evidence_refs_json: Mapped[list[str]] = mapped_column(JSON, nullable=False, default=list)
    filing_verified_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    actual_cost_item_id: Mapped[str | None] = mapped_column(
        ForeignKey("ip_cost_items.id", ondelete="RESTRICT"), nullable=True
    )
    spend_record_id: Mapped[str | None] = mapped_column(
        ForeignKey("outside_counsel_spend_records.id", ondelete="RESTRICT"), nullable=True
    )
    neutralized_by_ip_lifecycle_event_id: Mapped[str | None] = mapped_column(
        String(36), nullable=True
    )
    neutralized_by_ip_lifecycle_version: Mapped[int | None] = mapped_column(Integer, nullable=True)
    neutralized_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    status: Mapped[str] = mapped_column(String(24), nullable=False, default="draft")
    created_by_membership_id: Mapped[str] = mapped_column(String(36), nullable=False)
    updated_by_membership_id: Mapped[str] = mapped_column(String(36), nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )


class IpResponsibilityAssignment(Base):
    """Effective-dated legal responsibility and acknowledgement evidence."""

    __tablename__ = "ip_responsibility_assignments"
    __table_args__ = (
        ForeignKeyConstraint(
            ["docket_id", "company_id"],
            ["ip_docket_records.id", "ip_docket_records.company_id"],
            name="fk_ip_responsibility_docket_company",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["deadline_id", "company_id"],
            ["ip_deadlines.id", "ip_deadlines.company_id"],
            name="fk_ip_responsibility_deadline_company",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_ip_responsibility_membership_company",
            ondelete="RESTRICT",
        ),
        CheckConstraint(
            "role IN ('primary', 'backup', 'supervisor', 'docketing')",
            name="ck_ip_responsibility_role",
        ),
        CheckConstraint(
            "effective_until IS NULL OR effective_until >= effective_from",
            name="ck_ip_responsibility_effective_range",
        ),
        CheckConstraint("version > 0", name="ck_ip_responsibility_version_positive"),
        Index(
            "ix_ip_responsibility_active_deadline_role",
            "deadline_id",
            "role",
            "effective_until",
        ),
        ForeignKeyConstraint(
            ["created_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_ip_responsibility_assignments_created_by_membership_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        Index(
            "ix_fk_ip_responsibility_assignments_created_by_memb_15da2d8c",
            "created_by_membership_id",
            "company_id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(String(36), nullable=False, index=True)
    docket_id: Mapped[str] = mapped_column(String(36), nullable=False)
    deadline_id: Mapped[str] = mapped_column(String(36), nullable=False)
    membership_id: Mapped[str] = mapped_column(String(36), nullable=False)
    membership_label_snapshot: Mapped[str] = mapped_column(String(255), nullable=False)
    role: Mapped[str] = mapped_column(String(24), nullable=False)
    effective_from: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    effective_until: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    accepted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    delegation_reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    replacement_source: Mapped[str] = mapped_column(String(120), nullable=False)
    escalation_policy_json: Mapped[dict] = mapped_column(JSON, nullable=False)
    version: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    created_by_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"), nullable=True
    )
    creator_label_snapshot: Mapped[str] = mapped_column(String(255), nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )


class BulkImportJob(Base):
    """Neutral, domain-tagged bulk import owner (ARCH-OPS-23).

    Deliberately not IP-specific: `domain` selects the typed row table. The
    legacy `matter_bulk_import_jobs` and `employee_bulk_import_jobs` owners stay
    canonical for their domains and are not migrated here.
    """

    __tablename__ = "bulk_import_jobs"
    __table_args__ = (
        ForeignKeyConstraint(
            ["created_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_bulk_import_job_creator_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        UniqueConstraint("id", "company_id", name="uq_bulk_import_job_company"),
        UniqueConstraint(
            "company_id", "domain", "idempotency_key", name="uq_bulk_import_job_idempotency"
        ),
        CheckConstraint("domain IN ('ip_trademark')", name="ck_bulk_import_job_domain"),
        CheckConstraint(
            "status IN ('staged', 'preview_ready', 'committed', "
            "'committed_with_errors', 'failed', 'cancelled')",
            name="ck_bulk_import_job_status",
        ),
        CheckConstraint("total_rows >= 0", name="ck_bulk_import_job_total_rows"),
        Index(
            "ix_fk_bulk_import_jobs_created_by_memb_243b39bd",
            "created_by_membership_id",
            "company_id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"), nullable=False
    )
    domain: Mapped[str] = mapped_column(String(32), nullable=False)
    filename: Mapped[str] = mapped_column(String(255), nullable=False)
    source_sha256: Mapped[str] = mapped_column(String(64), nullable=False)
    status: Mapped[str] = mapped_column(String(24), nullable=False, default="staged")
    total_rows: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    valid_rows: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    invalid_rows: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    committed_rows: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    failed_rows: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    preview_token: Mapped[str | None] = mapped_column(String(64), nullable=True)
    preview_expires_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    idempotency_key: Mapped[str | None] = mapped_column(String(120), nullable=True)
    committed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_by_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"), nullable=True
    )
    creator_label_snapshot: Mapped[str] = mapped_column(String(255), nullable=False)
    version: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )


class IpImportRow(Base):
    """Typed IP staging row for one `bulk_import_jobs` entry."""

    __tablename__ = "ip_import_rows"
    __table_args__ = (
        ForeignKeyConstraint(
            ["job_id", "company_id"],
            ["bulk_import_jobs.id", "bulk_import_jobs.company_id"],
            name="fk_ip_import_row_job_company",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["created_docket_id", "company_id"],
            ["ip_docket_records.id", "ip_docket_records.company_id"],
            name="fk_ip_import_row_created_docket_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        ForeignKeyConstraint(
            ["reconciled_target_docket_id", "company_id"],
            ["ip_docket_records.id", "ip_docket_records.company_id"],
            name="fk_ip_import_row_reconciled_docket_company",
            ondelete="RESTRICT",
        ),
        UniqueConstraint("job_id", "row_number", name="uq_ip_import_row_number"),
        CheckConstraint("row_number > 0", name="ck_ip_import_row_number_positive"),
        CheckConstraint(
            "validation_status IN ('valid', 'invalid')",
            name="ck_ip_import_row_validation_status",
        ),
        CheckConstraint(
            "commit_status IN ('pending', 'committed', 'failed', 'skipped')",
            name="ck_ip_import_row_commit_status",
        ),
        CheckConstraint(
            "reconciliation_decision IS NULL OR reconciliation_decision IN "
            "('create_separate', 'link_existing', 'skip')",
            name="ck_ip_import_row_reconciliation_decision",
        ),
        Index("ix_ip_import_rows_job_commit", "job_id", "commit_status"),
        Index(
            "ix_fk_ip_import_rows_created_docket__35c9b392",
            "created_docket_id",
            "company_id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True
    )
    job_id: Mapped[str] = mapped_column(String(36), nullable=False)
    row_number: Mapped[int] = mapped_column(Integer, nullable=False)
    raw_json: Mapped[dict] = mapped_column(JSON, nullable=False)
    normalized_json: Mapped[dict] = mapped_column(JSON, nullable=False)
    validation_status: Mapped[str] = mapped_column(String(16), nullable=False, default="valid")
    errors_json: Mapped[list] = mapped_column(JSON, nullable=False, default=list)
    duplicate_candidates_json: Mapped[list] = mapped_column(JSON, nullable=False, default=list)
    reconciliation_decision: Mapped[str | None] = mapped_column(String(24), nullable=True)
    reconciled_target_docket_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    commit_status: Mapped[str] = mapped_column(String(16), nullable=False, default="pending")
    commit_error_code: Mapped[str | None] = mapped_column(String(80), nullable=True)
    created_docket_id: Mapped[str | None] = mapped_column(
        ForeignKey("ip_docket_records.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )


class IpDocketControlReview(Base):
    """A daily docket control report that can be signed off (CAL-OPS-09).

    The report is materialized as a hash-bound canonical snapshot: query/schema
    versions, timezone and hidden-count policy, included record IDs/hashes,
    freshness, exceptions and aggregate output all remain exactly as reviewed.
    Check constraints refuse a sign-off on an incomplete or export-failed
    review so the database enforces the same rule as the service.
    """

    __tablename__ = "ip_docket_control_reviews"
    __table_args__ = (
        ForeignKeyConstraint(
            ["signed_off_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_ip_control_review_signer_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        ForeignKeyConstraint(
            ["created_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_ip_control_review_creator_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        CheckConstraint(
            "completeness_status IN ('complete', 'incomplete')",
            name="ck_ip_control_review_completeness",
        ),
        CheckConstraint(
            "export_status IN ('not_requested', 'generated', 'failed')",
            name="ck_ip_control_review_export_status",
        ),
        CheckConstraint(
            "signed_off_at IS NULL OR "
            "(completeness_status = 'complete' AND export_status <> 'failed')",
            name="ck_ip_control_review_signoff_requires_clean",
        ),
        CheckConstraint(
            "signed_off_at IS NULL OR signed_off_by_membership_id IS NOT NULL",
            name="ck_ip_control_review_signoff_has_signer",
        ),
        CheckConstraint(
            "required_signature_count IN (1, 2) AND required_sample_size BETWEEN 0 AND 20",
            name="ck_ip_control_review_policy_bounds",
        ),
        UniqueConstraint("id", "company_id", name="uq_ip_control_review_id_company"),
        UniqueConstraint(
            "id",
            "company_id",
            "manifest_sha256",
            name="uq_ip_control_review_id_company_manifest",
        ),
        ForeignKeyConstraint(
            ["predecessor_review_id", "company_id"],
            ["ip_docket_control_reviews.id", "ip_docket_control_reviews.company_id"],
            name="fk_ip_control_review_predecessor_company",
            ondelete="RESTRICT",
            use_alter=True,
        ),
        Index("ix_ip_docket_control_reviews_company_generated", "company_id", "generated_at"),
        Index("ix_ip_control_review_predecessor", "predecessor_review_id"),
        Index(
            "ix_fk_ip_docket_control_reviews_created_by_memb_1109219e",
            "created_by_membership_id",
            "company_id",
        ),
        Index(
            "ix_fk_ip_docket_control_reviews_signed_off_by_m_0120b302",
            "signed_off_by_membership_id",
            "company_id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"), nullable=False
    )
    generated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    filters_json: Mapped[dict] = mapped_column(JSON, nullable=False, default=dict)
    freshness_json: Mapped[dict] = mapped_column(JSON, nullable=False, default=dict)
    completeness_status: Mapped[str] = mapped_column(String(16), nullable=False, default="complete")
    incompleteness_reasons_json: Mapped[list] = mapped_column(JSON, nullable=False, default=list)
    mandatory_exception_ids_json: Mapped[list] = mapped_column(JSON, nullable=False, default=list)
    query_version: Mapped[str] = mapped_column(String(64), nullable=False)
    snapshot_schema_version: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    report_snapshot_json: Mapped[dict] = mapped_column(JSON, nullable=False)
    manifest_sha256: Mapped[str] = mapped_column(String(64), nullable=False)
    review_policy_json: Mapped[dict] = mapped_column(JSON, nullable=False, default=dict)
    required_signature_count: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    required_sample_size: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    predecessor_review_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    delta_json: Mapped[dict] = mapped_column(JSON, nullable=False, default=dict)
    export_status: Mapped[str] = mapped_column(String(16), nullable=False, default="not_requested")
    export_error_redacted: Mapped[str | None] = mapped_column(String(500), nullable=True)
    signed_off_by_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"), nullable=True
    )
    signer_label_snapshot: Mapped[str | None] = mapped_column(String(255), nullable=True)
    signed_off_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    version: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    created_by_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )


class IpControlReviewExceptionDecision(Base):
    """Append-only resolution or annotation for one frozen report exception."""

    __tablename__ = "ip_control_review_exception_decisions"
    __table_args__ = (
        ForeignKeyConstraint(
            ["review_id", "company_id"],
            ["ip_docket_control_reviews.id", "ip_docket_control_reviews.company_id"],
            name="fk_ip_control_exception_decision_review_company",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["decided_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_ip_control_exception_decision_actor_company",
            ondelete="RESTRICT",
        ),
        CheckConstraint(
            "disposition IN ('resolved', 'annotated')",
            name="ck_ip_control_exception_decision_disposition",
        ),
        UniqueConstraint(
            "review_id",
            "docket_id",
            "exception_kind",
            name="uq_ip_control_exception_decision",
        ),
        Index("ix_ip_control_exception_decision_review", "review_id", "decided_at"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True
    )
    review_id: Mapped[str] = mapped_column(String(36), nullable=False)
    docket_id: Mapped[str] = mapped_column(String(36), nullable=False)
    exception_kind: Mapped[str] = mapped_column(String(40), nullable=False)
    disposition: Mapped[str] = mapped_column(String(16), nullable=False)
    annotation: Mapped[str] = mapped_column(Text, nullable=False)
    evidence_reference: Mapped[str] = mapped_column(String(500), nullable=False)
    decided_by_membership_id: Mapped[str] = mapped_column(String(36), nullable=False)
    decided_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )


class IpControlReviewSampleEvidence(Base):
    """Append-only second-reviewer sample against one included docket."""

    __tablename__ = "ip_control_review_sample_evidence"
    __table_args__ = (
        ForeignKeyConstraint(
            ["review_id", "company_id"],
            ["ip_docket_control_reviews.id", "ip_docket_control_reviews.company_id"],
            name="fk_ip_control_sample_review_company",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["reviewer_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_ip_control_sample_reviewer_company",
            ondelete="RESTRICT",
        ),
        UniqueConstraint(
            "review_id",
            "docket_id",
            "reviewer_membership_id",
            name="uq_ip_control_sample_reviewer_docket",
        ),
        Index("ix_ip_control_sample_review", "review_id", "sampled_at"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True
    )
    review_id: Mapped[str] = mapped_column(String(36), nullable=False)
    docket_id: Mapped[str] = mapped_column(String(36), nullable=False)
    reviewer_membership_id: Mapped[str] = mapped_column(String(36), nullable=False)
    source_evidence_reference: Mapped[str] = mapped_column(String(500), nullable=False)
    calculation_evidence_reference: Mapped[str] = mapped_column(String(500), nullable=False)
    coverage_evidence_reference: Mapped[str] = mapped_column(String(500), nullable=False)
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    sampled_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )


class IpControlReviewSignature(Base):
    """One immutable signature bound to the exact report manifest."""

    __tablename__ = "ip_control_review_signatures"
    __table_args__ = (
        ForeignKeyConstraint(
            ["review_id", "company_id"],
            ["ip_docket_control_reviews.id", "ip_docket_control_reviews.company_id"],
            name="fk_ip_control_signature_review_company",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["review_id", "company_id", "manifest_sha256"],
            [
                "ip_docket_control_reviews.id",
                "ip_docket_control_reviews.company_id",
                "ip_docket_control_reviews.manifest_sha256",
            ],
            name="fk_ip_control_signature_manifest",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["signer_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_ip_control_signature_signer_company",
            ondelete="RESTRICT",
        ),
        CheckConstraint(
            "(signer_role = 'preparer' AND sequence = 1) OR "
            "(signer_role = 'reviewer' AND sequence = 2)",
            name="ck_ip_control_signature_role_sequence",
        ),
        UniqueConstraint("review_id", "signer_membership_id", name="uq_ip_control_signature_actor"),
        UniqueConstraint("review_id", "sequence", name="uq_ip_control_signature_sequence"),
        UniqueConstraint("review_id", "signer_role", name="uq_ip_control_signature_role"),
        Index("ix_ip_control_signature_manifest_sha256", "manifest_sha256"),
        Index(
            "ix_fk_ip_control_review_signatures_review_id_compa_70dcbd1c",
            "review_id",
            "company_id",
            "manifest_sha256",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True
    )
    review_id: Mapped[str] = mapped_column(String(36), nullable=False)
    signer_membership_id: Mapped[str] = mapped_column(String(36), nullable=False)
    signer_role: Mapped[str] = mapped_column(String(16), nullable=False)
    signer_label_snapshot: Mapped[str] = mapped_column(String(255), nullable=False)
    attestation: Mapped[str] = mapped_column(Text, nullable=False)
    manifest_sha256: Mapped[str] = mapped_column(String(64), nullable=False)
    sequence: Mapped[int] = mapped_column(Integer, nullable=False)
    signed_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )


class IpDocketQueue(Base):
    """A saved daily-docket queue (CAL-OPS-09).

    A queue is a named, reusable set of daily-docket filters. Scoping is
    explicit: a queue with ``team_id`` is shared with that team, and one
    without it belongs to the member who saved it. There is no company-wide
    tier, because a queue that everyone can edit is a queue nobody owns.
    """

    __tablename__ = "ip_docket_queues"
    __table_args__ = (
        ForeignKeyConstraint(
            ["team_id", "company_id"],
            ["teams.id", "teams.company_id"],
            name="fk_ip_docket_queue_team_company",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["owner_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_ip_docket_queue_owner_company",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["created_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_ip_docket_queue_creator_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        UniqueConstraint("company_id", "name", name="uq_ip_docket_queue_company_name"),
        CheckConstraint(
            "team_id IS NOT NULL OR owner_membership_id IS NOT NULL",
            name="ck_ip_docket_queue_has_scope",
        ),
        Index("ix_ip_docket_queues_company_team", "company_id", "team_id"),
        Index(
            "ix_fk_ip_docket_queues_created_by_memb_3203521f",
            "created_by_membership_id",
            "company_id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"), nullable=False
    )
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    description: Mapped[str | None] = mapped_column(String(500), nullable=True)
    filters_json: Mapped[dict] = mapped_column(JSON, nullable=False, default=dict)
    team_id: Mapped[str | None] = mapped_column(
        String(36), nullable=True, index=True
    )
    owner_membership_id: Mapped[str | None] = mapped_column(
        String(36), nullable=True
    )
    created_by_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )


__all__ = [
    "BulkImportJob",
    "CompanyIpRulePolicy",
    "CompanyNoticeIpLink",
    "IpAsset",
    "IpClientInstruction",
    "IpControlReviewExceptionDecision",
    "IpControlReviewSampleEvidence",
    "IpControlReviewSignature",
    "IpCostItem",
    "IpCostItemCorrection",
    "IpDeadline",
    "IpDeadlineCoverage",
    "IpDeadlineIncident",
    "IpDeadlineIncidentAction",
    "IpDeadlineIncidentImpact",
    "IpDeadlineIncidentNotificationDecision",
    "IpDocketControlReview",
    "IpDocketEvent",
    "IpDocketQueue",
    "IpDocketRecord",
    "IpDocument",
    "IpDocumentLink",
    "IpDocumentTaxonomyAlias",
    "IpDocumentTaxonomyEntry",
    "IpDocumentVersion",
    "IpEvidenceCandidate",
    "IpFilingTransaction",
    "IpForeignAssociateInstruction",
    "IpIdentifier",
    "IpImportRow",
    "IpIncidentKillSwitch",
    "IpJournalIngestionRun",
    "IpJournalPublication",
    "IpMatterLink",
    "IpPartyAndRole",
    "IpPatentApplication",
    "IpPatentApplicationIdentifier",
    "IpPatentApplicationIdentity",
    "IpPatentApplicationVersion",
    "IpPatentFamily",
    "IpPatentFamilyVersion",
    "IpPatentPartyDetail",
    "IpPatentPriorityDetail",
    "IpPortfolioExportJob",
    "IpPortfolioRenewalOccurrence",
    "IpPortfolioRenewalSeries",
    "IpPortfolioSavedView",
    "IpPostRegistrationRecordal",
    "IpProceeding",
    "IpRegistryDiff",
    "IpRegistryLink",
    "IpRegistrySnapshot",
    "IpRegistrySyncAttempt",
    "IpRelatedRightObligation",
    "IpRelationship",
    "IpRenewalTerm",
    "IpResponsibilityAssignment",
    "IpRuleSet",
    "IpRuleVersion",
    "IpTitleInterest",
    "IpTrackedCaseLink",
    "IpTrademarkParticularVersion",
    "IpWatchHandoff",
    "IpWatchHit",
    "IpWatchProfile",
    "IpWorkflowDefinition",
    "IpWorkflowVersion",
    "IpWorkspaceConfiguration",
    "IpWorkspaceTestResult",
    "LegalWorkingCalendar",
    "LegalWorkingCalendarVersion",
    "TrademarkApplication",
    "TrademarkApplicationScope",
    "TrademarkInternationalRegistration",
    "TrademarkRepresentation",
]
