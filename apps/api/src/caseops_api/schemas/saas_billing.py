from __future__ import annotations

from datetime import date, datetime
from typing import Any, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, EmailStr, Field, field_validator, model_validator

from caseops_api.services.field_validation import (
    validate_person_or_org_name,
    validate_workspace_slug,
)

BillingInterval = Literal["month", "year", "one_time", "custom"]
CheckoutType = Literal[
    "new_subscription",
    "renewal",
    "upgrade",
    "topup",
    "addon",
    "manual_invoice",
    "wallet_topup",
    "subscription_mandate",
]
BillingModeLiteral = Literal["subscription", "prepaid_wallet", "hybrid"]
MandateActionLiteral = Literal["pause", "resume", "cancel", "sync"]


class BillingPriceRecord(BaseModel):
    id: str
    amount_minor: int | None
    currency: str
    interval: str
    tax_behavior: str
    tax_rate_bps: int


class BillingPlanRecord(BaseModel):
    id: str
    plan_code: str
    version: str
    segment: str
    display_name: str
    description: str | None
    publicly_visible: bool
    trial_eligible: bool
    prices: list[BillingPriceRecord]
    entitlements: dict[str, Any]
    # Base-plan segments an add-on is sold on; null means every plan.
    eligible_segments: list[str] | None = None


class BillingPlansResponse(BaseModel):
    version: str
    plans: list[BillingPlanRecord]
    add_ons: list[BillingPlanRecord]


class BillingAccountRecord(BaseModel):
    id: str
    company_id: str
    billing_email: str | None
    billing_name: str | None
    billing_phone: str | None
    gstin: str | None
    pan: str | None = None
    billing_state: str | None = None
    billing_state_code: str | None = None
    billing_address: dict[str, Any] | None
    tax_treatment: str | None
    wallet_balance_minor: int = 0
    billing_mode: str = "subscription"
    low_balance_alert_minor: int = 25000


class BillingAccountUpdateRequest(BaseModel):
    billing_name: str | None = Field(default=None, max_length=255)
    billing_email: EmailStr | None = None
    billing_phone: str | None = Field(default=None, max_length=40)
    gstin: str | None = Field(default=None, max_length=20)
    pan: str | None = Field(default=None, max_length=20)
    billing_state: str | None = Field(default=None, max_length=80)
    billing_state_code: str | None = Field(default=None, max_length=4)
    billing_address: dict[str, Any] | None = None
    billing_mode: BillingModeLiteral | None = None
    low_balance_alert_minor: int | None = Field(default=None, ge=0, le=50_000_000)


class BillingSubscriptionRecord(BaseModel):
    id: str
    plan_code: str | None
    plan_name: str | None
    status: str
    segment: str
    billing_interval: str
    current_period_start: datetime | None
    current_period_end: datetime | None
    trial_end: datetime | None
    cancel_at_period_end: bool
    externally_billable: bool
    source: str
    provider_subscription_id: str | None = None
    mandate_status: str | None = None
    mandate_payment_mode: str | None = None
    mandate_max_amount_minor: int | None = None
    mandate_next_debit_at: datetime | None = None
    mandate_last_debited_at: datetime | None = None


class BillingUsageSnapshot(BaseModel):
    ai_credits_included: int | None = None
    ai_credits_used: int = 0
    ai_credits_remaining: int | None = None
    topup_credits_available: int = 0
    tracked_cases_used: int = 0
    tracked_cases_limit: int | None = None
    manual_refreshes_used_today: int = 0
    manual_refreshes_limit_daily: int | None = None
    storage_used_bytes: int = 0
    storage_limit_bytes: int | None = None
    users_internal_used: int = 0
    users_internal_limit: int | None = None
    users_viewer_used: int = 0
    users_viewer_limit: int | None = None
    matters_active_used: int = 0
    matters_active_limit: int | None = None


class BillingCurrentResponse(BaseModel):
    billing_account: BillingAccountRecord | None
    subscription: BillingSubscriptionRecord | None
    entitlements: dict[str, Any]
    usage: BillingUsageSnapshot
    payment_provider: dict[str, Any]


class BillingCheckoutRequest(BaseModel):
    plan_code: str | None = None
    interval: BillingInterval = "month"
    checkout_type: CheckoutType = "new_subscription"
    quantity: int = Field(default=1, ge=1, le=1000)
    success_url: str | None = Field(default=None, max_length=1000)
    cancel_url: str | None = Field(default=None, max_length=1000)
    coupon_code: str | None = Field(default=None, max_length=80)
    metadata: dict[str, Any] = Field(default_factory=dict)


