"""Core SaaS billing account, plan, readiness, credit, and usage primitives.

Extracted as a lower-layer service module so ``saas_wallet_and_invoicing``,
``production_safety``, ``phone_notifications``, and ``saas_billing`` share
foundational billing helpers without cyclic imports.
"""

from __future__ import annotations

import calendar
from datetime import UTC, datetime, timedelta
from decimal import ROUND_HALF_UP, Decimal
from typing import Any
from uuid import uuid4

from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from caseops_api.core.settings import get_settings
from caseops_api.db.models import (
    BillingAccount,
    BillingCheckoutSession,
    BillingCheckoutStatus,
    BillingCoupon,
    BillingCouponRedemption,
    BillingCreditLedger,
    BillingCreditLedgerEventType,
    BillingMandateStatus,
    BillingManualInvoice,
    BillingPaymentOrder,
    BillingPlanPrice,
    BillingPlanVersion,
    BillingProfitRollup,
    BillingSubscription,
    BillingSubscriptionItem,
    BillingSubscriptionStatus,
    BillingUsageAttribution,
    BillingUsageEvent,
    Company,
)
from caseops_api.db.session import serialize_sqlite_writer
from caseops_api.schemas.saas_billing import (
    BillingCheckoutResponse,
    BillingSubscriptionRecord,
)
from caseops_api.services.billing_entitlements import (
    _latest_subscription,
    _to_aware,
    resolve_entitlements,
)
from caseops_api.services.pine_labs import resolve_pine_labs_api_base_url
from caseops_api.services.provider_costs import estimate_payment_gateway_cost_minor
from caseops_api.services.session_context import SessionContext

CATALOG_VERSION = "2026.11.v1"

GRANDFATHERED_PLAN_CODE = "grandfathered_free"


def _now() -> datetime:
    return datetime.now(UTC)


def _period_end(start: datetime, interval: str) -> datetime:
    if interval == "year":
        return start + timedelta(days=365)
    if interval == "one_time":
        return start
    return start + timedelta(days=31)


def _add_months(value: datetime, months: int) -> datetime:
    month_index = value.month - 1 + months
    year = value.year + month_index // 12
    month = month_index % 12 + 1
    day = min(value.day, calendar.monthrange(year, month)[1])
    return value.replace(year=year, month=month, day=day)


def _included_credit_window(
    subscription: BillingSubscription, *, now: datetime
) -> tuple[str, datetime]:
    """Return the idempotency key and expiry of the current included-credit grant.

    Included credits are monthly. A billing period longer than a month (annual
    plans, manual GC contracts) is split into month-long windows anchored on
    the period start, so an annual subscriber receives a grant every month
    rather than once per year. Monthly periods keep their original key.
    """

    period_start = _to_aware(subscription.current_period_start) or _month_window()[0]
    period_end = _to_aware(subscription.current_period_end) or _period_end(
        period_start, subscription.billing_interval
    )
    window_start, window_end = period_start, period_end
    if period_end - period_start > timedelta(days=31):
        moment = min(max(now, period_start), period_end - timedelta(microseconds=1))
        months = (moment.year - period_start.year) * 12 + moment.month - period_start.month
        if _add_months(period_start, months) > moment:
            months -= 1
        window_start = _add_months(period_start, months)
        window_end = min(_add_months(period_start, months + 1), period_end)
    return f"{subscription.id}:{window_start.isoformat()}", window_end


def _month_window(value: datetime | None = None) -> tuple[datetime, datetime]:
    current = value or _now()
    start = datetime(current.year, current.month, 1, tzinfo=UTC)
    if current.month == 12:
        end = datetime(current.year + 1, 1, 1, tzinfo=UTC)
    else:
        end = datetime(current.year, current.month + 1, 1, tzinfo=UTC)
    return start, end


def _get_plan(
    session: Session,
    plan_code: str,
    *,
    version: str = CATALOG_VERSION,
    for_update: bool = False,
) -> BillingPlanVersion:
    statement = (
        select(BillingPlanVersion)
        .options(
            selectinload(BillingPlanVersion.prices),
            selectinload(BillingPlanVersion.entitlements),
        )
        .where(
            BillingPlanVersion.plan_code == plan_code,
            BillingPlanVersion.version == version,
            BillingPlanVersion.status == "active",
        )
    )
    if for_update:
        statement = statement.with_for_update()
    row = session.scalar(statement)
    if row is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Billing plan not found.")
    return row


