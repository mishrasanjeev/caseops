"""AI model runs, recommendations, drafting, assistant, agents, and private-retrieval models."""

from __future__ import annotations

from caseops_api.db.models._common import (
    JSON,
    Any,
    Base,
    Boolean,
    CheckConstraint,
    Connection,
    DateTime,
    Float,
    ForeignKey,
    ForeignKeyConstraint,
    Index,
    Integer,
    Mapped,
    Mapper,
    Numeric,
    String,
    Text,
    UniqueConstraint,
    datetime,
    event,
    false,
    jsonb_type,
    mapped_column,
    relationship,
    select,
    text,
    true,
    utcnow,
    uuid4,
)
from caseops_api.db.models._enums import (
    AIFeedbackStatus,
    AssistantActionStatus,
    AssistantSessionStatus,
    DraftingDataConfidenceBand,
    DraftingDataExtractionStatus,
    DraftStatus,
    DraftType,
    LegalKnowledgeGraphRunStatus,
)


class LitigationIntelligenceReviewAction(Base):
    """Human review action for an LI review-queue item.

    LI-S9 keeps source records authoritative and stores the lawyer's queue
    action as a tenant/matter-scoped ledger so predictive/bench items that do
    not have their own review_status column can still be marked reviewed.
    """

    __tablename__ = "litigation_intelligence_review_actions"
    __table_args__ = (
        ForeignKeyConstraint(
            ["matter_id", "company_id"],
            ["matters.id", "matters.company_id"],
            name="fk_litigation_intel_review_actions_matter_company",
            ondelete="CASCADE",
        ),
        CheckConstraint(
            "item_type in ("
            "'proceeding_signal', 'affidavit_statement', 'affidavit_question', "
            "'mock_hearing_session', 'mock_hearing_response', 'predictive_signal', "
            "'bench_context'"
            ")",
            name="ck_li_review_actions_item_type",
        ),
        CheckConstraint(
            "source_type in ("
            "'matter_proceeding_signal', 'affidavit_statement', 'affidavit_question', "
            "'mock_hearing_session', 'mock_hearing_response', 'predictive_signal_item', "
            "'predictive_signal_run'"
            ")",
            name="ck_li_review_actions_source_type",
        ),
        CheckConstraint(
            "action in ('mark_reviewed', 'accept', 'reject', 'edit_note')",
            name="ck_li_review_actions_action",
        ),
        ForeignKeyConstraint(
            ["actor_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_litigation_intelligence_review_actions_actor_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        Index(
            "ix_fk_litigation_intelligence_review_a_actor_membershi_2940ea9b",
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
    item_type: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    item_id: Mapped[str] = mapped_column(String(160), nullable=False, index=True)
    source_type: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    source_id: Mapped[str] = mapped_column(String(120), nullable=False, index=True)
    action: Mapped[str] = mapped_column(String(32), nullable=False, index=True)
    note: Mapped[str | None] = mapped_column(Text, nullable=True)
    status_before: Mapped[str] = mapped_column(String(64), nullable=False)
    status_after: Mapped[str] = mapped_column(String(64), nullable=False)
    actor_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        nullable=False,
        index=True,
    )


class LegalKnowledgeGraphRun(Base):
    """Matter-scoped source-backed legal knowledge graph materialization run."""

    __tablename__ = "legal_knowledge_graph_runs"
    __table_args__ = (
        ForeignKeyConstraint(
            ["matter_id", "company_id"],
            ["matters.id", "matters.company_id"],
            name="fk_legal_knowledge_graph_runs_matter_company",
            ondelete="CASCADE",
        ),
        UniqueConstraint(
            "company_id",
            "matter_id",
            name="uq_legal_knowledge_graph_run_matter",
        ),
        CheckConstraint(
            "status in ('completed', 'no_source_records')",
            name="ck_legal_knowledge_graph_runs_status",
        ),
        ForeignKeyConstraint(
            ["created_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_legal_knowledge_graph_runs_created_by_membership_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        Index(
            "ix_fk_legal_knowledge_graph_runs_created_by_memb_27df4105",
            "created_by_membership_id",
            "company_id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=False,
    )
    matter_id: Mapped[str] = mapped_column(String(36), nullable=False, index=True)
    created_by_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
    )
    status: Mapped[str] = mapped_column(
        String(32),
        nullable=False,
        default=LegalKnowledgeGraphRunStatus.NO_SOURCE_RECORDS,
        index=True,
    )
    source_record_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    node_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    edge_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    missing_data_json: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
    limitation_note: Mapped[str] = mapped_column(Text, nullable=False)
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

    nodes: Mapped[list[LegalKnowledgeGraphNode]] = relationship(
        back_populates="run",
        cascade="all, delete-orphan",
        order_by="LegalKnowledgeGraphNode.created_at.asc()",
    )
    edges: Mapped[list[LegalKnowledgeGraphEdge]] = relationship(
        back_populates="run",
        cascade="all, delete-orphan",
        order_by="LegalKnowledgeGraphEdge.created_at.asc()",
    )


class LegalKnowledgeGraphNode(Base):
    __tablename__ = "legal_knowledge_graph_nodes"
    __table_args__ = (
        ForeignKeyConstraint(
            ["matter_id", "company_id"],
            ["matters.id", "matters.company_id"],
            name="fk_legal_knowledge_graph_nodes_matter_company",
            ondelete="CASCADE",
        ),
        UniqueConstraint(
            "run_id",
            "node_key",
            name="uq_legal_knowledge_graph_node_run_key",
        ),
        CheckConstraint(
            "node_type in ("
            "'matter', 'proceeding_signal', 'affidavit_statement', "
            "'affidavit_question', 'mock_hearing_question', 'mock_hearing_response', "
            "'predictive_signal', 'bench_context', 'legal_source', "
            "'statute_or_issue', 'review_action'"
            ")",
            name="ck_legal_knowledge_graph_nodes_node_type",
        ),
        CheckConstraint(
            "source_type in ("
            "'matter', 'matter_court_order', 'matter_proceeding_signal', "
            "'matter_document', 'matter_attachment_chunk', 'affidavit_statement', "
            "'affidavit_question', 'mock_hearing_session', 'mock_hearing_question', "
            "'mock_hearing_response', 'predictive_signal_item', 'predictive_signal_run', "
            "'authority_document', 'aggregate_snapshot', "
            "'litigation_intelligence_review_action', 'unavailable'"
            ")",
            name="ck_legal_knowledge_graph_nodes_source_type",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    run_id: Mapped[str] = mapped_column(
        ForeignKey("legal_knowledge_graph_runs.id", ondelete="CASCADE"),
        nullable=False,
    )
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    matter_id: Mapped[str] = mapped_column(String(36), nullable=False)
    node_key: Mapped[str] = mapped_column(String(180), nullable=False, index=True)
    node_type: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    label: Mapped[str] = mapped_column(String(255), nullable=False)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    source_type: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    source_id: Mapped[str] = mapped_column(String(120), nullable=False, index=True)
    source_quote: Mapped[str | None] = mapped_column(Text, nullable=True)
    confidence_label: Mapped[str | None] = mapped_column(String(32), nullable=True)
    review_status: Mapped[str | None] = mapped_column(String(64), nullable=True, index=True)
    limitation_note: Mapped[str] = mapped_column(Text, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        nullable=False,
    )

    run: Mapped[LegalKnowledgeGraphRun] = relationship(back_populates="nodes")


class LegalKnowledgeGraphEdge(Base):
    __tablename__ = "legal_knowledge_graph_edges"
    __table_args__ = (
        ForeignKeyConstraint(
            ["matter_id", "company_id"],
            ["matters.id", "matters.company_id"],
            name="fk_legal_knowledge_graph_edges_matter_company",
            ondelete="CASCADE",
        ),
        UniqueConstraint(
            "run_id",
            "from_node_id",
            "to_node_id",
            "edge_type",
            "source_type",
            "source_id",
            name="uq_legal_knowledge_graph_edge_identity",
        ),
        CheckConstraint(
            "edge_type in ("
            "'supports', 'contradicts', 'references', 'derived_from', "
            "'prompts', 'relates_to', 'has_limitation'"
            ")",
            name="ck_legal_knowledge_graph_edges_edge_type",
        ),
        CheckConstraint(
            "source_type in ("
            "'matter', 'matter_court_order', 'matter_proceeding_signal', "
            "'matter_document', 'matter_attachment_chunk', 'affidavit_statement', "
            "'affidavit_question', 'mock_hearing_session', 'mock_hearing_question', "
            "'mock_hearing_response', 'predictive_signal_item', 'predictive_signal_run', "
            "'authority_document', 'aggregate_snapshot', "
            "'litigation_intelligence_review_action', 'unavailable'"
            ")",
            name="ck_legal_knowledge_graph_edges_source_type",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    run_id: Mapped[str] = mapped_column(
        ForeignKey("legal_knowledge_graph_runs.id", ondelete="CASCADE"),
        nullable=False,
    )
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    matter_id: Mapped[str] = mapped_column(String(36), nullable=False)
    from_node_id: Mapped[str] = mapped_column(
        ForeignKey("legal_knowledge_graph_nodes.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    to_node_id: Mapped[str] = mapped_column(
        ForeignKey("legal_knowledge_graph_nodes.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    edge_type: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    label: Mapped[str] = mapped_column(String(255), nullable=False)
    source_type: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    source_id: Mapped[str] = mapped_column(String(120), nullable=False, index=True)
    source_quote: Mapped[str | None] = mapped_column(Text, nullable=True)
    confidence_label: Mapped[str | None] = mapped_column(String(32), nullable=True)
    limitation_note: Mapped[str] = mapped_column(Text, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        nullable=False,
    )

    run: Mapped[LegalKnowledgeGraphRun] = relationship(back_populates="edges")


class AgentGrant(Base):
    __tablename__ = "agent_grants"
    __table_args__ = (
        ForeignKeyConstraint(
            ["created_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_agent_grants_created_by_membership_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        ForeignKeyConstraint(
            ["principal_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_agent_grants_principal_membership_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        Index(
            "ix_fk_agent_grants_created_by_memb_80e0cb02",
            "created_by_membership_id",
            "company_id",
        ),
        Index(
            "ix_fk_agent_grants_principal_membe_54f8107f",
            "principal_membership_id",
            "company_id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    name: Mapped[str] = mapped_column(String(160), nullable=False)
    principal_type: Mapped[str] = mapped_column(String(32), nullable=False, default="user")
    principal_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
    )
    scopes_json: Mapped[list] = mapped_column(JSON, nullable=False, default=list)
    tool_budget_minor: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    token_budget: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    human_approval_required: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True,
        server_default=true(),
    )
    status: Mapped[str] = mapped_column(String(32), nullable=False, default="disabled", index=True)
    expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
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

    company: Mapped[Any] = relationship("Company")
    principal_membership: Mapped[Any | None] = relationship(
        "CompanyMembership",
        foreign_keys=[principal_membership_id]
    )
    created_by_membership: Mapped[Any | None] = relationship(
        "CompanyMembership",
        foreign_keys=[created_by_membership_id]
    )


class AgentExecution(Base):
    __tablename__ = "agent_executions"
    __table_args__ = (
        ForeignKeyConstraint(
            ["started_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_agent_executions_started_by_membership_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        Index(
            "ix_fk_agent_executions_started_by_memb_1d93df2c",
            "started_by_membership_id",
            "company_id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    grant_id: Mapped[str | None] = mapped_column(
        ForeignKey("agent_grants.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    workflow_key: Mapped[str] = mapped_column(String(120), nullable=False)
    status: Mapped[str] = mapped_column(String(32), nullable=False, default="blocked", index=True)
    blocked_reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    started_by_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
    )
    started_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    audit_json: Mapped[dict | None] = mapped_column(JSON, nullable=True)

    grant: Mapped[AgentGrant | None] = relationship()
    started_by_membership: Mapped[Any | None] = relationship(
        "CompanyMembership",
        foreign_keys=[started_by_membership_id],
    )


class AgentToolCall(Base):
    __tablename__ = "agent_tool_calls"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    execution_id: Mapped[str] = mapped_column(
        ForeignKey("agent_executions.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    tool_name: Mapped[str] = mapped_column(String(120), nullable=False, index=True)
    scope: Mapped[str | None] = mapped_column(String(160), nullable=True)
    status: Mapped[str] = mapped_column(String(32), nullable=False, default="blocked", index=True)
    approval_status: Mapped[str] = mapped_column(String(32), nullable=False, default="required")
    redacted_input_json: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    redacted_output_json: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )

    execution: Mapped[AgentExecution] = relationship()


class AIGovernanceApproval(Base):
    __tablename__ = "ai_governance_approvals"
    __table_args__ = (
        ForeignKeyConstraint(
            ["approved_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_ai_governance_approvals_approved_by_membership_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        Index(
            "ix_fk_ai_governance_approvals_approved_by_mem_a8505e32",
            "approved_by_membership_id",
            "company_id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    workflow_key: Mapped[str] = mapped_column(String(120), nullable=False, index=True)
    artifact_type: Mapped[str] = mapped_column(String(32), nullable=False, index=True)
    artifact_ref: Mapped[str] = mapped_column(String(255), nullable=False)
    status: Mapped[str] = mapped_column(String(32), nullable=False, default="pending", index=True)
    eval_run_id: Mapped[str | None] = mapped_column(
        ForeignKey("evaluation_runs.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    regression_gate_status: Mapped[str] = mapped_column(
        String(32), nullable=False, default="not_run"
    )
    safety_gate_status: Mapped[str] = mapped_column(String(32), nullable=False, default="not_run")
    hallucination_gate_status: Mapped[str] = mapped_column(
        String(32), nullable=False, default="not_run"
    )
    legal_disclaimer_required: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True,
        server_default=true(),
    )
    approved_by_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
    )
    approved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )

    company: Mapped[Any] = relationship("Company")
    eval_run: Mapped[EvaluationRun | None] = relationship()
    approved_by_membership: Mapped[Any | None] = relationship(
        "CompanyMembership",
        foreign_keys=[approved_by_membership_id],
    )


class ModelRun(Base):
    """Auditable record of every LLM / embedding call made on behalf of a tenant."""

    __tablename__ = "model_runs"
    __table_args__ = (
        ForeignKeyConstraint(
            ["ip_docket_id", "company_id"],
            ["ip_docket_records.id", "ip_docket_records.company_id"],
            name="fk_model_run_ip_docket_company",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["ip_proceeding_id", "company_id", "ip_docket_id"],
            ["ip_proceedings.id", "ip_proceedings.company_id", "ip_proceedings.docket_id"],
            name="fk_model_run_ip_proceeding_target",
            ondelete="RESTRICT",
        ),
        CheckConstraint(
            "matter_id IS NULL OR ip_docket_id IS NULL",
            name="ck_model_run_single_legal_target",
        ),
        CheckConstraint(
            "ip_proceeding_id IS NULL OR ip_docket_id IS NOT NULL",
            name="ck_model_run_ip_proceeding_requires_docket",
        ),
        ForeignKeyConstraint(
            ["actor_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_model_runs_actor_membership_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        ForeignKeyConstraint(
            ["matter_id", "company_id"],
            ["matters.id", "matters.company_id"],
            name="fk_model_runs_matter_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        Index(
            "ix_fk_model_runs_actor_membershi_c3a9aa5d",
            "actor_membership_id",
            "company_id",
        ),
        Index(
            "ix_fk_model_runs_matter_id_compa_bbc02a09",
            "matter_id",
            "company_id",
        ),
        Index(
            "ix_model_runs_company_created",
            "company_id",
            "created_at",
            "id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str | None] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=True,
    )
    matter_id: Mapped[str | None] = mapped_column(
        ForeignKey("matters.id", ondelete="SET NULL"),
        nullable=True,
    )
    ip_docket_id: Mapped[str | None] = mapped_column(
        String(36),
        nullable=True,
    )
    ip_proceeding_id: Mapped[str | None] = mapped_column(
        String(36),
        nullable=True,
    )
    actor_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
    )
    purpose: Mapped[str] = mapped_column(String(80), nullable=False, index=True)
    provider: Mapped[str] = mapped_column(String(40), nullable=False)
    model: Mapped[str] = mapped_column(String(120), nullable=False)
    prompt_hash: Mapped[str | None] = mapped_column(String(64), nullable=True)
    prompt_tokens: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    completion_tokens: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    latency_ms: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    # Widened to 64 because status labels like
    # "rejected_no_verified_citations" don't fit in 24. Kept as
    # VARCHAR rather than an enum because the taxonomy is still
    # evolving and enum migrations on Postgres are painful.
    status: Mapped[str] = mapped_column(String(64), default="ok", nullable=False)
    error: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        nullable=False,
    )


class VoyageUsage(Base):
    """Auditable record of every Voyage embedding call.

    Mirror of ``ModelRun`` for the embedding-spend leg. Without this
    table, the only spend signal was the Voyage console — which is
    why the Apr 18-26 SC ingest burned $343 before anyone noticed.
    """

    __tablename__ = "voyage_usage"
    __table_args__ = (
        Index("ix_voyage_usage_created_at_status", "created_at", "status"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str | None] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=True,
        index=True,
    )
    purpose: Mapped[str] = mapped_column(String(80), nullable=False, index=True)
    model: Mapped[str] = mapped_column(String(120), nullable=False)
    input_type: Mapped[str] = mapped_column(String(16), default="document", nullable=False)
    texts_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    tokens: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    dimensions: Mapped[int] = mapped_column(Integer, default=1024, nullable=False)
    cost_usd: Mapped[float] = mapped_column(Numeric(12, 6), default=0, nullable=False)
    latency_ms: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    status: Mapped[str] = mapped_column(String(64), default="ok", nullable=False)
    error: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        nullable=False,
    )


class PredictiveSignalRun(Base):
    """Controlled predictive-intelligence run.

    LI-S7A stores the deterministic data-contract output separately
    from recommendations because prediction surfaces need stricter
    source lineage, confidence, policy, and audit guarantees.
    """

    __tablename__ = "predictive_signal_runs"
    __table_args__ = (
        ForeignKeyConstraint(
            ["matter_id", "company_id"],
            ["matters.id", "matters.company_id"],
            name="fk_predictive_signal_runs_matter_company",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["actor_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_predictive_signal_runs_actor_membership_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        Index(
            "ix_fk_predictive_signal_runs_actor_membershi_efce2936",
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
    status: Mapped[str] = mapped_column(String(32), nullable=False, default="completed")
    mode: Mapped[str] = mapped_column(String(32), nullable=False, default="predictive")
    sample_size: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    evidence_quality: Mapped[str] = mapped_column(String(32), nullable=False, default="none")
    disclaimer: Mapped[str] = mapped_column(Text, nullable=False)
    limitation_note: Mapped[str | None] = mapped_column(Text, nullable=True)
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

    items: Mapped[list[PredictiveSignalItem]] = relationship(
        back_populates="run",
        cascade="all, delete-orphan",
        order_by="PredictiveSignalItem.created_at.asc()",
    )
    evidence_rows: Mapped[list[PredictiveSignalEvidence]] = relationship(
        back_populates="run",
        cascade="all, delete-orphan",
        order_by="PredictiveSignalEvidence.created_at.asc()",
    )


class PredictiveSignalItem(Base):
    """One controlled predictive signal within a run."""

    __tablename__ = "predictive_signal_items"
    __table_args__ = (
        ForeignKeyConstraint(
            ["matter_id", "company_id"],
            ["matters.id", "matters.company_id"],
            name="fk_predictive_signal_items_matter_company",
            ondelete="CASCADE",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    run_id: Mapped[str] = mapped_column(
        ForeignKey("predictive_signal_runs.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    matter_id: Mapped[str] = mapped_column(String(36), nullable=False)
    signal_type: Mapped[str] = mapped_column(String(80), nullable=False, index=True)
    status: Mapped[str] = mapped_column(String(32), nullable=False, index=True)
    label: Mapped[str] = mapped_column(String(255), nullable=False)
    estimate_label: Mapped[str | None] = mapped_column(String(120), nullable=True)
    sample_size: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    confidence_label: Mapped[str] = mapped_column(String(32), nullable=False)
    confidence_band_low: Mapped[float | None] = mapped_column(Float, nullable=True)
    confidence_band_high: Mapped[float | None] = mapped_column(Float, nullable=True)
    limitation_note: Mapped[str] = mapped_column(Text, nullable=False)
    features_json: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
    missing_data_json: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        nullable=False,
    )

    run: Mapped[PredictiveSignalRun] = relationship(back_populates="items")
    evidence_rows: Mapped[list[PredictiveSignalEvidence]] = relationship(
        back_populates="item",
        cascade="all, delete-orphan",
        order_by="PredictiveSignalEvidence.created_at.asc()",
    )


class PredictiveSignalEvidence(Base):
    """Source lineage for a controlled predictive signal."""

    __tablename__ = "predictive_signal_evidence"
    __table_args__ = (
        ForeignKeyConstraint(
            ["matter_id", "company_id"],
            ["matters.id", "matters.company_id"],
            name="fk_predictive_signal_evidence_matter_company",
            ondelete="CASCADE",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    run_id: Mapped[str] = mapped_column(
        ForeignKey("predictive_signal_runs.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    item_id: Mapped[str] = mapped_column(
        ForeignKey("predictive_signal_items.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    matter_id: Mapped[str] = mapped_column(String(36), nullable=False)
    source_type: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    source_id: Mapped[str] = mapped_column(String(120), nullable=False, index=True)
    title: Mapped[str | None] = mapped_column(String(500), nullable=True)
    source_reference: Mapped[str | None] = mapped_column(String(500), nullable=True)
    excerpt: Mapped[str | None] = mapped_column(Text, nullable=True)
    source_date: Mapped[str | None] = mapped_column(String(32), nullable=True)
    weight: Mapped[float] = mapped_column(Float, nullable=False, default=1.0)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        nullable=False,
    )

    run: Mapped[PredictiveSignalRun] = relationship(back_populates="evidence_rows")
    item: Mapped[PredictiveSignalItem] = relationship(back_populates="evidence_rows")


class PredictiveOutcomeClassification(Base):
    """Source-bound outcome label used by predictive-intelligence aggregates.

    Public authority classifications keep company_id/matter_id null. Private
    matter-order classifications must carry both scope columns and are excluded
    from public aggregate jobs by default.
    """

    __tablename__ = "predictive_outcome_classifications"
    __table_args__ = (
        ForeignKeyConstraint(
            ["matter_id", "company_id"],
            ["matters.id", "matters.company_id"],
            name="fk_pred_outcome_classifications_matter_company",
            ondelete="CASCADE",
        ),
        UniqueConstraint(
            "source_type",
            "source_id",
            "classification_label",
            "signal_type",
            name="uq_predictive_outcome_classification_source_label_signal",
        ),
        Index(
            "ix_fk_predictive_outcome_classificatio_matter_id_compa_8ac678b8",
            "matter_id",
            "company_id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    source_type: Mapped[str] = mapped_column(String(64), nullable=False)
    source_id: Mapped[str] = mapped_column(String(120), nullable=False, index=True)
    source_hash: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    company_id: Mapped[str | None] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=True,
        index=True,
    )
    matter_id: Mapped[str | None] = mapped_column(
        ForeignKey("matters.id", ondelete="CASCADE"),
        nullable=True,
    )
    classification_label: Mapped[str] = mapped_column(String(80), nullable=False, index=True)
    signal_type: Mapped[str] = mapped_column(String(80), nullable=False, index=True)
    court_name: Mapped[str | None] = mapped_column(String(255), nullable=True, index=True)
    forum_level: Mapped[str | None] = mapped_column(String(40), nullable=True, index=True)
    judge_ids_json: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
    matter_type: Mapped[str | None] = mapped_column(String(120), nullable=True, index=True)
    party_side: Mapped[str | None] = mapped_column(String(32), nullable=True, index=True)
    decision_year: Mapped[int | None] = mapped_column(Integer, nullable=True, index=True)
    rationale_snippet: Mapped[str | None] = mapped_column(Text, nullable=True)
    method: Mapped[str] = mapped_column(String(40), nullable=False, default="deterministic")
    status: Mapped[str] = mapped_column(
        String(32),
        nullable=False,
        default="classified",
        index=True,
    )
    confidence: Mapped[float | None] = mapped_column(Float, nullable=True)
    model_run_id: Mapped[str | None] = mapped_column(
        ForeignKey("model_runs.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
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


class PredictiveOutcomeAggregateSnapshot(Base):
    """Reusable aggregate backing controlled predictive-intelligence signals."""

    __tablename__ = "predictive_outcome_aggregate_snapshots"
    __table_args__ = (
        ForeignKeyConstraint(
            ["matter_id", "company_id"],
            ["matters.id", "matters.company_id"],
            name="fk_pred_outcome_agg_snapshots_matter_company",
            ondelete="CASCADE",
        ),
        UniqueConstraint(
            "scope_key",
            name="uq_predictive_outcome_aggregate_scope_key",
        ),
        Index(
            "ix_fk_predictive_outcome_aggregate_sna_matter_id_compa_19be8c83",
            "matter_id",
            "company_id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    scope_type: Mapped[str] = mapped_column(String(40), nullable=False, index=True)
    scope_key: Mapped[str] = mapped_column(String(700), nullable=False)
    company_id: Mapped[str | None] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=True,
        index=True,
    )
    matter_id: Mapped[str | None] = mapped_column(
        ForeignKey("matters.id", ondelete="CASCADE"),
        nullable=True,
    )
    court_name: Mapped[str | None] = mapped_column(String(255), nullable=True, index=True)
    forum_level: Mapped[str | None] = mapped_column(String(40), nullable=True, index=True)
    judge_id: Mapped[str | None] = mapped_column(String(36), nullable=True, index=True)
    matter_type: Mapped[str | None] = mapped_column(String(120), nullable=True, index=True)
    party_side: Mapped[str | None] = mapped_column(String(32), nullable=True, index=True)
    year_start: Mapped[int | None] = mapped_column(Integer, nullable=True, index=True)
    year_end: Mapped[int | None] = mapped_column(Integer, nullable=True, index=True)
    signal_type: Mapped[str] = mapped_column(String(80), nullable=False, index=True)
    sample_size: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    positive_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    negative_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    neutral_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    consistency: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)
    confidence_label: Mapped[str] = mapped_column(
        String(32),
        nullable=False,
        default="insufficient",
    )
    confidence_band_low: Mapped[float | None] = mapped_column(Float, nullable=True)
    confidence_band_high: Mapped[float | None] = mapped_column(Float, nullable=True)
    evidence_source_ids_json: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
    feature_summary_json: Mapped[str] = mapped_column(Text, nullable=False, default="{}")
    status: Mapped[str] = mapped_column(
        String(32),
        nullable=False,
        default="insufficient_evidence",
        index=True,
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        nullable=False,
    )
    refreshed_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        onupdate=utcnow,
        nullable=False,
    )


class Recommendation(Base):
    """Explainable decision-support output for exactly one legal target."""

    __tablename__ = "recommendations"
    # Never read server defaults back at INSERT: rows written without
    # review_no_paid_providers must not name it in RETURNING.
    __mapper_args__ = {"eager_defaults": False}
    __table_args__ = (
        ForeignKeyConstraint(
            ["matter_id", "company_id"],
            ["matters.id", "matters.company_id"],
            name="fk_recommendation_matter_company",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["ip_docket_id", "company_id"],
            ["ip_docket_records.id", "ip_docket_records.company_id"],
            name="fk_recommendation_ip_docket_company",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["ip_proceeding_id", "company_id", "ip_docket_id"],
            ["ip_proceedings.id", "ip_proceedings.company_id", "ip_proceedings.docket_id"],
            name="fk_recommendation_ip_proceeding_target",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["source_research_report_id", "company_id"],
            ["authority_research_reports.id", "authority_research_reports.company_id"],
            name="fk_recommendation_research_report_company",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["finalized_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_recommendation_finalizer_company",
            ondelete="RESTRICT",
        ),
        UniqueConstraint("id", "company_id", name="uq_recommendations_id_company"),
        CheckConstraint(
            "(matter_id IS NOT NULL AND ip_docket_id IS NULL AND "
            "ip_proceeding_id IS NULL) OR "
            "(matter_id IS NULL AND ip_docket_id IS NOT NULL)",
            name="ck_recommendation_exactly_one_target",
        ),
        CheckConstraint(
            "ip_proceeding_id IS NULL OR ip_docket_id IS NOT NULL",
            name="ck_recommendation_ip_proceeding_requires_docket",
        ),
        CheckConstraint(
            "(type = 'intelligent_review' AND source_research_report_id IS NOT NULL) OR "
            "(type <> 'intelligent_review' AND source_research_report_id IS NULL)",
            name="ck_recommendation_review_source",
        ),
        CheckConstraint(
            "review_state IN ('not_applicable', 'queued', 'running', 'ready', "
            "'abstained', 'failed', 'finalized', 'published')",
            name="ck_recommendation_review_state",
        ),
        CheckConstraint(
            "review_progress >= 0 AND review_progress <= 100",
            name="ck_recommendation_review_progress",
        ),
        Index(
            "ix_recommendation_read_company_matter_created_id",
            "company_id", "matter_id", "created_at", "id",
            postgresql_where=text("type <> 'intelligent_review'"),
            sqlite_where=text("type <> 'intelligent_review'"),
        ),
        Index(
            "ix_recommendations_company_review_state_created",
            "company_id",
            "review_state",
            "created_at",
        ),
        Index(
            "ix_recommendations_company_ip_docket_created",
            "company_id",
            "ip_docket_id",
            "created_at",
        ),
        Index(
            "ix_fk_recommendations_matter_id_compa_edcf1c7f",
            "matter_id",
            "company_id",
        ),
        Index(
            "ix_fk_recommendations_ip_proceeding_i_0c288976",
            "ip_proceeding_id",
            "company_id",
            "ip_docket_id",
        ),
        Index(
            "ix_fk_recommendations_ip_docket_id_company",
            "ip_docket_id",
            "company_id",
        ),
        Index(
            "ix_fk_recommendations_source_research_ae8b70ed",
            "source_research_report_id",
            "company_id",
        ),
        Index(
            "ix_fk_recommendations_finalized_by_me_a0403a0f",
            "finalized_by_membership_id",
            "company_id",
        ),
        ForeignKeyConstraint(
            ["created_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_recommendations_created_by_membership_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        Index(
            "ix_fk_recommendations_created_by_memb_838b228b",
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
        String(36),
        nullable=True,
    )
    ip_docket_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    ip_proceeding_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    source_research_report_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    created_by_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
)
    type: Mapped[str] = mapped_column(String(40), nullable=False, index=True)
    title: Mapped[str] = mapped_column(String(400), nullable=False)
    rationale: Mapped[str] = mapped_column(Text, nullable=False)
    primary_option_index: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    assumptions_json: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
    missing_facts_json: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
    confidence: Mapped[str] = mapped_column(String(16), nullable=False, default="low")
    review_required: Mapped[bool] = mapped_column(
        default=True, nullable=False,
        server_default=true(),
    )
    status: Mapped[str] = mapped_column(String(24), nullable=False, default="proposed")
    next_action: Mapped[str | None] = mapped_column(Text, nullable=True)
    model_run_id: Mapped[str | None] = mapped_column(
        ForeignKey("model_runs.id", ondelete="SET NULL"),
        nullable=True,
            index=True,
)
    # PG-109 (2026-05-01) — source-used / source-ignored panel.
    # JSON list of retrieved authority identifiers the LLM was given
    # for this recommendation. UI computes cited-vs-considered by
    # intersecting with options[*].supporting_citations. Empty by
    # default for legacy rows that pre-date PG-109.
    retrieved_authorities_json: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
    # MOD-LSE-1 (2026-05-03) — litigation strategy payload. Populated
    # only for rows where ``type='litigation_strategy'``; null on every
    # other recommendation row. Holds the JSON-serialised
    # ``LitigationStrategyPayload`` (forum sequence, recommended
    # drafts, limitation flags, etc.). The Pydantic schema on the
    # strategy service validates the shape on read/write — the column
    # itself is opaque JSON to the database.
    strategy_payload_json: Mapped[str | None] = mapped_column(Text, nullable=True)
    analysis_json: Mapped[str | None] = mapped_column(Text, nullable=True)
    review_state: Mapped[str] = mapped_column(
        String(24), nullable=False, default="not_applicable", server_default="not_applicable"
    )
    review_progress: Mapped[int] = mapped_column(
        Integer, nullable=False, default=100, server_default="100"
    )
    review_error_code: Mapped[str | None] = mapped_column(String(80), nullable=True)
    # The requester's no-paid marker for a queued intelligent review. Deferred
    # and server-defaulted so ORM reads and writes of other recommendation
    # types never name it; the worker selects it explicitly.
    review_no_paid_providers: Mapped[bool] = mapped_column(
        Boolean, nullable=False, server_default=false(), deferred=True,
    )
    review_payload_json: Mapped[str | None] = mapped_column(Text, nullable=True)
    review_context_json: Mapped[str | None] = mapped_column(Text, nullable=True)
    source_manifest_json: Mapped[str | None] = mapped_column(Text, nullable=True)
    review_selection_json: Mapped[str | None] = mapped_column(Text, nullable=True)
    review_template_version: Mapped[str | None] = mapped_column(String(80), nullable=True)
    prompt_policy_version: Mapped[str | None] = mapped_column(String(80), nullable=True)
    output_hash: Mapped[str | None] = mapped_column(String(64), nullable=True)
    finalized_by_membership_id: Mapped[str | None] = mapped_column(
        String(36),
        nullable=True,
    )
    finalized_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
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

    options: Mapped[list[RecommendationOption]] = relationship(
        back_populates="recommendation",
        cascade="all, delete-orphan",
        order_by="RecommendationOption.rank",
    )
    decisions: Mapped[list[RecommendationDecision]] = relationship(
        back_populates="recommendation",
        cascade="all, delete-orphan",
        order_by="RecommendationDecision.created_at",
    )


class RecommendationOption(Base):
    __tablename__ = "recommendation_options"
    __table_args__ = (
        Index(
            "ix_recommendation_option_parent_rank_id",
            "recommendation_id", "rank", "id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    recommendation_id: Mapped[str] = mapped_column(
        ForeignKey("recommendations.id", ondelete="CASCADE"),
        nullable=False,
    )
    rank: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    label: Mapped[str] = mapped_column(String(400), nullable=False)
    rationale: Mapped[str] = mapped_column(Text, nullable=False)
    confidence: Mapped[str] = mapped_column(String(16), nullable=False, default="low")
    supporting_citations_json: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
    risk_notes: Mapped[str | None] = mapped_column(Text, nullable=True)

    recommendation: Mapped[Recommendation] = relationship(back_populates="options")


class RecommendationDecision(Base):
    __tablename__ = "recommendation_decisions"
    __table_args__ = (
        Index(
            "ix_recommendation_decision_parent_created_id",
            "recommendation_id", "created_at", "id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    recommendation_id: Mapped[str] = mapped_column(
        ForeignKey("recommendations.id", ondelete="CASCADE"),
        nullable=False,
    )
    actor_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
            index=True,
)
    decision: Mapped[str] = mapped_column(String(24), nullable=False)  # accepted|rejected|edited
    selected_option_index: Mapped[int | None] = mapped_column(Integer, nullable=True)
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        nullable=False,
    )

    recommendation: Mapped[Recommendation] = relationship(back_populates="decisions")


class Draft(Base):
    """A long-lived legal document draft with exactly one tenant target."""

    __tablename__ = "drafts"
    __table_args__ = (
        ForeignKeyConstraint(
            ["matter_id", "company_id"],
            ["matters.id", "matters.company_id"],
            name="fk_draft_matter_company",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["ip_docket_id", "company_id"],
            ["ip_docket_records.id", "ip_docket_records.company_id"],
            name="fk_draft_ip_docket_company",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["ip_proceeding_id", "company_id", "ip_docket_id"],
            ["ip_proceedings.id", "ip_proceedings.company_id", "ip_proceedings.docket_id"],
            name="fk_draft_ip_proceeding_target",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["source_recommendation_id", "company_id"],
            ["recommendations.id", "recommendations.company_id"],
            name="fk_draft_source_recommendation_company",
            ondelete="RESTRICT",
        ),
        CheckConstraint(
            "(matter_id IS NOT NULL AND ip_docket_id IS NULL AND "
            "ip_proceeding_id IS NULL) OR "
            "(matter_id IS NULL AND ip_docket_id IS NOT NULL)",
            name="ck_draft_exactly_one_target",
        ),
        CheckConstraint(
            "ip_proceeding_id IS NULL OR ip_docket_id IS NOT NULL",
            name="ck_draft_ip_proceeding_requires_docket",
        ),
        Index("ix_drafts_company_ip_docket", "company_id", "ip_docket_id"),
        Index(
            "ix_drafts_company_status_updated",
            "company_id",
            "status",
            "updated_at",
            "id",
        ),
        Index(
            "ix_drafts_company_updated",
            "company_id",
            "updated_at",
            "id",
        ),
        Index(
            "ix_fk_drafts_source_recommen_7a6e2990",
            "source_recommendation_id",
            "company_id",
        ),
        UniqueConstraint(
            "source_recommendation_id",
            name="uq_draft_source_recommendation",
        ),
        Index("ix_drafts_matter_status", "matter_id", "status"),
        ForeignKeyConstraint(
            ["created_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_drafts_created_by_membership_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        Index(
            "ix_fk_drafts_created_by_memb_551da737",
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
        String(36),
        nullable=True,
    )
    ip_docket_id: Mapped[str | None] = mapped_column(String(36), nullable=True, index=True)
    ip_proceeding_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    source_recommendation_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    created_by_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
)
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    draft_type: Mapped[str] = mapped_column(String(40), nullable=False, default=DraftType.BRIEF)
    template_type: Mapped[str | None] = mapped_column(String(60), nullable=True)
    status: Mapped[str] = mapped_column(String(24), nullable=False, default=DraftStatus.DRAFT)
    review_required: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True,
        server_default=true(),
    )
    current_version_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    # Stepper-collected facts keyed by field name, persisted as JSON
    # text so the generator can ground the body on structured facts
    # instead of a free-form focus note. Optional — drafts created
    # without the stepper stay at NULL.
    facts_json: Mapped[str | None] = mapped_column(Text, nullable=True)
    # BUG-095: persisted pre-filing checklist manual ticks keyed by item id.
    filing_checklist_state_json: Mapped[dict | None] = mapped_column(jsonb_type(), nullable=True)
    # BUG-114: selected court profile and the profile last used to generate body.
    court_profile_key: Mapped[str | None] = mapped_column(String(64), nullable=True)
    generated_court_profile_key: Mapped[str | None] = mapped_column(String(64), nullable=True)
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
            index=True,
)

    versions: Mapped[list[DraftVersion]] = relationship(
        back_populates="draft",
        cascade="all, delete-orphan",
        order_by="DraftVersion.revision",
    )
    reviews: Mapped[list[DraftReview]] = relationship(
        back_populates="draft",
        cascade="all, delete-orphan",
        order_by="DraftReview.created_at",
    )


@event.listens_for(Draft, "before_insert")
def _populate_legacy_draft_company(
    _mapper: Mapper[Draft],
    connection: Connection,
    target: Draft,
) -> None:
    """Keep Matter-only ORM writers compatible during the additive rollout."""
    if target.company_id is not None or target.matter_id is None:
        return
    matters = Base.metadata.tables["matters"]
    target.company_id = connection.execute(
        select(matters.c.company_id).where(matters.c.id == target.matter_id)
    ).scalar_one_or_none()


class DraftingDataExtractionField(Base):
    """Matter-scoped, lawyer-reviewable facts proposed from uploaded documents.

    The row stores only bounded drafting metadata and a short source snippet.
    It never stores raw prompts, LLM answers, OCR payloads, storage keys, or
    attachment payloads.
    """

    __tablename__ = "drafting_data_extraction_fields"
    __table_args__ = (
        ForeignKeyConstraint(
            ["matter_id", "company_id"],
            ["matters.id", "matters.company_id"],
            name="fk_drafting_data_extraction_fields_matter_company",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["ip_docket_id", "company_id"],
            ["ip_docket_records.id", "ip_docket_records.company_id"],
            name="fk_drafting_data_ip_docket_company",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["source_ip_document_version_id", "company_id", "source_ip_document_id"],
            [
                "ip_document_versions.id",
                "ip_document_versions.company_id",
                "ip_document_versions.document_id",
            ],
            name="fk_drafting_data_ip_document_version_company",
            ondelete="RESTRICT",
        ),
        CheckConstraint(
            "(matter_id IS NOT NULL AND ip_docket_id IS NULL) OR "
            "(matter_id IS NULL AND ip_docket_id IS NOT NULL)",
            name="ck_drafting_data_exactly_one_target",
        ),
        CheckConstraint(
            "source_attachment_id IS NULL OR source_ip_document_version_id IS NULL",
            name="ck_drafting_data_single_source",
        ),
        CheckConstraint(
            "(source_ip_document_version_id IS NULL AND source_ip_document_id IS NULL) OR "
            "(source_ip_document_version_id IS NOT NULL AND source_ip_document_id IS NOT NULL)",
            name="ck_drafting_data_ip_source_complete",
        ),
        Index(
            "ix_drafting_data_company_ip_docket",
            "company_id",
            "ip_docket_id",
        ),
        Index("ix_drafting_data_extraction_company_matter", "company_id", "matter_id"),
        Index("ix_drafting_data_ip_docket_id", "ip_docket_id"),
        Index("ix_drafting_data_source_ip_document_id", "source_ip_document_id"),
        ForeignKeyConstraint(
            ["created_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_drafting_data_extraction_fields_created_by_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        ForeignKeyConstraint(
            ["reviewed_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_drafting_data_extraction_fields_reviewed_by_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        Index(
            "ix_fk_drafting_data_extraction_fields_created_by_memb_88d7a6de",
            "created_by_membership_id",
            "company_id",
        ),
        Index(
            "ix_fk_drafting_data_extraction_fields_reviewed_by_mem_7ceb8bea",
            "reviewed_by_membership_id",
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
        index=True,
    )
    ip_docket_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    source_attachment_id: Mapped[str | None] = mapped_column(
        ForeignKey("matter_attachments.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    source_ip_document_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    source_ip_document_version_id: Mapped[str | None] = mapped_column(
        String(36), nullable=True
    )
    created_by_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
    )
    reviewed_by_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
    )
    field_key: Mapped[str] = mapped_column(String(80), nullable=False, index=True)
    label: Mapped[str] = mapped_column(String(120), nullable=False)
    proposed_value: Mapped[str] = mapped_column(String(500), nullable=False)
    reviewed_value: Mapped[str | None] = mapped_column(String(500), nullable=True)
    value_hash: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    confidence_band: Mapped[str] = mapped_column(
        String(16),
        nullable=False,
        default=DraftingDataConfidenceBand.LOW,
    )
    status: Mapped[str] = mapped_column(
        String(24),
        nullable=False,
        default=DraftingDataExtractionStatus.NEEDS_REVIEW,
        index=True,
    )
    source_snippet: Mapped[str | None] = mapped_column(String(280), nullable=True)
    source_verified: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False,
        server_default=false(),
    )
    source_char_start: Mapped[int | None] = mapped_column(Integer, nullable=True)
    source_char_end: Mapped[int | None] = mapped_column(Integer, nullable=True)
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

    company: Mapped[Any] = relationship("Company", overlaps="drafting_data_fields,matter")
    matter: Mapped[Any | None] = relationship(
        "Matter",
        back_populates="drafting_data_fields",
        overlaps="company",
    )
    source_attachment: Mapped[Any | None] = relationship("MatterAttachment")
    created_by_membership: Mapped[Any | None] = relationship(
        "CompanyMembership",
        foreign_keys=[created_by_membership_id],
    )
    reviewed_by_membership: Mapped[Any | None] = relationship(
        "CompanyMembership",
        foreign_keys=[reviewed_by_membership_id],
    )


class DraftVersion(Base):
    __tablename__ = "draft_versions"
    __table_args__ = (UniqueConstraint("draft_id", "revision", name="uq_draft_versions_revision"),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    draft_id: Mapped[str] = mapped_column(
        ForeignKey("drafts.id", ondelete="CASCADE"),
        nullable=False,
    )
    generated_by_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
            index=True,
)
    model_run_id: Mapped[str | None] = mapped_column(
        ForeignKey("model_runs.id", ondelete="SET NULL"),
        nullable=True,
            index=True,
)
    revision: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    body: Mapped[str] = mapped_column(Text, nullable=False)
    # Stored as JSON text on both Postgres and SQLite so the model
    # doesn't diverge between test and prod engines.
    citations_json: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
    template_manifest_json: Mapped[str] = mapped_column(Text, nullable=False, default="{}")
    context_manifest_json: Mapped[str] = mapped_column(Text, nullable=False, default="{}")
    source_manifest_json: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
    verified_citation_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    summary: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        nullable=False,
    )

    draft: Mapped[Draft] = relationship(back_populates="versions")


class DraftReview(Base):
    __tablename__ = "draft_reviews"
    __table_args__ = (
        Index("ix_draft_reviews_draft_created", "draft_id", "created_at"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    draft_id: Mapped[str] = mapped_column(
        ForeignKey("drafts.id", ondelete="CASCADE"),
        nullable=False,
    )
    version_id: Mapped[str | None] = mapped_column(
        ForeignKey("draft_versions.id", ondelete="SET NULL"),
        nullable=True,
            index=True,
)
    actor_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
            index=True,
)
    action: Mapped[str] = mapped_column(String(24), nullable=False)
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    metadata_json: Mapped[str] = mapped_column(Text, nullable=False, default="{}")
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        nullable=False,
    )

    draft: Mapped[Draft] = relationship(back_populates="reviews")


class EvaluationRun(Base):
    """One invocation of a named evaluation suite against one model
    configuration. Aggregate counts land here; per-case detail lives
    in ``evaluation_cases``."""

    __tablename__ = "evaluation_runs"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    suite_name: Mapped[str] = mapped_column(String(80), nullable=False, index=True)
    provider: Mapped[str] = mapped_column(String(40), nullable=False)
    model: Mapped[str] = mapped_column(String(120), nullable=False)
    git_sha: Mapped[str | None] = mapped_column(String(64), nullable=True)
    case_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    pass_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    fail_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    metrics_json: Mapped[str | None] = mapped_column(Text, nullable=True)
    started_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow
    )
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow
    )

    cases: Mapped[list[EvaluationCase]] = relationship(
        back_populates="run",
        cascade="all, delete-orphan",
        order_by="EvaluationCase.created_at.asc()",
    )


class EvaluationCase(Base):
    __tablename__ = "evaluation_cases"
    __table_args__ = (UniqueConstraint("run_id", "case_key", name="uq_eval_case_key_per_run"),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    run_id: Mapped[str] = mapped_column(
        ForeignKey("evaluation_runs.id", ondelete="CASCADE"),
        nullable=False,
    )
    case_key: Mapped[str] = mapped_column(String(120), nullable=False)
    status: Mapped[str] = mapped_column(String(24), nullable=False)
    blocker_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    warning_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    findings_json: Mapped[str | None] = mapped_column(Text, nullable=True)
    body_chars: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    verified_citation_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    error: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow
    )

    run: Mapped[EvaluationRun] = relationship(back_populates="cases")


class AIFeedbackItem(Base):
    """Minimal, tenant-fenced human feedback for approved AI/help surfaces.

    The row points at a canonical Product Guide catalog item or assistant turn.
    It deliberately does not copy prompts, answers, citations, provider payloads,
    or retrieved source text into a second analytics store.
    """

    __tablename__ = "ai_feedback_items"
    __table_args__ = (
        ForeignKeyConstraint(
            ["submitted_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_ai_feedback_submitter_company",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["reviewed_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_ai_feedback_reviewer_company",
            ondelete="RESTRICT",
        ),
        UniqueConstraint("id", "company_id", name="uq_ai_feedback_id_company"),
        UniqueConstraint(
            "company_id",
            "submitted_by_membership_id",
            "submission_key",
            name="uq_ai_feedback_submitter_submission_key",
        ),
        CheckConstraint(
            "surface IN ('product_guide', 'workspace_assistant')",
            name="ck_ai_feedback_surface",
        ),
        CheckConstraint(
            "target_type IN ('product_guide_command', 'product_guide_section', "
            "'product_guide_permission', 'product_guide_no_match', 'assistant_turn')",
            name="ck_ai_feedback_target_type",
        ),
        CheckConstraint(
            "feedback_type IN ('rating', 'report')",
            name="ck_ai_feedback_type",
        ),
        CheckConstraint(
            "rating IS NULL OR rating IN ('helpful', 'not_helpful')",
            name="ck_ai_feedback_rating",
        ),
        CheckConstraint(
            "category IS NULL OR category IN ('answer_quality', 'wrong_navigation', "
            "'missing_permission_explanation', 'unsafe_citation', 'outdated_guidance', "
            "'missing_guidance', 'other')",
            name="ck_ai_feedback_category",
        ),
        CheckConstraint(
            "priority IN ('normal', 'high')",
            name="ck_ai_feedback_priority",
        ),
        CheckConstraint(
            "status IN ('open', 'in_review', 'resolved', 'dismissed')",
            name="ck_ai_feedback_status",
        ),
        CheckConstraint(
            "(feedback_type = 'rating' AND rating IS NOT NULL AND category IS NULL) OR "
            "(feedback_type = 'report' AND rating IS NULL AND category IS NOT NULL)",
            name="ck_ai_feedback_payload_shape",
        ),
        CheckConstraint(
            "(status = 'open' AND reviewed_by_membership_id IS NULL AND reviewed_at IS NULL) OR "
            "(status IN ('in_review', 'resolved', 'dismissed') AND "
            "reviewed_by_membership_id IS NOT NULL AND reviewed_at IS NOT NULL)",
            name="ck_ai_feedback_review_lifecycle",
        ),
        Index(
            "ix_ai_feedback_company_status_created",
            "company_id",
            "status",
            "created_at",
            "id",
        ),
        Index(
            "ix_ai_feedback_company_surface_created",
            "company_id",
            "surface",
            "created_at",
            "id",
        ),
        Index(
            "ix_ai_feedback_company_category_status",
            "company_id",
            "category",
            "status",
            "created_at",
        ),
        Index(
            "ix_ai_feedback_submitter_company",
            "submitted_by_membership_id",
            "company_id",
        ),
        Index(
            "ix_ai_feedback_reviewer_company",
            "reviewed_by_membership_id",
            "company_id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"), nullable=False
    )
    submitted_by_membership_id: Mapped[str] = mapped_column(String(36), nullable=False)
    reviewed_by_membership_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    submission_key: Mapped[str] = mapped_column(String(80), nullable=False)
    surface: Mapped[str] = mapped_column(String(32), nullable=False)
    target_type: Mapped[str] = mapped_column(String(40), nullable=False)
    target_id: Mapped[str] = mapped_column(String(160), nullable=False)
    parent_target_id: Mapped[str | None] = mapped_column(String(160), nullable=True)
    target_version: Mapped[str | None] = mapped_column(String(128), nullable=True)
    target_href: Mapped[str | None] = mapped_column(String(2048), nullable=True)
    feedback_type: Mapped[str] = mapped_column(String(16), nullable=False)
    rating: Mapped[str | None] = mapped_column(String(16), nullable=True)
    category: Mapped[str | None] = mapped_column(String(48), nullable=True)
    priority: Mapped[str] = mapped_column(String(16), nullable=False, default="normal")
    comment: Mapped[str | None] = mapped_column(Text, nullable=True)
    status: Mapped[str] = mapped_column(String(16), nullable=False, default=AIFeedbackStatus.OPEN)
    review_notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    reviewed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow, onupdate=utcnow
    )


class TenantAIPolicy(Base):
    """Per-tenant AI policy (Sprint 15 partial / BG-046 schema).

    One row per company; the LLM provider factory reads
    ``allowed_models_*`` to refuse a request that violates the policy
    before any call is billed. Monthly token budgets use nullable
    columns: NULL means unlimited so existing tenants keep current AI
    behaviour until an admin sets a cap.
    """

    __tablename__ = "tenant_ai_policies"
    __table_args__ = (
        UniqueConstraint("company_id", name="uq_tenant_ai_policy_company"),
        CheckConstraint(
            "assistant_retention_days >= 1 AND assistant_retention_days <= 3650",
            name="ck_tenant_ai_policy_assistant_retention_days",
        ),
        CheckConstraint("policy_version > 0", name="ck_tenant_ai_policy_version_positive"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=False,
    )
    allowed_models_drafting_json: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
    allowed_models_recommendations_json: Mapped[str] = mapped_column(
        Text, nullable=False, default="[]"
    )
    allowed_models_hearing_pack_json: Mapped[str] = mapped_column(
        Text, nullable=False, default="[]"
    )
    allowed_models_assistant_json: Mapped[str] = mapped_column(
        Text, nullable=False, default="[]", server_default="[]"
    )
    workspace_assistant_enabled: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=false()
    )
    assistant_retention_days: Mapped[int] = mapped_column(
        Integer, nullable=False, default=90, server_default="90"
    )
    policy_version: Mapped[int] = mapped_column(
        Integer, nullable=False, default=1, server_default="1"
    )
    max_tokens_per_session: Mapped[int] = mapped_column(Integer, nullable=False, default=16384)
    monthly_token_budget: Mapped[int | None] = mapped_column(Integer, nullable=True)
    user_monthly_token_budget: Mapped[int | None] = mapped_column(Integer, nullable=True)
    token_warning_threshold_percent: Mapped[int] = mapped_column(
        Integer, nullable=False, default=90
    )
    external_share_requires_approval: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True,
        server_default=true(),
    )
    training_opt_in: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False,
        server_default=false(),
    )
    # PG-107 (2026-05-01) / LI-S7A (2026-05-11) — opt-in controlled
    # predictive bench/litigation intelligence. Default false:
    # evidence-only output. Owner/admin can flip per workspace; source
    # IDs, sample-size guard, confidence bands, audit, and mandatory
    # not-legal-advice disclaimer remain enforced server-side.
    predictive_bench_strategy_enabled: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False,
        server_default=false(),
    )
    # PG-005 Sprint 11 (2026-05-01) — template governance. JSON list of
    # DraftTemplateType values the admin has hidden from this workspace
    # (e.g. a corporate-only firm hiding "bail" / "criminal_complaint").
    # The /api/drafting/templates endpoint filters its response on this
    # list; the recommender matrix also drops disabled types from its
    # output. Default empty = every template visible.
    disabled_template_types_json: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=utcnow,
        onupdate=utcnow,
    )


# IPLF-066A: tenant-private search projection ownership.  Public authorities
# remain in their existing corpus tables; none of these rows may contain
# public-corpus content or be queried without the canonical tenant/ACL fence.
class PrivateIndexGeneration(Base):
    __tablename__ = "private_index_generations"
    __table_args__ = (
        UniqueConstraint("id", "company_id", name="uq_private_index_generation_id_company"),
        UniqueConstraint(
            "company_id",
            "generation_number",
            name="uq_private_index_generation_company_number",
        ),
        CheckConstraint(
            "state IN ('building', 'ready', 'active', 'retired', 'failed')",
            name="ck_private_index_generation_state",
        ),
        CheckConstraint(
            "generation_number > 0 AND access_policy_generation > 0 AND tombstone_generation >= 0",
            name="ck_private_index_generation_versions",
        ),
        CheckConstraint(
            "(state = 'active' AND activated_at IS NOT NULL) OR state <> 'active'",
            name="ck_private_index_generation_active_timestamp",
        ),
        Index(
            "ix_private_index_generation_company_state",
            "company_id",
            "state",
            "generation_number",
        ),
        Index(
            "ix_private_index_generation_maintenance",
            "state",
            "company_id",
        ),
        Index(
            "uq_private_index_generation_one_active",
            "company_id",
            unique=True,
            postgresql_where=text("state = 'active'"),
            sqlite_where=text("state = 'active'"),
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"), nullable=False
    )
    generation_number: Mapped[int] = mapped_column(Integer, nullable=False)
    state: Mapped[str] = mapped_column(String(16), nullable=False, default="building")
    access_policy_generation: Mapped[int] = mapped_column(
        Integer, nullable=False, default=1, server_default="1"
    )
    tombstone_generation: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    expected_projection_count: Mapped[int | None] = mapped_column(Integer, nullable=True)
    verified_projection_count: Mapped[int | None] = mapped_column(Integer, nullable=True)
    verification_sha256: Mapped[str | None] = mapped_column(String(64), nullable=True)
    failure_code: Mapped[str | None] = mapped_column(String(80), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow
    )
    verified_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    activated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    retired_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class PrivateIndexProjection(Base):
    __tablename__ = "private_index_projections"
    __table_args__ = (
        ForeignKeyConstraint(
            ["generation_id", "company_id"],
            ["private_index_generations.id", "private_index_generations.company_id"],
            name="fk_private_projection_generation_company",
            ondelete="CASCADE",
        ),
        UniqueConstraint("id", "company_id", name="uq_private_projection_id_company"),
        UniqueConstraint(
            "generation_id",
            "source_type",
            "source_id",
            "source_version",
            "chunk_ordinal",
            name="uq_private_projection_source_chunk",
        ),
        CheckConstraint(
            "source_type IN ('client', 'matter', 'matter_document', 'ip_docket', 'ip_document')",
            name="ck_private_projection_source_type",
        ),
        CheckConstraint("chunk_ordinal >= 0", name="ck_private_projection_chunk_ordinal"),
        CheckConstraint("length(content_sha256) = 64", name="ck_private_projection_content_hash"),
        CheckConstraint(
            "confidentiality IN ('internal', 'confidential', 'restricted')",
            name="ck_private_projection_confidentiality",
        ),
        CheckConstraint(
            "source_state IN ('active', 'approved', 'filed', 'indexed', 'quarantined', "
            "'retired', 'deleted')",
            name="ck_private_projection_source_state",
        ),
        CheckConstraint(
            "approval_state IN ('not_required', 'approved', 'rejected', 'withdrawn')",
            name="ck_private_projection_approval_state",
        ),
        CheckConstraint(
            "access_policy_generation > 0 AND tombstone_generation >= 0",
            name="ck_private_projection_generations",
        ),
        CheckConstraint(
            "embedding_dimensions IS NULL OR embedding_dimensions > 0",
            name="ck_private_projection_embedding_dimensions",
        ),
        CheckConstraint(
            "(is_tombstoned = false AND tombstoned_at IS NULL AND tombstone_reason IS NULL) OR "
            "(is_tombstoned = true AND tombstoned_at IS NOT NULL "
            "AND tombstone_reason IS NOT NULL AND content_text = '' "
            "AND embedding_json IS NULL)",
            name="ck_private_projection_tombstone_shape",
        ),
        Index(
            "ix_private_projection_prefilter",
            "company_id",
            "generation_id",
            "is_tombstoned",
            "source_type",
            "source_id",
        ),
        Index(
            "ix_private_projection_generation_policy",
            "generation_id",
            "access_policy_generation",
            "tombstone_generation",
        ),
        Index(
            "ix_private_projection_tombstoned",
            "company_id",
            postgresql_where=text("is_tombstoned"),
            sqlite_where=text("is_tombstoned"),
        ),
        # Covering partial index for active-generation integrity scans so
        # PostgreSQL serves live_rows in order via an Index-Only Scan without
        # heap fetches or sorting wide content_text/embedding rows.
        Index(
            "ix_private_projection_live_integrity",
            "company_id",
            "generation_id",
            "id",
            "source_type",
            "source_id",
            "source_version",
            "content_sha256",
            postgresql_where=text("NOT is_tombstoned"),
            sqlite_where=text("NOT is_tombstoned"),
        ),
        # B4-ADJ-40: only rows that still hold a label, text or a vector.
        # Retired generations and tombstones are blanked, so the purge and the
        # integrity scan seek their few remaining entries instead of reading
        # every retained row; the active generation's live rows are the rest.
        Index(
            "ix_private_projection_retained_payload",
            "company_id",
            "is_tombstoned",
            "generation_id",
            postgresql_where=text(
                "content_text <> '' OR embedding_json IS NOT NULL OR label <> ''"
            ),
            sqlite_where=text("content_text <> '' OR embedding_json IS NOT NULL OR label <> ''"),
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(String(36), nullable=False)
    generation_id: Mapped[str] = mapped_column(String(36), nullable=False)
    source_type: Mapped[str] = mapped_column(String(32), nullable=False)
    source_id: Mapped[str] = mapped_column(String(160), nullable=False)
    source_version: Mapped[str] = mapped_column(String(120), nullable=False)
    chunk_ordinal: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    label: Mapped[str] = mapped_column(String(255), nullable=False)
    content_text: Mapped[str] = mapped_column(Text, nullable=False)
    content_sha256: Mapped[str] = mapped_column(String(64), nullable=False)
    confidentiality: Mapped[str] = mapped_column(String(24), nullable=False, default="internal")
    is_privileged: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=false()
    )
    source_state: Mapped[str] = mapped_column(String(24), nullable=False, default="active")
    approval_state: Mapped[str] = mapped_column(String(24), nullable=False, default="not_required")
    access_policy_version: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    access_policy_generation: Mapped[int] = mapped_column(Integer, nullable=False)
    tombstone_generation: Mapped[int] = mapped_column(Integer, nullable=False)
    embedding_model: Mapped[str | None] = mapped_column(String(120), nullable=True)
    embedding_version: Mapped[str | None] = mapped_column(String(80), nullable=True)
    embedding_dimensions: Mapped[int | None] = mapped_column(Integer, nullable=True)
    embedding_json: Mapped[str | None] = mapped_column(Text, nullable=True)
    is_tombstoned: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=false()
    )
    tombstoned_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    tombstone_reason: Mapped[str | None] = mapped_column(String(120), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow, onupdate=utcnow
    )


class PrivateIndexProjectionScope(Base):
    __tablename__ = "private_index_projection_scopes"
    __table_args__ = (
        ForeignKeyConstraint(
            ["projection_id", "company_id"],
            ["private_index_projections.id", "private_index_projections.company_id"],
            name="fk_private_projection_scope_projection_company",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["client_id", "company_id"],
            ["clients.id", "clients.company_id"],
            name="fk_private_projection_scope_client_company",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["matter_id", "company_id"],
            ["matters.id", "matters.company_id"],
            name="fk_private_projection_scope_matter_company",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["ip_docket_id", "company_id"],
            ["ip_docket_records.id", "ip_docket_records.company_id"],
            name="fk_private_projection_scope_docket_company",
            ondelete="CASCADE",
        ),
        UniqueConstraint(
            "projection_id",
            "scope_type",
            "scope_id",
            name="uq_private_projection_scope_target",
        ),
        CheckConstraint(
            "(scope_type = 'client' AND client_id = scope_id AND matter_id IS NULL "
            "AND ip_docket_id IS NULL) OR "
            "(scope_type = 'matter' AND matter_id = scope_id AND client_id IS NULL "
            "AND ip_docket_id IS NULL) OR "
            "(scope_type = 'ip_docket' AND ip_docket_id = scope_id AND client_id IS NULL "
            "AND matter_id IS NULL)",
            name="ck_private_projection_scope_typed_target",
        ),
        CheckConstraint(
            "access_policy_version >= 0",
            name="ck_private_projection_scope_policy_version",
        ),
        Index(
            "ix_private_projection_scope_company_target",
            "company_id",
            "scope_type",
            "scope_id",
            "projection_id",
        ),
        Index(
            "ix_fk_private_projection_scope_projection",
            "projection_id",
            "company_id",
        ),
        Index("ix_fk_private_projection_scope_client", "client_id", "company_id"),
        Index("ix_fk_private_projection_scope_docket", "ip_docket_id", "company_id"),
        Index("ix_fk_private_projection_scope_matter", "matter_id", "company_id"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(String(36), nullable=False)
    projection_id: Mapped[str] = mapped_column(String(36), nullable=False)
    scope_type: Mapped[str] = mapped_column(String(24), nullable=False)
    scope_id: Mapped[str] = mapped_column(String(36), nullable=False)
    client_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    matter_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    ip_docket_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    access_policy_version: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow
    )


class PrivateProjectionEvent(Base):
    __tablename__ = "private_projection_events"
    __table_args__ = (
        ForeignKeyConstraint(
            ["generation_id", "company_id"],
            ["private_index_generations.id", "private_index_generations.company_id"],
            name="fk_private_projection_event_generation_company",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["actor_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_private_projection_event_actor_company",
            ondelete="RESTRICT",
        ),
        UniqueConstraint(
            "company_id",
            "idempotency_key",
            name="uq_private_projection_event_idempotency",
        ),
        UniqueConstraint(
            "id",
            "company_id",
            name="uq_private_projection_event_id_company",
        ),
        CheckConstraint(
            "event_type IN ('source_changed', 'access_changed', 'revoked', "
            "'tombstoned', 'reindex')",
            name="ck_private_projection_event_type",
        ),
        CheckConstraint(
            "target_type IN ('tenant', 'client', 'matter', 'matter_document', "
            "'ip_docket', 'ip_document')",
            name="ck_private_projection_event_target_type",
        ),
        CheckConstraint(
            "status IN ('pending', 'applied', 'failed')",
            name="ck_private_projection_event_status",
        ),
        CheckConstraint(
            "access_policy_generation > 0 AND tombstone_generation >= 0",
            name="ck_private_projection_event_generations",
        ),
        CheckConstraint(
            "attempt_count >= 0",
            name="ck_private_projection_event_attempt_count",
        ),
        CheckConstraint(
            "(status = 'applied' AND applied_at IS NOT NULL "
            "AND next_attempt_at IS NULL) OR status <> 'applied'",
            name="ck_private_projection_event_applied_shape",
        ),
        CheckConstraint(
            "(status = 'failed' AND error_code IS NOT NULL "
            "AND next_attempt_at IS NULL) OR status <> 'failed'",
            name="ck_private_projection_event_failed_shape",
        ),
        Index(
            "ix_private_projection_event_company_status",
            "company_id",
            "status",
            "created_at",
            "id",
        ),
        Index(
            "ix_private_projection_event_due",
            "company_id",
            "status",
            "next_attempt_at",
            "created_at",
            "id",
        ),
        Index(
            "ix_private_projection_event_maintenance",
            "status",
            "company_id",
        ),
        Index(
            "ix_private_projection_event_company_target",
            "company_id",
            "target_type",
            "target_id",
            "created_at",
        ),
        Index("ix_fk_private_projection_event_actor", "actor_membership_id", "company_id"),
        Index("ix_fk_private_projection_event_generation", "generation_id", "company_id"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(String(36), nullable=False)
    generation_id: Mapped[str] = mapped_column(String(36), nullable=False)
    idempotency_key: Mapped[str] = mapped_column(String(120), nullable=False)
    event_type: Mapped[str] = mapped_column(String(24), nullable=False)
    target_type: Mapped[str] = mapped_column(String(32), nullable=False)
    target_id: Mapped[str] = mapped_column(String(160), nullable=False)
    target_version: Mapped[str | None] = mapped_column(String(120), nullable=True)
    access_policy_generation: Mapped[int] = mapped_column(Integer, nullable=False)
    tombstone_generation: Mapped[int] = mapped_column(Integer, nullable=False)
    status: Mapped[str] = mapped_column(String(16), nullable=False, default="pending")
    reason_code: Mapped[str] = mapped_column(String(120), nullable=False)
    actor_membership_id: Mapped[str] = mapped_column(String(36), nullable=False)
    affected_projection_count: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    affected_saved_output_count: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    attempt_count: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    error_code: Mapped[str | None] = mapped_column(String(80), nullable=True)
    last_attempt_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    next_attempt_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow
    )
    applied_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class PrivateSavedOutputAccess(Base):
    __tablename__ = "private_saved_output_access"
    __table_args__ = (
        ForeignKeyConstraint(
            ["assistant_turn_id", "company_id"],
            ["assistant_turns.id", "assistant_turns.company_id"],
            name="fk_private_saved_output_turn_company",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["generation_id", "company_id"],
            ["private_index_generations.id", "private_index_generations.company_id"],
            name="fk_private_saved_output_generation_company",
            ondelete="RESTRICT",
        ),
        UniqueConstraint(
            "assistant_turn_id",
            "source_type",
            "source_id",
            "source_version",
            name="uq_private_saved_output_source_version",
        ),
        CheckConstraint(
            "state IN ('accessible', 'reauthorization_required', 'locked', 'redacted')",
            name="ck_private_saved_output_access_state",
        ),
        CheckConstraint(
            "access_policy_generation > 0 AND tombstone_generation >= 0",
            name="ck_private_saved_output_generations",
        ),
        CheckConstraint(
            "(state = 'accessible' AND locked_at IS NULL AND locked_reason IS NULL) OR "
            "(state <> 'accessible' AND locked_at IS NOT NULL "
            "AND locked_reason IS NOT NULL)",
            name="ck_private_saved_output_lock_shape",
        ),
        Index(
            "ix_private_saved_output_company_turn_state",
            "company_id",
            "assistant_turn_id",
            "state",
        ),
        Index(
            "ix_private_saved_output_company_source",
            "company_id",
            "source_type",
            "source_id",
            "state",
        ),
        Index("ix_fk_private_saved_output_generation", "generation_id", "company_id"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(String(36), nullable=False)
    assistant_turn_id: Mapped[str] = mapped_column(String(36), nullable=False)
    generation_id: Mapped[str] = mapped_column(String(36), nullable=False)
    source_type: Mapped[str] = mapped_column(String(48), nullable=False)
    source_id: Mapped[str] = mapped_column(String(160), nullable=False)
    source_version: Mapped[str] = mapped_column(String(120), nullable=False)
    source_sha256: Mapped[str | None] = mapped_column(String(64), nullable=True)
    access_policy_generation: Mapped[int] = mapped_column(Integer, nullable=False)
    tombstone_generation: Mapped[int] = mapped_column(Integer, nullable=False)
    state: Mapped[str] = mapped_column(String(32), nullable=False, default="accessible")
    locked_reason: Mapped[str | None] = mapped_column(String(120), nullable=True)
    locked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    last_reauthorized_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow, onupdate=utcnow
    )


class AssistantSession(Base):
    __tablename__ = "assistant_sessions"
    __table_args__ = (
        ForeignKeyConstraint(
            ["created_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_assistant_session_creator_company",
            ondelete="RESTRICT",
        ),
        UniqueConstraint("id", "company_id", name="uq_assistant_session_id_company"),
        CheckConstraint(
            "status IN ('active', 'archived', 'deleted')",
            name="ck_assistant_session_status",
        ),
        CheckConstraint("version > 0", name="ck_assistant_session_version_positive"),
        CheckConstraint(
            "length(trim(title)) > 0",
            name="ck_assistant_session_title_nonempty",
        ),
        CheckConstraint(
            "retention_expires_at > created_at",
            name="ck_assistant_session_retention_after_creation",
        ),
        Index(
            "ix_assistant_sessions_company_status_updated",
            "company_id",
            "status",
            "updated_at",
            "id",
        ),
        Index(
            "ix_assistant_sessions_company_creator_status_updated",
            "company_id",
            "created_by_membership_id",
            "status",
            "updated_at",
            "id",
        ),
        Index(
            "ix_assistant_sessions_company_creator_updated",
            "company_id",
            "created_by_membership_id",
            "updated_at",
            "id",
        ),
        Index(
            "ix_assistant_sessions_company_creator_title",
            "company_id",
            "created_by_membership_id",
            "title",
        ),
        Index(
            "ix_assistant_sessions_creator_company",
            "created_by_membership_id",
            "company_id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"), nullable=False
    )
    created_by_membership_id: Mapped[str] = mapped_column(String(36), nullable=False)
    title: Mapped[str] = mapped_column(String(160), nullable=False)
    status: Mapped[str] = mapped_column(
        String(16), nullable=False, default=AssistantSessionStatus.ACTIVE
    )
    version: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    policy_version: Mapped[int] = mapped_column(Integer, nullable=False)
    policy_snapshot_json: Mapped[dict] = mapped_column(JSON, nullable=False, default=dict)
    retention_expires_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, index=True
    )
    archived_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow, onupdate=utcnow
    )


class AssistantSessionScope(Base):
    __tablename__ = "assistant_session_scopes"
    __table_args__ = (
        ForeignKeyConstraint(
            ["session_id", "company_id"],
            ["assistant_sessions.id", "assistant_sessions.company_id"],
            name="fk_assistant_scope_session_company",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["added_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_assistant_scope_actor_company",
            ondelete="RESTRICT",
        ),
        UniqueConstraint("session_id", "scope_type", "scope_id", name="uq_assistant_scope_target"),
        UniqueConstraint("session_id", "ordinal", name="uq_assistant_scope_ordinal"),
        CheckConstraint(
            "scope_type IN ('tenant', 'client', 'matter', 'ip_docket', 'ip_asset', "
            "'trademark_application', 'ip_proceeding', 'matter_document', 'ip_document')",
            name="ck_assistant_scope_type",
        ),
        CheckConstraint("ordinal >= 0", name="ck_assistant_scope_ordinal_nonnegative"),
        CheckConstraint(
            "length(trim(scope_id)) > 0",
            name="ck_assistant_scope_id_nonempty",
        ),
        Index("ix_assistant_scopes_company_session", "company_id", "session_id"),
        Index("ix_assistant_scopes_session_company", "session_id", "company_id"),
        Index("ix_assistant_scopes_actor_company", "added_by_membership_id", "company_id"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(String(36), nullable=False)
    session_id: Mapped[str] = mapped_column(String(36), nullable=False)
    scope_type: Mapped[str] = mapped_column(String(32), nullable=False)
    scope_id: Mapped[str] = mapped_column(String(36), nullable=False)
    ordinal: Mapped[int] = mapped_column(Integer, nullable=False)
    resource_version: Mapped[str | None] = mapped_column(String(80), nullable=True)
    added_by_membership_id: Mapped[str] = mapped_column(String(36), nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow
    )


class AssistantSessionAttachment(Base):
    """Persistent chat-uploaded extracted document text scoped to one assistant session."""

    __tablename__ = "assistant_session_attachments"
    __table_args__ = (
        ForeignKeyConstraint(
            ["session_id", "company_id"],
            ["assistant_sessions.id", "assistant_sessions.company_id"],
            name="fk_assistant_attachment_session_company",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["created_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_assistant_attachment_actor_company",
            ondelete="RESTRICT",
        ),
        UniqueConstraint(
            "session_id",
            "content_sha256",
            name="uq_assistant_attachment_session_sha256",
        ),
        CheckConstraint("char_count >= 0", name="ck_assistant_attachment_char_count"),
        CheckConstraint("page_count >= 0", name="ck_assistant_attachment_page_count"),
        CheckConstraint(
            "length(trim(filename)) > 0",
            name="ck_assistant_attachment_filename_nonempty",
        ),
        Index("ix_assistant_attachments_company_session", "company_id", "session_id"),
        Index("ix_assistant_attachments_session_created", "session_id", "created_at"),
        Index(
            "ix_assistant_attachments_actor_company",
            "created_by_membership_id",
            "company_id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(String(36), nullable=False)
    session_id: Mapped[str] = mapped_column(String(36), nullable=False)
    created_by_membership_id: Mapped[str] = mapped_column(String(36), nullable=False)
    filename: Mapped[str] = mapped_column(String(255), nullable=False)
    content_sha256: Mapped[str] = mapped_column(String(64), nullable=False)
    char_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    page_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    content_text: Mapped[str] = mapped_column(Text, nullable=False)
    retention_expires_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, index=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow, onupdate=utcnow
    )


class AssistantTurn(Base):
    __tablename__ = "assistant_turns"
    __table_args__ = (
        ForeignKeyConstraint(
            ["session_id", "company_id"],
            ["assistant_sessions.id", "assistant_sessions.company_id"],
            name="fk_assistant_turn_session_company",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["created_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_assistant_turn_actor_company",
            ondelete="RESTRICT",
        ),
        UniqueConstraint("id", "company_id", name="uq_assistant_turn_id_company"),
        UniqueConstraint("session_id", "sequence", name="uq_assistant_turn_sequence"),
        CheckConstraint("sequence > 0", name="ck_assistant_turn_sequence_positive"),
        CheckConstraint("role IN ('user', 'assistant')", name="ck_assistant_turn_role"),
        CheckConstraint(
            "status IN ('queued', 'completed', 'abstained', 'failed', 'cancelled')",
            name="ck_assistant_turn_status",
        ),
        CheckConstraint(
            "(content_text IS NULL AND content_sha256 IS NULL) OR "
            "(content_text IS NOT NULL AND length(content_sha256) = 64)",
            name="ck_assistant_turn_content_hash",
        ),
        Index("ix_assistant_turns_company_session", "company_id", "session_id", "sequence"),
        Index("ix_assistant_turns_session_company", "session_id", "company_id"),
        Index("ix_assistant_turns_actor_company", "created_by_membership_id", "company_id"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(String(36), nullable=False)
    session_id: Mapped[str] = mapped_column(String(36), nullable=False)
    sequence: Mapped[int] = mapped_column(Integer, nullable=False)
    role: Mapped[str] = mapped_column(String(16), nullable=False)
    status: Mapped[str] = mapped_column(String(16), nullable=False)
    content_text: Mapped[str | None] = mapped_column(Text, nullable=True)
    content_sha256: Mapped[str | None] = mapped_column(String(64), nullable=True)
    model_run_id: Mapped[str | None] = mapped_column(
        ForeignKey("model_runs.id", ondelete="SET NULL"), nullable=True, index=True
    )
    retrieval_manifest_json: Mapped[dict] = mapped_column(JSON, nullable=False, default=dict)
    permission_snapshot_json: Mapped[dict] = mapped_column(JSON, nullable=False, default=dict)
    created_by_membership_id: Mapped[str] = mapped_column(String(36), nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow
    )


class AssistantCitation(Base):
    __tablename__ = "assistant_citations"
    __table_args__ = (
        ForeignKeyConstraint(
            ["turn_id", "company_id"],
            ["assistant_turns.id", "assistant_turns.company_id"],
            name="fk_assistant_citation_turn_company",
            ondelete="CASCADE",
        ),
        UniqueConstraint("turn_id", "ordinal", name="uq_assistant_citation_ordinal"),
        UniqueConstraint(
            "turn_id",
            "source_type",
            "source_id",
            "source_version",
            name="uq_assistant_citation_source_version",
        ),
        CheckConstraint("ordinal >= 0", name="ck_assistant_citation_ordinal_nonnegative"),
        CheckConstraint(
            "length(trim(source_type)) > 0 AND length(trim(source_id)) > 0",
            name="ck_assistant_citation_source_nonempty",
        ),
        CheckConstraint(
            "source_sha256 IS NULL OR length(source_sha256) = 64",
            name="ck_assistant_citation_source_hash",
        ),
        CheckConstraint(
            "relevance_score IS NULL OR (relevance_score >= 0 AND relevance_score <= 1)",
            name="ck_assistant_citation_relevance_range",
        ),
        Index("ix_assistant_citations_company_turn", "company_id", "turn_id", "ordinal"),
        Index("ix_assistant_citations_turn_company", "turn_id", "company_id"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(String(36), nullable=False)
    turn_id: Mapped[str] = mapped_column(String(36), nullable=False)
    ordinal: Mapped[int] = mapped_column(Integer, nullable=False)
    source_type: Mapped[str] = mapped_column(String(48), nullable=False)
    source_id: Mapped[str] = mapped_column(String(160), nullable=False)
    source_version: Mapped[str] = mapped_column(String(80), nullable=False)
    source_sha256: Mapped[str | None] = mapped_column(String(64), nullable=True)
    source_url: Mapped[str | None] = mapped_column(String(2048), nullable=True)
    label: Mapped[str] = mapped_column(String(255), nullable=False)
    excerpt: Mapped[str | None] = mapped_column(Text, nullable=True)
    relevance_score: Mapped[float | None] = mapped_column(Float, nullable=True)
    verified_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow
    )


class AssistantActionPreview(Base):
    """Reviewable, idempotent handoff from an assistant proposal to one canonical writer."""

    __tablename__ = "assistant_action_previews"
    __table_args__ = (
        ForeignKeyConstraint(
            ["session_id", "company_id"],
            ["assistant_sessions.id", "assistant_sessions.company_id"],
            name="fk_assistant_action_session_company",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["turn_id", "company_id"],
            ["assistant_turns.id", "assistant_turns.company_id"],
            name="fk_assistant_action_turn_company",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["created_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_assistant_action_actor_company",
            ondelete="RESTRICT",
        ),
        UniqueConstraint("id", "company_id", name="uq_assistant_action_id_company"),
        CheckConstraint(
            "action_type IN ('draft', 'task', 'field_update')",
            name="ck_assistant_action_type",
        ),
        CheckConstraint(
            "status IN ('pending', 'superseded', 'confirmed')",
            name="ck_assistant_action_status",
        ),
        CheckConstraint(
            "session_version > 0 AND policy_version > 0",
            name="ck_assistant_action_versions_positive",
        ),
        CheckConstraint(
            "length(payload_sha256) = 64 AND length(preview_token_sha256) = 64",
            name="ck_assistant_action_hashes",
        ),
        CheckConstraint(
            "expires_at > created_at",
            name="ck_assistant_action_expiry_after_creation",
        ),
        CheckConstraint(
            "(status = 'confirmed' AND confirmed_at IS NOT NULL AND "
            "result_type IS NOT NULL AND result_id IS NOT NULL AND result_href IS NOT NULL) OR "
            "(status IN ('pending', 'superseded') AND confirmed_at IS NULL AND "
            "result_type IS NULL AND result_id IS NULL AND result_href IS NULL)",
            name="ck_assistant_action_result_lifecycle",
        ),
        Index(
            "ix_assistant_actions_company_actor_status_expiry",
            "company_id",
            "created_by_membership_id",
            "status",
            "expires_at",
            "id",
        ),
        Index(
            "ix_assistant_actions_company_session_turn",
            "company_id",
            "session_id",
            "turn_id",
        ),
        Index(
            "ix_assistant_actions_session_company",
            "session_id",
            "company_id",
        ),
        Index(
            "ix_assistant_actions_turn_company",
            "turn_id",
            "company_id",
        ),
        Index(
            "ix_assistant_actions_turn_proposal",
            "turn_id",
            "proposal_id",
            "created_at",
        ),
        Index(
            "ix_assistant_actions_actor_company",
            "created_by_membership_id",
            "company_id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"), nullable=False
    )
    session_id: Mapped[str] = mapped_column(String(36), nullable=False)
    turn_id: Mapped[str] = mapped_column(String(36), nullable=False)
    proposal_id: Mapped[str] = mapped_column(String(64), nullable=False)
    action_type: Mapped[str] = mapped_column(String(24), nullable=False)
    target_type: Mapped[str] = mapped_column(String(32), nullable=False)
    target_id: Mapped[str] = mapped_column(String(36), nullable=False)
    target_version: Mapped[str] = mapped_column(String(80), nullable=False)
    payload_json: Mapped[dict] = mapped_column(JSON, nullable=False)
    payload_sha256: Mapped[str] = mapped_column(String(64), nullable=False)
    preview_token_sha256: Mapped[str] = mapped_column(String(64), nullable=False)
    session_version: Mapped[int] = mapped_column(Integer, nullable=False)
    policy_version: Mapped[int] = mapped_column(Integer, nullable=False)
    status: Mapped[str] = mapped_column(
        String(16), nullable=False, default=AssistantActionStatus.PENDING
    )
    result_type: Mapped[str | None] = mapped_column(String(32), nullable=True)
    result_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    result_href: Mapped[str | None] = mapped_column(String(2048), nullable=True)
    created_by_membership_id: Mapped[str] = mapped_column(String(36), nullable=False)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    confirmed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow, onupdate=utcnow
    )


class AgentWorkflowTemplate(Base):
    __tablename__ = "agent_workflow_templates"
    __table_args__ = (
        UniqueConstraint("id", "company_id", name="uq_agent_workflow_templates_id_company"),
        UniqueConstraint(
            "company_id",
            "slug",
            name="uq_agent_workflow_templates_company_slug",
        ),
        ForeignKeyConstraint(
            ["created_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_agent_wf_templates_creator_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        Index(
            "ix_fk_agent_wf_templates_creator_company",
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
    slug: Mapped[str] = mapped_column(String(96), nullable=False)
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    category: Mapped[str] = mapped_column(String(64), nullable=False)
    description: Mapped[str] = mapped_column(Text, nullable=False)
    steps_dag_json: Mapped[list[dict[str, Any]]] = mapped_column(jsonb_type(), nullable=False)
    is_system_seeded: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=False,
        server_default=false(),
    )
    is_active: Mapped[bool] = mapped_column(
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


class AgentWorkflowRun(Base):
    __tablename__ = "agent_workflow_runs"
    __table_args__ = (
        UniqueConstraint("id", "company_id", name="uq_agent_workflow_runs_id_company"),
        ForeignKeyConstraint(
            ["template_id", "company_id"],
            ["agent_workflow_templates.id", "agent_workflow_templates.company_id"],
            name="fk_agent_wf_runs_template_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        ForeignKeyConstraint(
            ["matter_id", "company_id"],
            ["matters.id", "matters.company_id"],
            name="fk_agent_wf_runs_matter_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        ForeignKeyConstraint(
            ["triggered_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_agent_wf_runs_trigger_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        ForeignKeyConstraint(
            ["approved_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_agent_wf_runs_approver_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        Index("ix_agent_workflow_runs_company_status", "company_id", "status"),
        Index("ix_fk_agent_wf_runs_template_company", "template_id", "company_id"),
        Index("ix_fk_agent_wf_runs_matter_company", "matter_id", "company_id"),
        Index(
            "ix_fk_agent_wf_runs_trigger_company",
            "triggered_by_membership_id",
            "company_id",
        ),
        Index(
            "ix_fk_agent_wf_runs_approver_company",
            "approved_by_membership_id",
            "company_id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=False,
    )
    template_id: Mapped[str | None] = mapped_column(
        ForeignKey("agent_workflow_templates.id", ondelete="SET NULL"),
        nullable=True,
    )
    matter_id: Mapped[str | None] = mapped_column(
        ForeignKey("matters.id", ondelete="SET NULL"),
        nullable=True,
    )
    triggered_by_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
    )
    approved_by_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
    )
    workflow_name: Mapped[str] = mapped_column(String(255), nullable=False)
    builtin_template_key: Mapped[str | None] = mapped_column(String(96), nullable=True)
    temporal_workflow_id: Mapped[str | None] = mapped_column(String(160), nullable=True)
    status: Mapped[str] = mapped_column(String(32), nullable=False, default="queued")
    current_step_id: Mapped[str | None] = mapped_column(String(80), nullable=True)
    inputs_json: Mapped[dict[str, Any]] = mapped_column(jsonb_type(), nullable=False)
    step_results_json: Mapped[list[dict[str, Any]]] = mapped_column(
        jsonb_type(),
        nullable=False,
    )
    final_output_markdown: Mapped[str | None] = mapped_column(Text, nullable=True)
    approval_note: Mapped[str | None] = mapped_column(Text, nullable=True)
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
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


class AudioTranscriptRecord(Base):
    __tablename__ = "audio_transcript_records"
    __table_args__ = (
        UniqueConstraint("id", "company_id", name="uq_audio_transcript_records_id_company"),
        ForeignKeyConstraint(
            ["matter_id", "company_id"],
            ["matters.id", "matters.company_id"],
            name="fk_audio_transcripts_matter_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        ForeignKeyConstraint(
            ["created_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_audio_transcripts_creator_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        Index("ix_audio_transcripts_company_created", "company_id", "created_at"),
        Index("ix_fk_audio_transcripts_matter_company", "matter_id", "company_id"),
        Index(
            "ix_fk_audio_transcripts_creator_company",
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
    created_by_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
    )
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    recording_kind: Mapped[str] = mapped_column(
        String(48),
        nullable=False,
        default="court_hearing",
    )
    language_code: Mapped[str] = mapped_column(String(16), nullable=False, default="en-IN")
    duration_seconds: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    media_filename: Mapped[str | None] = mapped_column(String(255), nullable=True)
    media_sha256: Mapped[str | None] = mapped_column(String(64), nullable=True)
    full_transcript_text: Mapped[str] = mapped_column(Text, nullable=False)
    segments_json: Mapped[list[dict[str, Any]]] = mapped_column(jsonb_type(), nullable=False)
    summary_markdown: Mapped[str | None] = mapped_column(Text, nullable=True)
    contradictions_json: Mapped[list[dict[str, Any]] | None] = mapped_column(
        jsonb_type(),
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


class AsyncAiJob(Base):
    """Durable tenant-scoped async job ledger for long-running AI and sync work.

    Queued in PostgreSQL by the API (<500 ms HTTP 202 response) and executed
    outside the 120 s Cloud Run request envelope by ``caseops-ai-jobs`` (600 s
    task timeout) with atomic compare-and-set claim, heartbeat/lease recovery,
    in-flight deduplication, real progress stages, and safe cancellation.
    """

    __tablename__ = "ai_async_jobs"
    __table_args__ = (
        UniqueConstraint("id", "company_id", name="uq_ai_async_jobs_id_company"),
        ForeignKeyConstraint(
            ["matter_id", "company_id"],
            ["matters.id", "matters.company_id"],
            name="fk_ai_async_jobs_matter_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        ForeignKeyConstraint(
            ["created_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_ai_async_jobs_creator_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        CheckConstraint(
            "status in ('queued', 'running', 'completed', 'failed', 'cancelled')",
            name="ck_ai_async_jobs_status",
        ),
        CheckConstraint(
            "kind in ("
            "'recommendation_generate', 'draft_generate', 'hearing_pack_generate', "
            "'matter_file_qa', 'contract_clauses_extract', 'contract_obligations_extract', "
            "'contract_playbook_compare', 'brief_analysis', 'matter_summary_regenerate', "
            "'official_cause_list_sync', 'ip_official_feeds_sync', "
            "'legal_update_source_sync', 'bulk_order_import'"
            ")",
            name="ck_ai_async_jobs_kind",
        ),
        CheckConstraint(
            "progress_pct >= 0 AND progress_pct <= 100",
            name="ck_ai_async_jobs_progress_pct",
        ),
        Index("ix_ai_async_jobs_status_created", "status", "created_at"),
        Index(
            "ix_ai_async_jobs_company_dedupe_status",
            "company_id",
            "dedupe_key",
            "status",
        ),
        Index("ix_ai_async_jobs_company_kind_created", "company_id", "kind", "created_at"),
        Index("ix_fk_ai_async_jobs_matter_company", "matter_id", "company_id"),
        Index("ix_fk_ai_async_jobs_creator_company", "created_by_membership_id", "company_id"),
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
    created_by_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
    )
    kind: Mapped[str] = mapped_column(String(64), nullable=False)
    resource_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    dedupe_key: Mapped[str] = mapped_column(String(64), nullable=False)
    status: Mapped[str] = mapped_column(
        String(24),
        nullable=False,
        default="queued",
        server_default="queued",
    )
    progress_stage: Mapped[str] = mapped_column(
        String(48),
        nullable=False,
        default="queued",
        server_default="queued",
    )
    progress_pct: Mapped[int] = mapped_column(
        Integer,
        nullable=False,
        default=0,
        server_default=text("0"),
    )
    stage_label: Mapped[str] = mapped_column(
        String(240),
        nullable=False,
        default="Queued for background processing",
        server_default="Queued for background processing",
    )
    request_payload_json: Mapped[str] = mapped_column(
        Text,
        nullable=False,
        default="{}",
        server_default="{}",
    )
    no_paid_providers: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=False,
        server_default=false(),
    )
    result_resource_type: Mapped[str | None] = mapped_column(String(64), nullable=True)
    result_resource_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    result_json: Mapped[str | None] = mapped_column(Text, nullable=True)
    error_http_status: Mapped[int | None] = mapped_column(Integer, nullable=True)
    error_code: Mapped[str | None] = mapped_column(String(64), nullable=True)
    error_problem_type: Mapped[str | None] = mapped_column(String(64), nullable=True)
    error_detail: Mapped[str | None] = mapped_column(Text, nullable=True)
    attempt_count: Mapped[int] = mapped_column(
        Integer,
        nullable=False,
        default=0,
        server_default=text("0"),
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        nullable=False,
    )
    started_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        onupdate=utcnow,
        nullable=False,
    )
    completed_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
    )


__all__ = [
    "AIFeedbackItem",
    "AIGovernanceApproval",
    "AgentExecution",
    "AgentGrant",
    "AgentToolCall",
    "AgentWorkflowRun",
    "AgentWorkflowTemplate",
    "AssistantActionPreview",
    "AssistantCitation",
    "AssistantSession",
    "AssistantSessionScope",
    "AssistantTurn",
    "AsyncAiJob",
    "AudioTranscriptRecord",
    "Draft",
    "DraftReview",
    "DraftVersion",
    "DraftingDataExtractionField",
    "EvaluationCase",
    "EvaluationRun",
    "LegalKnowledgeGraphEdge",
    "LegalKnowledgeGraphNode",
    "LegalKnowledgeGraphRun",
    "LitigationIntelligenceReviewAction",
    "ModelRun",
    "PredictiveOutcomeAggregateSnapshot",
    "PredictiveOutcomeClassification",
    "PredictiveSignalEvidence",
    "PredictiveSignalItem",
    "PredictiveSignalRun",
    "PrivateIndexGeneration",
    "PrivateIndexProjection",
    "PrivateIndexProjectionScope",
    "PrivateProjectionEvent",
    "PrivateSavedOutputAccess",
    "Recommendation",
    "RecommendationDecision",
    "RecommendationOption",
    "TenantAIPolicy",
    "VoyageUsage",
]