class AddOnCheckoutRequest(BaseModel):
    add_on_code: str
    # Recurring add-ons only; omitted means monthly. One-time packs ignore it.
    interval: Literal["month", "year"] | None = None
    quantity: int = Field(default=1, ge=1, le=1000)
    success_url: str | None = Field(default=None, max_length=1000)
    cancel_url: str | None = Field(default=None, max_length=1000)


class WalletTopupRequest(BaseModel):
    """Load INR into the prepaid wallet.

    Amount is GST-exclusive wallet credit; 18% GST is added on top.
    """

    amount_minor: int = Field(ge=10_000, le=50_000_000)
    success_url: str | None = Field(default=None, max_length=1000)
    cancel_url: str | None = Field(default=None, max_length=1000)


class UpiMandateCheckoutRequest(BaseModel):
    plan_code: str = Field(min_length=2, max_length=80)
    interval: Literal["month", "year"] = "month"
    coupon_code: str | None = Field(default=None, max_length=80)
    success_url: str | None = Field(default=None, max_length=1000)
    cancel_url: str | None = Field(default=None, max_length=1000)


class BillingCheckoutResponse(BaseModel):
    id: str
    checkout_type: str
    status: str
    amount_minor: int
    tax_amount_minor: int
    total_amount_minor: int
    currency: str
    provider: str | None
    provider_checkout_url: str | None
    provider_order_id: str | None
    provider_disabled: bool
    next_action: str
    created_at: datetime
    expires_at: datetime | None


class BillingCreditLedgerRecord(BaseModel):
    id: str
    credit_bucket: str
    event_type: str
    delta: int
    balance_after: int
    reason: str | None
    source_object_type: str | None
    source_object_id: str | None
    expires_at: datetime | None
    created_at: datetime


class BillingCreditLedgerResponse(BaseModel):
    rows: list[BillingCreditLedgerRecord]


class WalletLedgerEntryRecord(BaseModel):
    id: str
    entry_type: str
    direction: str
    amount_minor: int
    balance_after_minor: int
    currency: str
    narration: str
    category: str
    feature_key: str | None = None
    provider_key: str | None = None
    quantity: int = 1
    unit: str = "unit"
    actor_name: str | None = None
    matter_reference: str | None = None
    payment_order_id: str | None = None
    invoice_id: str | None = None
    reference_code: str | None = None
    created_at: datetime
    timestamp_ist: str


class BillingWalletLedgerResponse(BaseModel):
    wallet_balance_minor: int
    billing_mode: str
    low_balance_alert_minor: int
    currency: str = "INR"
    credit_rate_minor: int = 100
    total_credited_minor: int = 0
    total_debited_minor: int = 0
    entries: list[WalletLedgerEntryRecord]


class BillingUsageBreakdownRow(BaseModel):
    key: str
    label: str
    quantity: int
    credits: int


class BillingProviderSpendRow(BaseModel):
    provider_key: str
    label: str
    spent_minor: int = Field(ge=0)
    budget_spent_minor: int = Field(ge=0)
    reserved_minor: int = Field(default=0, ge=0)
    budget_scope: Literal["account", "provider"]
    monthly_limit_minor: int | None = Field(default=None, ge=0)
    remaining_minor: int | None = Field(default=None, ge=0)
    unlimited: bool
    currency: str = "INR"
    policy_source: str


class BillingUsageReportResponse(BaseModel):
    period_start: datetime | None
    period_end: datetime | None
    snapshot: BillingUsageSnapshot
    by_feature: list[BillingUsageBreakdownRow]
    by_user: list[BillingUsageBreakdownRow]
    by_matter: list[BillingUsageBreakdownRow]
    by_tracked_case: list[BillingUsageBreakdownRow]
    daily: list[BillingUsageBreakdownRow]
    by_provider: list[BillingProviderSpendRow] = Field(default_factory=list)
    blocked_events: list[BillingUsageBreakdownRow] = []