def _select_price(plan: BillingPlanVersion, interval: str) -> BillingPlanPrice:
    for price in plan.prices:
        if price.interval == interval and price.amount_minor is not None:
            return price
    raise HTTPException(
        status_code=status.HTTP_400_BAD_REQUEST,
        detail="Selected billing interval is not available for this plan.",
    )


def ensure_billing_account(session: Session, company: Company) -> BillingAccount:
    # Lock-free read-only fast path: once a tenant's billing account exists,
    # billing GETs and callers never acquire Company/BillingAccount row locks
    # or serialize SQLite writers.
    existing = session.scalar(select(BillingAccount).where(BillingAccount.company_id == company.id))
    if existing is not None:
        return existing

    # ``FOR UPDATE`` cannot lock an absent row (and SQLite ignores it), so
    # first-time tenant bootstrap serializes on SQLite's writer lock and
    # PostgreSQL's ``FOR NO KEY UPDATE`` on ``Company`` (which serializes
    # concurrent bootstrap writers without blocking ``FOR KEY SHARE`` FK inserts).
    serialize_sqlite_writer(session)
    locked_company_id = session.scalar(
        select(Company.id).where(Company.id == company.id).with_for_update(key_share=True)
    )
    if locked_company_id is None:
        raise RuntimeError("Cannot create a billing account for a missing tenant.")

    account = session.scalar(
        select(BillingAccount)
        .where(BillingAccount.company_id == company.id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if account is None:
        account = BillingAccount(
            company_id=company.id,
            billing_email=company.billing_contact_email or company.primary_contact_email,
            billing_name=company.billing_contact_name or company.name,
        )
        session.add(account)
        session.flush()
    return account


def ensure_grandfathered_subscription(session: Session, company: Company) -> BillingSubscription:
    # Lock-free read-only fast path for already-provisioned tenants.
    subscription = _latest_subscription(session, company.id)
    if subscription is not None:
        return subscription

    # Absent-row bootstrap slow path: serialize first-time subscription creation
    # without taking ``FOR UPDATE`` on ``Company``.
    serialize_sqlite_writer(session)
    locked_company_id = session.scalar(
        select(Company.id).where(Company.id == company.id).with_for_update(key_share=True)
    )
    if locked_company_id is None:
        raise RuntimeError("Cannot create a subscription for a missing tenant.")

    account = ensure_billing_account(session, company)
    subscription = _latest_subscription(session, company.id)
    if subscription is not None:
        return subscription
    plan = _get_plan(session, GRANDFATHERED_PLAN_CODE)
    now = _now()
    subscription = BillingSubscription(
        company_id=company.id,
        billing_account_id=account.id,
        plan_version_id=plan.id,
        status=BillingSubscriptionStatus.MANUAL_ACTIVE,
        segment=plan.segment,
        billing_interval="custom",
        current_period_start=now,
        current_period_end=None,
        source="grandfathered_runtime",
        externally_billable=False,
    )
    session.add(subscription)
    session.flush()
    session.add(
        BillingSubscriptionItem(
            subscription_id=subscription.id,
            item_code=plan.plan_code,
            item_type="base_plan",
            quantity=1,
            amount_minor=0,
            currency="INR",
            interval="custom",
            status="active",
        )
    )
    session.flush()
    return subscription


def _latest_credit_balance(session: Session, company_id: str) -> int:
    row = session.scalar(
        select(BillingCreditLedger)
        .where(BillingCreditLedger.company_id == company_id)
        .order_by(BillingCreditLedger.created_at.desc(), BillingCreditLedger.id.desc())
        .limit(1)
    )
    return int(row.balance_after if row else 0)


def _append_credit_ledger(
    session: Session,
    *,
    company_id: str,
    subscription_id: str | None,
    credit_bucket: str,
    event_type: str,
    delta: int,
    reason: str | None = None,
    source_object_type: str | None = None,
    source_object_id: str | None = None,
    actor_membership_id: str | None = None,
    platform_admin_id: str | None = None,
    expires_at: datetime | None = None,
) -> BillingCreditLedger:
    current_balance = _latest_credit_balance(session, company_id)
    balance_after = current_balance + delta
    if balance_after < 0:
        raise HTTPException(
            status_code=status.HTTP_402_PAYMENT_REQUIRED,
            detail="AI credit balance is insufficient for this action.",
        )
    row = BillingCreditLedger(
        company_id=company_id,
        subscription_id=subscription_id,
        credit_bucket=credit_bucket,
        event_type=event_type,
        delta=delta,
        balance_after=balance_after,
        reason=reason,
        source_object_type=source_object_type,
        source_object_id=source_object_id,
        actor_membership_id=actor_membership_id,
        platform_admin_id=platform_admin_id,
        expires_at=expires_at,
    )
    session.add(row)
    session.flush()
    return row


def grant_included_monthly_credits(
    session: Session,
    *,
    subscription: BillingSubscription,
    entitlements: dict[str, Any] | None = None,
) -> None:
    entitlements = entitlements or resolve_entitlements(session, subscription)
    included = int(entitlements.get("ai_credits_monthly") or 0)
    if included <= 0:
        return
    source_id, period_end = _included_credit_window(subscription, now=_now())
    existing = session.scalar(
        select(BillingCreditLedger.id).where(
            BillingCreditLedger.company_id == subscription.company_id,
            BillingCreditLedger.event_type == BillingCreditLedgerEventType.INCLUDED_MONTHLY_GRANT,
            BillingCreditLedger.source_object_type == "billing_subscription_period",
            BillingCreditLedger.source_object_id == source_id,
        )
    )
    if existing:
        return
    _append_credit_ledger(
        session,
        company_id=subscription.company_id,
        subscription_id=subscription.id,
        credit_bucket="included",
        event_type=BillingCreditLedgerEventType.INCLUDED_MONTHLY_GRANT,
        delta=included,
        reason="Monthly included AI credit grant.",
        source_object_type="billing_subscription_period",
        source_object_id=source_id,
        expires_at=period_end,
    )


def _subscription_record(
    subscription: BillingSubscription | None,
) -> BillingSubscriptionRecord | None:
    if subscription is None:
        return None
    return BillingSubscriptionRecord(
        id=subscription.id,
        plan_code=subscription.plan_version.plan_code if subscription.plan_version else None,
        plan_name=subscription.plan_version.display_name if subscription.plan_version else None,
        status=subscription.status,
        segment=subscription.segment,
        billing_interval=subscription.billing_interval,
        current_period_start=subscription.current_period_start,
        current_period_end=subscription.current_period_end,
        trial_end=subscription.trial_end,
        cancel_at_period_end=subscription.cancel_at_period_end,
        externally_billable=subscription.externally_billable,
        source=subscription.source,
        provider_subscription_id=subscription.provider_subscription_id,
        mandate_status=subscription.mandate_status or BillingMandateStatus.NONE,
        mandate_payment_mode=subscription.mandate_payment_mode,
        mandate_max_amount_minor=subscription.mandate_max_amount_minor,
        mandate_next_debit_at=subscription.mandate_next_debit_at,
        mandate_last_debited_at=subscription.mandate_last_debited_at,
    )


def provider_readiness() -> dict[str, Any]:
    settings = get_settings()
    env = settings.pine_labs_env.strip().lower()
    mock = env == "mock"
    resolved_base_url = resolve_pine_labs_api_base_url(settings)
    has_creds = bool(
        resolved_base_url
        and settings.pine_labs_merchant_id
        and (settings.pine_labs_client_id or settings.pine_labs_api_key)
        and (settings.pine_labs_client_secret or settings.pine_labs_api_secret)
    )
    has_webhook_secret = bool(settings.pine_labs_webhook_secret)
    base_url_lower = (resolved_base_url or "").strip().lower()
    uat_safe_base_url = any(
        marker in base_url_lower
        for marker in ("uat", "sandbox", "test", "staging", "localhost", "127.0.0.1")
    )
    live_safe_base_url = bool(
        base_url_lower.startswith("https://")
        and not any(
            marker in base_url_lower
            for marker in ("uat", "sandbox", "staging", "localhost", "127.0.0.1")
        )
    )
    uat_configured = env == "uat" and has_creds and uat_safe_base_url
    live_env = env in {"prod", "production", "live"}
    live_active = (
        live_env
        and has_creds
        and has_webhook_secret
        and live_safe_base_url
        and settings.pine_labs_live_checkout_enabled
    )
    disabled = (
        not mock
        and not live_active
        and (not uat_configured or env in {"disabled", "off", "false"} or live_env)
    )
    return {
        "provider": "pine_labs_plural",
        "mode": env,
        "configured": has_creds,
        "provider_disabled": disabled,
        "mock": mock,
        "uat_safe": bool(uat_configured),
        "live_mode": bool(live_active),
        "live_checkout_enabled": bool(settings.pine_labs_live_checkout_enabled),
        "webhook_secret_configured": has_webhook_secret,
        "payment_links_enabled": bool(settings.pine_labs_payment_links_enabled),
        "resolved_api_base_url": resolved_base_url,
        "production_activation_blocked": bool(
            (live_env and not live_active)
            or (has_creds and not mock and not uat_configured and not live_active)
        ),
        "subscriptions_enabled": settings.pine_labs_subscriptions_enabled,
        "allowed_payment_methods": list(settings.pine_labs_allowed_payment_methods),
        "wallet_gst_rate_bps": 1800,
    }


def _exact_tax_components(
    amount_minor: int,
    *,
    tax_rate_bps: int,
    tax_behavior: str,
) -> tuple[int, int, int]:
    """Compute (taxable, tax, total) with Decimal ROUND_HALF_UP and even tax so CGST == SGST."""

    amt = max(0, int(amount_minor))
    bps = max(0, int(tax_rate_bps))
    if amt == 0 or bps == 0:
        return amt, 0, amt
    if tax_behavior == "inclusive":
        half_tax = int(
            (Decimal(amt) * Decimal(bps) / Decimal(2 * (10_000 + bps))).quantize(
                Decimal("1"), rounding=ROUND_HALF_UP
            )
        )
        tax = half_tax * 2
        return max(0, amt - tax), tax, amt
    half_tax = int(
        (Decimal(amt) * Decimal(bps) / Decimal(20_000)).quantize(
            Decimal("1"), rounding=ROUND_HALF_UP
        )
    )
    tax = half_tax * 2
    return amt, tax, amt + tax


def _calculate_amounts(price: BillingPlanPrice, quantity: int) -> tuple[int, int, int]:
    amount = int(price.amount_minor or 0) * quantity
    return _exact_tax_components(
        amount,
        tax_rate_bps=price.tax_rate_bps,
        tax_behavior=price.tax_behavior,
    )


def _apply_coupon_if_present(
    session: Session,
    *,
    coupon_code: str | None,
    amount_minor: int,
    tax_rate_bps: int,
    tax_behavior: str,
    company_id: str | None = None,
    plan_code: str | None = None,
    segment: str | None = None,
    currency: str | None = None,
) -> tuple[BillingCoupon | None, int, int, int, int]:
    """Validate an optional coupon code and return (coupon, discount_minor, amount, tax, total)."""

    cleaned = (coupon_code or "").strip().upper()
    if not cleaned:
        taxable, tax, total = _exact_tax_components(
            amount_minor,
            tax_rate_bps=tax_rate_bps,
            tax_behavior=tax_behavior,
        )
        return None, 0, taxable, tax, total
    coupon = session.scalar(select(BillingCoupon).where(BillingCoupon.code == cleaned))
    now = _now()
    if coupon is None or coupon.status != "active":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Coupon code is invalid or inactive.",
        )
    if coupon.valid_from is not None and _to_aware(coupon.valid_from) > now:  # type: ignore[operator]
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Coupon code is not yet valid.",
        )
    if coupon.valid_until is not None and _to_aware(coupon.valid_until) < now:  # type: ignore[operator]
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Coupon code has expired.",
        )
    if coupon.max_redemptions is not None and coupon.redeemed_count >= coupon.max_redemptions:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Coupon redemption limit has been reached.",
        )
    if currency and coupon.currency and coupon.currency.strip().upper() != currency.strip().upper():
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Coupon code applies only to {coupon.currency} plans.",
        )
    segment_scope = list(coupon.segment_scope_json or [])
    if segment and segment_scope and segment not in segment_scope:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Coupon code is not valid for this plan segment.",
        )
    plan_scope = list(coupon.plan_scope_json or [])
    if plan_code and plan_scope and plan_code not in plan_scope:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Coupon code is not valid for the selected plan.",
        )
    if company_id and coupon.duration == "once":
        prior_redemption = session.scalar(
            select(BillingCouponRedemption.id)
            .where(
                BillingCouponRedemption.coupon_id == coupon.id,
                BillingCouponRedemption.company_id == company_id,
            )
            .limit(1)
        )
        if prior_redemption is not None:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="This coupon code has already been redeemed for your workspace.",
            )
    if coupon.discount_type == "percent":
        discount_minor = min(
            amount_minor,
            int(
                (Decimal(amount_minor) * Decimal(int(coupon.discount_value)) / Decimal(100))
                .quantize(Decimal("1"), rounding=ROUND_HALF_UP)
            ),
        )
    else:
        discount_minor = min(amount_minor, int(coupon.discount_value))
    discounted_amount = max(0, amount_minor - discount_minor)
    taxable, tax, total = _exact_tax_components(
        discounted_amount,
        tax_rate_bps=tax_rate_bps,
        tax_behavior=tax_behavior,
    )
    return coupon, discount_minor, taxable, tax, total


