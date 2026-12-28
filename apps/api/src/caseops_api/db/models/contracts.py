"""Contracts, clauses, obligations, attachments, and contract-playbook models."""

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
    true,
    utcnow,
    uuid4,
)
from caseops_api.db.models._enums import (
    ContractClauseRiskLevel,
    ContractLegalReferenceSource,
    ContractObligationPriority,
    ContractObligationStatus,
    ContractPlaybookSeverity,
    ContractReviewStatus,
    ContractStatus,
    DocumentProcessingStatus,
)


class Contract(Base):
    __tablename__ = "contracts"
    __table_args__ = (
        UniqueConstraint("company_id", "contract_code", name="uq_company_contract_code"),
        CheckConstraint(
            "status IN ('draft', 'under_review', 'negotiation', 'executed', "
            "'expired', 'terminated')",
            name="ck_contracts_status",
        ),
        CheckConstraint(
            "previous_status IS NULL OR previous_status IN "
            "('draft', 'under_review', 'negotiation', 'executed', 'expired', 'terminated')",
            name="ck_contracts_previous_status",
        ),
        ForeignKeyConstraint(
            ["linked_matter_id", "company_id"],
            ["matters.id", "matters.company_id"],
            name="fk_contracts_linked_matter_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        ForeignKeyConstraint(
            ["owner_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_contracts_owner_membership_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        Index(
            "ix_fk_contracts_linked_matter_i_ac9534d6",
            "linked_matter_id",
            "company_id",
        ),
        Index(
            "ix_fk_contracts_owner_membershi_71aa294e",
            "owner_membership_id",
            "company_id",
        ),
        Index(
            "ix_contracts_company_archived_updated",
            "company_id",
            "archived_at",
            "updated_at",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=False,
    )
    linked_matter_id: Mapped[str | None] = mapped_column(
        ForeignKey("matters.id", ondelete="SET NULL"),
        nullable=True,
    )
    owner_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
    )
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    contract_code: Mapped[str] = mapped_column(String(80), nullable=False)
    counterparty_name: Mapped[str | None] = mapped_column(String(255), nullable=True)
    contract_type: Mapped[str] = mapped_column(String(120), nullable=False)
    contract_type_key: Mapped[str | None] = mapped_column(String(64), nullable=True)
    contract_type_notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    status: Mapped[str] = mapped_column(String(24), nullable=False, default=ContractStatus.DRAFT)
    previous_status: Mapped[str | None] = mapped_column(String(24), nullable=True)
    archived_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    jurisdiction: Mapped[str | None] = mapped_column(String(255), nullable=True)
    effective_on: Mapped[date | None] = mapped_column(Date, nullable=True)
    expires_on: Mapped[date | None] = mapped_column(Date, nullable=True)
    renewal_on: Mapped[date | None] = mapped_column(Date, nullable=True)
    auto_renewal: Mapped[bool] = mapped_column(
        default=False, nullable=False,
        server_default=false(),
    )
    currency: Mapped[str] = mapped_column(String(8), default="INR", nullable=False)
    total_value_minor: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    summary: Mapped[str | None] = mapped_column(Text, nullable=True)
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

    company: Mapped[Any] = relationship("Company", back_populates="contracts")
    linked_matter: Mapped[Any | None] = relationship(
        "Matter", back_populates="linked_contracts",
        foreign_keys=[linked_matter_id],
    )
    owner_membership: Mapped[Any | None] = relationship(
        "CompanyMembership",
        back_populates="owned_contracts",
        foreign_keys=[owner_membership_id],
    )
    clauses: Mapped[list[ContractClause]] = relationship(
        back_populates="contract",
        cascade="all, delete-orphan",
        order_by="desc(ContractClause.created_at)",
    )
    obligations: Mapped[list[ContractObligation]] = relationship(
        back_populates="contract",
        cascade="all, delete-orphan",
        order_by="ContractObligation.due_on.asc(), ContractObligation.created_at.asc()",
    )
    playbook_rules: Mapped[list[ContractPlaybookRule]] = relationship(
        back_populates="contract",
        cascade="all, delete-orphan",
        order_by="desc(ContractPlaybookRule.created_at)",
    )
    legal_references: Mapped[list[ContractLegalReference]] = relationship(
        back_populates="contract",
        cascade="all, delete-orphan",
        order_by="desc(ContractLegalReference.created_at)",
    )
    term_suggestions: Mapped[list[ContractTermSuggestion]] = relationship(
        back_populates="contract",
        cascade="all, delete-orphan",
        order_by="desc(ContractTermSuggestion.created_at)",
    )
    attachments: Mapped[list[ContractAttachment]] = relationship(
        back_populates="contract",
        cascade="all, delete-orphan",
        order_by="desc(ContractAttachment.created_at)",
    )
    activity_events: Mapped[list[ContractActivity]] = relationship(
        back_populates="contract",
        cascade="all, delete-orphan",
        order_by="desc(ContractActivity.created_at)",
    )


class ContractClause(Base):
    __tablename__ = "contract_clauses"
    __table_args__ = (
        CheckConstraint(
            "risk_level IN ('low', 'medium', 'high')",
            name="ck_contract_clauses_risk_level",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    contract_id: Mapped[str] = mapped_column(
        ForeignKey("contracts.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    created_by_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    clause_type: Mapped[str] = mapped_column(String(120), nullable=False)
    clause_text: Mapped[str] = mapped_column(Text, nullable=False)
    risk_level: Mapped[str] = mapped_column(
        String(16),
        nullable=False,
        default=ContractClauseRiskLevel.MEDIUM,
    )
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    extracted_by_ai: Mapped[bool] = mapped_column(
        Boolean, nullable=False, server_default=false(),
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        nullable=False,
    )

    contract: Mapped[Contract] = relationship(back_populates="clauses")
    created_by_membership: Mapped[Any | None] = relationship(
        "CompanyMembership",
        back_populates="authored_contract_clauses",
        foreign_keys=[created_by_membership_id],
    )


class ContractObligation(Base):
    __tablename__ = "contract_obligations"
    __table_args__ = (
        Index("ix_contract_obligations_contract_id_id", "contract_id", "id"),
        CheckConstraint(
            "status IN ('pending', 'in_progress', 'completed', 'waived')",
            name="ck_contract_obligations_status",
        ),
        CheckConstraint(
            "priority IN ('low', 'medium', 'high')",
            name="ck_contract_obligations_priority",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    contract_id: Mapped[str] = mapped_column(
        ForeignKey("contracts.id", ondelete="CASCADE"),
        nullable=False,
    )
    owner_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    extracted_by_ai: Mapped[bool] = mapped_column(
        Boolean, nullable=False, server_default=false(),
    )
    due_on: Mapped[date | None] = mapped_column(Date, nullable=True)
    status: Mapped[str] = mapped_column(
        String(24),
        nullable=False,
        default=ContractObligationStatus.PENDING,
    )
    priority: Mapped[str] = mapped_column(
        String(16),
        nullable=False,
        default=ContractObligationPriority.MEDIUM,
    )
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        nullable=False,
    )

    contract: Mapped[Contract] = relationship(back_populates="obligations")
    owner_membership: Mapped[Any | None] = relationship(
        "CompanyMembership",
        back_populates="contract_obligations",
        foreign_keys=[owner_membership_id],
    )


class ContractPlaybookRule(Base):
    __tablename__ = "contract_playbook_rules"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    contract_id: Mapped[str] = mapped_column(
        ForeignKey("contracts.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    created_by_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    rule_name: Mapped[str] = mapped_column(String(255), nullable=False)
    clause_type: Mapped[str] = mapped_column(String(120), nullable=False)
    expected_position: Mapped[str] = mapped_column(Text, nullable=False)
    severity: Mapped[str] = mapped_column(
        String(16),
        nullable=False,
        default=ContractPlaybookSeverity.MEDIUM,
    )
    keyword_pattern: Mapped[str | None] = mapped_column(String(255), nullable=True)
    fallback_text: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        nullable=False,
    )

    contract: Mapped[Contract] = relationship(back_populates="playbook_rules")
    created_by_membership: Mapped[Any | None] = relationship(
        "CompanyMembership",
        back_populates="authored_contract_playbook_rules",
        foreign_keys=[created_by_membership_id],
    )


class ContractActivity(Base):
    __tablename__ = "contract_activity"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    contract_id: Mapped[str] = mapped_column(
        ForeignKey("contracts.id", ondelete="CASCADE"),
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

    contract: Mapped[Contract] = relationship(back_populates="activity_events")
    actor_membership: Mapped[Any | None] = relationship(
        "CompanyMembership",
        back_populates="contract_activity_events",
        foreign_keys=[actor_membership_id],
    )


class ContractLegalReference(Base):
    __tablename__ = "contract_legal_references"
    __table_args__ = (
        CheckConstraint(
            "source IN ('manual', 'ai_suggested', 'imported')",
            name="ck_contract_legal_references_source",
        ),
        CheckConstraint(
            "status IN ('suggested', 'accepted', 'rejected')",
            name="ck_contract_legal_references_status",
        ),
        ForeignKeyConstraint(
            ["created_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_contract_legal_references_created_by_membership_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        ForeignKeyConstraint(
            ["reviewed_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_contract_legal_references_reviewed_by_membership_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        Index(
            "ix_fk_contract_legal_references_created_by_memb_c4452a8f",
            "created_by_membership_id",
            "company_id",
        ),
        Index(
            "ix_fk_contract_legal_references_reviewed_by_mem_2019ba14",
            "reviewed_by_membership_id",
            "company_id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    contract_id: Mapped[str] = mapped_column(
        ForeignKey("contracts.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    act_name: Mapped[str] = mapped_column(String(255), nullable=False)
    section_label: Mapped[str | None] = mapped_column(String(120), nullable=True)
    clause_label: Mapped[str | None] = mapped_column(String(120), nullable=True)
    authority_id: Mapped[str | None] = mapped_column(
        ForeignKey("authority_documents.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    statute_id: Mapped[str | None] = mapped_column(
        ForeignKey("statutes.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    source: Mapped[str] = mapped_column(
        String(24),
        nullable=False,
        default=ContractLegalReferenceSource.MANUAL,
    )
    confidence: Mapped[float | None] = mapped_column(Numeric(5, 4), nullable=True)
    evidence_attachment_id: Mapped[str | None] = mapped_column(
        ForeignKey("contract_attachments.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    evidence_quote: Mapped[str | None] = mapped_column(Text, nullable=True)
    status: Mapped[str] = mapped_column(
        String(24),
        nullable=False,
        default=ContractReviewStatus.ACCEPTED,
    )
    created_by_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
    )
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

    contract: Mapped[Contract] = relationship(back_populates="legal_references")
    evidence_attachment: Mapped[ContractAttachment | None] = relationship(
        foreign_keys=[evidence_attachment_id],
    )
    created_by_membership: Mapped[Any | None] = relationship(
        "CompanyMembership",
        foreign_keys=[created_by_membership_id],
    )
    reviewed_by_membership: Mapped[Any | None] = relationship(
        "CompanyMembership",
        foreign_keys=[reviewed_by_membership_id],
    )


class ContractTermSuggestion(Base):
    __tablename__ = "contract_term_suggestions"
    __table_args__ = (
        CheckConstraint(
            "status IN ('suggested', 'accepted', 'rejected')",
            name="ck_contract_term_suggestions_status",
        ),
        ForeignKeyConstraint(
            ["created_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_contract_term_suggestions_created_by_membership_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        ForeignKeyConstraint(
            ["reviewed_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_contract_term_suggestions_reviewed_by_membership_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        Index(
            "ix_fk_contract_term_suggestions_created_by_memb_935f619a",
            "created_by_membership_id",
            "company_id",
        ),
        Index(
            "ix_fk_contract_term_suggestions_reviewed_by_mem_ef22a5f2",
            "reviewed_by_membership_id",
            "company_id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    contract_id: Mapped[str] = mapped_column(
        ForeignKey("contracts.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    source_attachment_id: Mapped[str | None] = mapped_column(
        ForeignKey("contract_attachments.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    suggested_effective_on: Mapped[date | None] = mapped_column(Date, nullable=True)
    suggested_expires_on: Mapped[date | None] = mapped_column(Date, nullable=True)
    suggested_renewal_on: Mapped[date | None] = mapped_column(Date, nullable=True)
    suggested_duration_months: Mapped[int | None] = mapped_column(Integer, nullable=True)
    evidence_json: Mapped[dict] = mapped_column(JSON, nullable=False, default=dict)
    status: Mapped[str] = mapped_column(
        String(24),
        nullable=False,
        default=ContractReviewStatus.SUGGESTED,
    )
    created_by_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
    )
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

    contract: Mapped[Contract] = relationship(back_populates="term_suggestions")
    source_attachment: Mapped[ContractAttachment | None] = relationship(
        foreign_keys=[source_attachment_id],
    )
    created_by_membership: Mapped[Any | None] = relationship(
        "CompanyMembership",
        foreign_keys=[created_by_membership_id],
    )
    reviewed_by_membership: Mapped[Any | None] = relationship(
        "CompanyMembership",
        foreign_keys=[reviewed_by_membership_id],
    )


class ContractAttachment(Base):
    __tablename__ = "contract_attachments"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    contract_id: Mapped[str] = mapped_column(
        ForeignKey("contracts.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    uploaded_by_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    original_filename: Mapped[str] = mapped_column(String(255), nullable=False)
    storage_key: Mapped[str] = mapped_column(String(500), unique=True, nullable=False)
    content_type: Mapped[str | None] = mapped_column(String(255), nullable=True)
    size_bytes: Mapped[int] = mapped_column(Integer, nullable=False)
    sha256_hex: Mapped[str] = mapped_column(String(64), nullable=False)
    processing_status: Mapped[str] = mapped_column(
        String(24),
        nullable=False,
        default=DocumentProcessingStatus.PENDING,
    )
    extracted_char_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    extraction_error: Mapped[str | None] = mapped_column(Text, nullable=True)
    extracted_text: Mapped[str | None] = mapped_column(Text, nullable=True)
    attachment_role: Mapped[str | None] = mapped_column(String(40), nullable=True)
    parent_attachment_id: Mapped[str | None] = mapped_column(
        ForeignKey("contract_attachments.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    document_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    processed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        nullable=False,
    )

    contract: Mapped[Contract] = relationship(back_populates="attachments")
    uploaded_by_membership: Mapped[Any | None] = relationship(
        "CompanyMembership",
        back_populates="uploaded_contract_attachments",
        foreign_keys=[uploaded_by_membership_id],
    )
    parent_attachment: Mapped[ContractAttachment | None] = relationship(
        remote_side=[id],
        foreign_keys=[parent_attachment_id],
    )
    chunks: Mapped[list[ContractAttachmentChunk]] = relationship(
        back_populates="attachment",
        cascade="all, delete-orphan",
        order_by="ContractAttachmentChunk.chunk_index.asc()",
    )


class ContractAttachmentChunk(Base):
    __tablename__ = "contract_attachment_chunks"
    __table_args__ = (
        UniqueConstraint(
            "attachment_id",
            "chunk_index",
            name="uq_contract_attachment_chunk_index",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    attachment_id: Mapped[str] = mapped_column(
        ForeignKey("contract_attachments.id", ondelete="CASCADE"),
        nullable=False,
    )
    chunk_index: Mapped[int] = mapped_column(Integer, nullable=False)
    content: Mapped[str] = mapped_column(Text, nullable=False)
    token_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        nullable=False,
    )

    attachment: Mapped[ContractAttachment] = relationship(back_populates="chunks")


class TenantContractPlaybook(Base):
    __tablename__ = "tenant_contract_playbooks"
    __table_args__ = (
        UniqueConstraint(
            "company_id",
            "name",
            name="uq_tenant_contract_playbook_company_name",
        ),
        ForeignKeyConstraint(
            ["created_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_tenant_contract_playbooks_created_by_membership_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        Index(
            "ix_fk_tenant_contract_playbooks_created_by_memb_28bded93",
            "created_by_membership_id",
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
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    contract_type_key: Mapped[str | None] = mapped_column(String(80), nullable=True)
    jurisdiction: Mapped[str | None] = mapped_column(String(120), nullable=True)
    party_perspective: Mapped[str | None] = mapped_column(String(20), nullable=True)
    is_archived: Mapped[bool] = mapped_column(
        Boolean, default=False, nullable=False,
        server_default=false(),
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

    rules: Mapped[list[TenantContractPlaybookRule]] = relationship(
        back_populates="playbook",
        cascade="all, delete-orphan",
        order_by="TenantContractPlaybookRule.created_at.asc()",
    )


class TenantContractPlaybookRule(Base):
    __tablename__ = "tenant_contract_playbook_rules"

    id: Mapped[str] = mapped_column(
        String(36),
        primary_key=True,
        default=lambda: str(uuid4()),
    )
    playbook_id: Mapped[str] = mapped_column(
        ForeignKey("tenant_contract_playbooks.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    rule_name: Mapped[str] = mapped_column(String(255), nullable=False)
    clause_type: Mapped[str] = mapped_column(String(120), nullable=False)
    expected_position: Mapped[str] = mapped_column(Text, nullable=False)
    fallback_text: Mapped[str | None] = mapped_column(Text, nullable=True)
    rationale: Mapped[str | None] = mapped_column(Text, nullable=True)
    keyword_pattern: Mapped[str | None] = mapped_column(String(255), nullable=True)
    severity: Mapped[str] = mapped_column(
        String(16),
        nullable=False,
        default=ContractPlaybookSeverity.MEDIUM,
    )
    is_archived: Mapped[bool] = mapped_column(
        Boolean, default=False, nullable=False,
        server_default=false(),
    )
    created_by_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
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

    playbook: Mapped[TenantContractPlaybook] = relationship(back_populates="rules")


class Vault(Base):
    __tablename__ = "vaults"
    __table_args__ = (
        UniqueConstraint("id", "company_id", name="uq_vaults_id_company"),
        UniqueConstraint("company_id", "vault_code", name="uq_vaults_company_code"),
        ForeignKeyConstraint(
            ["linked_matter_id", "company_id"],
            ["matters.id", "matters.company_id"],
            name="fk_vaults_linked_matter_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        ForeignKeyConstraint(
            ["created_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_vaults_created_by_membership_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        Index("ix_fk_vaults_linked_matter_company", "linked_matter_id", "company_id"),
        Index(
            "ix_fk_vaults_created_by_membership_company",
            "created_by_membership_id",
            "company_id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=False,
    )
    linked_matter_id: Mapped[str | None] = mapped_column(
        ForeignKey("matters.id", ondelete="SET NULL"),
        nullable=True,
    )
    created_by_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
    )
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    vault_code: Mapped[str] = mapped_column(String(80), nullable=False)
    practice_type: Mapped[str] = mapped_column(
        String(64),
        nullable=False,
        default="ma_diligence",
    )
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    status: Mapped[str] = mapped_column(String(24), nullable=False, default="active")
    document_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    is_shared_external: Mapped[bool] = mapped_column(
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


class VaultDocument(Base):
    __tablename__ = "vault_documents"
    __table_args__ = (
        UniqueConstraint("id", "company_id", name="uq_vault_documents_id_company"),
        ForeignKeyConstraint(
            ["vault_id", "company_id"],
            ["vaults.id", "vaults.company_id"],
            name="fk_vault_documents_vault_company",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["uploaded_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_vault_documents_uploader_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        Index("ix_vault_documents_vault_company", "vault_id", "company_id"),
        Index("ix_vault_documents_company_sha", "company_id", "content_sha256"),
        Index(
            "ix_fk_vault_documents_uploader_company",
            "uploaded_by_membership_id",
            "company_id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=False,
    )
    vault_id: Mapped[str] = mapped_column(String(36), nullable=False)
    uploaded_by_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
    )
    folder_path: Mapped[str] = mapped_column(String(512), nullable=False, default="/")
    filename: Mapped[str] = mapped_column(String(255), nullable=False)
    content_type: Mapped[str] = mapped_column(String(128), nullable=False)
    byte_size: Mapped[int] = mapped_column(BigInteger, nullable=False, default=0)
    content_sha256: Mapped[str] = mapped_column(String(64), nullable=False)
    storage_object_key: Mapped[str | None] = mapped_column(String(512), nullable=True)
    page_count: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    char_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    extracted_text: Mapped[str] = mapped_column(Text, nullable=False)
    pages_json: Mapped[list[dict[str, Any]] | None] = mapped_column(jsonb_type(), nullable=True)
    doc_classification: Mapped[str | None] = mapped_column(String(80), nullable=True)
    processing_status: Mapped[str] = mapped_column(String(32), nullable=False, default="ready")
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


class VaultReviewTable(Base):
    __tablename__ = "vault_review_tables"
    __table_args__ = (
        UniqueConstraint("id", "company_id", name="uq_vault_review_tables_id_company"),
        ForeignKeyConstraint(
            ["vault_id", "company_id"],
            ["vaults.id", "vaults.company_id"],
            name="fk_vault_review_tables_vault_company",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["created_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_vault_review_tables_creator_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        Index("ix_vault_review_tables_vault_company", "vault_id", "company_id"),
        Index("ix_vault_review_tables_company_created", "company_id", "created_at"),
        Index(
            "ix_fk_vault_review_tables_creator_company",
            "created_by_membership_id",
            "company_id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=False,
    )
    vault_id: Mapped[str] = mapped_column(String(36), nullable=False)
    created_by_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
    )
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    template_key: Mapped[str | None] = mapped_column(String(64), nullable=True)
    columns_json: Mapped[list[dict[str, Any]]] = mapped_column(jsonb_type(), nullable=False)
    last_run_status: Mapped[str] = mapped_column(String(32), nullable=False, default="idle")
    last_run_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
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


class VaultExtractionCell(Base):
    __tablename__ = "vault_extraction_cells"
    __table_args__ = (
        UniqueConstraint(
            "review_table_id",
            "vault_document_id",
            "column_key",
            name="uq_vault_cell_table_doc_col",
        ),
        ForeignKeyConstraint(
            ["review_table_id", "company_id"],
            ["vault_review_tables.id", "vault_review_tables.company_id"],
            name="fk_vault_cells_table_company",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["vault_document_id", "company_id"],
            ["vault_documents.id", "vault_documents.company_id"],
            name="fk_vault_cells_doc_company",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["reviewed_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_vault_cells_reviewer_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        Index("ix_vault_cells_table_company", "review_table_id", "company_id"),
        Index("ix_vault_cells_doc_company", "vault_document_id", "company_id"),
        Index("ix_vault_cells_company_status", "company_id", "review_status"),
        Index(
            "ix_fk_vault_cells_reviewer_company",
            "reviewed_by_membership_id",
            "company_id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=False,
    )
    review_table_id: Mapped[str] = mapped_column(String(36), nullable=False)
    vault_document_id: Mapped[str] = mapped_column(String(36), nullable=False)
    reviewed_by_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
    )
    column_key: Mapped[str] = mapped_column(String(80), nullable=False)
    extracted_value: Mapped[str | None] = mapped_column(Text, nullable=True)
    normalized_value_json: Mapped[dict[str, Any] | None] = mapped_column(
        jsonb_type(),
        nullable=True,
    )
    verbatim_quote: Mapped[str | None] = mapped_column(Text, nullable=True)
    page_number: Mapped[int | None] = mapped_column(Integer, nullable=True)
    section_heading: Mapped[str | None] = mapped_column(String(255), nullable=True)
    confidence: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    risk_level: Mapped[str | None] = mapped_column(String(24), nullable=True)
    review_status: Mapped[str] = mapped_column(String(24), nullable=False, default="pending")
    reviewer_note: Mapped[str | None] = mapped_column(Text, nullable=True)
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


class FirmClause(Base):
    __tablename__ = "firm_clauses"
    __table_args__ = (
        UniqueConstraint("id", "company_id", name="uq_firm_clauses_id_company"),
        ForeignKeyConstraint(
            ["created_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_firm_clauses_creator_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        Index(
            "ix_firm_clauses_company_cat_stance",
            "company_id",
            "clause_category",
            "party_stance",
        ),
        Index(
            "ix_fk_firm_clauses_creator_company",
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
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    clause_category: Mapped[str] = mapped_column(String(80), nullable=False)
    contract_type_key: Mapped[str | None] = mapped_column(String(64), nullable=True)
    party_stance: Mapped[str] = mapped_column(String(32), nullable=False, default="neutral")
    tier: Mapped[str] = mapped_column(String(24), nullable=False, default="preferred")
    jurisdiction: Mapped[str] = mapped_column(String(120), nullable=False, default="India")
    clause_text: Mapped[str] = mapped_column(Text, nullable=False)
    practice_note: Mapped[str | None] = mapped_column(Text, nullable=True)
    negotiation_rationale: Mapped[str | None] = mapped_column(Text, nullable=True)
    deal_metrics_json: Mapped[dict[str, Any] | None] = mapped_column(jsonb_type(), nullable=True)
    tags_json: Mapped[list[str] | None] = mapped_column(jsonb_type(), nullable=True)
    usage_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    is_approved: Mapped[bool] = mapped_column(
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


__all__ = [
    "Contract",
    "ContractActivity",
    "ContractAttachment",
    "ContractAttachmentChunk",
    "ContractClause",
    "ContractLegalReference",
    "ContractObligation",
    "ContractPlaybookRule",
    "ContractTermSuggestion",
    "FirmClause",
    "TenantContractPlaybook",
    "TenantContractPlaybookRule",
    "Vault",
    "VaultDocument",
    "VaultExtractionCell",
    "VaultReviewTable",
]