class BillingInvoiceRecord(BaseModel):
    id: str
    invoice_number: str
    invoice_type: str
    financial_year: str | None = None
    receipt_number: str | None = None
    sac_code: str = "998314"
    place_of_supply: str | None = None
    place_of_supply_code: str | None = None
    amount_minor: int
    tax_amount_minor: int
    cgst_amount_minor: int = 0
    sgst_amount_minor: int = 0
    igst_amount_minor: int = 0
    total_amount_minor: int
    amount_received_minor: int
    tds_deducted_minor: int = 0
    currency: str
    status: str
    issued_on: date | None
    due_on: date | None
    paid_on: date | None
    payment_mode: str | None = None
    payment_reference: str | None = None
    payment_utr: str | None = None
    payment_link_url: str | None = None
    payment_link_expires_at: datetime | None = None
    invoice_emailed_at: datetime | None = None
    receipt_emailed_at: datetime | None = None


class BillingInvoiceListResponse(BaseModel):
    invoices: list[BillingInvoiceRecord]


class InvoicePaymentLinkRequest(BaseModel):
    send_email: bool = True
    force_new: bool = False


class InvoicePaymentLinkResponse(BaseModel):
    invoice_id: str
    invoice_number: str
    checkout_session_id: str | None = None
    payment_link_id: str | None = None
    payment_link_url: str | None = None
    expires_at: datetime | None = None
    amount_due_minor: int
    provider_disabled: bool = False
    emailed: bool = False
    email_error: str | None = None


class InvoiceResendResponse(BaseModel):
    invoice_id: str
    invoice_number: str
    emailed: bool
    email_error: str | None = None
    kind: str


class InvoiceWalletPaymentResponse(BaseModel):
    invoice_id: str
    invoice_number: str
    receipt_number: str | None = None
    status: str
    amount_paid_minor: int
    wallet_balance_minor: int
    ledger_entry_id: str
    emailed: bool = False
    email_error: str | None = None


class BillingPaymentOrderRecord(BaseModel):
    id: str
    checkout_session_id: str | None = None
    checkout_type: str
    merchant_reference: str
    provider_order_id: str | None = None
    provider_payment_id: str | None = None
    status: str
    amount_minor: int
    tax_amount_minor: int
    total_amount_minor: int
    amount_paid_minor: int
    currency: str
    payment_mode: str | None = None
    payment_method_summary: str | None = None
    acquirer_rrn: str | None = None
    client_platform: str = "web"
    invoice_id: str | None = None
    invoice_number: str | None = None
    receipt_number: str | None = None
    paid_at: datetime | None = None
    paid_at_ist: str | None = None
    created_at: datetime
    created_at_ist: str


class BillingPaymentListResponse(BaseModel):
    payments: list[BillingPaymentOrderRecord]


class TaxFilingTotalsRecord(BaseModel):
    invoice_count: int
    credit_note_count: int = 0
    paid_count: int
    pending_count: int
    taxable_total_minor: int
    cgst_total_minor: int
    sgst_total_minor: int
    igst_total_minor: int
    tax_total_minor: int
    grand_total_minor: int
    credit_note_taxable_minor: int = 0
    credit_note_tax_minor: int = 0
    credit_note_total_minor: int = 0
    net_taxable_total_minor: int = 0
    net_cgst_total_minor: int = 0
    net_sgst_total_minor: int = 0
    net_igst_total_minor: int = 0
    net_tax_total_minor: int = 0
    amount_paid_minor: int
    tds_total_minor: int
    outstanding_minor: int


class TaxFilingInvoiceRow(BaseModel):
    id: str
    invoice_number: str
    receipt_number: str | None = None
    financial_year: str
    invoice_type: str
    issued_on: str
    paid_on: str | None = None
    status: str
    sac_code: str
    reverse_charge: str = "No"
    seller_legal_name: str
    seller_gstin: str
    buyer_legal_name: str
    buyer_gstin: str | None = None
    place_of_supply: str | None = None
    place_of_supply_code: str | None = None
    taxable_amount_minor: int
    cgst_amount_minor: int
    sgst_amount_minor: int
    igst_amount_minor: int
    tax_amount_minor: int
    total_amount_minor: int
    amount_received_minor: int
    tds_deducted_minor: int
    payment_mode: str | None = None
    payment_reference: str | None = None
    currency: str = "INR"


class TaxFilingCreditNoteRow(BaseModel):
    id: str
    credit_note_number: str
    financial_year: str
    issued_on: str
    status: str
    reason: str | None = None
    sac_code: str
    taxable_amount_minor: int
    cgst_amount_minor: int
    sgst_amount_minor: int
    igst_amount_minor: int
    tax_amount_minor: int
    total_amount_minor: int
    currency: str = "INR"