def _estimated_payment_gateway_cost_minor(session: Session, amount_minor: int) -> int:
    return estimate_payment_gateway_cost_minor(
        session,
        amount_minor=amount_minor,
        provider="pine_labs_plural",
    )


def _merchant_reference(company: Company, plan_code: str) -> str:
    """Build a collision-free Pine Labs merchant reference guaranteed <= 48 chars."""

    stamp = _now().strftime("%y%m%d%H%M%S")
    suffix = uuid4().hex[:8]
    safe_slug = "".join(
        ch if ch.isalnum() or ch == "-" else "-" for ch in company.slug
    ).strip("-")[:10]
    safe_plan = "".join(
        ch if ch.isalnum() or ch == "-" else "-" for ch in plan_code.replace("_", "-")
    ).strip("-")[:10]
    return f"co-{safe_slug or 'co'}-{safe_plan or 'plan'}-{stamp}-{suffix}"[:48]


def checkout_response(checkout: BillingCheckoutSession) -> BillingCheckoutResponse:
    provider_disabled = checkout.status == BillingCheckoutStatus.PROVIDER_DISABLED
    next_action = "provider_disabled" if provider_disabled else "redirect"
    if checkout.status == BillingCheckoutStatus.PAID:
        next_action = "complete"
    elif checkout.status in {BillingCheckoutStatus.FAILED, BillingCheckoutStatus.CANCELLED}:
        next_action = "contact_support"
    return BillingCheckoutResponse(
        id=checkout.id,
        checkout_type=checkout.checkout_type,
        status=checkout.status,
        amount_minor=checkout.amount_minor,
        tax_amount_minor=checkout.tax_amount_minor,
        total_amount_minor=checkout.total_amount_minor,
        currency=checkout.currency,
        provider=checkout.provider,
        provider_checkout_url=checkout.provider_checkout_url,
        provider_order_id=checkout.provider_order_id,
        provider_disabled=provider_disabled,
        next_action=next_action,
        created_at=checkout.created_at,
        expires_at=checkout.expires_at,
    )


