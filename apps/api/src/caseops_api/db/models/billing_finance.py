"""SaaS billing, Pine Labs, provider spend, settlements, report artifacts, and idempotency."""

from __future__ import annotations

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
from caseops_api.db.models._enums import (
    ApiIdempotencyState,
    BillingCheckoutStatus,
    BillingMandateStatus,
    BillingMode,
    BillingPaymentOrderStatus,
    BillingSubscriptionStatus,
    BillingWalletEntryType,
)


class CompanyDocumentBranding(Base):
    """ENH-001: the firm's letterhead assets for every billing PDF.

    One row per company. Images are stored re-encoded as PNG in document
    storage (never the uploaded bytes); the SHA-256 lets the renderer refuse a
    stored object that no longer matches what the admin uploaded.
    """

    __tablename__ = "company_document_brandings"
    __table_args__ = (
        UniqueConstraint("company_id", name="uq_company_document_branding_company"),
        ForeignKeyConstraint(
            ["updated_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_company_document_brandings_updated_by_membership_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        Index(
            "ix_fk_company_document_brandings_updated_by_memb_8783b7f9",
            "updated_by_membership_id",
            "company_id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=False,
    )
    signatory_name: Mapped[str | None] = mapped_column(String(160), nullable=True)
    signatory_designation: Mapped[str | None] = mapped_column(String(160), nullable=True)
    watermark_enabled: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, server_default=true()
    )
    watermark_text: Mapped[str | None] = mapped_column(String(60), nullable=True)
    logo_storage_key: Mapped[str | None] = mapped_column(String(500), nullable=True)
    logo_sha256: Mapped[str | None] = mapped_column(String(64), nullable=True)
    logo_width: Mapped[int | None] = mapped_column(Integer, nullable=True)
    logo_height: Mapped[int | None] = mapped_column(Integer, nullable=True)
    signature_storage_key: Mapped[str | None] = mapped_column(String(500), nullable=True)
    signature_sha256: Mapped[str | None] = mapped_column(String(64), nullable=True)
    signature_width: Mapped[int | None] = mapped_column(Integer, nullable=True)
    signature_height: Mapped[int | None] = mapped_column(Integer, nullable=True)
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


class BillingDocumentVerification(Base):
    """ENH-001: one row per generated billing PDF, behind its QR code.

    Only the SHA-256 of the verification token is stored, so the table cannot
    be used to rebuild a working link. ``pdf_sha256`` is the digest of the exact
    bytes served, so a verifier can detect an altered copy.
    """

    __tablename__ = "billing_document_verifications"
    __table_args__ = (
        ForeignKeyConstraint(
            ["matter_id", "company_id"],
            ["matters.id", "matters.company_id"],
            name="fk_billing_document_verifications_matter_company",
            ondelete="CASCADE",
        ),
        UniqueConstraint("token_hash", name="uq_billing_document_verification_token"),
        Index(
            "ix_billing_document_verifications_source",
            "company_id",
            "source_type",
            "source_id",
        ),
        ForeignKeyConstraint(
            ["generated_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_billing_document_verifications_generated_by_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        Index(
            "ix_fk_billing_document_verifications_generated_by_me_cdf016c4",
            "generated_by_membership_id",
            "company_id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=False,
    )
    matter_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    document_kind: Mapped[str] = mapped_column(String(40), nullable=False)
    source_type: Mapped[str] = mapped_column(String(40), nullable=False)
    source_id: Mapped[str] = mapped_column(String(36), nullable=False)
    document_number: Mapped[str] = mapped_column(String(80), nullable=False)
    document_issued_on: Mapped[date] = mapped_column(Date, nullable=False)
    issuer_name: Mapped[str] = mapped_column(String(255), nullable=False)
    amount_minor: Mapped[int] = mapped_column(Integer, nullable=False)
    currency: Mapped[str] = mapped_column(String(8), nullable=False)
    status_at_generation: Mapped[str] = mapped_column(String(32), nullable=False)
    token_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    pdf_sha256: Mapped[str | None] = mapped_column(String(64), nullable=True)
    generated_by_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
    )
    generated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        nullable=False,
    )
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    revoked_reason: Mapped[str | None] = mapped_column(String(255), nullable=True)


class BillingPlanVersion(Base):
    __tablename__ = "billing_plan_versions"
    __table_args__ = (
        UniqueConstraint("plan_code", "version", name="uq_billing_plan_versions_code_version"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    plan_code: Mapped[str] = mapped_column(String(80), nullable=False)
    version: Mapped[str] = mapped_column(String(40), nullable=False, index=True)
    segment: Mapped[str] = mapped_column(String(40), nullable=False, index=True)
    display_name: Mapped[str] = mapped_column(String(160), nullable=False)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    status: Mapped[str] = mapped_column(String(24), nullable=False, default="active", index=True)
    publicly_visible: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True,
        server_default=true(),
    )
    trial_eligible: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False,
        server_default=false(),
    )
    feature_summary_json: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )

    prices: Mapped[list[BillingPlanPrice]] = relationship(
        back_populates="plan_version",
        cascade="all, delete-orphan",
    )
    entitlements: Mapped[list[BillingPlanEntitlement]] = relationship(
        back_populates="plan_version",
        cascade="all, delete-orphan",
    )