class BillingTaxSummaryResponse(BaseModel):
    financial_year: str
    available_financial_years: list[str]
    seller: dict[str, Any]
    buyer: dict[str, Any]
    totals: TaxFilingTotalsRecord
    invoices: list[TaxFilingInvoiceRow]
    credit_notes: list[TaxFilingCreditNoteRow] = Field(default_factory=list)


class TrialStartRequest(BaseModel):
    company_name: str = Field(min_length=2, max_length=255)
    company_slug: str = Field(min_length=2, max_length=80)
    company_type: Literal["law_firm", "corporate_legal", "solo"]
    owner_full_name: str = Field(min_length=2, max_length=255)
    owner_email: EmailStr
    owner_password: str = Field(min_length=12, max_length=128)
    mobile: str | None = Field(default=None, max_length=40)
    gstin: str | None = Field(default=None, max_length=20)
    selected_plan: str | None = Field(default=None, max_length=80)
    source: str = Field(default="pricing_page", max_length=40)
    coupon_code: str | None = Field(default=None, max_length=80)

    @field_validator("company_name")
    @classmethod
    def check_company_name(cls, value: str) -> str:
        result = validate_person_or_org_name(
            value,
            field_label="Firm / organisation name",
            required=True,
            min_length=2,
            max_length=255,
        )
        assert result is not None
        return result

    @field_validator("company_slug")
    @classmethod
    def check_company_slug(cls, value: str) -> str:
        return validate_workspace_slug(value)

    @field_validator("owner_full_name")
    @classmethod
    def check_owner_full_name(cls, value: str) -> str:
        result = validate_person_or_org_name(
            value,
            field_label="Full name",
            required=True,
            min_length=2,
            max_length=255,
        )
        assert result is not None
        return result


class DemoRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    contact_name: str = Field(min_length=2, max_length=255)
    contact_email: EmailStr
    contact_mobile: str | None = Field(default=None, max_length=40)
    company_name: str | None = Field(default=None, max_length=255)
    segment: Literal["solo", "firm", "gc"]
    selected_plan: str | None = Field(default=None, max_length=80)
    notes: str | None = Field(default=None, max_length=4000)
    source: str = Field(default="demo", max_length=40)
    role: Literal[
        "solo_advocate",
        "partner",
        "associate",
        "general_counsel",
        "legal_ops",
        "other",
        "not_specified",
    ] = "not_specified"
    intent: Literal["demo", "pilot", "pricing"] = "demo"
    idempotency_key: UUID | None = None
    privacy_notice_version: Literal["2026-10-09", "2026-10-21"] | None = None

    @model_validator(mode="after")
    def complete_keyed_admission(self) -> DemoRequest:
        if self.idempotency_key is not None:
            if self.role == "not_specified" or self.privacy_notice_version is None:
                raise ValueError("Keyed requests require role and privacy notice version.")
            if self.source not in {
                "demo",
                "pricing_page",
                "homepage",
                "solo_lawyers",
                "law_firms",
                "general_counsels",
                "guide",
                "resource",
            }:
                raise ValueError("Keyed requests require an allowlisted public entry point.")
            if self.notes and len(self.notes) > 1000:
                raise ValueError("Keyed request notes must be at most 1000 characters.")
        return self


class DemoRequestResponse(BaseModel):
    id: str
    status: str


class SubscriptionActionResponse(BaseModel):
    subscription: BillingSubscriptionRecord


class PlatformAdminMeResponse(BaseModel):
    platform_admin: dict[str, Any]


class PlatformOverviewResponse(BaseModel):
    mrr_minor: int
    arr_minor: int
    active_subscriptions: int
    trial_count: int
    failed_payments: int
    gross_revenue_minor: int
    recognized_revenue_minor: int
    total_variable_cost_minor: int
    gross_profit_minor: int
    gross_margin_bps: int | None
    margin_alerts: list[dict[str, Any]]


class PlatformSubscriptionMutation(BaseModel):
    plan_code: str | None = None
    billing_interval: str = "month"
    status: str = "manual_active"
    reason: str = Field(min_length=3, max_length=1000)


class PlatformAddOnMutation(BaseModel):
    add_on_code: str = Field(min_length=1, max_length=80)
    billing_interval: Literal["month", "year"] = "month"
    status: Literal["active", "ended"] = "active"
    reason: str = Field(min_length=3, max_length=1000)


class PlatformReasonRequest(BaseModel):
    reason: str = Field(min_length=3, max_length=1000)


class PlatformGrantCreditsRequest(BaseModel):
    credits: int = Field(gt=0, le=1_000_000)
    reason: str = Field(min_length=3, max_length=1000)


