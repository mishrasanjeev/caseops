"""Authorities, statutes, legal updates, judgment alerts, and research-answer models."""

from __future__ import annotations

from decimal import Decimal

from caseops_api.db.models._common import (
    JSON,
    Any,
    Base,
    Boolean,
    CheckConstraint,
    Date,
    DateTime,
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
    relationship,
    text,
    true,
    utcnow,
    uuid4,
)
from caseops_api.db.models._enums import AuthorityCitationTreatment, AuthorityIngestionStatus


class JudgmentAlertRule(Base):
    __tablename__ = "judgment_alert_rules"
    __table_args__ = (
        ForeignKeyConstraint(
            ["created_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_judgment_alert_rules_created_by_membership_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        Index(
            "ix_fk_judgment_alert_rules_created_by_memb_b5527690",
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
    name: Mapped[str] = mapped_column(String(160), nullable=False)
    query_terms_json: Mapped[list[str] | None] = mapped_column(JSON, nullable=True)
    court_name: Mapped[str | None] = mapped_column(String(255), nullable=True, index=True)
    forum_level: Mapped[str | None] = mapped_column(String(40), nullable=True, index=True)
    judge_name: Mapped[str | None] = mapped_column(String(255), nullable=True)
    practice_area: Mapped[str | None] = mapped_column(String(120), nullable=True)
    statute_terms_json: Mapped[list[str] | None] = mapped_column(JSON, nullable=True)
    document_types_json: Mapped[list[str] | None] = mapped_column(JSON, nullable=True)
    since_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    until_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    is_archived: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, index=True,
        server_default=false(),
    )
    archived_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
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
    alerts: Mapped[list[JudgmentAlert]] = relationship(
        back_populates="rule",
        cascade="all, delete-orphan",
    )


class JudgmentAlert(Base):
    __tablename__ = "judgment_alerts"
    __table_args__ = (
        UniqueConstraint(
            "rule_id",
            "authority_document_id",
            name="uq_judgment_alert_rule_authority",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    rule_id: Mapped[str] = mapped_column(
        ForeignKey("judgment_alert_rules.id", ondelete="CASCADE"),
        nullable=False,
    )
    authority_document_id: Mapped[str] = mapped_column(
        ForeignKey("authority_documents.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    match_reason: Mapped[str] = mapped_column(String(500), nullable=False)
    snippet: Mapped[str | None] = mapped_column(String(280), nullable=True)
    is_read: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, index=True,
        server_default=false(),
    )
    read_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    dismissed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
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
    rule: Mapped[JudgmentAlertRule] = relationship(back_populates="alerts")
    authority_document: Mapped[AuthorityDocument] = relationship()


class LegalUpdateWatchlist(Base):
    __tablename__ = "legal_update_watchlists"
    __table_args__ = (
        ForeignKeyConstraint(
            ["created_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_legal_update_watchlists_created_by_membership_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        ForeignKeyConstraint(
            ["matter_id", "company_id"],
            ["matters.id", "matters.company_id"],
            name="fk_legal_update_watchlists_matter_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        Index(
            "ix_fk_legal_update_watchlists_created_by_memb_4d2e28c4",
            "created_by_membership_id",
            "company_id",
        ),
        Index(
            "ix_fk_legal_update_watchlists_matter_id_compa_c414a743",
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
    created_by_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
    )
    name: Mapped[str] = mapped_column(String(160), nullable=False)
    practice_area: Mapped[str | None] = mapped_column(String(120), nullable=True)
    statute_id: Mapped[str | None] = mapped_column(
        String(64),
        ForeignKey("statutes.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    jurisdiction: Mapped[str | None] = mapped_column(String(120), nullable=True)
    statute_terms_json: Mapped[list[str] | None] = mapped_column(JSON, nullable=True)
    source_key: Mapped[str | None] = mapped_column(String(120), nullable=True, index=True)
    source_category: Mapped[str | None] = mapped_column(String(80), nullable=True, index=True)
    update_types_json: Mapped[list[str] | None] = mapped_column(JSON, nullable=True)
    since_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    until_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    matter_id: Mapped[str | None] = mapped_column(
        ForeignKey("matters.id", ondelete="SET NULL"),
        nullable=True,
    )
    contract_id: Mapped[str | None] = mapped_column(
        ForeignKey("contracts.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    is_archived: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, index=True,
        server_default=false(),
    )
    archived_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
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
    statute: Mapped[Statute | None] = relationship("Statute")
    matter: Mapped[Any | None] = relationship("Matter", foreign_keys=[matter_id])
    contract: Mapped[Any | None] = relationship("Contract")
    alerts: Mapped[list[LegalUpdateAlert]] = relationship(
        back_populates="watchlist",
        cascade="all, delete-orphan",
    )


class LegalUpdateAlert(Base):
    __tablename__ = "legal_update_alerts"
    __table_args__ = (
        UniqueConstraint(
            "watchlist_id",
            "source_record_key",
            name="uq_legal_update_watchlist_source_record",
        ),
        ForeignKeyConstraint(
            ["matter_id", "company_id"],
            ["matters.id", "matters.company_id"],
            name="fk_legal_update_alerts_matter_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        Index(
            "ix_fk_legal_update_alerts_matter_id_compa_bd944197",
            "matter_id",
            "company_id",
        ),
        Index(
            "ix_legal_update_alerts_company_read_created",
            "company_id",
            "is_read",
            "created_at",
            "id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=False,
    )
    watchlist_id: Mapped[str] = mapped_column(
        ForeignKey("legal_update_watchlists.id", ondelete="CASCADE"),
        nullable=False,
    )
    source_record_key: Mapped[str] = mapped_column(String(160), nullable=False)
    source_record_id: Mapped[str | None] = mapped_column(
        ForeignKey("legal_update_source_records.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    update_type: Mapped[str] = mapped_column(String(40), nullable=False, index=True)
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    statute_id: Mapped[str | None] = mapped_column(
        String(64),
        ForeignKey("statutes.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    statute_section_id: Mapped[str | None] = mapped_column(
        ForeignKey("statute_sections.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    authority_document_id: Mapped[str | None] = mapped_column(
        ForeignKey("authority_documents.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    matter_id: Mapped[str | None] = mapped_column(
        ForeignKey("matters.id", ondelete="SET NULL"),
        nullable=True,
    )
    contract_id: Mapped[str | None] = mapped_column(
        ForeignKey("contracts.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    statute_name: Mapped[str | None] = mapped_column(String(255), nullable=True)
    section_number: Mapped[str | None] = mapped_column(String(64), nullable=True)
    jurisdiction: Mapped[str | None] = mapped_column(String(120), nullable=True)
    source_key: Mapped[str] = mapped_column(String(120), nullable=False, index=True)
    source_category: Mapped[str] = mapped_column(String(80), nullable=False, index=True)
    source_url: Mapped[str | None] = mapped_column(String(500), nullable=True)
    provenance_status: Mapped[str] = mapped_column(String(80), nullable=False)
    relevance_explanation: Mapped[str] = mapped_column(String(500), nullable=False)
    snippet: Mapped[str | None] = mapped_column(String(280), nullable=True)
    summary_json: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    effective_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    published_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    decision_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    is_read: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, index=True,
        server_default=false(),
    )
    read_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    dismissed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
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
    watchlist: Mapped[LegalUpdateWatchlist] = relationship(back_populates="alerts")
    source_record: Mapped[LegalUpdateSourceRecord | None] = relationship("LegalUpdateSourceRecord")
    statute: Mapped[Statute | None] = relationship("Statute")
    statute_section: Mapped[StatuteSection | None] = relationship("StatuteSection")
    authority_document: Mapped[AuthorityDocument | None] = relationship("AuthorityDocument")
    matter: Mapped[Any | None] = relationship("Matter", foreign_keys=[matter_id])
    contract: Mapped[Any | None] = relationship("Contract")


class LegalUpdateSourceRun(Base):
    __tablename__ = "legal_update_source_runs"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    source_key: Mapped[str] = mapped_column(String(120), nullable=False, index=True)
    status: Mapped[str] = mapped_column(String(24), nullable=False, index=True)
    started_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        nullable=False,
    )
    completed_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
    )
    fetched_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    created_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    changed_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    error_message: Mapped[str | None] = mapped_column(Text, nullable=True)
    metadata_json: Mapped[dict | None] = mapped_column(JSON, nullable=True)


class LegalUpdateSourceRecord(Base):
    __tablename__ = "legal_update_source_records"
    __table_args__ = (
        UniqueConstraint(
            "source_key",
            "source_record_key",
            name="uq_legal_update_source_records_source_record",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    source_key: Mapped[str] = mapped_column(String(120), nullable=False)
    source_record_key: Mapped[str] = mapped_column(String(200), nullable=False, index=True)
    update_type: Mapped[str] = mapped_column(String(40), nullable=False, index=True)
    title: Mapped[str] = mapped_column(String(500), nullable=False)
    normalized_title: Mapped[str] = mapped_column(String(500), nullable=False, index=True)
    source_url: Mapped[str] = mapped_column(String(800), nullable=False)
    source_document_url: Mapped[str | None] = mapped_column(String(800), nullable=True)
    published_date: Mapped[date | None] = mapped_column(Date, nullable=True, index=True)
    effective_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    act_year: Mapped[int | None] = mapped_column(Integer, nullable=True, index=True)
    statute_id: Mapped[str | None] = mapped_column(
        String(64),
        ForeignKey("statutes.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    statute_section_ids_json: Mapped[list[str] | None] = mapped_column(JSON, nullable=True)
    sections_changed_json: Mapped[list[str] | None] = mapped_column(JSON, nullable=True)
    source_category: Mapped[str | None] = mapped_column(String(80), nullable=True, index=True)
    provenance_status: Mapped[str] = mapped_column(String(80), nullable=False)
    content_hash: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    raw_metadata_json: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    summary_json: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    summary_status: Mapped[str] = mapped_column(
        String(24),
        nullable=False,
        default="pending",
        index=True,
    )
    model_run_id: Mapped[str | None] = mapped_column(
        ForeignKey("model_runs.id", ondelete="SET NULL"),
        nullable=True,
            index=True,
)
    first_seen_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        nullable=False,
    )
    last_seen_at: Mapped[datetime] = mapped_column(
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

    statute: Mapped[Statute | None] = relationship("Statute")
    model_run: Mapped[Any | None] = relationship("ModelRun")


class StatuteChangeEvent(Base):
    __tablename__ = "statute_change_events"
    __table_args__ = (
        UniqueConstraint(
            "statute_id",
            "source_record_id",
            "change_type",
            name="uq_statute_change_events_source_change",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    statute_id: Mapped[str] = mapped_column(
        String(64),
        ForeignKey("statutes.id", ondelete="CASCADE"),
        nullable=False,
    )
    source_record_id: Mapped[str] = mapped_column(
        ForeignKey("legal_update_source_records.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    change_type: Mapped[str] = mapped_column(String(40), nullable=False, index=True)
    title: Mapped[str] = mapped_column(String(500), nullable=False)
    sections_changed_json: Mapped[list[str] | None] = mapped_column(JSON, nullable=True)
    summary: Mapped[str | None] = mapped_column(Text, nullable=True)
    comparison_json: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    published_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    effective_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    source_url: Mapped[str] = mapped_column(String(800), nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        nullable=False,
    )

    statute: Mapped[Statute] = relationship("Statute")
    source_record: Mapped[LegalUpdateSourceRecord] = relationship("LegalUpdateSourceRecord")


class AuthoritySearchObservation(Base):
    """Search health telemetry that intentionally excludes raw query text."""

    __tablename__ = "authority_search_observations"
    __table_args__ = (
        Index(
            "ix_authority_search_observations_company_created",
            "company_id",
            "created_at",
        ),
        ForeignKeyConstraint(
            ["membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_authority_search_observations_membership_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        Index(
            "ix_fk_authority_search_observations_membership_id_c_3850ec4f",
            "membership_id",
            "company_id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"), nullable=False
    )
    membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
    )
    query_fingerprint: Mapped[str] = mapped_column(String(64), nullable=False)
    mode: Mapped[str] = mapped_column(String(24), nullable=False)
    outcome: Mapped[str] = mapped_column(String(32), nullable=False, index=True)
    result_count: Mapped[int] = mapped_column(Integer, nullable=False)
    raw_candidate_count: Mapped[int] = mapped_column(Integer, nullable=False)
    unreadable_omitted_count: Mapped[int] = mapped_column(Integer, nullable=False)
    latency_ms: Mapped[int] = mapped_column(Integer, nullable=False)
    filters_json: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )


class AuthorityResearchReport(Base):
    """Tenant-owned immutable snapshot of a user-selected research result set.

    The shared authority corpus remains canonical.  A report freezes only the
    identifiers and source metadata that were visible when the lawyer saved it,
    together with the search-analysis version.  Reports are never silently
    refreshed when the global corpus changes.
    """

    __tablename__ = "authority_research_reports"
    __table_args__ = (
        UniqueConstraint(
            "id",
            "company_id",
            name="uq_authority_research_reports_id_company",
        ),
        Index(
            "ix_authority_research_reports_company_created",
            "company_id",
            "created_at",
        ),
        ForeignKeyConstraint(
            ["created_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_authority_research_reports_created_by_membership_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        Index(
            "ix_fk_authority_research_reports_created_by_memb_ad278455",
            "created_by_membership_id",
            "company_id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"), nullable=False
    )
    created_by_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
    )
    name: Mapped[str] = mapped_column(String(180), nullable=False)
    query: Mapped[str] = mapped_column(String(600), nullable=False)
    mode: Mapped[str] = mapped_column(String(32), nullable=False)
    criteria_json: Mapped[dict] = mapped_column(JSON, nullable=False)
    result_snapshot_json: Mapped[list] = mapped_column(JSON, nullable=False)
    analysis_version: Mapped[str] = mapped_column(String(80), nullable=False)
    generated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    invalidated_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True, index=True
    )
    invalidation_reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )


class ResearchAnswer(Base):
    """Tenant-owned, source-verified three-part research answer.

    The verified answer and the frozen source manifest are stored together so a
    saved or exported answer always shows exactly the sources it was verified
    against. A saved answer is attached to at most one matter; matter access
    then governs who else may read it.
    """

    __tablename__ = "research_answers"
    __table_args__ = (
        Index("ix_research_answers_company_creator", "company_id", "created_by_membership_id"),
        CheckConstraint(
            "status IN ('queued', 'running', 'answered', 'abstained', 'failed')",
            name="ck_research_answers_status",
        ),
        ForeignKeyConstraint(
            ["context_matter_id", "company_id"],
            ["matters.id", "matters.company_id"],
            name="fk_research_answers_context_matter_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        ForeignKeyConstraint(
            ["created_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_research_answers_created_by_membership_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        ForeignKeyConstraint(
            ["matter_id", "company_id"],
            ["matters.id", "matters.company_id"],
            name="fk_research_answers_matter_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        ForeignKeyConstraint(
            ["saved_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_research_answers_saved_by_membership_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        Index(
            "ix_fk_research_answers_context_matter__97a793cf",
            "context_matter_id",
            "company_id",
        ),
        Index(
            "ix_fk_research_answers_matter_id_compa_fbed7ebd",
            "matter_id",
            "company_id",
        ),
        Index(
            "ix_fk_research_answers_saved_by_member_3d38ed17",
            "saved_by_membership_id",
            "company_id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"), nullable=False
    )
    created_by_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"), nullable=True, index=True
    )
    context_matter_id: Mapped[str | None] = mapped_column(
        ForeignKey("matters.id", ondelete="SET NULL"), nullable=True
    )
    matter_id: Mapped[str | None] = mapped_column(
        ForeignKey("matters.id", ondelete="SET NULL"), nullable=True
    )
    saved_by_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"), nullable=True
    )
    saved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    query: Mapped[str] = mapped_column(Text, nullable=False)
    status: Mapped[str] = mapped_column(String(24), nullable=False, default="queued")
    # The requester's no-paid marker, restored by the independent worker.
    no_paid_providers: Mapped[bool] = mapped_column(
        Boolean, nullable=False, server_default=false(),
    )
    error_code: Mapped[str | None] = mapped_column(String(64), nullable=True)
    answer_json: Mapped[str | None] = mapped_column(Text, nullable=True)
    source_manifest_json: Mapped[str | None] = mapped_column(Text, nullable=True)
    analysis_version: Mapped[str] = mapped_column(String(80), nullable=False)
    model_run_id: Mapped[str | None] = mapped_column(
        ForeignKey("model_runs.id", ondelete="SET NULL"), nullable=True, index=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class AuthorityDocument(Base):
    __tablename__ = "authority_documents"
    __table_args__ = (
        UniqueConstraint("canonical_key", name="uq_authority_document_canonical_key"),
        Index(
            "ix_authority_documents_court_name_decision_date",
            "court_name",
            "decision_date",
        ),
        Index(
            "ix_authority_documents_language",
            "language",
            postgresql_where=text("language IS NOT NULL"),
        ),
        Index("ix_authority_documents_docket_id", "docket_id"),
        Index("ix_authority_documents_cnr_number", "cnr_number"),
        Index(
            "ix_authority_documents_takedown_sensitivity",
            "takedown_status",
            "sensitivity_status",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    source: Mapped[str] = mapped_column(String(120), nullable=False, index=True)
    adapter_name: Mapped[str] = mapped_column(String(120), nullable=False)
    court_name: Mapped[str] = mapped_column(String(255), nullable=False)
    forum_level: Mapped[str] = mapped_column(String(40), nullable=False, index=True)
    document_type: Mapped[str] = mapped_column(String(40), nullable=False, index=True)
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    case_reference: Mapped[str | None] = mapped_column(String(255), nullable=True, index=True)
    bench_name: Mapped[str | None] = mapped_column(String(255), nullable=True)
    # Exact citation lookups OR this with id and case_reference; without its own
    # index that OR read the whole corpus on every pleading validation.
    neutral_citation: Mapped[str | None] = mapped_column(
        String(255), nullable=True, index=True
    )
    # Nullable as of the corpus-quality fix: when the PDF text has no
    # parseable date we store NULL rather than synthesising Jan 1 of
    # the S3-prefix year (which produced 73% fake dates before).
    decision_date: Mapped[date | None] = mapped_column(Date, nullable=True, index=True)
    canonical_key: Mapped[str] = mapped_column(String(255), nullable=False)
    source_reference: Mapped[str | None] = mapped_column(String(500), nullable=True, index=True)
    provider_document_id: Mapped[str | None] = mapped_column(String(120), nullable=True, index=True)
    publisher_name: Mapped[str | None] = mapped_column(String(255), nullable=True)
    jurisdiction: Mapped[str | None] = mapped_column(String(120), nullable=True, index=True)
    issuing_body: Mapped[str | None] = mapped_column(String(255), nullable=True)
    source_category: Mapped[str | None] = mapped_column(String(80), nullable=True, index=True)
    authority_status: Mapped[str | None] = mapped_column(String(80), nullable=True)
    binding_status: Mapped[str | None] = mapped_column(String(80), nullable=True)
    canonical_url: Mapped[str | None] = mapped_column(String(500), nullable=True)
    content_hash: Mapped[str | None] = mapped_column(String(64), nullable=True, index=True)
    source_version: Mapped[str | None] = mapped_column(String(120), nullable=True)
    retrieved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    source_access_state: Mapped[str] = mapped_column(
        String(40), nullable=False, default="available"
    )
    attribution_json: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    license_policy_version: Mapped[str | None] = mapped_column(String(80), nullable=True)
    source_metadata_json: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    legal_review_status: Mapped[str] = mapped_column(
        String(32), nullable=False, default="unreviewed", index=True
    )
    first_reviewed_by_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    first_reviewed_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    second_reviewed_by_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    second_reviewed_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    legal_review_note: Mapped[str | None] = mapped_column(Text, nullable=True)
    summary: Mapped[str] = mapped_column(Text, nullable=False)
    document_text: Mapped[str | None] = mapped_column(Text, nullable=True)
    extracted_char_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    # The language tag the source's file name carries ("en", "hin", "pun",
    # ...), lower-cased; NULL when the name carries none. A default search
    # leaves out a tag other than "en"
    # (services/authority_search_defaults.py).
    language: Mapped[str | None] = mapped_column(String(8), nullable=True)
    # Layer 2 structured extraction — JSON blobs populated by the
    # OpenAI extraction model structured-extraction pass. ``structured_version`` tracks
    # which pipeline revision produced the payload so a future prompt
    # tweak can be rolled out without re-extracting everything.
    case_number: Mapped[str | None] = mapped_column(String(255), nullable=True)
    judges_json: Mapped[str | None] = mapped_column(Text, nullable=True)
    parties_json: Mapped[str | None] = mapped_column(Text, nullable=True)
    advocates_json: Mapped[str | None] = mapped_column(Text, nullable=True)
    sections_cited_json: Mapped[str | None] = mapped_column(Text, nullable=True)
    outcome_label: Mapped[str | None] = mapped_column(String(120), nullable=True)
    structured_version: Mapped[int | None] = mapped_column(Integer, nullable=True)
    # Judicial corpus pipeline Phase 1: canonical docket linkage, CNR,
    # immutable GCS/local archive pointers, OCR provenance, substantive-order
    # gating, and DPDP/RTBF sensitivity & takedown tombstones.
    docket_id: Mapped[str | None] = mapped_column(
        ForeignKey(
            "public_case_dockets.id",
            name="fk_authority_documents_docket_id",
            ondelete="SET NULL",
        ),
        nullable=True,
    )
    cnr_number: Mapped[str | None] = mapped_column(String(32), nullable=True)
    raw_pdf_gcs_uri: Mapped[str | None] = mapped_column(String(512), nullable=True)
    full_text_gcs_uri: Mapped[str | None] = mapped_column(String(512), nullable=True)
    ocr_provider: Mapped[str | None] = mapped_column(String(40), nullable=True)
    ocr_confidence_min: Mapped[Decimal | None] = mapped_column(Numeric(5, 4), nullable=True)
    is_substantive_judgment: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, server_default=true()
    )
    sensitivity_status: Mapped[str] = mapped_column(
        String(32), nullable=False, default="public", server_default="public"
    )
    takedown_status: Mapped[str] = mapped_column(
        String(32), nullable=False, default="active", server_default="active"
    )
    takedown_reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    takedown_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    ingested_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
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

    chunks: Mapped[list[AuthorityDocumentChunk]] = relationship(
        back_populates="authority_document",
        cascade="all, delete-orphan",
        order_by="AuthorityDocumentChunk.chunk_index.asc()",
    )
    outgoing_citations: Mapped[list[AuthorityCitation]] = relationship(
        "AuthorityCitation",
        back_populates="source_authority_document",
        cascade="all, delete-orphan",
        foreign_keys="AuthorityCitation.source_authority_document_id",
        order_by="AuthorityCitation.created_at.asc()",
    )
    incoming_citations: Mapped[list[AuthorityCitation]] = relationship(
        "AuthorityCitation",
        back_populates="cited_authority_document",
        foreign_keys="AuthorityCitation.cited_authority_document_id",
    )


Index(
    "ix_authority_documents_decision_updated",
    AuthorityDocument.decision_date.desc(),
    AuthorityDocument.updated_at.desc(),
    info={"caseops_postgresql_only": True},
).ddl_if(dialect="postgresql")


class AuthorityResearchReportSource(Base):
    """Indexed lineage from a frozen report result to its source version."""

    __tablename__ = "authority_research_report_sources"
    __table_args__ = (
        UniqueConstraint(
            "report_id",
            "authority_document_id",
            name="uq_authority_research_report_source",
        ),
        Index(
            "ix_authority_research_report_sources_document",
            "authority_document_id",
            "content_hash",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    report_id: Mapped[str] = mapped_column(
        ForeignKey("authority_research_reports.id", ondelete="CASCADE"),
        nullable=False,
    )
    authority_document_id: Mapped[str] = mapped_column(
        ForeignKey("authority_documents.id", ondelete="CASCADE"), nullable=False
    )
    content_hash: Mapped[str | None] = mapped_column(String(64), nullable=True)
    source_version: Mapped[str | None] = mapped_column(String(120), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )


class AuthorityDocumentChunk(Base):
    __tablename__ = "authority_document_chunks"
    __table_args__ = (
        UniqueConstraint(
            "authority_document_id",
            "chunk_index",
            name="uq_authority_document_chunk_index",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    authority_document_id: Mapped[str] = mapped_column(
        ForeignKey("authority_documents.id", ondelete="CASCADE"),
        nullable=False,
    )
    chunk_index: Mapped[int] = mapped_column(Integer, nullable=False)
    content: Mapped[str] = mapped_column(Text, nullable=False)
    token_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    # Embedding is stored per-chunk. On Postgres this column is migrated to
    # pgvector's `vector(N)` type and queried with cosine distance; on
    # SQLite (tests only) it stays as a JSON-encoded array so retrieval
    # code has a uniform shape.
    embedding_model: Mapped[str | None] = mapped_column(String(120), nullable=True, index=True)
    embedding_dimensions: Mapped[int | None] = mapped_column(Integer, nullable=True)
    embedding_json: Mapped[str | None] = mapped_column(Text, nullable=True)
    embedded_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
    )
    # Layer 2 structured extraction — typed chunks.
    #   chunk_role ∈ {metadata, facts, arguments, reasoning, directions,
    #                  ratio, obiter, procedural, other}.
    #   sections_cited_json / authorities_cited_json are JSON-encoded
    #   lists; kept as TEXT for portability across SQLite (tests) and
    #   Postgres (prod). related_chunk_ids_json is a JSON array of
    #   sibling chunk_index ints that are topically linked.
    chunk_role: Mapped[str | None] = mapped_column(String(40), nullable=True, index=True)
    sections_cited_json: Mapped[str | None] = mapped_column(Text, nullable=True)
    authorities_cited_json: Mapped[str | None] = mapped_column(Text, nullable=True)
    outcome_tag: Mapped[str | None] = mapped_column(String(120), nullable=True)
    related_chunk_ids_json: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        nullable=False,
    )

    authority_document: Mapped[AuthorityDocument] = relationship(back_populates="chunks")


class AuthorityCitation(Base):
    __tablename__ = "authority_citations"
    __table_args__ = (
        UniqueConstraint(
            "source_authority_document_id",
            "normalized_reference",
            name="uq_authority_citation_reference",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    source_authority_document_id: Mapped[str] = mapped_column(
        ForeignKey("authority_documents.id", ondelete="CASCADE"),
        nullable=False,
    )
    cited_authority_document_id: Mapped[str | None] = mapped_column(
        ForeignKey("authority_documents.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    citation_text: Mapped[str] = mapped_column(String(255), nullable=False)
    normalized_reference: Mapped[str] = mapped_column(String(255), nullable=False, index=True)
    # PG-006 (2026-05-01) — good-law / treatment signal. Populated by the
    # heuristic classifier in services/citation_treatment.py at
    # extraction time, and (later) revisited by an LLM-assisted pass for
    # uncertain rows. Stored as String to match the codebase convention
    # for StrEnum columns; defaults to NEUTRAL so existing rows still
    # parse cleanly after the alembic backfill.
    treatment: Mapped[str] = mapped_column(
        String(24),
        nullable=False,
        default=AuthorityCitationTreatment.NEUTRAL,
        server_default=AuthorityCitationTreatment.NEUTRAL.value,
        index=True,
    )
    treatment_evidence_text: Mapped[str | None] = mapped_column(
        String(500),
        nullable=True,
    )
    treatment_confidence: Mapped[float | None] = mapped_column(
        Numeric(4, 3),
        nullable=True,
    )
    treatment_classified_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
    )
    proposition_text: Mapped[str | None] = mapped_column(Text, nullable=True)
    paragraph_ref: Mapped[str | None] = mapped_column(String(64), nullable=True)
    statute_section_id: Mapped[str | None] = mapped_column(String(36), nullable=True, index=True)
    statutory_outcome: Mapped[str | None] = mapped_column(String(64), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        nullable=False,
    )

    source_authority_document: Mapped[AuthorityDocument] = relationship(
        back_populates="outgoing_citations",
        foreign_keys=[source_authority_document_id],
    )
    cited_authority_document: Mapped[AuthorityDocument | None] = relationship(
        back_populates="incoming_citations",
        foreign_keys=[cited_authority_document_id],
    )


class AuthorityIngestionRun(Base):
    __tablename__ = "authority_ingestion_runs"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    requested_by_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    source: Mapped[str] = mapped_column(String(120), nullable=False, index=True)
    adapter_name: Mapped[str | None] = mapped_column(String(120), nullable=True)
    status: Mapped[str] = mapped_column(
        String(24),
        nullable=False,
        default=AuthorityIngestionStatus.COMPLETED,
    )
    summary: Mapped[str | None] = mapped_column(Text, nullable=True)
    imported_document_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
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

    requested_by_membership: Mapped[Any | None] = relationship(
        "CompanyMembership",
        foreign_keys=[requested_by_membership_id]
    )


class SourceLinkReport(Base):
    """Tenant-scoped defect report and health-check request for a canonical source.

    The referenced legal record remains authoritative. This row stores only the
    operational workflow plus a one-way reference hash, never provider credentials
    or the raw destination URL.
    """

    __tablename__ = "source_link_reports"
    __table_args__ = (
        CheckConstraint(
            "target_type in ('authority_document', 'statute_section', "
            "'judge_appointment', 'matter_attachment', 'ip_document_version')",
            name="ck_source_link_reports_target_type",
        ),
        CheckConstraint(
            "issue_type in ('broken', 'wrong_document', 'access_denied', 'stale', 'other')",
            name="ck_source_link_reports_issue_type",
        ),
        CheckConstraint(
            "status in ('queued', 'investigating', 'resolved', 'dismissed')",
            name="ck_source_link_reports_status",
        ),
        Index(
            "ix_source_link_reports_target_created",
            "target_type",
            "target_id",
            "created_at",
        ),
        ForeignKeyConstraint(
            ["reported_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_source_link_reports_reported_by_membership_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        Index(
            "ix_fk_source_link_reports_reported_by_mem_06ff4f6e",
            "reported_by_membership_id",
            "company_id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True
    )
    reported_by_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
    )
    target_type: Mapped[str] = mapped_column(String(40), nullable=False)
    target_id: Mapped[str] = mapped_column(String(120), nullable=False)
    origin_surface: Mapped[str] = mapped_column(String(64), nullable=False)
    issue_type: Mapped[str] = mapped_column(String(32), nullable=False, index=True)
    description: Mapped[str | None] = mapped_column(String(1000), nullable=True)
    source_reference_sha256: Mapped[str | None] = mapped_column(String(64), nullable=True)
    destination_class: Mapped[str] = mapped_column(String(40), nullable=False)
    source_state: Mapped[str] = mapped_column(String(24), nullable=False)
    status: Mapped[str] = mapped_column(String(24), nullable=False, default="queued", index=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )


class Statute(Base):
    """MOD-TS-017 (Slice S1, 2026-04-25). Master act roster — one row
    per Indian Act we ship a structured-section catalog for. v1: 7
    central acts (BNSS, BNS, BSA, CrPC, IPC, Constitution, NI Act).
    """

    __tablename__ = "statutes"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    short_name: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    long_name: Mapped[str] = mapped_column(String(255), nullable=False)
    enacted_year: Mapped[int | None] = mapped_column(Integer, nullable=True)
    jurisdiction: Mapped[str] = mapped_column(String(64), nullable=False, default="india")
    source_url: Mapped[str | None] = mapped_column(String(500), nullable=True)
    issuing_body: Mapped[str | None] = mapped_column(String(160), nullable=True)
    source_category: Mapped[str] = mapped_column(
        String(32), nullable=False, default="consolidated_statute"
    )
    source_status: Mapped[str] = mapped_column(String(24), nullable=False, default="unverified")
    legal_status: Mapped[str] = mapped_column(String(24), nullable=False, default="enacted")
    verification_status: Mapped[str] = mapped_column(
        String(24), nullable=False, default="unverified", index=True
    )
    publication_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    effective_from: Mapped[date | None] = mapped_column(Date, nullable=True)
    effective_to: Mapped[date | None] = mapped_column(Date, nullable=True)
    source_retrieved_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    source_sha256: Mapped[str | None] = mapped_column(String(64), nullable=True)
    exact_source_version: Mapped[str | None] = mapped_column(String(160), nullable=True)
    history_status: Mapped[str] = mapped_column(
        String(32), nullable=False, default="current_text_only"
    )
    source_policy_json: Mapped[dict] = mapped_column(JSON, nullable=False, default=dict)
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


class StatuteSection(Base):
    """One Section / Article / Order-Rule under an Act. section_text
    nullable so the seed can ship section numbers + labels first;
    bare text fetched lazily by the enrich script."""

    __tablename__ = "statute_sections"
    __table_args__ = (
        UniqueConstraint(
            "statute_id",
            "section_number",
            name="uq_statute_sections_unique",
        ),
        Index("ix_statute_sections_lookup", "statute_id", "ordinal"),
    )

    id: Mapped[str] = mapped_column(
        String(36),
        primary_key=True,
        default=lambda: str(uuid4()),
    )
    statute_id: Mapped[str] = mapped_column(
        ForeignKey("statutes.id", ondelete="CASCADE"),
        nullable=False,
    )
    section_number: Mapped[str] = mapped_column(String(64), nullable=False)
    section_label: Mapped[str | None] = mapped_column(String(500), nullable=True)
    section_text: Mapped[str | None] = mapped_column(Text, nullable=True)
    section_text_source: Mapped[str | None] = mapped_column(
        String(32),
        nullable=True,
    )
    editorial_notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    case_annotations: Mapped[str | None] = mapped_column(Text, nullable=True)
    ai_explanation: Mapped[str | None] = mapped_column(Text, nullable=True)
    section_text_fetched_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
    )
    is_provisional: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=False,
        server_default=false(),
    )
    verification_status: Mapped[str] = mapped_column(
        String(24), nullable=False, default="unverified", index=True
    )
    source_sha256: Mapped[str | None] = mapped_column(String(64), nullable=True)
    source_publisher: Mapped[str | None] = mapped_column(String(160), nullable=True)
    issuing_body: Mapped[str | None] = mapped_column(String(160), nullable=True)
    source_category: Mapped[str] = mapped_column(
        String(32), nullable=False, default="consolidated_statute"
    )
    source_status: Mapped[str] = mapped_column(String(24), nullable=False, default="unverified")
    legal_status: Mapped[str] = mapped_column(String(24), nullable=False, default="enacted")
    publication_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    effective_from: Mapped[date | None] = mapped_column(Date, nullable=True)
    effective_to: Mapped[date | None] = mapped_column(Date, nullable=True)
    amendment_metadata_json: Mapped[dict] = mapped_column(JSON, nullable=False, default=dict)
    history_status: Mapped[str] = mapped_column(
        String(32), nullable=False, default="current_text_only"
    )
    exact_source_version: Mapped[str | None] = mapped_column(String(160), nullable=True)
    source_locator_type: Mapped[str] = mapped_column(
        String(32), nullable=False, default="unavailable"
    )
    source_policy_json: Mapped[dict] = mapped_column(jsonb_type(), nullable=False, default=dict)
    link_health_status: Mapped[str] = mapped_column(
        String(24), nullable=False, default="not_checked"
    )
    link_last_checked_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    link_last_error: Mapped[str | None] = mapped_column(String(240), nullable=True)
    source_version: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    verified_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    verified_by_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    quarantined_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    quarantine_reason: Mapped[str | None] = mapped_column(String(500), nullable=True)
    section_url: Mapped[str | None] = mapped_column(String(500), nullable=True)
    parent_section_id: Mapped[str | None] = mapped_column(
        ForeignKey("statute_sections.id", ondelete="CASCADE"),
        nullable=True,
            index=True,
)
    ordinal: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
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


class StatuteSectionChunk(Base):
    """Embedded passage of one verified statute section (US-010/US-011).

    Global public reference data, like the section it is cut from: no tenant
    columns, and only sections that pass the canonical selectability predicate
    are ever chunked. ``content`` is the verbatim slice
    ``section_text[char_start:char_end]`` and every chunk records the section's
    ``source_sha256`` and ``source_version`` at embedding time, so a text change
    is detectable and a citation always resolves to the exact verified text.
    On PostgreSQL the migration adds ``embedding_vector vector(1024)`` with an
    HNSW cosine index; SQLite keeps the JSON-encoded vector only (tests).
    """

    __tablename__ = "statute_section_chunks"
    __table_args__ = (
        UniqueConstraint(
            "section_id",
            "chunk_index",
            name="uq_statute_section_chunks_section_index",
        ),
        CheckConstraint(
            "char_start >= 0 AND char_end > char_start",
            name="ck_statute_section_chunks_span",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    statute_id: Mapped[str] = mapped_column(
        ForeignKey("statutes.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    section_id: Mapped[str] = mapped_column(
        ForeignKey("statute_sections.id", ondelete="CASCADE"),
        nullable=False,
    )
    section_number: Mapped[str] = mapped_column(String(64), nullable=False)
    section_label: Mapped[str | None] = mapped_column(String(500), nullable=True)
    chunk_index: Mapped[int] = mapped_column(Integer, nullable=False)
    char_start: Mapped[int] = mapped_column(Integer, nullable=False)
    char_end: Mapped[int] = mapped_column(Integer, nullable=False)
    content: Mapped[str] = mapped_column(Text, nullable=False)
    source_sha256: Mapped[str] = mapped_column(String(64), nullable=False)
    source_version: Mapped[int] = mapped_column(Integer, nullable=False)
    exact_source_version: Mapped[str] = mapped_column(String(160), nullable=False)
    chunker_version: Mapped[str] = mapped_column(String(40), nullable=False)
    # SHA-256 of the exact text sent to the embedding provider (header plus
    # content); a changed label, Act name or chunking rule re-embeds.
    embedded_text_sha256: Mapped[str] = mapped_column(String(64), nullable=False)
    embedding_model: Mapped[str] = mapped_column(String(120), nullable=False, index=True)
    embedding_dimensions: Mapped[int] = mapped_column(Integer, nullable=False)
    embedding_json: Mapped[str | None] = mapped_column(Text, nullable=True)
    embedded_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        nullable=False,
    )


class StatuteSourceVersion(Base):
    """Immutable candidate/review record for a statute provision source."""

    __tablename__ = "statute_source_versions"
    __table_args__ = (
        UniqueConstraint(
            "section_id",
            "proposed_source_version",
            name="uq_statute_source_versions_section_version",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    section_id: Mapped[str] = mapped_column(
        ForeignKey("statute_sections.id", ondelete="CASCADE"),
        nullable=False,
    )
    proposed_source_version: Mapped[int] = mapped_column(Integer, nullable=False)
    candidate_text: Mapped[str] = mapped_column(Text, nullable=False)
    candidate_sha256: Mapped[str] = mapped_column(String(64), nullable=False)
    source_url: Mapped[str] = mapped_column(String(500), nullable=False)
    source_publisher: Mapped[str] = mapped_column(String(160), nullable=False)
    issuing_body: Mapped[str] = mapped_column(String(160), nullable=False)
    source_category: Mapped[str] = mapped_column(String(32), nullable=False)
    source_status: Mapped[str] = mapped_column(String(24), nullable=False)
    legal_status: Mapped[str] = mapped_column(String(24), nullable=False)
    source_locator_type: Mapped[str] = mapped_column(String(32), nullable=False)
    exact_source_version: Mapped[str] = mapped_column(String(160), nullable=False)
    retrieved_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    publication_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    effective_from: Mapped[date | None] = mapped_column(Date, nullable=True)
    effective_to: Mapped[date | None] = mapped_column(Date, nullable=True)
    amendment_metadata_json: Mapped[dict] = mapped_column(JSON, nullable=False, default=dict)
    source_policy_json: Mapped[dict] = mapped_column(JSON, nullable=False, default=dict)
    diff_unified: Mapped[str] = mapped_column(Text, nullable=False)
    status: Mapped[str] = mapped_column(String(24), nullable=False, default="pending")
    proposed_by_membership_id: Mapped[str] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    proposed_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow
    )
    reviewed_by_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    reviewed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    review_reason: Mapped[str | None] = mapped_column(String(500), nullable=True)


class StatuteSourceConflict(Base):
    """Fail-closed record for disputed statute source facts and impact review."""

    __tablename__ = "statute_source_conflicts"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    section_id: Mapped[str] = mapped_column(
        ForeignKey("statute_sections.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    disputed_facts_json: Mapped[dict] = mapped_column(JSON, nullable=False)
    source_versions_json: Mapped[list] = mapped_column(JSON, nullable=False)
    authority_rank_json: Mapped[dict] = mapped_column(JSON, nullable=False)
    affected_records_json: Mapped[list] = mapped_column(JSON, nullable=False)
    impact_scan_json: Mapped[dict] = mapped_column(JSON, nullable=False)
    status: Mapped[str] = mapped_column(String(24), nullable=False, default="open")
    decision: Mapped[str | None] = mapped_column(Text, nullable=True)
    decision_by_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    decided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_by_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow
    )


class AuthorityStatuteReference(Base):
    """AuthorityDocument → StatuteSection link populated by Slice S3's
    resolver (services/statute_resolver.py walks
    AuthorityDocument.sections_cited_json + writes structured FKs)."""

    __tablename__ = "authority_statute_references"
    __table_args__ = (
        UniqueConstraint(
            "authority_id",
            "section_id",
            name="uq_authority_statute_references_unique",
        ),
    )

    id: Mapped[str] = mapped_column(
        String(36),
        primary_key=True,
        default=lambda: str(uuid4()),
    )
    authority_id: Mapped[str] = mapped_column(
        ForeignKey("authority_documents.id", ondelete="CASCADE"),
        nullable=False,
    )
    section_id: Mapped[str] = mapped_column(
        ForeignKey("statute_sections.id", ondelete="RESTRICT"),
        nullable=False,
        index=True,
    )
    occurrence_count: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    source: Mapped[str] = mapped_column(String(64), nullable=False, default="layer2_extract")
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


class AuthorityAnnotation(Base):
    """Per-tenant overlay on a shared ``AuthorityDocument``.

    The authority corpus itself is global (public law). Each firm can
    attach their own notes, flags, and tags without mutating the
    shared record. Every query MUST filter on ``company_id`` — the
    service layer enforces this.
    """

    __tablename__ = "authority_annotations"
    __table_args__ = (
        UniqueConstraint(
            "company_id",
            "authority_document_id",
            "kind",
            "title",
            name="uq_authority_annotation_scope",
        ),
        ForeignKeyConstraint(
            ["created_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_authority_annotations_created_by_membership_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        Index(
            "ix_fk_authority_annotations_created_by_memb_9b7905c8",
            "created_by_membership_id",
            "company_id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=False,
    )
    authority_document_id: Mapped[str] = mapped_column(
        ForeignKey("authority_documents.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    created_by_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
    )
    kind: Mapped[str] = mapped_column(String(24), nullable=False)
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    body: Mapped[str | None] = mapped_column(Text, nullable=True)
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


class ExternalProviderCache(Base):
    """Shared content-aware cache for external legal/court provider records.

    Stores canonical upstream payloads (eCourtsIndia search/case snapshots and
    order artifact pointers; Indian Kanoon search/doc/fragment/docmeta payloads
    within active license retention) keyed by normalized SHA-256 cache key so
    repeated requests across replicas or tenants avoid paying for unchanged
    records. Never stores tenant authorization decisions, ACLs, or credentials;
    callers always enforce tenant RBAC and active provider license gates before
    returning cached content.
    """

    __tablename__ = "external_provider_cache"
    __table_args__ = (
        UniqueConstraint(
            "provider",
            "resource_kind",
            "cache_key",
            name="uq_external_provider_cache_key",
        ),
        Index(
            "ix_external_provider_cache_provider_ref",
            "provider",
            "resource_kind",
            "canonical_ref",
        ),
        Index(
            "ix_external_provider_cache_provider_expires",
            "provider",
            "expires_at",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    provider: Mapped[str] = mapped_column(String(40), nullable=False)
    resource_kind: Mapped[str] = mapped_column(String(40), nullable=False)
    cache_key: Mapped[str] = mapped_column(String(64), nullable=False)
    canonical_ref: Mapped[str] = mapped_column(String(255), nullable=False)
    content_sha256: Mapped[str] = mapped_column(String(64), nullable=False)
    etag: Mapped[str | None] = mapped_column(String(255), nullable=True)
    last_modified: Mapped[str | None] = mapped_column(String(128), nullable=True)
    provider_updated_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    payload_json: Mapped[str | None] = mapped_column(Text, nullable=True)
    storage_object_key: Mapped[str | None] = mapped_column(String(512), nullable=True)
    media_type: Mapped[str | None] = mapped_column(String(128), nullable=True)
    filename: Mapped[str | None] = mapped_column(String(255), nullable=True)
    byte_size: Mapped[int | None] = mapped_column(Integer, nullable=True)
    fetched_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow
    )
    validated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow
    )
    expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    license_policy_version: Mapped[str | None] = mapped_column(String(64), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=utcnow,
        onupdate=utcnow,
    )


class AuthorityCitationAlias(Base):
    __tablename__ = "authority_citation_aliases"
    __table_args__ = (
        UniqueConstraint(
            "authority_document_id",
            "normalized_alias",
            name="uq_authority_citation_alias_doc_norm",
        ),
        Index("ix_authority_citation_aliases_norm", "normalized_alias"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    authority_document_id: Mapped[str] = mapped_column(
        ForeignKey("authority_documents.id", ondelete="CASCADE"),
        nullable=False,
    )
    alias_kind: Mapped[str] = mapped_column(String(32), nullable=False)
    reporter_code: Mapped[str | None] = mapped_column(String(32), nullable=True)
    citation_display: Mapped[str] = mapped_column(String(255), nullable=False)
    normalized_alias: Mapped[str] = mapped_column(String(255), nullable=False)
    court_code: Mapped[str | None] = mapped_column(String(64), nullable=True)
    decision_year: Mapped[int | None] = mapped_column(Integer, nullable=True)
    is_primary: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=False,
        server_default=false(),
    )
    confidence: Mapped[int] = mapped_column(Integer, nullable=False, default=100)
    source: Mapped[str] = mapped_column(String(64), nullable=False, default="header_extractor")
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=utcnow,
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=utcnow,
        onupdate=utcnow,
    )


class AuthorityEditorialMetadata(Base):
    __tablename__ = "authority_editorial_metadata"
    __table_args__ = (
        UniqueConstraint("authority_document_id", name="uq_authority_editorial_metadata_doc"),
        Index(
            "ix_authority_editorial_meta_motion",
            "motion_vehicle_code",
            "disposition_code",
        ),
        Index("ix_authority_editorial_meta_author", "author_judge_name"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    authority_document_id: Mapped[str] = mapped_column(
        ForeignKey("authority_documents.id", ondelete="CASCADE"),
        nullable=False,
    )
    coram_size: Mapped[int | None] = mapped_column(Integer, nullable=True)
    bench_type: Mapped[str | None] = mapped_column(String(40), nullable=True)
    author_judge_name: Mapped[str | None] = mapped_column(String(255), nullable=True)
    concurring_judges_json: Mapped[list[str] | None] = mapped_column(jsonb_type(), nullable=True)
    dissenting_judges_json: Mapped[list[str] | None] = mapped_column(jsonb_type(), nullable=True)
    disposition_code: Mapped[str | None] = mapped_column(String(48), nullable=True)
    prevailing_party_side: Mapped[str | None] = mapped_column(String(32), nullable=True)
    motion_vehicle_code: Mapped[str | None] = mapped_column(String(64), nullable=True)
    filing_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    disposal_days: Mapped[int | None] = mapped_column(Integer, nullable=True)
    headnotes_json: Mapped[list[dict[str, Any]] | None] = mapped_column(
        jsonb_type(),
        nullable=True,
    )
    counsel_appearances_json: Mapped[list[dict[str, Any]] | None] = mapped_column(
        jsonb_type(),
        nullable=True,
    )
    doctrinal_quotes_json: Mapped[list[dict[str, Any]] | None] = mapped_column(
        jsonb_type(),
        nullable=True,
    )
    pinpoint_page_map_json: Mapped[dict[str, Any] | None] = mapped_column(
        jsonb_type(),
        nullable=True,
    )
    retained_pdf_object_key: Mapped[str | None] = mapped_column(String(512), nullable=True)
    retained_pdf_sha256: Mapped[str | None] = mapped_column(String(64), nullable=True)
    extraction_method: Mapped[str] = mapped_column(
        String(48),
        nullable=False,
        default="deterministic_layer2_v2",
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=utcnow,
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=utcnow,
        onupdate=utcnow,
    )


class StatuteSectionVersion(Base):
    __tablename__ = "statute_section_versions"
    __table_args__ = (
        UniqueConstraint(
            "statute_id",
            "section_number",
            "effective_from",
            name="uq_statute_section_version_point_in_time",
        ),
        Index("ix_statute_section_versions_section_id", "statute_section_id"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    statute_id: Mapped[str] = mapped_column(
        ForeignKey("statutes.id", ondelete="CASCADE"),
        nullable=False,
    )
    statute_section_id: Mapped[str | None] = mapped_column(
        ForeignKey("statute_sections.id", ondelete="SET NULL"),
        nullable=True,
    )
    section_number: Mapped[str] = mapped_column(String(64), nullable=False)
    version_label: Mapped[str] = mapped_column(String(120), nullable=False)
    effective_from: Mapped[date] = mapped_column(Date, nullable=False)
    effective_to: Mapped[date | None] = mapped_column(Date, nullable=True)
    amending_act_title: Mapped[str | None] = mapped_column(String(255), nullable=True)
    gazette_notification_ref: Mapped[str | None] = mapped_column(String(255), nullable=True)
    section_text: Mapped[str] = mapped_column(Text, nullable=False)
    change_summary: Mapped[str | None] = mapped_column(Text, nullable=True)
    source_url: Mapped[str | None] = mapped_column(String(512), nullable=True)
    is_current: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=False,
        server_default=false(),
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=utcnow,
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=utcnow,
        onupdate=utcnow,
    )


class RegulatoryCircular(Base):
    __tablename__ = "regulatory_circulars"
    __table_args__ = (
        UniqueConstraint(
            "regulator_code",
            "circular_number",
            name="uq_regulatory_circular_reg_num",
        ),
        Index("ix_regulatory_circulars_issue_date", "issue_date", "regulator_code"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    regulator_code: Mapped[str] = mapped_column(String(24), nullable=False)
    circular_number: Mapped[str] = mapped_column(String(160), nullable=False)
    title: Mapped[str] = mapped_column(String(500), nullable=False)
    document_kind: Mapped[str] = mapped_column(String(48), nullable=False)
    issue_date: Mapped[date] = mapped_column(Date, nullable=False)
    effective_from: Mapped[date | None] = mapped_column(Date, nullable=True)
    legal_status: Mapped[str] = mapped_column(String(32), nullable=False, default="in_force")
    superseded_by_ref: Mapped[str | None] = mapped_column(String(160), nullable=True)
    supersedes_refs_json: Mapped[list[str] | None] = mapped_column(jsonb_type(), nullable=True)
    related_statute_codes_json: Mapped[list[str] | None] = mapped_column(
        jsonb_type(),
        nullable=True,
    )
    summary: Mapped[str] = mapped_column(Text, nullable=False)
    body_text: Mapped[str] = mapped_column(Text, nullable=False)
    source_url: Mapped[str] = mapped_column(String(512), nullable=False)
    content_sha256: Mapped[str] = mapped_column(String(64), nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=utcnow,
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=utcnow,
        onupdate=utcnow,
    )


class CourtRegistryCode(Base):
    """Canonical bridge between eCourts/tribunal registry codes and CaseOps courts.

    Maps CNR prefixes (e.g. ``DLHC01``, ``BRHC01``, ``ESCR01``), S3 High Court
    partition codes (``7_26``), state/district codes, and national tribunal
    identifiers onto ``courts``, ``benches``, and ``forum_catalog_entries``.
    Tenant-independent public judicial reference data.
    """

    __tablename__ = "court_registry_codes"
    __table_args__ = (
        UniqueConstraint(
            "code_system",
            "code_value",
            name="uq_court_registry_code_system_value",
        ),
        Index("ix_court_registry_codes_state_forum", "state_code", "forum_level"),
        Index("ix_court_registry_codes_court_id", "court_id"),
        Index("ix_court_registry_codes_bench_id", "bench_id"),
        Index("ix_court_registry_codes_forum_entry_id", "forum_catalog_entry_id"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    code_system: Mapped[str] = mapped_column(String(40), nullable=False)
    code_value: Mapped[str] = mapped_column(String(80), nullable=False)
    court_id: Mapped[str | None] = mapped_column(
        ForeignKey("courts.id", ondelete="SET NULL"),
        nullable=True,
    )
    bench_id: Mapped[str | None] = mapped_column(
        ForeignKey("benches.id", ondelete="SET NULL"),
        nullable=True,
    )
    forum_catalog_entry_id: Mapped[str | None] = mapped_column(
        ForeignKey("forum_catalog_entries.id", ondelete="SET NULL"),
        nullable=True,
    )
    court_name: Mapped[str] = mapped_column(String(255), nullable=False)
    bench_name: Mapped[str | None] = mapped_column(String(255), nullable=True)
    forum_level: Mapped[str] = mapped_column(String(40), nullable=False)
    state_code: Mapped[str | None] = mapped_column(String(8), nullable=True)
    state_name: Mapped[str | None] = mapped_column(String(120), nullable=True)
    district_code: Mapped[str | None] = mapped_column(String(16), nullable=True)
    district_name: Mapped[str | None] = mapped_column(String(120), nullable=True)
    source_name: Mapped[str] = mapped_column(
        String(120),
        nullable=False,
        default="ecourts_registry",
        server_default="ecourts_registry",
    )
    is_active: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=True,
        server_default=true(),
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=utcnow,
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=utcnow,
        onupdate=utcnow,
    )


class PublicCaseDocket(Base):
    """Canonical tenant-independent public court docket across all Indian forums.

    Keyed by ``canonical_docket_key`` (preferring ``cnr:<NORMALIZED_CNR>``) and
    unique nullable ``normalized_cnr``. Never stores ``company_id``, matter IDs,
    tenant annotations, or private workspace notes. Enforces DPDP Act 2023 /
    RTBF ``takedown_status`` and ``sensitivity_status`` tombstones.
    """

    __tablename__ = "public_case_dockets"
    __table_args__ = (
        UniqueConstraint("canonical_docket_key", name="uq_public_case_dockets_canonical_key"),
        UniqueConstraint("normalized_cnr", name="uq_public_case_dockets_normalized_cnr"),
        CheckConstraint(
            "sensitivity_status IN ('public', 'held_sensitive', 'redacted')",
            name="ck_public_case_dockets_sensitivity",
        ),
        CheckConstraint(
            "takedown_status IN ('active', 'removed')",
            name="ck_public_case_dockets_takedown",
        ),
        Index("ix_public_case_dockets_norm_case_no", "normalized_case_number"),
        Index("ix_public_case_dockets_neutral_citation", "neutral_citation"),
        Index("ix_public_case_dockets_court_decision", "court_name", "decision_date"),
        Index("ix_public_case_dockets_forum_year", "forum_level", "case_year"),
        Index("ix_public_case_dockets_state_status", "state_name", "current_status"),
        Index(
            "ix_public_case_dockets_takedown_sensitivity",
            "takedown_status",
            "sensitivity_status",
        ),
        Index("ix_public_case_dockets_court_id", "court_id"),
        Index("ix_public_case_dockets_bench_id", "bench_id"),
        Index("ix_public_case_dockets_forum_entry_id", "forum_catalog_entry_id"),
        Index("ix_public_case_dockets_registry_code", "court_registry_code"),
        Index("ix_public_case_dockets_source_key", "source_key"),
        Index("ix_public_case_dockets_content_hash", "content_hash"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    canonical_docket_key: Mapped[str] = mapped_column(String(120), nullable=False)
    cnr_number: Mapped[str | None] = mapped_column(String(32), nullable=True)
    normalized_cnr: Mapped[str | None] = mapped_column(String(32), nullable=True)
    case_number: Mapped[str | None] = mapped_column(String(255), nullable=True)
    normalized_case_number: Mapped[str | None] = mapped_column(String(255), nullable=True)
    case_type: Mapped[str | None] = mapped_column(String(80), nullable=True)
    case_year: Mapped[int | None] = mapped_column(Integer, nullable=True)
    filing_number: Mapped[str | None] = mapped_column(String(120), nullable=True)
    registration_number: Mapped[str | None] = mapped_column(String(120), nullable=True)
    diary_number: Mapped[str | None] = mapped_column(String(120), nullable=True)
    neutral_citation: Mapped[str | None] = mapped_column(String(255), nullable=True)
    court_id: Mapped[str | None] = mapped_column(
        ForeignKey("courts.id", ondelete="SET NULL"),
        nullable=True,
    )
    bench_id: Mapped[str | None] = mapped_column(
        ForeignKey("benches.id", ondelete="SET NULL"),
        nullable=True,
    )
    forum_catalog_entry_id: Mapped[str | None] = mapped_column(
        ForeignKey("forum_catalog_entries.id", ondelete="SET NULL"),
        nullable=True,
    )
    court_registry_code: Mapped[str | None] = mapped_column(String(80), nullable=True)
    court_name: Mapped[str] = mapped_column(String(255), nullable=False)
    bench_name: Mapped[str | None] = mapped_column(String(255), nullable=True)
    forum_level: Mapped[str] = mapped_column(String(40), nullable=False)
    state_name: Mapped[str | None] = mapped_column(String(120), nullable=True)
    district_name: Mapped[str | None] = mapped_column(String(120), nullable=True)
    case_title: Mapped[str | None] = mapped_column(String(500), nullable=True)
    current_status: Mapped[str | None] = mapped_column(String(80), nullable=True)
    current_stage: Mapped[str | None] = mapped_column(String(160), nullable=True)
    disposal_nature: Mapped[str | None] = mapped_column(String(160), nullable=True)
    filing_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    registration_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    decision_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    next_hearing_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    parties_json: Mapped[dict[str, Any] | list[Any] | None] = mapped_column(
        jsonb_type(), nullable=True
    )
    advocates_json: Mapped[dict[str, Any] | list[Any] | None] = mapped_column(
        jsonb_type(), nullable=True
    )
    judges_json: Mapped[list[str] | None] = mapped_column(jsonb_type(), nullable=True)
    acts_sections_json: Mapped[list[dict[str, Any]] | list[str] | None] = mapped_column(
        jsonb_type(), nullable=True
    )
    fir_details_json: Mapped[dict[str, Any] | None] = mapped_column(jsonb_type(), nullable=True)
    source_key: Mapped[str] = mapped_column(String(120), nullable=False)
    source_url: Mapped[str | None] = mapped_column(String(512), nullable=True)
    content_hash: Mapped[str | None] = mapped_column(String(64), nullable=True)
    sensitivity_status: Mapped[str] = mapped_column(
        String(32),
        nullable=False,
        default="public",
        server_default="public",
    )
    takedown_status: Mapped[str] = mapped_column(
        String(32),
        nullable=False,
        default="active",
        server_default="active",
    )
    takedown_reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    takedown_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    last_seen_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=utcnow,
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=utcnow,
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=utcnow,
        onupdate=utcnow,
    )


class PublicCaseIdentifier(Base):
    """Normalized O(1) lookup index mapping CNR, case/filing/diary IDs, and citations to dockets."""

    __tablename__ = "public_case_identifiers"
    __table_args__ = (
        UniqueConstraint(
            "docket_id",
            "identifier_kind",
            "normalized_value",
            name="uq_public_case_identifier_docket_kind_val",
        ),
        Index("ix_public_case_identifiers_kind_norm", "identifier_kind", "normalized_value"),
        Index("ix_public_case_identifiers_norm", "normalized_value"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    docket_id: Mapped[str] = mapped_column(
        ForeignKey("public_case_dockets.id", ondelete="CASCADE"),
        nullable=False,
    )
    identifier_kind: Mapped[str] = mapped_column(String(40), nullable=False)
    raw_value: Mapped[str] = mapped_column(String(255), nullable=False)
    normalized_value: Mapped[str] = mapped_column(String(255), nullable=False)
    court_scope: Mapped[str | None] = mapped_column(String(120), nullable=True)
    source_key: Mapped[str] = mapped_column(String(120), nullable=False)
    is_primary: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=False,
        server_default=false(),
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=utcnow,
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=utcnow,
        onupdate=utcnow,
    )


class PublicCaseLineageEdge(Base):
    """Directed cross-court appeal, SLP, writ, revision, transfer, or remand graph edge.

    Stores both the resolved ``target_docket_id`` (when present) and the
    normalized raw target identifier so appellate orders ingested before the
    lower-court docket auto-link when the lower-court docket later arrives.
    """

    __tablename__ = "public_case_lineage_edges"
    __table_args__ = (
        UniqueConstraint(
            "source_docket_id",
            "relation_type",
            "target_identifier_norm",
            name="uq_public_case_lineage_source_rel_target",
        ),
        Index("ix_public_case_lineage_target_docket", "target_docket_id"),
        Index("ix_public_case_lineage_target_norm", "target_identifier_norm"),
        Index("ix_public_case_lineage_evidence_auth", "evidence_authority_id"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    source_docket_id: Mapped[str] = mapped_column(
        ForeignKey("public_case_dockets.id", ondelete="CASCADE"),
        nullable=False,
    )
    target_docket_id: Mapped[str | None] = mapped_column(
        ForeignKey("public_case_dockets.id", ondelete="SET NULL"),
        nullable=True,
    )
    relation_type: Mapped[str] = mapped_column(String(48), nullable=False)
    target_identifier_kind: Mapped[str] = mapped_column(String(40), nullable=False)
    target_identifier_raw: Mapped[str] = mapped_column(String(255), nullable=False)
    target_identifier_norm: Mapped[str] = mapped_column(String(255), nullable=False)
    target_court_name: Mapped[str | None] = mapped_column(String(255), nullable=True)
    target_order_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    confidence: Mapped[int] = mapped_column(
        Integer,
        nullable=False,
        default=85,
        server_default="85",
    )
    evidence_authority_id: Mapped[str | None] = mapped_column(
        ForeignKey("authority_documents.id", ondelete="SET NULL"),
        nullable=True,
    )
    evidence_excerpt: Mapped[str | None] = mapped_column(String(500), nullable=True)
    source_key: Mapped[str] = mapped_column(String(120), nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=utcnow,
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=utcnow,
        onupdate=utcnow,
    )


class CorpusPipelineSpendMonth(Base):
    """Atomic Option 1 monthly INR budget ledger per paid corpus stage (IST month).

    Enforces the owner-approved INR 10,000/month (1,000,000 paise) ceiling
    across paid judicial-corpus pipeline stages: ``voyage_embed``,
    ``stage_b_extract``, ``sarvam_ocr``, and ``ecourtsindia_proactive``.
    Tenant-independent and content-free.
    """

    __tablename__ = "corpus_pipeline_spend_months"
    __table_args__ = (
        CheckConstraint(
            "stage IN ('voyage_embed', 'stage_b_extract', 'sarvam_ocr', 'ecourtsindia_proactive')",
            name="ck_corpus_pipeline_spend_stage",
        ),
        CheckConstraint(
            "limit_minor >= 0 AND limit_minor <= 1000000",
            name="ck_corpus_pipeline_spend_limit_ceiling",
        ),
        CheckConstraint(
            "admitted_minor >= 0 AND admitted_minor <= limit_minor",
            name="ck_corpus_pipeline_spend_within_limit",
        ),
        CheckConstraint(
            "units_admitted >= 0",
            name="ck_corpus_pipeline_spend_units_nonneg",
        ),
    )

    month: Mapped[str] = mapped_column(String(7), primary_key=True)
    stage: Mapped[str] = mapped_column(String(40), primary_key=True)
    limit_minor: Mapped[int] = mapped_column(Integer, nullable=False)
    admitted_minor: Mapped[int] = mapped_column(
        Integer,
        nullable=False,
        default=0,
        server_default="0",
    )
    units_admitted: Mapped[int] = mapped_column(
        Integer,
        nullable=False,
        default=0,
        server_default="0",
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=utcnow,
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=utcnow,
        onupdate=utcnow,
    )


__all__ = [
    "AuthorityAnnotation",
    "AuthorityCitation",
    "AuthorityCitationAlias",
    "AuthorityDocument",
    "AuthorityDocumentChunk",
    "AuthorityEditorialMetadata",
    "AuthorityIngestionRun",
    "AuthorityResearchReport",
    "AuthorityResearchReportSource",
    "AuthoritySearchObservation",
    "AuthorityStatuteReference",
    "CorpusPipelineSpendMonth",
    "CourtRegistryCode",
    "ExternalProviderCache",
    "JudgmentAlert",
    "JudgmentAlertRule",
    "LegalUpdateAlert",
    "LegalUpdateSourceRecord",
    "LegalUpdateSourceRun",
    "LegalUpdateWatchlist",
    "PublicCaseDocket",
    "PublicCaseIdentifier",
    "PublicCaseLineageEdge",
    "RegulatoryCircular",
    "ResearchAnswer",
    "SourceLinkReport",
    "Statute",
    "StatuteChangeEvent",
    "StatuteSection",
    "StatuteSectionChunk",
    "StatuteSectionVersion",
    "StatuteSourceConflict",
    "StatuteSourceVersion",
]