class BillingPlanPrice(Base):
    __tablename__ = "billing_plan_prices"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    plan_version_id: Mapped[str] = mapped_column(
        ForeignKey("billing_plan_versions.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    currency: Mapped[str] = mapped_column(String(8), nullable=False, default="INR")
    amount_minor: Mapped[int | None] = mapped_column(Integer, nullable=True)
    interval: Mapped[str] = mapped_column(String(24), nullable=False, index=True)
    tax_behavior: Mapped[str] = mapped_column(String(24), nullable=False, default="exclusive")
    tax_rate_bps: Mapped[int] = mapped_column(Integer, nullable=False, default=1800)
    provider_plan_reference: Mapped[str | None] = mapped_column(String(160), nullable=True)
    provider_plan_id: Mapped[str | None] = mapped_column(String(255), nullable=True)
    effective_from: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )
    effective_until: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    plan_version: Mapped[BillingPlanVersion] = relationship(back_populates="prices")


class BillingPlanEntitlement(Base):
    __tablename__ = "billing_plan_entitlements"
    __table_args__ = (
        UniqueConstraint(
            "plan_version_id",
            "entitlement_key",
            name="uq_billing_plan_entitlements_plan_key",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    plan_version_id: Mapped[str] = mapped_column(
        ForeignKey("billing_plan_versions.id", ondelete="CASCADE"),
        nullable=False,
    )
    entitlement_key: Mapped[str] = mapped_column(String(80), nullable=False, index=True)
    value_type: Mapped[str] = mapped_column(String(24), nullable=False)
    value_json: Mapped[object] = mapped_column(JSON, nullable=False)

    plan_version: Mapped[BillingPlanVersion] = relationship(back_populates="entitlements")


class BillingAccount(Base):
    __tablename__ = "billing_accounts"
    __table_args__ = (
        UniqueConstraint("company_id", name="uq_billing_accounts_company"),
        CheckConstraint(
            "wallet_balance_minor >= 0",
            name="ck_billing_accounts_wallet_balance_nonneg",
        ),
        CheckConstraint(
            "billing_mode IN ('subscription', 'prepaid_wallet', 'hybrid')",
            name="ck_billing_accounts_billing_mode",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=False,
    )
    billing_email: Mapped[str | None] = mapped_column(String(320), nullable=True)
    billing_name: Mapped[str | None] = mapped_column(String(255), nullable=True)
    billing_phone: Mapped[str | None] = mapped_column(String(40), nullable=True)
    gstin: Mapped[str | None] = mapped_column(String(20), nullable=True)
    pan: Mapped[str | None] = mapped_column(String(20), nullable=True)
    billing_state: Mapped[str | None] = mapped_column(String(80), nullable=True)
    billing_state_code: Mapped[str | None] = mapped_column(String(4), nullable=True)
    billing_address_json: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    tax_treatment: Mapped[str | None] = mapped_column(String(40), nullable=True)
    provider_customer_id: Mapped[str | None] = mapped_column(
        String(255), nullable=True, index=True
    )
    wallet_balance_minor: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default=text("0")
    )
    billing_mode: Mapped[str] = mapped_column(
        String(32),
        nullable=False,
        default=BillingMode.SUBSCRIPTION,
        server_default=text("'subscription'"),
    )
    low_balance_alert_minor: Mapped[int] = mapped_column(
        Integer, nullable=False, default=25000, server_default=text("25000")
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )

    company: Mapped[Any] = relationship("Company")


class BillingSubscription(Base):
    __tablename__ = "billing_subscriptions"
    __table_args__ = (
        Index(
            "uq_billing_subscriptions_company_active",
            "company_id",
            unique=True,
            sqlite_where=text("status IN ('active', 'trialing', 'grace', 'manual_active')"),
            postgresql_where=text("status IN ('active', 'trialing', 'grace', 'manual_active')"),
        ),
        CheckConstraint(
            "status IN ('trialing', 'checkout_started', 'payment_pending', 'active', "
            "'past_due', 'grace', 'suspended', 'cancelled', 'expired', 'manual_active')",
            name="ck_billing_subscriptions_status",
        ),
        CheckConstraint(
            "mandate_status IS NULL OR mandate_status IN "
            "('none', 'pending', 'active', 'paused', 'halted', 'cancelled', 'expired')",
            name="ck_billing_subscriptions_mandate_status",
        ),
        Index(
            "ix_billing_subscriptions_company_created",
            "company_id",
            "created_at",
            "id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=False,
    )
    billing_account_id: Mapped[str | None] = mapped_column(
        ForeignKey("billing_accounts.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    plan_version_id: Mapped[str | None] = mapped_column(
        ForeignKey("billing_plan_versions.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    status: Mapped[str] = mapped_column(
        String(32),
        nullable=False,
        default=BillingSubscriptionStatus.MANUAL_ACTIVE,
        index=True,
    )
    segment: Mapped[str] = mapped_column(String(40), nullable=False, index=True)
    billing_interval: Mapped[str] = mapped_column(String(24), nullable=False, default="month")
    current_period_start: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    current_period_end: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    trial_start: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    trial_end: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    cancel_at_period_end: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False,
        server_default=false(),
    )
    cancelled_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    grace_until: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    provider: Mapped[str | None] = mapped_column(String(40), nullable=True)
    provider_customer_id: Mapped[str | None] = mapped_column(String(255), nullable=True)
    provider_subscription_id: Mapped[str | None] = mapped_column(
        String(255), nullable=True, index=True
    )
    provider_mandate_id: Mapped[str | None] = mapped_column(String(255), nullable=True)
    mandate_status: Mapped[str | None] = mapped_column(
        String(32),
        nullable=True,
        default=BillingMandateStatus.NONE,
    )
    mandate_payment_mode: Mapped[str | None] = mapped_column(String(32), nullable=True)
    mandate_max_amount_minor: Mapped[int | None] = mapped_column(Integer, nullable=True)
    mandate_next_debit_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    mandate_last_debited_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    source: Mapped[str] = mapped_column(String(40), nullable=False, default="migration", index=True)
    externally_billable: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True,
        server_default=true(),
    )
    entitlement_overrides_json: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    metadata_json: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )

    company: Mapped[Any] = relationship("Company")
    billing_account: Mapped[BillingAccount | None] = relationship()
    plan_version: Mapped[BillingPlanVersion | None] = relationship()
    items: Mapped[list[BillingSubscriptionItem]] = relationship(
        back_populates="subscription",
        cascade="all, delete-orphan",
    )


class BillingSubscriptionItem(Base):
    __tablename__ = "billing_subscription_items"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    subscription_id: Mapped[str] = mapped_column(
        ForeignKey("billing_subscriptions.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    item_code: Mapped[str] = mapped_column(String(80), nullable=False, index=True)
    item_type: Mapped[str] = mapped_column(String(24), nullable=False, index=True)
    quantity: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    amount_minor: Mapped[int | None] = mapped_column(Integer, nullable=True)
    currency: Mapped[str] = mapped_column(String(8), nullable=False, default="INR")
    interval: Mapped[str] = mapped_column(String(24), nullable=False, default="month")
    status: Mapped[str] = mapped_column(String(24), nullable=False, default="active", index=True)
    provider_item_id: Mapped[str | None] = mapped_column(String(255), nullable=True)
    metadata_json: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )

    subscription: Mapped[BillingSubscription] = relationship(back_populates="items")


class BillingCheckoutSession(Base):
    __tablename__ = "billing_checkout_sessions"
    __table_args__ = (
        CheckConstraint(
            "status IN ('created', 'provider_disabled', 'payment_pending', 'paid', "
            "'failed', 'cancelled', 'expired')",
            name="ck_billing_checkout_sessions_status",
        ),
        ForeignKeyConstraint(
            ["created_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_billing_checkout_sessions_created_by_membership_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        Index(
            "ix_fk_billing_checkout_sessions_created_by_memb_876eff03",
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
    billing_account_id: Mapped[str | None] = mapped_column(
        ForeignKey("billing_accounts.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    subscription_id: Mapped[str | None] = mapped_column(
        ForeignKey("billing_subscriptions.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    plan_version_id: Mapped[str | None] = mapped_column(
        ForeignKey("billing_plan_versions.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    checkout_type: Mapped[str] = mapped_column(String(32), nullable=False, index=True)
    status: Mapped[str] = mapped_column(
        String(32),
        nullable=False,
        default=BillingCheckoutStatus.CREATED,
        index=True,
    )
    amount_minor: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    tax_amount_minor: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    total_amount_minor: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    currency: Mapped[str] = mapped_column(String(8), nullable=False, default="INR")
    success_url: Mapped[str | None] = mapped_column(String(1000), nullable=True)
    cancel_url: Mapped[str | None] = mapped_column(String(1000), nullable=True)
    provider: Mapped[str | None] = mapped_column(String(40), nullable=True)
    provider_checkout_url: Mapped[str | None] = mapped_column(String(1000), nullable=True)
    provider_order_id: Mapped[str | None] = mapped_column(String(255), nullable=True, index=True)
    provider_payment_id: Mapped[str | None] = mapped_column(String(255), nullable=True, index=True)
    provider_subscription_id: Mapped[str | None] = mapped_column(
        String(255), nullable=True, index=True
    )
    expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    metadata_json: Mapped[dict | None] = mapped_column(JSON, nullable=True)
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
    subscription: Mapped[BillingSubscription | None] = relationship()
    plan_version: Mapped[BillingPlanVersion | None] = relationship()


class BillingPaymentOrder(Base):
    __tablename__ = "billing_payment_orders"
    __table_args__ = (
        UniqueConstraint("merchant_reference", name="uq_billing_payment_orders_merchant_ref"),
        CheckConstraint(
            "status IN ('created', 'authorized', 'pending', 'paid', 'failed', "
            "'cancelled', 'refunded', 'unknown')",
            name="ck_billing_payment_orders_status",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    checkout_session_id: Mapped[str | None] = mapped_column(
        ForeignKey("billing_checkout_sessions.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    subscription_id: Mapped[str | None] = mapped_column(
        ForeignKey("billing_subscriptions.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    provider: Mapped[str] = mapped_column(String(40), nullable=False, default="pine_labs")
    merchant_reference: Mapped[str] = mapped_column(String(160), nullable=False)
    provider_order_id: Mapped[str | None] = mapped_column(String(255), nullable=True, index=True)
    provider_payment_id: Mapped[str | None] = mapped_column(String(255), nullable=True, index=True)
    provider_link_id: Mapped[str | None] = mapped_column(String(255), nullable=True, index=True)
    status: Mapped[str] = mapped_column(
        String(32),
        nullable=False,
        default=BillingPaymentOrderStatus.CREATED,
        index=True,
    )
    amount_minor: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    amount_paid_minor: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    tax_amount_minor: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    currency: Mapped[str] = mapped_column(String(8), nullable=False, default="INR")
    payment_url: Mapped[str | None] = mapped_column(String(1000), nullable=True)
    payment_mode: Mapped[str | None] = mapped_column(String(40), nullable=True)
    payment_method_summary: Mapped[str | None] = mapped_column(String(160), nullable=True)
    acquirer_rrn: Mapped[str | None] = mapped_column(String(80), nullable=True, index=True)
    provider_subscription_id: Mapped[str | None] = mapped_column(
        String(255), nullable=True, index=True
    )
    client_platform: Mapped[str | None] = mapped_column(String(24), nullable=True)
    invoice_id: Mapped[str | None] = mapped_column(
        ForeignKey(
            "billing_manual_invoices.id",
            ondelete="SET NULL",
            use_alter=True,
            name="fk_billing_payment_orders_invoice",
        ),
        nullable=True,
        index=True,
    )
    return_signature_verified: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False,
        server_default=false(),
    )
    provider_payload_json: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    paid_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    failed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )

    company: Mapped[Any] = relationship("Company")
    checkout_session: Mapped[BillingCheckoutSession | None] = relationship()
    subscription: Mapped[BillingSubscription | None] = relationship()


class BillingProviderEvent(Base):
    __tablename__ = "billing_provider_events"
    __table_args__ = (
        UniqueConstraint("provider", "provider_event_id", name="uq_billing_provider_event"),
        UniqueConstraint("provider", "webhook_id", name="uq_billing_provider_webhook"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    provider: Mapped[str] = mapped_column(String(40), nullable=False)
    provider_event_id: Mapped[str | None] = mapped_column(String(255), nullable=True, index=True)
    webhook_id: Mapped[str | None] = mapped_column(String(255), nullable=True, index=True)
    webhook_timestamp: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    signature_digest: Mapped[str | None] = mapped_column(String(255), nullable=True)
    event_type: Mapped[str | None] = mapped_column(String(120), nullable=True, index=True)
    provider_order_id: Mapped[str | None] = mapped_column(String(255), nullable=True, index=True)
    provider_payment_id: Mapped[str | None] = mapped_column(String(255), nullable=True, index=True)
    provider_subscription_id: Mapped[str | None] = mapped_column(
        String(255), nullable=True, index=True
    )
    resource_id: Mapped[str | None] = mapped_column(String(255), nullable=True, index=True)
    payload_json: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    processing_status: Mapped[str] = mapped_column(String(32), nullable=False, default="received")
    first_seen_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )
    last_seen_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )
    retry_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    error: Mapped[str | None] = mapped_column(Text, nullable=True)


class BillingCreditLedger(Base):
    __tablename__ = "billing_credit_ledger"
    __table_args__ = (
        ForeignKeyConstraint(
            ["actor_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_billing_credit_ledger_actor_membership_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        Index(
            "ix_fk_billing_credit_ledger_actor_membershi_e87e0e45",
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
    subscription_id: Mapped[str | None] = mapped_column(
        ForeignKey("billing_subscriptions.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    credit_bucket: Mapped[str] = mapped_column(String(40), nullable=False, default="included")
    event_type: Mapped[str] = mapped_column(String(40), nullable=False, index=True)
    delta: Mapped[int] = mapped_column(Integer, nullable=False)
    balance_after: Mapped[int] = mapped_column(Integer, nullable=False)
    reason: Mapped[str | None] = mapped_column(String(500), nullable=True)
    source_object_type: Mapped[str | None] = mapped_column(String(80), nullable=True)
    source_object_id: Mapped[str | None] = mapped_column(String(120), nullable=True, index=True)
    actor_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
    )
    platform_admin_id: Mapped[str | None] = mapped_column(
        ForeignKey("platform_admin_memberships.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )


class BillingUsageEvent(Base):
    __tablename__ = "billing_usage_events"
    __table_args__ = (
        Index(
            "ix_billing_usage_events_company_provider_created",
            "company_id",
            "provider_key",
            "created_at",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=False,
    )
    subscription_id: Mapped[str | None] = mapped_column(
        ForeignKey("billing_subscriptions.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    usage_type: Mapped[str] = mapped_column(String(40), nullable=False, index=True)
    provider_key: Mapped[str | None] = mapped_column(String(80), nullable=True, index=True)
    quantity: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    unit: Mapped[str] = mapped_column(String(40), nullable=False)
    estimated_cost_minor: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    currency: Mapped[str] = mapped_column(String(8), nullable=False, default="INR")
    source_type: Mapped[str | None] = mapped_column(String(80), nullable=True, index=True)
    source_id: Mapped[str | None] = mapped_column(String(120), nullable=True, index=True)
    metadata_json: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )


class BillingUsageAttribution(Base):
    __tablename__ = "billing_usage_attribution"
    __table_args__ = (
        ForeignKeyConstraint(
            ["actor_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_billing_usage_attribution_actor_membership_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        ForeignKeyConstraint(
            ["matter_id", "company_id"],
            ["matters.id", "matters.company_id"],
            name="fk_billing_usage_attribution_matter_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        ForeignKeyConstraint(
            ["tracked_case_id", "company_id"],
            ["tracked_cases.id", "tracked_cases.company_id"],
            name="fk_billing_usage_attribution_tracked_case_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        Index(
            "ix_fk_billing_usage_attribution_actor_membershi_33c7744d",
            "actor_membership_id",
            "company_id",
        ),
        Index(
            "ix_fk_billing_usage_attribution_matter_id_compa_3ca306b2",
            "matter_id",
            "company_id",
        ),
        Index(
            "ix_fk_billing_usage_attribution_tracked_case_id_f1c1b2aa",
            "tracked_case_id",
            "company_id",
        ),
        Index(
            "ix_billing_usage_attribution_company_created",
            "company_id",
            "created_at",
            "id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=False,
    )
    subscription_id: Mapped[str | None] = mapped_column(
        ForeignKey("billing_subscriptions.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    billing_usage_event_id: Mapped[str | None] = mapped_column(
        ForeignKey("billing_usage_events.id", ondelete="CASCADE"),
        nullable=True,
        index=True,
    )
    actor_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
    )
    matter_id: Mapped[str | None] = mapped_column(
        ForeignKey("matters.id", ondelete="SET NULL"),
        nullable=True,
    )
    tracked_case_id: Mapped[str | None] = mapped_column(
        ForeignKey("tracked_cases.id", ondelete="SET NULL"),
        nullable=True,
    )
    feature_key: Mapped[str] = mapped_column(String(80), nullable=False, index=True)
    provider_key: Mapped[str | None] = mapped_column(String(80), nullable=True, index=True)
    purpose: Mapped[str | None] = mapped_column(String(120), nullable=True, index=True)
    display_label: Mapped[str | None] = mapped_column(String(255), nullable=True)
    credits_debited: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    provider_units: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    estimated_internal_cost_minor: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    tenant_visible: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True,
        server_default=true(),
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )


class CompanyProviderSpendPolicy(Base):
    __tablename__ = "company_provider_spend_policies"
    __table_args__ = (
        UniqueConstraint(
            "company_id",
            "provider_key",
            name="uq_company_provider_spend_policy",
        ),
        CheckConstraint(
            "monthly_limit_minor IS NULL OR monthly_limit_minor >= 0",
            name="ck_company_provider_spend_policy_limit",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=False,
    )
    provider_key: Mapped[str] = mapped_column(String(80), nullable=False, index=True)
    monthly_limit_minor: Mapped[int | None] = mapped_column(Integer, nullable=True)
    currency: Mapped[str] = mapped_column(String(8), nullable=False, default="INR")
    is_active: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True,
        server_default=true(),
    )
    policy_source: Mapped[str] = mapped_column(String(160), nullable=False)
    reason: Mapped[str | None] = mapped_column(String(500), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )


class ProviderSpendReservation(Base):
    __tablename__ = "provider_spend_reservations"
    __table_args__ = (
        CheckConstraint(
            "amount_minor >= 0",
            name="ck_provider_spend_reservation_amount",
        ),
        CheckConstraint(
            "status IN ('reserved', 'settled', 'released')",
            name="ck_provider_spend_reservation_status",
        ),
        Index(
            "ix_provider_spend_reservations_company_provider_status_expiry",
            "company_id",
            "provider_key",
            "status",
            "expires_at",
        ),
        ForeignKeyConstraint(
            ["actor_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_provider_spend_reservations_actor_membership_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        Index(
            "ix_fk_provider_spend_reservations_actor_membershi_688f5660",
            "actor_membership_id",
            "company_id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=False,
    )
    provider_key: Mapped[str] = mapped_column(String(80), nullable=False, index=True)
    actor_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
    )
    operation_key: Mapped[str] = mapped_column(String(120), nullable=False)
    amount_minor: Mapped[int] = mapped_column(Integer, nullable=False)
    currency: Mapped[str] = mapped_column(String(8), nullable=False, default="INR")
    status: Mapped[str] = mapped_column(String(24), nullable=False, default="reserved", index=True)
    expires_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, index=True
    )
    dispatched_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    settled_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    released_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )


class BillingUsageRollup(Base):
    __tablename__ = "billing_usage_rollups"
    __table_args__ = (
        UniqueConstraint(
            "company_id",
            "period_start",
            "period_end",
            "usage_type",
            name="uq_billing_usage_rollup_period_type",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=False,
    )
    period_start: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, index=True
    )
    period_end: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, index=True
    )
    usage_type: Mapped[str] = mapped_column(String(40), nullable=False, index=True)
    quantity: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    estimated_cost_minor: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    revenue_allocated_minor: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    gross_margin_bps: Mapped[int | None] = mapped_column(Integer, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )


class BillingProfitRollup(Base):
    __tablename__ = "billing_profit_rollups"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    subscription_id: Mapped[str | None] = mapped_column(
        ForeignKey("billing_subscriptions.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    period_start: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, index=True
    )
    period_end: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, index=True
    )
    recognized_revenue_minor: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    gross_revenue_minor: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    discount_minor: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    tax_collected_minor: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    payment_gateway_cost_minor: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    llm_cost_minor: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    embedding_cost_minor: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    case_refresh_cost_minor: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    document_processing_cost_minor: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    storage_cost_minor: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    manual_support_cost_minor: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    manual_research_cost_minor: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    total_variable_cost_minor: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    gross_profit_minor: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    gross_margin_bps: Mapped[int | None] = mapped_column(Integer, nullable=True)
    status: Mapped[str] = mapped_column(String(32), nullable=False, default="estimated")
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )


class BillingEnrollment(Base):
    __tablename__ = "billing_enrollments"
    __table_args__ = (
        Index(
            "ix_billing_enrollments_public_lead_created_id", "is_public_lead", "created_at", "id"
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str | None] = mapped_column(
        ForeignKey("companies.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    contact_name: Mapped[str | None] = mapped_column(String(255), nullable=True)
    contact_email: Mapped[str | None] = mapped_column(String(320), nullable=True, index=True)
    contact_mobile: Mapped[str | None] = mapped_column(String(40), nullable=True)
    company_name: Mapped[str | None] = mapped_column(String(255), nullable=True)
    segment: Mapped[str] = mapped_column(String(40), nullable=False, index=True)
    selected_plan: Mapped[str | None] = mapped_column(String(80), nullable=True, index=True)
    source: Mapped[str] = mapped_column(String(40), nullable=False, default="pricing_page")
    is_public_lead: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=false()
    )
    status: Mapped[str] = mapped_column(
        String(40), nullable=False, default="lead_created", index=True
    )
    utm_json: Mapped[dict | None] = mapped_column(jsonb_type(), nullable=True)
    bar_council_number: Mapped[str | None] = mapped_column(String(80), nullable=True)
    gstin: Mapped[str | None] = mapped_column(String(20), nullable=True)
    coupon_code: Mapped[str | None] = mapped_column(String(80), nullable=True)
    sales_owner_platform_admin_id: Mapped[str | None] = mapped_column(
        ForeignKey("platform_admin_memberships.id", ondelete="SET NULL"),
        nullable=True,
            index=True,
)
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    status_timestamps_json: Mapped[dict | None] = mapped_column(jsonb_type(), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )


class BillingAdminNote(Base):
    __tablename__ = "billing_admin_notes"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str | None] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=True,
        index=True,
    )
    enrollment_id: Mapped[str | None] = mapped_column(
        ForeignKey("billing_enrollments.id", ondelete="CASCADE"),
        nullable=True,
        index=True,
    )
    subscription_id: Mapped[str | None] = mapped_column(
        ForeignKey("billing_subscriptions.id", ondelete="CASCADE"),
        nullable=True,
        index=True,
    )
    note_type: Mapped[str] = mapped_column(String(40), nullable=False, default="general")
    body: Mapped[str] = mapped_column(Text, nullable=False)
    created_by_platform_admin_id: Mapped[str | None] = mapped_column(
        ForeignKey("platform_admin_memberships.id", ondelete="SET NULL"),
        nullable=True,
            index=True,
)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )


class BillingManualInvoice(Base):
    __tablename__ = "billing_manual_invoices"
    __table_args__ = (
        UniqueConstraint("invoice_number", name="uq_billing_manual_invoice_number"),
        UniqueConstraint("receipt_number", name="uq_billing_manual_invoice_receipt_number"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    subscription_id: Mapped[str | None] = mapped_column(
        ForeignKey("billing_subscriptions.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    payment_order_id: Mapped[str | None] = mapped_column(
        ForeignKey("billing_payment_orders.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    checkout_session_id: Mapped[str | None] = mapped_column(
        ForeignKey("billing_checkout_sessions.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    invoice_type: Mapped[str] = mapped_column(
        String(32),
        nullable=False,
        default="manual",
        server_default=text("'manual'"),
        index=True,
    )
    financial_year: Mapped[str | None] = mapped_column(String(16), nullable=True, index=True)
    invoice_number: Mapped[str] = mapped_column(String(80), nullable=False)
    receipt_number: Mapped[str | None] = mapped_column(String(80), nullable=True)
    po_number: Mapped[str | None] = mapped_column(String(120), nullable=True)
    sac_code: Mapped[str] = mapped_column(
        String(16),
        nullable=False,
        default="998314",
        server_default=text("'998314'"),
    )
    place_of_supply: Mapped[str | None] = mapped_column(String(80), nullable=True)
    place_of_supply_code: Mapped[str | None] = mapped_column(String(4), nullable=True)
    tax_rate_bps: Mapped[int] = mapped_column(
        Integer, nullable=False, default=1800, server_default=text("1800")
    )
    amount_minor: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    tax_amount_minor: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    cgst_amount_minor: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default=text("0")
    )
    sgst_amount_minor: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default=text("0")
    )
    igst_amount_minor: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default=text("0")
    )
    tds_deducted_minor: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    amount_received_minor: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    currency: Mapped[str] = mapped_column(String(8), nullable=False, default="INR")
    status: Mapped[str] = mapped_column(String(32), nullable=False, default="issued", index=True)
    issued_on: Mapped[date] = mapped_column(Date, nullable=False)
    due_on: Mapped[date | None] = mapped_column(Date, nullable=True)
    paid_on: Mapped[date | None] = mapped_column(Date, nullable=True)
    payment_reference: Mapped[str | None] = mapped_column(String(255), nullable=True)
    payment_mode: Mapped[str | None] = mapped_column(String(40), nullable=True)
    payment_utr: Mapped[str | None] = mapped_column(String(120), nullable=True)
    payment_link_id: Mapped[str | None] = mapped_column(String(255), nullable=True, index=True)
    payment_link_url: Mapped[str | None] = mapped_column(String(1000), nullable=True)
    payment_link_expires_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    seller_snapshot_json: Mapped[dict | None] = mapped_column(jsonb_type(), nullable=True)
    buyer_snapshot_json: Mapped[dict | None] = mapped_column(jsonb_type(), nullable=True)
    line_items_json: Mapped[list | None] = mapped_column(jsonb_type(), nullable=True)
    invoice_emailed_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    receipt_emailed_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    attachment_storage_key: Mapped[str | None] = mapped_column(String(500), nullable=True)
    created_by_platform_admin_id: Mapped[str | None] = mapped_column(
        ForeignKey("platform_admin_memberships.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    metadata_json: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )


class BillingCoupon(Base):
    __tablename__ = "billing_coupons"
    __table_args__ = (UniqueConstraint("code", name="uq_billing_coupons_code"),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    code: Mapped[str] = mapped_column(String(80), nullable=False)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    discount_type: Mapped[str] = mapped_column(String(24), nullable=False)
    discount_value: Mapped[int] = mapped_column(Integer, nullable=False)
    currency: Mapped[str | None] = mapped_column(String(8), nullable=True)
    duration: Mapped[str] = mapped_column(String(24), nullable=False, default="once")
    duration_periods: Mapped[int | None] = mapped_column(Integer, nullable=True)
    max_redemptions: Mapped[int | None] = mapped_column(Integer, nullable=True)
    redeemed_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    valid_from: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    valid_until: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    segment_scope_json: Mapped[list | None] = mapped_column(JSON, nullable=True)
    plan_scope_json: Mapped[list | None] = mapped_column(JSON, nullable=True)
    status: Mapped[str] = mapped_column(String(24), nullable=False, default="active", index=True)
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


class BillingCouponRedemption(Base):
    __tablename__ = "billing_coupon_redemptions"
    __table_args__ = (
        ForeignKeyConstraint(
            ["redeemed_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_billing_coupon_redemptions_redeemed_by_membership_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        Index(
            "ix_fk_billing_coupon_redemptions_redeemed_by_mem_4baa1205",
            "redeemed_by_membership_id",
            "company_id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    coupon_id: Mapped[str] = mapped_column(
        ForeignKey("billing_coupons.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    checkout_session_id: Mapped[str | None] = mapped_column(
        ForeignKey("billing_checkout_sessions.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    subscription_id: Mapped[str | None] = mapped_column(
        ForeignKey("billing_subscriptions.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    discount_amount_minor: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    currency: Mapped[str] = mapped_column(String(8), nullable=False, default="INR")
    redeemed_by_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )


class PineLabsUATRun(Base):
    __tablename__ = "pine_labs_uat_runs"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    environment: Mapped[str] = mapped_column(String(24), nullable=False, default="uat", index=True)
    provider_mode: Mapped[str] = mapped_column(String(40), nullable=False, default="mock")
    status: Mapped[str] = mapped_column(String(24), nullable=False, default="in_progress")
    started_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False, index=True
    )
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    operator_platform_admin_id: Mapped[str | None] = mapped_column(
        ForeignKey("platform_admin_memberships.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    evidence_summary_json: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )

    operator_platform_admin: Mapped[Any | None] = relationship("PlatformAdminMembership")


class PineLabsUATScenarioEvidence(Base):
    __tablename__ = "pine_labs_uat_scenario_evidence"
    __table_args__ = (
        UniqueConstraint("run_id", "scenario_code", name="uq_pine_labs_uat_run_scenario"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    run_id: Mapped[str] = mapped_column(
        ForeignKey("pine_labs_uat_runs.id", ondelete="CASCADE"),
        nullable=False,
    )
    scenario_code: Mapped[str] = mapped_column(String(80), nullable=False, index=True)
    required: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True,
        server_default=true(),
    )
    result_status: Mapped[str] = mapped_column(String(24), nullable=False, default="pending")
    provider_order_id: Mapped[str | None] = mapped_column(String(255), nullable=True, index=True)
    provider_payment_id: Mapped[str | None] = mapped_column(String(255), nullable=True, index=True)
    webhook_id: Mapped[str | None] = mapped_column(String(255), nullable=True, index=True)
    webhook_timestamp: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    observed_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False, index=True
    )
    redacted_payload_json: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    operator_notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    attachment_refs_json: Mapped[list | None] = mapped_column(JSON, nullable=True)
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

    run: Mapped[PineLabsUATRun] = relationship()
    created_by_platform_admin: Mapped[Any | None] = relationship(
        "PlatformAdminMembership",
        foreign_keys=[created_by_platform_admin_id],
    )


class PineLabsProductionActivationDecision(Base):
    __tablename__ = "pine_labs_production_activation_decisions"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    run_id: Mapped[str | None] = mapped_column(
        ForeignKey("pine_labs_uat_runs.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    decision: Mapped[str] = mapped_column(String(24), nullable=False, index=True)
    blocked: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True,
        server_default=true(),
    )
    missing_scenarios_json: Mapped[list] = mapped_column(JSON, nullable=False, default=list)
    founder_go_no_go: Mapped[str | None] = mapped_column(String(24), nullable=True)
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    decided_by_platform_admin_id: Mapped[str | None] = mapped_column(
        ForeignKey("platform_admin_memberships.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    decided_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False, index=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )

    run: Mapped[PineLabsUATRun | None] = relationship()
    decided_by_platform_admin: Mapped[Any | None] = relationship("PlatformAdminMembership")


class BillingSettlementImport(Base):
    __tablename__ = "billing_settlement_imports"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    provider: Mapped[str] = mapped_column(String(40), nullable=False, default="pine_labs_plural")
    source_filename: Mapped[str | None] = mapped_column(String(255), nullable=True)
    settlement_period_start: Mapped[date | None] = mapped_column(Date, nullable=True)
    settlement_period_end: Mapped[date | None] = mapped_column(Date, nullable=True)
    status: Mapped[str] = mapped_column(String(24), nullable=False, default="imported", index=True)
    row_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    matched_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    exception_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    imported_by_platform_admin_id: Mapped[str | None] = mapped_column(
        ForeignKey("platform_admin_memberships.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    imported_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False, index=True
    )
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    metadata_json: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )

    imported_by_platform_admin: Mapped[Any | None] = relationship("PlatformAdminMembership")


class BillingSettlementRow(Base):
    __tablename__ = "billing_settlement_rows"
    __table_args__ = (
        UniqueConstraint("settlement_import_id", "row_hash", name="uq_settlement_import_row_hash"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    settlement_import_id: Mapped[str] = mapped_column(
        ForeignKey("billing_settlement_imports.id", ondelete="CASCADE"),
        nullable=False,
    )
    row_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    provider: Mapped[str] = mapped_column(String(40), nullable=False, default="pine_labs_plural")
    provider_order_id: Mapped[str | None] = mapped_column(String(255), nullable=True, index=True)
    provider_payment_id: Mapped[str | None] = mapped_column(String(255), nullable=True, index=True)
    payment_order_id: Mapped[str | None] = mapped_column(
        ForeignKey("billing_payment_orders.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    settlement_status: Mapped[str] = mapped_column(String(40), nullable=False, default="received")
    reconciliation_status: Mapped[str] = mapped_column(
        String(40), nullable=False, default="unmatched", index=True
    )
    amount_minor: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    provider_fee_minor: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    tax_minor: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    net_settlement_minor: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    currency: Mapped[str] = mapped_column(String(8), nullable=False, default="INR")
    settled_on: Mapped[date | None] = mapped_column(Date, nullable=True)
    raw_row_json: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )

    settlement_import: Mapped[BillingSettlementImport] = relationship()
    payment_order: Mapped[BillingPaymentOrder | None] = relationship()


class BillingReconciliationException(Base):
    __tablename__ = "billing_reconciliation_exceptions"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    settlement_import_id: Mapped[str | None] = mapped_column(
        ForeignKey("billing_settlement_imports.id", ondelete="CASCADE"),
        nullable=True,
        index=True,
    )
    settlement_row_id: Mapped[str | None] = mapped_column(
        ForeignKey("billing_settlement_rows.id", ondelete="CASCADE"),
        nullable=True,
        index=True,
    )
    payment_order_id: Mapped[str | None] = mapped_column(
        ForeignKey("billing_payment_orders.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    exception_type: Mapped[str] = mapped_column(String(60), nullable=False, index=True)
    severity: Mapped[str] = mapped_column(String(24), nullable=False, default="warning")
    status: Mapped[str] = mapped_column(String(24), nullable=False, default="open", index=True)
    amount_delta_minor: Mapped[int | None] = mapped_column(Integer, nullable=True)
    details_json: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    resolved_by_platform_admin_id: Mapped[str | None] = mapped_column(
        ForeignKey("platform_admin_memberships.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    resolved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False, index=True
    )

    settlement_import: Mapped[BillingSettlementImport | None] = relationship()
    settlement_row: Mapped[BillingSettlementRow | None] = relationship()
    payment_order: Mapped[BillingPaymentOrder | None] = relationship()
    resolved_by_platform_admin: Mapped[Any | None] = relationship("PlatformAdminMembership")


class BillingRefundRecord(Base):
    __tablename__ = "billing_refund_records"
    __table_args__ = (
        UniqueConstraint("provider", "provider_refund_id", name="uq_billing_refund_provider_id"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    provider: Mapped[str] = mapped_column(String(40), nullable=False, default="pine_labs_plural")
    provider_refund_id: Mapped[str | None] = mapped_column(String(255), nullable=True, index=True)
    provider_order_id: Mapped[str | None] = mapped_column(String(255), nullable=True, index=True)
    payment_order_id: Mapped[str | None] = mapped_column(
        ForeignKey("billing_payment_orders.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    company_id: Mapped[str | None] = mapped_column(
        ForeignKey("companies.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    subscription_id: Mapped[str | None] = mapped_column(
        ForeignKey("billing_subscriptions.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    status: Mapped[str] = mapped_column(String(32), nullable=False, default="recorded", index=True)
    reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    amount_minor: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    provider_fee_minor: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    tax_reversal_minor: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    currency: Mapped[str] = mapped_column(String(8), nullable=False, default="INR")
    requested_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    processed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    payload_json: Mapped[dict | None] = mapped_column(JSON, nullable=True)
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

    payment_order: Mapped[BillingPaymentOrder | None] = relationship()
    company: Mapped[Any | None] = relationship("Company")
    subscription: Mapped[BillingSubscription | None] = relationship()
    created_by_platform_admin: Mapped[Any | None] = relationship(
        "PlatformAdminMembership",
        foreign_keys=[created_by_platform_admin_id],
    )


class BillingCreditNote(Base):
    __tablename__ = "billing_credit_notes"
    __table_args__ = (UniqueConstraint("credit_note_number", name="uq_billing_credit_note_number"),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    subscription_id: Mapped[str | None] = mapped_column(
        ForeignKey("billing_subscriptions.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    payment_order_id: Mapped[str | None] = mapped_column(
        ForeignKey("billing_payment_orders.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    refund_record_id: Mapped[str | None] = mapped_column(
        ForeignKey("billing_refund_records.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    credit_note_number: Mapped[str] = mapped_column(String(80), nullable=False)
    status: Mapped[str] = mapped_column(String(32), nullable=False, default="issued", index=True)
    reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    amount_minor: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    tax_amount_minor: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    tds_adjustment_minor: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    currency: Mapped[str] = mapped_column(String(8), nullable=False, default="INR")
    issued_on: Mapped[date] = mapped_column(Date, nullable=False)
    attachment_storage_key: Mapped[str | None] = mapped_column(String(500), nullable=True)
    metadata_json: Mapped[dict | None] = mapped_column(JSON, nullable=True)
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

    company: Mapped[Any] = relationship("Company")
    subscription: Mapped[BillingSubscription | None] = relationship()
    payment_order: Mapped[BillingPaymentOrder | None] = relationship()
    refund_record: Mapped[BillingRefundRecord | None] = relationship()
    created_by_platform_admin: Mapped[Any | None] = relationship("PlatformAdminMembership")


class BillingChargebackDispute(Base):
    __tablename__ = "billing_chargeback_disputes"
    __table_args__ = (
        UniqueConstraint("provider", "provider_dispute_id", name="uq_billing_dispute_provider_id"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    provider: Mapped[str] = mapped_column(String(40), nullable=False, default="pine_labs_plural")
    provider_dispute_id: Mapped[str | None] = mapped_column(String(255), nullable=True, index=True)
    provider_order_id: Mapped[str | None] = mapped_column(String(255), nullable=True, index=True)
    payment_order_id: Mapped[str | None] = mapped_column(
        ForeignKey("billing_payment_orders.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    company_id: Mapped[str | None] = mapped_column(
        ForeignKey("companies.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    status: Mapped[str] = mapped_column(String(32), nullable=False, default="open", index=True)
    reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    amount_minor: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    provider_fee_minor: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    currency: Mapped[str] = mapped_column(String(8), nullable=False, default="INR")
    opened_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    resolved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    payload_json: Mapped[dict | None] = mapped_column(JSON, nullable=True)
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

    payment_order: Mapped[BillingPaymentOrder | None] = relationship()
    company: Mapped[Any | None] = relationship("Company")
    created_by_platform_admin: Mapped[Any | None] = relationship("PlatformAdminMembership")


class BillingProviderFeeReconciliation(Base):
    __tablename__ = "billing_provider_fee_reconciliations"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    provider: Mapped[str] = mapped_column(String(40), nullable=False, default="pine_labs_plural")
    settlement_row_id: Mapped[str | None] = mapped_column(
        ForeignKey("billing_settlement_rows.id", ondelete="CASCADE"),
        nullable=True,
        index=True,
    )
    payment_order_id: Mapped[str | None] = mapped_column(
        ForeignKey("billing_payment_orders.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    expected_fee_minor: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    actual_fee_minor: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    delta_minor: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    currency: Mapped[str] = mapped_column(String(8), nullable=False, default="INR")
    status: Mapped[str] = mapped_column(String(24), nullable=False, default="open", index=True)
    evidence_json: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False, index=True
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )

    settlement_row: Mapped[BillingSettlementRow | None] = relationship()
    payment_order: Mapped[BillingPaymentOrder | None] = relationship()


class BillingTDSReconciliationRow(Base):
    __tablename__ = "billing_tds_reconciliation_rows"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str | None] = mapped_column(
        ForeignKey("companies.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    subscription_id: Mapped[str | None] = mapped_column(
        ForeignKey("billing_subscriptions.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    invoice_id: Mapped[str | None] = mapped_column(
        ForeignKey("billing_manual_invoices.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    credit_note_id: Mapped[str | None] = mapped_column(
        ForeignKey("billing_credit_notes.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    payer_name: Mapped[str | None] = mapped_column(String(255), nullable=True)
    payer_pan: Mapped[str | None] = mapped_column(String(20), nullable=True)
    certificate_number: Mapped[str | None] = mapped_column(String(120), nullable=True)
    financial_year: Mapped[str | None] = mapped_column(String(20), nullable=True, index=True)
    gross_amount_minor: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    tds_deducted_minor: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    tds_deposited_minor: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    currency: Mapped[str] = mapped_column(String(8), nullable=False, default="INR")
    status: Mapped[str] = mapped_column(String(24), nullable=False, default="open", index=True)
    evidence_ref: Mapped[str | None] = mapped_column(String(500), nullable=True)
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_by_platform_admin_id: Mapped[str | None] = mapped_column(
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

    company: Mapped[Any | None] = relationship("Company")
    subscription: Mapped[BillingSubscription | None] = relationship()
    invoice: Mapped[BillingManualInvoice | None] = relationship()
    credit_note: Mapped[BillingCreditNote | None] = relationship()
    created_by_platform_admin: Mapped[Any | None] = relationship("PlatformAdminMembership")


class BillingOveragePolicy(Base):
    __tablename__ = "billing_overage_policies"
    __table_args__ = (UniqueConstraint("company_id", name="uq_billing_overage_policies_company"),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=False,
    )
    overage_allowed: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False,
        server_default=false(),
    )
    unit_prices_json: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    cap_amount_minor: Mapped[int | None] = mapped_column(Integer, nullable=True)
    currency: Mapped[str] = mapped_column(String(8), nullable=False, default="INR")
    starts_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    ends_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    approved_by_platform_admin_id: Mapped[str | None] = mapped_column(
        ForeignKey("platform_admin_memberships.id", ondelete="SET NULL"),
        nullable=True,
            index=True,
)
    reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )


class ProviderCostProfile(Base):
    __tablename__ = "provider_cost_profiles"
    __table_args__ = (
        CheckConstraint(
            "unit_amount_minor IS NOT NULL OR unit_amount_bps IS NOT NULL",
            name="ck_provider_cost_profiles_amount_present",
        ),
        Index(
            "ix_provider_cost_profiles_lookup",
            "category",
            "provider",
            "currency",
            "effective_from",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    category: Mapped[str] = mapped_column(String(40), nullable=False)
    provider: Mapped[str] = mapped_column(String(80), nullable=False, default="default", index=True)
    currency: Mapped[str] = mapped_column(String(8), nullable=False, default="INR", index=True)
    unit_amount_minor: Mapped[int | None] = mapped_column(Integer, nullable=True)
    unit_amount_bps: Mapped[int | None] = mapped_column(Integer, nullable=True)
    unit_label: Mapped[str | None] = mapped_column(String(80), nullable=True)
    effective_from: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False, index=True
    )
    effective_until: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    status: Mapped[str] = mapped_column(String(24), nullable=False, default="active", index=True)
    source: Mapped[str | None] = mapped_column(String(160), nullable=True)
    tax_fee_notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    cost_basis: Mapped[str] = mapped_column(String(24), nullable=False, default="estimated")
    confidence_level: Mapped[str] = mapped_column(String(24), nullable=False, default="low")
    evidence_ref: Mapped[str | None] = mapped_column(String(500), nullable=True)
    founder_approval_status: Mapped[str] = mapped_column(
        String(24), nullable=False, default="pending"
    )
    approved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    approved_by_platform_admin_id: Mapped[str | None] = mapped_column(
        ForeignKey("platform_admin_memberships.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)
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

    created_by_platform_admin: Mapped[Any | None] = relationship(
        "PlatformAdminMembership",
        foreign_keys=[created_by_platform_admin_id],
    )
    approved_by_platform_admin: Mapped[Any | None] = relationship(
        "PlatformAdminMembership",
        foreign_keys=[approved_by_platform_admin_id],
    )


class BillingMarginSimulation(Base):
    __tablename__ = "billing_margin_simulations"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    scenario_name: Mapped[str | None] = mapped_column(String(160), nullable=True)
    plan_code: Mapped[str | None] = mapped_column(String(80), nullable=True, index=True)
    scenario_code: Mapped[str | None] = mapped_column(String(80), nullable=True, index=True)
    currency: Mapped[str] = mapped_column(String(8), nullable=False, default="INR", index=True)
    input_json: Mapped[dict] = mapped_column(JSON, nullable=False)
    result_json: Mapped[dict] = mapped_column(JSON, nullable=False)
    warnings_json: Mapped[list] = mapped_column(JSON, nullable=False, default=list)
    minimum_gross_margin_bps: Mapped[int] = mapped_column(Integer, nullable=False, default=7000)
    uses_unapproved_estimated_costs: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True,
        server_default=true(),
    )
    readiness_blocked: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True,
        server_default=true(),
    )
    founder_approval_status: Mapped[str] = mapped_column(
        String(24), nullable=False, default="pending"
    )
    approved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    approved_by_platform_admin_id: Mapped[str | None] = mapped_column(
        ForeignKey("platform_admin_memberships.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    run_by_platform_admin_id: Mapped[str | None] = mapped_column(
        ForeignKey("platform_admin_memberships.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False, index=True
    )

    run_by_platform_admin: Mapped[Any | None] = relationship(
        "PlatformAdminMembership",
        foreign_keys=[run_by_platform_admin_id],
    )
    approved_by_platform_admin: Mapped[Any | None] = relationship(
        "PlatformAdminMembership",
        foreign_keys=[approved_by_platform_admin_id],
    )


class PaymentWebhookEvent(Base):
    __tablename__ = "payment_webhook_events"
    __table_args__ = (
        UniqueConstraint(
            "provider", "provider_event_id", name="uq_payment_webhook_event_idempotency"
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    provider: Mapped[str] = mapped_column(String(40), nullable=False)
    provider_event_id: Mapped[str | None] = mapped_column(String(255), nullable=True, index=True)
    webhook_id: Mapped[str | None] = mapped_column(String(255), nullable=True, index=True)
    webhook_timestamp: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    provider_order_id: Mapped[str | None] = mapped_column(String(255), nullable=True, index=True)
    provider_payment_id: Mapped[str | None] = mapped_column(String(255), nullable=True, index=True)
    provider_subscription_id: Mapped[str | None] = mapped_column(
        String(255), nullable=True, index=True
    )
    event_type: Mapped[str | None] = mapped_column(String(120), nullable=True)
    signature: Mapped[str | None] = mapped_column(String(500), nullable=True)
    payload_json: Mapped[str] = mapped_column(Text, nullable=False)
    processing_status: Mapped[str] = mapped_column(String(24), nullable=False, default="received")
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        nullable=False,
    )


class ReportArtifact(Base):
    """Immutable neutral business-report artifact used for client publication."""

    __tablename__ = "report_artifacts"
    __table_args__ = (
        ForeignKeyConstraint(
            ["generated_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_report_artifact_generator_company",
            ondelete="NO ACTION",
        ),
        ForeignKeyConstraint(
            ["approved_by_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_report_artifact_approver_company",
            ondelete="NO ACTION",
        ),
        UniqueConstraint("id", "company_id", name="uq_report_artifact_id_company"),
        UniqueConstraint(
            "company_id", "snapshot_sha256", name="uq_report_artifact_company_snapshot"
        ),
        CheckConstraint("length(snapshot_sha256) = 64", name="ck_report_artifact_sha256"),
        CheckConstraint("row_count >= 0", name="ck_report_artifact_row_count"),
        CheckConstraint(
            "audience = 'client_portal'",
            name="ck_report_artifact_client_portal_audience",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"), nullable=False
    )
    report_kind: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    schema_version: Mapped[str] = mapped_column(String(80), nullable=False)
    audience: Mapped[str] = mapped_column(
        String(32), nullable=False, default="client_portal", server_default="client_portal"
    )
    confidentiality: Mapped[str] = mapped_column(String(32), nullable=False)
    filters_json: Mapped[dict] = mapped_column(JSON, nullable=False)
    freshness_json: Mapped[dict] = mapped_column(JSON, nullable=False)
    summary_json: Mapped[dict] = mapped_column(JSON, nullable=False)
    rows_json: Mapped[list] = mapped_column(JSON, nullable=False)
    exclusions_json: Mapped[list] = mapped_column(JSON, nullable=False, default=list)
    source_versions_json: Mapped[dict] = mapped_column(JSON, nullable=False, default=dict)
    row_count: Mapped[int] = mapped_column(Integer, nullable=False)
    truncated: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False,
        server_default=false(),
    )
    snapshot_sha256: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    generated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    generated_by_membership_id: Mapped[str | None] = mapped_column(
        String(36), nullable=True
    )
    generated_by_label_snapshot: Mapped[str] = mapped_column(String(255), nullable=False)
    approved_by_membership_id: Mapped[str | None] = mapped_column(
        String(36), nullable=True
    )
    approved_by_label_snapshot: Mapped[str] = mapped_column(String(255), nullable=False)
    approved_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )


class ApiIdempotencyRecord(Base):
    """Shared HTTP mutation replay record.

    The record retains only a canonical request digest and a stable result
    reference.  Response bodies, uploaded bytes, and other confidential request
    content do not belong in this table.
    """

    __tablename__ = "api_idempotency_records"
    __table_args__ = (
        ForeignKeyConstraint(
            ["actor_membership_id", "actor_company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_api_idempotency_actor_company",
            ondelete="SET NULL",
        ),
        UniqueConstraint("id", "company_id", name="uq_api_idempotency_id_company"),
        UniqueConstraint(
            "company_id",
            "actor_scope",
            "http_method",
            "operation",
            "idempotency_key",
            name="uq_api_idempotency_scope_key",
        ),
        Index(
            "ix_api_idempotency_scope_lookup",
            "company_id",
            "actor_scope",
            "operation",
            "idempotency_key",
        ),
        Index("ix_api_idempotency_expiry", "expires_at", "state"),
        Index(
            "ix_api_idempotency_actor_membership",
            "actor_membership_id",
            "actor_company_id",
            "created_at",
        ),
        Index(
            "ix_api_idempotency_actor_company",
            "actor_company_id",
            "actor_membership_id",
        ),
        CheckConstraint(
            "state IN ('processing', 'completed', 'failed')",
            name="ck_api_idempotency_state",
        ),
        CheckConstraint(
            "length(request_hash) = 64",
            name="ck_api_idempotency_request_hash_length",
        ),
        CheckConstraint(
            "claim_generation > 0",
            name="ck_api_idempotency_claim_generation_positive",
        ),
        CheckConstraint(
            "expires_at > created_at",
            name="ck_api_idempotency_expiry_after_create",
        ),
        CheckConstraint(
            "(actor_membership_id IS NULL AND actor_company_id IS NULL) OR "
            "(actor_membership_id IS NOT NULL AND actor_company_id = company_id)",
            name="ck_api_idempotency_actor_company",
        ),
        CheckConstraint(
            "(state = 'processing' AND claim_token IS NOT NULL AND "
            "claim_expires_at IS NOT NULL AND finished_at IS NULL) OR "
            "(state IN ('completed', 'failed') AND claim_token IS NULL AND "
            "claim_expires_at IS NULL AND finished_at IS NOT NULL)",
            name="ck_api_idempotency_claim_state",
        ),
        CheckConstraint(
            "response_status IS NULL OR response_status BETWEEN 100 AND 599",
            name="ck_api_idempotency_response_status",
        ),
        CheckConstraint(
            "(result_type IS NULL AND result_id IS NULL) OR "
            "(result_type IS NOT NULL AND result_id IS NOT NULL)",
            name="ck_api_idempotency_result_reference",
        ),
        CheckConstraint(
            "state <> 'completed' OR response_status IS NOT NULL",
            name="ck_api_idempotency_completed_response",
        ),
        CheckConstraint(
            "(actor_scope LIKE 'membership:%' OR actor_scope LIKE 'system:%') "
            "AND actor_scope NOT IN ('membership:', 'system:')",
            name="ck_api_idempotency_actor_scope_kind",
        ),
        CheckConstraint(
            "actor_membership_id IS NULL OR actor_scope = 'membership:' || actor_membership_id",
            name="ck_api_idempotency_actor_scope_membership",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="RESTRICT"), nullable=False
    )
    actor_scope: Mapped[str] = mapped_column(String(160), nullable=False)
    actor_membership_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    actor_company_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    http_method: Mapped[str] = mapped_column(String(12), nullable=False)
    operation: Mapped[str] = mapped_column(String(160), nullable=False)
    idempotency_key: Mapped[str] = mapped_column(String(200), nullable=False)
    request_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    state: Mapped[str] = mapped_column(
        String(16), nullable=False, default=ApiIdempotencyState.PROCESSING
    )
    claim_token: Mapped[str | None] = mapped_column(String(64), nullable=True)
    claim_generation: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    claim_expires_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    response_status: Mapped[int | None] = mapped_column(Integer, nullable=True)
    result_type: Mapped[str | None] = mapped_column(String(80), nullable=True)
    result_id: Mapped[str | None] = mapped_column(String(160), nullable=True)
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow, onupdate=utcnow
    )


class BillingSellerProfile(Base):
    """Persisted CaseOps seller legal & GST entity for SaaS tax invoices."""

    __tablename__ = "billing_seller_profiles"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    legal_name: Mapped[str] = mapped_column(String(255), nullable=False)
    trade_name: Mapped[str] = mapped_column(String(160), nullable=False, default="CaseOps")
    gstin: Mapped[str] = mapped_column(String(20), nullable=False)
    pan: Mapped[str | None] = mapped_column(String(20), nullable=True)
    state_name: Mapped[str] = mapped_column(String(80), nullable=False)
    state_code: Mapped[str] = mapped_column(String(4), nullable=False)
    sac_code: Mapped[str] = mapped_column(String(16), nullable=False, default="998314")
    registered_address: Mapped[str] = mapped_column(Text, nullable=False)
    billing_email: Mapped[str] = mapped_column(String(320), nullable=False)
    is_active: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, server_default=true()
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )


class BillingInvoiceSequence(Base):
    """Gapless financial-year sequence for SaaS tax invoices and payment receipts."""

    __tablename__ = "billing_invoice_sequences"
    __table_args__ = (
        UniqueConstraint("doc_kind", "financial_year", name="uq_billing_invoice_seq_kind_fy"),
        CheckConstraint(
            "doc_kind IN ('invoice', 'receipt')",
            name="ck_billing_invoice_sequences_doc_kind",
        ),
        CheckConstraint(
            "last_number >= 0",
            name="ck_billing_invoice_sequences_last_number_nonneg",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    doc_kind: Mapped[str] = mapped_column(String(24), nullable=False)
    financial_year: Mapped[str] = mapped_column(String(16), nullable=False)
    last_number: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default=text("0")
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )


class BillingWalletLedger(Base):
    """Atomic double-entry INR prepaid wallet ledger with timestamped usage narration."""

    __tablename__ = "billing_wallet_ledger"
    __table_args__ = (
        CheckConstraint(
            "entry_type IN ('wallet_topup', 'usage_debit', 'invoice_settlement', "
            "'manual_credit', 'refund_credit', 'adjustment')",
            name="ck_billing_wallet_ledger_entry_type",
        ),
        CheckConstraint(
            "direction IN ('credit', 'debit')",
            name="ck_billing_wallet_ledger_direction",
        ),
        CheckConstraint(
            "balance_after_minor >= 0",
            name="ck_billing_wallet_ledger_balance_nonneg",
        ),
        Index(
            "ix_billing_wallet_ledger_company_created_id",
            "company_id",
            "created_at",
            "id",
        ),
        ForeignKeyConstraint(
            ["actor_membership_id", "company_id"],
            ["company_memberships.id", "company_memberships.company_id"],
            name="fk_billing_wallet_ledger_actor_membership_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        ForeignKeyConstraint(
            ["matter_id", "company_id"],
            ["matters.id", "matters.company_id"],
            name="fk_billing_wallet_ledger_matter_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        ForeignKeyConstraint(
            ["tracked_case_id", "company_id"],
            ["tracked_cases.id", "tracked_cases.company_id"],
            name="fk_billing_wallet_ledger_tracked_case_company",
            match="SIMPLE",
            deferrable=True,
            initially="DEFERRED",
        ),
        Index(
            "ix_fk_billing_wallet_ledger_actor_membership_company",
            "actor_membership_id",
            "company_id",
        ),
        Index(
            "ix_fk_billing_wallet_ledger_matter_company",
            "matter_id",
            "company_id",
        ),
        Index(
            "ix_fk_billing_wallet_ledger_tracked_case_company",
            "tracked_case_id",
            "company_id",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    company_id: Mapped[str] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"),
        nullable=False,
    )
    billing_account_id: Mapped[str | None] = mapped_column(
        ForeignKey("billing_accounts.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    subscription_id: Mapped[str | None] = mapped_column(
        ForeignKey("billing_subscriptions.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    entry_type: Mapped[str] = mapped_column(
        String(32),
        nullable=False,
        default=BillingWalletEntryType.USAGE_DEBIT,
        index=True,
    )
    direction: Mapped[str] = mapped_column(String(16), nullable=False, index=True)
    amount_minor: Mapped[int] = mapped_column(Integer, nullable=False)
    balance_after_minor: Mapped[int] = mapped_column(Integer, nullable=False)
    currency: Mapped[str] = mapped_column(String(8), nullable=False, default="INR")
    narration: Mapped[str] = mapped_column(String(500), nullable=False)
    category: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    feature_key: Mapped[str | None] = mapped_column(String(80), nullable=True)
    provider_key: Mapped[str | None] = mapped_column(String(80), nullable=True)
    quantity: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    unit: Mapped[str] = mapped_column(String(40), nullable=False, default="unit")
    actor_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("company_memberships.id", ondelete="SET NULL"),
        nullable=True,
    )
    matter_id: Mapped[str | None] = mapped_column(
        ForeignKey("matters.id", ondelete="SET NULL"),
        nullable=True,
    )
    tracked_case_id: Mapped[str | None] = mapped_column(
        ForeignKey("tracked_cases.id", ondelete="SET NULL"),
        nullable=True,
    )
    payment_order_id: Mapped[str | None] = mapped_column(
        ForeignKey("billing_payment_orders.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    invoice_id: Mapped[str | None] = mapped_column(
        ForeignKey("billing_manual_invoices.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    reference_code: Mapped[str | None] = mapped_column(String(120), nullable=True, index=True)
    metadata_json: Mapped[dict | None] = mapped_column(jsonb_type(), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )


__all__ = [
    "ApiIdempotencyRecord",
    "BillingAccount",
    "BillingAdminNote",
    "BillingChargebackDispute",
    "BillingCheckoutSession",
    "BillingCoupon",
    "BillingCouponRedemption",
    "BillingCreditLedger",
    "BillingCreditNote",
    "BillingDocumentVerification",
    "BillingEnrollment",
    "BillingInvoiceSequence",
    "BillingManualInvoice",
    "BillingMarginSimulation",
    "BillingOveragePolicy",
    "BillingPaymentOrder",
    "BillingPlanEntitlement",
    "BillingPlanPrice",
    "BillingPlanVersion",
    "BillingProfitRollup",
    "BillingProviderEvent",
    "BillingProviderFeeReconciliation",
    "BillingReconciliationException",
    "BillingRefundRecord",
    "BillingSellerProfile",
    "BillingSettlementImport",
    "BillingSettlementRow",
    "BillingSubscription",
    "BillingSubscriptionItem",
    "BillingTDSReconciliationRow",
    "BillingUsageAttribution",
    "BillingUsageEvent",
    "BillingUsageRollup",
    "BillingWalletLedger",
    "CompanyDocumentBranding",
    "CompanyProviderSpendPolicy",
    "PaymentWebhookEvent",
    "PineLabsProductionActivationDecision",
    "PineLabsUATRun",
    "PineLabsUATScenarioEvidence",
    "ProviderCostProfile",
    "ProviderSpendReservation",
    "ReportArtifact",
]