class PlatformWalletAdjustRequest(BaseModel):
    amount_minor: int = Field(ge=-50_000_000, le=50_000_000)
    narration: str = Field(min_length=3, max_length=500)
    reason: str = Field(min_length=3, max_length=1000)

    @field_validator("amount_minor")
    @classmethod
    def _non_zero_amount(cls, value: int) -> int:
        if value == 0:
            raise ValueError("amount_minor must be non-zero.")
        return value


class PlatformManualInvoiceCreateRequest(BaseModel):
    company_id: str
    subscription_id: str | None = None
    invoice_number: str = Field(min_length=2, max_length=80)
    po_number: str | None = Field(default=None, max_length=120)
    amount_minor: int = Field(ge=0)
    tax_amount_minor: int | None = Field(default=None, ge=0)
    due_on: date | None = None
    reason: str = Field(min_length=3, max_length=1000)


class PlatformManualInvoicePaidRequest(BaseModel):
    amount_received_minor: int = Field(ge=0)
    tds_deducted_minor: int = Field(default=0, ge=0)
    payment_reference: str = Field(min_length=2, max_length=255)
    paid_on: date | None = None
    reason: str = Field(min_length=3, max_length=1000)


class PlatformCouponCreateRequest(BaseModel):
    code: str = Field(min_length=2, max_length=80)
    description: str | None = None
    discount_type: Literal["percent", "fixed_amount"]
    discount_value: int = Field(gt=0)
    currency: str | None = "INR"
    duration: Literal["once", "first_period", "repeating", "forever"] = "once"
    duration_periods: int | None = None
    max_redemptions: int | None = None
    valid_until: datetime | None = None
    reason: str = Field(min_length=3, max_length=1000)


class PlatformOveragePolicyRequest(BaseModel):
    overage_allowed: bool
    unit_prices: dict[str, int] = Field(default_factory=dict)
    cap_amount_minor: int | None = Field(default=None, ge=0)
    ends_at: datetime | None = None
    reason: str = Field(min_length=3, max_length=1000)


class PlatformTrialRecord(BaseModel):
    company_id: str
    company_name: str
    company_slug: str
    company_type: str
    is_active: bool
    subscription_id: str
    subscription_status: str
    plan_code: str | None
    trial_start: datetime | None
    trial_end: datetime | None
    trial_expired: bool
    extension_days_used: int
    extension_days_remaining: int
    max_extension_days: int
    can_extend: bool


class PlatformTrialsResponse(BaseModel):
    items: list[PlatformTrialRecord]
    generated_at: datetime
    next_cursor: str | None
    has_more: bool


class PlatformTrialExtendRequest(BaseModel):
    extension_days: int = Field(ge=1, le=90)
    reason: str = Field(min_length=3, max_length=500)


class PlatformSellerProfileRecord(BaseModel):
    id: str
    legal_name: str
    trade_name: str
    gstin: str
    pan: str | None = None
    state_name: str
    state_code: str
    sac_code: str
    registered_address: str
    billing_email: str


class PlatformSellerProfileUpdateRequest(BaseModel):
    legal_name: str = Field(min_length=2, max_length=255)
    trade_name: str = Field(default="CaseOps", min_length=2, max_length=160)
    gstin: str = Field(min_length=15, max_length=20)
    pan: str | None = Field(default=None, max_length=20)
    state_name: str = Field(min_length=2, max_length=80)
    state_code: str | None = Field(default=None, max_length=4)
    sac_code: str = Field(default="998314", min_length=4, max_length=16)
    registered_address: str = Field(min_length=4, max_length=1000)
    billing_email: EmailStr
    reason: str = Field(min_length=3, max_length=500)


class PlatformReconcilePineLabsRequest(BaseModel):
    sync_pending_orders: bool = True
    include_settlements: bool = True
    sync_mandates: bool = True
    send_pending_invoice_links: bool = True
    days_back: int = Field(default=7, ge=1, le=90)
    reason: str = Field(
        default="Manual Pine Labs reconciliation trigger", min_length=3, max_length=500
    )


class PlatformReconcilePineLabsResponse(BaseModel):
    ran_at: str
    pending_orders: dict[str, int]
    settlements: dict[str, int]
    mandates_and_invoices: dict[str, int]


class PlatformResolveExceptionRequest(BaseModel):
    resolution_status: Literal["resolved", "ignored"] = "resolved"
    resolution_notes: str = Field(min_length=3, max_length=1000)