def _create_or_update_profit_rollup(
    session: Session,
    *,
    order: BillingPaymentOrder,
    checkout: BillingCheckoutSession,
) -> None:
    period_start, period_end = _month_window(order.paid_at or _now())
    row = session.scalar(
        select(BillingProfitRollup).where(
            BillingProfitRollup.company_id == order.company_id,
            BillingProfitRollup.period_start == period_start,
            BillingProfitRollup.period_end == period_end,
        )
    )
    gateway_cost = _estimated_payment_gateway_cost_minor(
        session,
        order.amount_paid_minor or checkout.total_amount_minor,
    )
    discount_minor = int((checkout.metadata_json or {}).get("discount_minor") or 0)
    if row is None:
        row = BillingProfitRollup(
            company_id=order.company_id,
            subscription_id=order.subscription_id,
            period_start=period_start,
            period_end=period_end,
        )
        session.add(row)
    row.gross_revenue_minor = (
        (row.gross_revenue_minor or 0) + checkout.amount_minor + discount_minor
    )
    row.discount_minor = (row.discount_minor or 0) + discount_minor
    row.recognized_revenue_minor = (row.recognized_revenue_minor or 0) + checkout.amount_minor
    row.tax_collected_minor = (row.tax_collected_minor or 0) + checkout.tax_amount_minor
    row.payment_gateway_cost_minor = (row.payment_gateway_cost_minor or 0) + gateway_cost
    row.total_variable_cost_minor = (
        (row.payment_gateway_cost_minor or 0)
        + (row.llm_cost_minor or 0)
        + (row.embedding_cost_minor or 0)
        + (row.case_refresh_cost_minor or 0)
        + (row.document_processing_cost_minor or 0)
        + (row.storage_cost_minor or 0)
        + (row.manual_support_cost_minor or 0)
        + (row.manual_research_cost_minor or 0)
    )
    row.gross_profit_minor = row.recognized_revenue_minor - row.total_variable_cost_minor
    if row.recognized_revenue_minor > 0:
        row.gross_margin_bps = round(row.gross_profit_minor * 10_000 / row.recognized_revenue_minor)


def record_usage(
    session: Session,
    *,
    company_id: str,
    subscription_id: str | None,
    usage_type: str,
    feature_key: str,
    provider_key: str | None = None,
    quantity: int,
    unit: str,
    actor_membership_id: str | None = None,
    matter_id: str | None = None,
    tracked_case_id: str | None = None,
    credits_debited: int = 0,
    estimated_cost_minor: int = 0,
    purpose: str | None = None,
    display_label: str | None = None,
    tenant_visible: bool = True,
    source_type: str | None = None,
    source_id: str | None = None,
    metadata: dict[str, Any] | None = None,
) -> BillingUsageAttribution:
    if (provider_key or "").strip().lower() in {"mock", "noop", "off"}:
        estimated_cost_minor = 0
    usage_event = BillingUsageEvent(
        company_id=company_id,
        subscription_id=subscription_id,
        usage_type=usage_type,
        provider_key=provider_key,
        quantity=quantity,
        unit=unit,
        estimated_cost_minor=estimated_cost_minor,
        source_type=source_type,
        source_id=source_id,
        metadata_json=metadata,
    )
    session.add(usage_event)
    session.flush()
    attribution = BillingUsageAttribution(
        company_id=company_id,
        subscription_id=subscription_id,
        billing_usage_event_id=usage_event.id,
        actor_membership_id=actor_membership_id,
        matter_id=matter_id,
        tracked_case_id=tracked_case_id,
        feature_key=feature_key,
        provider_key=provider_key,
        purpose=purpose,
        display_label=display_label,
        credits_debited=credits_debited,
        provider_units=quantity,
        estimated_internal_cost_minor=estimated_cost_minor,
        tenant_visible=tenant_visible,
    )
    session.add(attribution)
    session.flush()
    return attribution


def _invoice_for_tenant(
    session: Session,
    *,
    context: SessionContext,
    invoice_id: str,
) -> BillingManualInvoice:
    invoice = session.scalar(
        select(BillingManualInvoice).where(
            BillingManualInvoice.id == invoice_id,
            BillingManualInvoice.company_id == context.company.id,
        )
    )
    if invoice is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Invoice not found.")
    return invoice


__all__ = [
    "CATALOG_VERSION",
    "GRANDFATHERED_PLAN_CODE",
    "_now",
    "_period_end",
    "_add_months",
    "_included_credit_window",
    "_month_window",
    "_get_plan",
    "_select_price",
    "ensure_billing_account",
    "ensure_grandfathered_subscription",
    "_latest_credit_balance",
    "_append_credit_ledger",
    "grant_included_monthly_credits",
    "_subscription_record",
    "provider_readiness",
    "_exact_tax_components",
    "_calculate_amounts",
    "_apply_coupon_if_present",
    "_estimated_payment_gateway_cost_minor",
    "_merchant_reference",
    "checkout_response",
    "_create_or_update_profit_rollup",
    "record_usage",
    "_invoice_for_tenant",
]
