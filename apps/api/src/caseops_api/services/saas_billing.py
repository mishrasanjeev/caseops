from __future__ import annotations

import calendar
import hashlib
import json
import logging
from collections.abc import Iterable
from datetime import UTC, datetime, time, timedelta
from decimal import ROUND_HALF_UP, Decimal
from typing import Any, Literal
from uuid import uuid4

from fastapi import HTTPException, status
from sqlalchemy import and_, exists, func, or_, select
from sqlalchemy.orm import Session, aliased, selectinload

from caseops_api.core.errors import NotFoundError
from caseops_api.core.settings import get_settings
from caseops_api.db.models import (
    AuditActorType,
    AuditResult,
    BillingAccount,
    BillingCheckoutSession,
    BillingCheckoutStatus,
    BillingCoupon,
    BillingCouponRedemption,
    BillingCreditLedger,
    BillingCreditLedgerEventType,
    BillingCreditNote,
    BillingEnrollment,
    BillingMandateStatus,
    BillingManualInvoice,
    BillingMode,
    BillingOveragePolicy,
    BillingPaymentOrder,
    BillingPaymentOrderStatus,
    BillingPlanPrice,
    BillingPlanVersion,
    BillingProfitRollup,
    BillingProviderEvent,
    BillingRefundRecord,
    BillingSubscription,
    BillingSubscriptionItem,
    BillingSubscriptionStatus,
    BillingUsageAttribution,
    BillingUsageEvent,
    Company,
    CompanyMembership,
    CompanyNotice,
    Matter,
    MatterAttachment,
    MatterStatus,
    MembershipRole,
    PlatformAdminMembership,
    TrackedCase,
    TrackedCaseBookmark,
    User,
)
from caseops_api.db.session import CaseOpsSession, serialize_sqlite_writer
from caseops_api.schemas.saas_billing import (
    AddOnCheckoutRequest,
    BillingAccountRecord,
    BillingCheckoutRequest,
    BillingCheckoutResponse,
    BillingCreditLedgerRecord,
    BillingCreditLedgerResponse,
    BillingInvoiceListResponse,
    BillingInvoiceRecord,
    BillingPlanRecord,
    BillingPlansResponse,
    BillingPriceRecord,
    BillingSubscriptionRecord,
    BillingUsageBreakdownRow,
    BillingUsageReportResponse,
    BillingUsageSnapshot,
    DemoRequest,
    DemoRequestResponse,
    PlatformAddOnMutation,
    PlatformCouponCreateRequest,
    PlatformGrantCreditsRequest,
    PlatformManualInvoiceCreateRequest,
    PlatformManualInvoicePaidRequest,
    PlatformOveragePolicyRequest,
    PlatformOverviewResponse,
    PlatformSubscriptionMutation,
    TrialStartRequest,
)
from caseops_api.services.audit import record_audit, record_from_context
from caseops_api.services.billing_demo import admit_demo
from caseops_api.services.billing_document_layout import (
    BillingDocument,
    DocumentIssuer,
    RenderedBillingDocument,
    render_billing_document,
)
from caseops_api.services.billing_entitlements import (
    ACTIVE_SUBSCRIPTION_STATUSES,
    _coerce_int,
    _latest_subscription,
    _plan_entitlements,
    _to_aware,
    add_on_allowed_on_plan,
    current_entitlements_for_company,
    resolve_entitlements,
    trial_has_ended,
)
from caseops_api.services.csv_security import csv_bytes
from caseops_api.services.display_dates import format_display_date
from caseops_api.services.matter_billing import format_money_minor
from caseops_api.services.pine_labs import (
    PineLabsGatewayClient,
    PineLabsPaymentStatusResult,
    redact_provider_payload,
    resolve_pine_labs_api_base_url,
)
from caseops_api.services.platform_audit import record_platform_audit
from caseops_api.services.production_safety import resolve_finance_references
from caseops_api.services.provider_costs import (
    case_refresh_guardrail_warnings,
    effective_cost_minor,
    estimate_payment_gateway_cost_minor,
    margin_readiness,
)
from caseops_api.services.provider_spend import provider_spend_rows
from caseops_api.services.session_context import SessionContext
from caseops_api.services.tenant_time import company_id_today, company_today, tenant_zone

logger = logging.getLogger(__name__)

CATALOG_VERSION = "2026.11.v1"
GRANDFATHERED_PLAN_CODE = "grandfathered_free"
TRIAL_ENDED_DETAIL = "Your 14-day trial has ended. Choose a plan to keep adding work."
TERMINAL_ORDER_STATUSES = {
    BillingPaymentOrderStatus.PAID,
    BillingPaymentOrderStatus.CANCELLED,
    BillingPaymentOrderStatus.REFUNDED,
}
PLAN_CHECKOUT_TYPES = {"new_subscription", "renewal", "upgrade"}
TOPUP_CHECKOUT_TYPES = {"topup", "addon"}
SEGMENT_LABELS = {"solo": "Solo", "firm": "Firm", "gc": "GC"}
# Add-ons no longer sold. The catalog omits them and checkout and platform
# activation refuse them; a platform admin can still end one already active.
# ``addon_ip_workspace``: owner decision 2026-12-03, every plan includes the IP
# module (``ip_capability_catalog.included_ip_entitlements``).
RETIRED_ADD_ON_CODES = frozenset({"addon_ip_workspace"})
RETIRED_ADD_ON_DETAIL = {
    "addon_ip_workspace": "The IP workspace is now included in every CaseOps plan.",
}
FREE_TRIAL_DOMAIN_EXEMPTIONS = {
    "gmail.com",
    "googlemail.com",
    "outlook.com",
    "hotmail.com",
    "yahoo.com",
    "icloud.com",
    "proton.me",
    "protonmail.com",
}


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


def _plan_record(row: BillingPlanVersion) -> BillingPlanRecord:
    return BillingPlanRecord(
        id=row.id,
        plan_code=row.plan_code,
        version=row.version,
        segment=row.segment,
        display_name=row.display_name,
        description=row.description,
        publicly_visible=row.publicly_visible,
        trial_eligible=row.trial_eligible,
        prices=[
            BillingPriceRecord(
                id=price.id,
                amount_minor=price.amount_minor,
                currency=price.currency,
                interval=price.interval,
                tax_behavior=price.tax_behavior,
                tax_rate_bps=price.tax_rate_bps,
            )
            for price in sorted(
                row.prices,
                key=lambda item: (item.interval, item.amount_minor or 0),
            )
        ],
        entitlements=_plan_entitlements(row),
        eligible_segments=(row.feature_summary_json or {}).get("eligible_segments"),
    )


def list_plan_catalog(session: Session, *, public_only: bool = True) -> BillingPlansResponse:
    filters = [
        BillingPlanVersion.version == CATALOG_VERSION,
        BillingPlanVersion.status == "active",
    ]
    if public_only:
        filters.append(BillingPlanVersion.publicly_visible.is_(True))
    rows = list(
        session.scalars(
            select(BillingPlanVersion)
            .options(
                selectinload(BillingPlanVersion.prices),
                selectinload(BillingPlanVersion.entitlements),
            )
            .where(*filters)
            .order_by(BillingPlanVersion.segment.asc(), BillingPlanVersion.display_name.asc())
        )
    )
    plans = [_plan_record(row) for row in rows if row.segment != "add_on"]
    add_ons = [
        _plan_record(row)
        for row in rows
        if row.segment == "add_on" and row.plan_code not in RETIRED_ADD_ON_CODES
    ]
    return BillingPlansResponse(version=CATALOG_VERSION, plans=plans, add_ons=add_ons)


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


def _assert_add_on_allowed(add_on: BillingPlanVersion, subscription: BillingSubscription) -> None:
    if add_on_allowed_on_plan(add_on, subscription.plan_version):
        return
    segments = (add_on.feature_summary_json or {}).get("eligible_segments") or []
    allowed = " and ".join(SEGMENT_LABELS.get(str(segment), str(segment)) for segment in segments)
    raise HTTPException(
        status_code=status.HTTP_409_CONFLICT,
        detail={
            "code": "add_on_not_available_on_plan",
            "add_on_code": add_on.plan_code,
            "detail": f"{add_on.display_name} is available only on {allowed} plans.",
        },
    )


def _assert_add_on_on_sale(add_on: BillingPlanVersion) -> None:
    if add_on.plan_code not in RETIRED_ADD_ON_CODES:
        return
    raise HTTPException(
        status_code=status.HTTP_409_CONFLICT,
        detail={
            "code": "add_on_retired",
            "add_on_code": add_on.plan_code,
            "detail": RETIRED_ADD_ON_DETAIL.get(
                add_on.plan_code, f"{add_on.display_name} is no longer sold."
            ),
        },
    )


def _is_feature_add_on(add_on: BillingPlanVersion) -> bool:
    """A feature add-on only switches entitlements on, so one is all a tenant can use."""

    values = list(_plan_entitlements(add_on).values())
    return bool(values) and all(isinstance(value, bool) for value in values)


def _active_add_on_items(
    session: Session, *, subscription: BillingSubscription, add_on_code: str
) -> list[BillingSubscriptionItem]:
    return list(
        session.scalars(
            select(BillingSubscriptionItem).where(
                BillingSubscriptionItem.subscription_id == subscription.id,
                BillingSubscriptionItem.item_type == "add_on",
                BillingSubscriptionItem.item_code == add_on_code,
                BillingSubscriptionItem.status == "active",
            )
        )
    )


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


def _subscription_for_gate(session: Session, company: Company) -> BillingSubscription | None:
    """Resolve existing entitlements without creating billing state on a gate read."""

    return _latest_subscription(session, company.id)


def _storage_used_bytes(session: Session, company_id: str) -> int:
    # A deleted matter document is retained and still occupies storage; count it
    # exactly as the upload quota (storage_governance._used_bytes) does.
    matter_attachment_bytes = (
        select(func.coalesce(func.sum(MatterAttachment.size_bytes), 0))
        .join(Matter, Matter.id == MatterAttachment.matter_id)
        .where(Matter.company_id == company_id)
        .scalar_subquery()
    )
    standalone_notice_bytes = (
        select(func.coalesce(func.sum(CompanyNotice.size_bytes), 0))
        .where(CompanyNotice.company_id == company_id)
        .scalar_subquery()
    )
    total_bytes = session.scalar(
        select(matter_attachment_bytes + standalone_notice_bytes).execution_options(
            include_removed_matter_documents=True
        )
    )
    return int(total_bytes or 0)


def _active_matter_count(session: Session, company_id: str) -> int:
    value = session.scalar(
        select(func.count(Matter.id)).where(
            Matter.company_id == company_id,
            Matter.is_active.is_(True),
            Matter.status.in_([MatterStatus.INTAKE, MatterStatus.ACTIVE, MatterStatus.ON_HOLD]),
        )
    )
    return int(value or 0)


def _tracked_case_count(session: Session, company_id: str) -> int:
    value = session.scalar(
        select(func.count(func.distinct(TrackedCaseBookmark.tracked_case_id))).where(
            TrackedCaseBookmark.company_id == company_id,
            TrackedCaseBookmark.is_archived.is_(False),
            TrackedCaseBookmark.active_scope_key.is_not(None),
        )
    )
    return int(value or 0)


def _membership_counts(session: Session, company_id: str) -> tuple[int, int]:
    rows = list(
        session.execute(
            select(CompanyMembership.role, func.count(CompanyMembership.id))
            .where(
                CompanyMembership.company_id == company_id,
                CompanyMembership.is_active.is_(True),
            )
            .group_by(CompanyMembership.role)
        )
    )
    internal = 0
    viewers = 0
    for role, count in rows:
        if role == MembershipRole.VIEWER:
            viewers += int(count or 0)
        else:
            internal += int(count or 0)
    return internal, viewers


def _today_start(company: Company) -> datetime:
    # The workspace's midnight, not UTC's (05:30 in India).
    zone = tenant_zone(company.timezone)
    day = company_today(company, at=_now())
    return datetime.combine(day, time.min, tzinfo=zone).astimezone(UTC)


def _manual_refreshes_today(session: Session, company: Company) -> int:
    company_id = company.id
    value = session.scalar(
        select(func.coalesce(func.sum(BillingUsageAttribution.provider_units), 0)).where(
            BillingUsageAttribution.company_id == company_id,
            BillingUsageAttribution.feature_key == "case_tracking_manual_refresh",
            BillingUsageAttribution.created_at >= _today_start(company),
            BillingUsageAttribution.tenant_visible.is_(True),
        )
    )
    return int(value or 0)


def _latest_credit_balance(session: Session, company_id: str) -> int:
    row = session.scalar(
        select(BillingCreditLedger)
        .where(BillingCreditLedger.company_id == company_id)
        .order_by(BillingCreditLedger.created_at.desc(), BillingCreditLedger.id.desc())
        .limit(1)
    )
    return int(row.balance_after if row else 0)


def _projected_ai_credit_balance(
    session: Session,
    *,
    subscription: BillingSubscription,
    entitlements: dict[str, Any],
) -> int:
    """Return the balance that grant/expiry materialization would produce.

    AI preflight runs before an external provider call, so it must not flush
    ledger rows or retain the SQLite writer lock while the provider is in
    flight.  Mirror the mutation order used by ``debit_ai_credits`` using only
    reads: add a missing current-period grant, then remove every due grant that
    has not already received an expiry row.
    """

    company_id = subscription.company_id
    balance = _latest_credit_balance(session, company_id)
    now = _now()
    included = int(entitlements.get("ai_credits_monthly") or 0)
    if included > 0:
        source_id, period_end = _included_credit_window(subscription, now=now)
        current_grant_exists = session.scalar(
            select(BillingCreditLedger.id).where(
                BillingCreditLedger.company_id == company_id,
                BillingCreditLedger.event_type
                == BillingCreditLedgerEventType.INCLUDED_MONTHLY_GRANT,
                BillingCreditLedger.source_object_type == "billing_subscription_period",
                BillingCreditLedger.source_object_id == source_id,
            )
        )
        if current_grant_exists is None:
            balance += included
            if period_end <= now:
                balance = max(balance - included, 0)

    expiry_ledger = aliased(BillingCreditLedger)
    unexpired_due_total = int(
        session.scalar(
            select(func.coalesce(func.sum(BillingCreditLedger.delta), 0)).where(
                BillingCreditLedger.company_id == company_id,
                BillingCreditLedger.delta > 0,
                BillingCreditLedger.expires_at.is_not(None),
                BillingCreditLedger.expires_at <= now,
                ~exists(
                    select(1).where(
                        expiry_ledger.company_id == company_id,
                        expiry_ledger.event_type == BillingCreditLedgerEventType.EXPIRY,
                        expiry_ledger.source_object_type == "billing_credit_ledger",
                        expiry_ledger.source_object_id == BillingCreditLedger.id,
                    )
                ),
            )
        )
        or 0
    )
    return max(balance - unexpired_due_total, 0)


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


def expire_due_ai_credits(session: Session, *, company_id: str) -> None:
    now = _now()
    expiry_ledger = aliased(BillingCreditLedger)
    unexpired_rows = list(
        session.scalars(
            select(BillingCreditLedger)
            .where(
                BillingCreditLedger.company_id == company_id,
                BillingCreditLedger.delta > 0,
                BillingCreditLedger.expires_at.is_not(None),
                BillingCreditLedger.expires_at <= now,
                ~exists(
                    select(1).where(
                        expiry_ledger.company_id == company_id,
                        expiry_ledger.event_type == BillingCreditLedgerEventType.EXPIRY,
                        expiry_ledger.source_object_type == "billing_credit_ledger",
                        expiry_ledger.source_object_id == BillingCreditLedger.id,
                    )
                ),
            )
            .order_by(
                BillingCreditLedger.expires_at.asc(),
                BillingCreditLedger.created_at.asc(),
                BillingCreditLedger.id.asc(),
            )
        )
    )
    if not unexpired_rows:
        return
    latest_row = session.scalar(
        select(BillingCreditLedger)
        .where(BillingCreditLedger.company_id == company_id)
        .order_by(BillingCreditLedger.created_at.desc(), BillingCreditLedger.id.desc())
        .limit(1)
    )
    balance = int(latest_row.balance_after if latest_row else 0)
    if balance <= 0:
        return
    base_ts = now
    if latest_row is not None and latest_row.created_at is not None:
        latest_ts = (
            latest_row.created_at
            if latest_row.created_at.tzinfo is not None
            else latest_row.created_at.replace(tzinfo=UTC)
        )
        if latest_ts >= base_ts:
            base_ts = latest_ts + timedelta(microseconds=1)
    expiry_entries: list[BillingCreditLedger] = []
    for offset, grant in enumerate(unexpired_rows):
        if balance <= 0:
            break
        expiry_delta = -min(grant.delta, balance)
        balance += expiry_delta
        expiry_entries.append(
            BillingCreditLedger(
                company_id=company_id,
                subscription_id=grant.subscription_id,
                credit_bucket=grant.credit_bucket,
                event_type=BillingCreditLedgerEventType.EXPIRY,
                delta=expiry_delta,
                balance_after=balance,
                reason="Credit grant expired.",
                source_object_type="billing_credit_ledger",
                source_object_id=grant.id,
                created_at=base_ts + timedelta(microseconds=offset),
            )
        )
    if expiry_entries:
        session.add_all(expiry_entries)
        session.flush()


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


def _usage_snapshot(
    session: Session,
    *,
    company: Company,
    subscription: BillingSubscription,
    entitlements: dict[str, Any],
) -> BillingUsageSnapshot:
    expire_due_ai_credits(session, company_id=company.id)
    grant_included_monthly_credits(session, subscription=subscription, entitlements=entitlements)
    balance = _latest_credit_balance(session, company.id)
    internal, viewers = _membership_counts(session, company.id)
    ai_included = _coerce_int(entitlements.get("ai_credits_monthly"))
    ai_used = int(
        session.scalar(
            select(func.coalesce(func.sum(BillingUsageAttribution.credits_debited), 0)).where(
                BillingUsageAttribution.company_id == company.id,
                BillingUsageAttribution.credits_debited > 0,
                BillingUsageAttribution.tenant_visible.is_(True),
            )
        )
        or 0
    )
    return BillingUsageSnapshot(
        ai_credits_included=ai_included,
        ai_credits_used=ai_used,
        ai_credits_remaining=balance,
        topup_credits_available=max(balance - (ai_included or 0), 0),
        tracked_cases_used=_tracked_case_count(session, company.id),
        tracked_cases_limit=_coerce_int(entitlements.get("tracked_cases_limit")),
        manual_refreshes_used_today=_manual_refreshes_today(session, company),
        manual_refreshes_limit_daily=_coerce_int(entitlements.get("manual_case_refreshes_daily")),
        storage_used_bytes=_storage_used_bytes(session, company.id),
        storage_limit_bytes=_coerce_int(entitlements.get("storage_bytes_limit")),
        users_internal_used=internal,
        users_internal_limit=_coerce_int(entitlements.get("users_internal_limit")),
        users_viewer_used=viewers,
        users_viewer_limit=_coerce_int(entitlements.get("users_viewer_limit")),
        matters_active_used=_active_matter_count(session, company.id),
        matters_active_limit=_coerce_int(entitlements.get("matters_active_limit")),
    )


def _account_record(account: BillingAccount | None) -> BillingAccountRecord | None:
    if account is None:
        return None
    return BillingAccountRecord(
        id=account.id,
        company_id=account.company_id,
        billing_email=account.billing_email,
        billing_name=account.billing_name,
        billing_phone=account.billing_phone,
        gstin=account.gstin,
        pan=account.pan,
        billing_state=account.billing_state,
        billing_state_code=account.billing_state_code,
        billing_address=account.billing_address_json,
        tax_treatment=account.tax_treatment,
        wallet_balance_minor=int(account.wallet_balance_minor or 0),
        billing_mode=account.billing_mode or BillingMode.SUBSCRIPTION,
        low_balance_alert_minor=int(account.low_balance_alert_minor or 25000),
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


def _commit_if_transaction_writes(session: Session) -> None:
    if not isinstance(session, CaseOpsSession) or session.has_transaction_writes():
        session.commit()


def current_billing_state(
    session: Session,
    context: SessionContext,
    *,
    commit_writes: bool = False,
) -> dict[str, Any]:
    subscription = ensure_grandfathered_subscription(session, context.company)
    account = ensure_billing_account(session, context.company)
    entitlements = resolve_entitlements(session, subscription)
    quota = _coerce_int(entitlements.get("storage_bytes_limit"))
    if context.company.storage_quota_bytes != quota:
        context.company.storage_quota_bytes = quota
        session.add(context.company)
    snapshot = _usage_snapshot(
        session,
        company=context.company,
        subscription=subscription,
        entitlements=entitlements,
    )
    if session.new or session.dirty or session.deleted:
        session.flush()
    result = {
        "billing_account": _account_record(account),
        "subscription": _subscription_record(subscription),
        "entitlements": entitlements,
        "usage": snapshot,
        "payment_provider": provider_readiness(),
    }
    if commit_writes:
        _commit_if_transaction_writes(session)
    return result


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


def _dispatch_post_commit_emails(
    session: Session,
    email_targets: list[tuple[str, str]],
) -> None:
    """Dispatch receipt emails strictly after committing DB transactions so locks never span I/O."""

    if not email_targets:
        return
    from caseops_api.services.saas_wallet_and_invoicing import dispatch_billing_email_best_effort

    sent_any = False
    for invoice_id, company_id in email_targets:
        invoice = session.get(BillingManualInvoice, invoice_id)
        company = session.get(Company, company_id)
        if invoice is None or company is None:
            continue
        emailed, _ = dispatch_billing_email_best_effort(
            session,
            invoice=invoice,
            company=company,
            kind="payment_receipt",
        )
        if emailed:
            sent_any = True
    if sent_any:
        session.commit()


def create_checkout(
    session: Session,
    *,
    context: SessionContext,
    payload: BillingCheckoutRequest | AddOnCheckoutRequest,
    client_platform: str | None = None,
) -> BillingCheckoutResponse:
    from caseops_api.services.saas_wallet_and_invoicing import (
        assert_checkout_platform_allowed,
        build_pine_labs_return_url,
        build_pine_labs_webhook_url,
        create_upi_mandate_subscription_checkout,
    )

    platform = assert_checkout_platform_allowed(client_platform)
    subscription = ensure_grandfathered_subscription(session, context.company)
    account = ensure_billing_account(session, context.company)
    coupon_code: str | None = None
    if isinstance(payload, AddOnCheckoutRequest):
        plan_code = payload.add_on_code
        checkout_type = "topup"
        interval = payload.interval or "month"
        quantity = payload.quantity
        metadata = {}
        success_url = payload.success_url
        cancel_url = payload.cancel_url
    else:
        if payload.checkout_type == "subscription_mandate":
            if not payload.plan_code:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="plan_code is required for UPI AutoPay mandate checkout.",
                )
            return create_upi_mandate_subscription_checkout(
                session,
                context=context,
                plan_code=payload.plan_code,
                interval="year" if payload.interval == "year" else "month",
                coupon_code=payload.coupon_code,
                client_platform=platform,
                success_url=payload.success_url,
                cancel_url=payload.cancel_url,
            )
        if not payload.plan_code:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="plan_code is required for subscription checkout.",
            )
        plan_code = payload.plan_code
        checkout_type = payload.checkout_type
        interval = payload.interval
        quantity = payload.quantity
        metadata = dict(payload.metadata or {})
        success_url = payload.success_url
        cancel_url = payload.cancel_url
        coupon_code = payload.coupon_code
    plan = _get_plan(session, plan_code)
    if plan.segment == "add_on":
        one_time = any(price.interval == "one_time" for price in plan.prices)
        price = _select_price(plan, "one_time" if one_time else interval)
        checkout_type = "topup" if price.interval == "one_time" else "addon"
        _assert_add_on_on_sale(plan)
        _assert_add_on_allowed(plan, subscription)
        if _is_feature_add_on(plan):
            if quantity != 1:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=f"{plan.display_name} is bought once per workspace.",
                )
            if _active_add_on_items(session, subscription=subscription, add_on_code=plan.plan_code):
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail=f"{plan.display_name} is already active for this workspace.",
                )
    else:
        if checkout_type not in PLAN_CHECKOUT_TYPES:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="This plan requires a subscription checkout type.",
            )
        price = _select_price(plan, interval)
    amount, tax, total = _calculate_amounts(price, quantity)
    coupon: BillingCoupon | None = None
    discount_minor = 0
    if coupon_code:
        coupon, discount_minor, amount, tax, total = _apply_coupon_if_present(
            session,
            coupon_code=coupon_code,
            amount_minor=int(price.amount_minor or 0) * quantity,
            tax_rate_bps=price.tax_rate_bps,
            tax_behavior=price.tax_behavior,
            company_id=context.company.id,
            plan_code=plan.plan_code,
            segment=plan.segment,
            currency=price.currency,
        )
    settings = get_settings()
    if total > settings.pine_labs_provider_limit_max_amount_minor:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Checkout amount exceeds configured payment provider limit.",
        )
    metadata.update(
        {
            "plan_code": plan.plan_code,
            "price_id": price.id,
            "quantity": quantity,
            "interval": price.interval,
            "client_platform": platform,
            **(
                {
                    "coupon_id": coupon.id,
                    "coupon_code": coupon.code,
                    "discount_minor": discount_minor,
                }
                if coupon is not None
                else {}
            ),
        }
    )
    checkout = BillingCheckoutSession(
        company_id=context.company.id,
        billing_account_id=account.id,
        subscription_id=subscription.id,
        plan_version_id=plan.id,
        checkout_type=checkout_type,
        status=BillingCheckoutStatus.CREATED,
        amount_minor=amount,
        tax_amount_minor=tax,
        total_amount_minor=total,
        currency=price.currency,
        success_url=success_url,
        cancel_url=cancel_url,
        provider="pine_labs_plural",
        expires_at=_now() + timedelta(hours=2),
        metadata_json=metadata,
        created_by_membership_id=context.membership.id,
    )
    session.add(checkout)
    session.flush()
    if not success_url:
        checkout.success_url = (
            f"{str(settings.public_app_url).rstrip('/')}/app/admin/billing"
            f"?checkout_session={checkout.id}"
        )
    order = BillingPaymentOrder(
        company_id=context.company.id,
        checkout_session_id=checkout.id,
        subscription_id=subscription.id,
        provider="pine_labs_plural",
        merchant_reference=_merchant_reference(context.company, plan.plan_code),
        status=BillingPaymentOrderStatus.CREATED,
        amount_minor=amount,
        tax_amount_minor=tax,
        currency=price.currency,
        client_platform=platform,
    )
    session.add(order)
    session.flush()

    # Handle 100% coupon discount (₹0 payable) cleanly in-band without calling Pine Labs with 0.
    if total == 0 and coupon is not None:
        post_commit_emails: list[tuple[str, str]] = []
        apply_billing_payment_result(
            session,
            order=order,
            result=PineLabsPaymentStatusResult(
                provider_order_id=f"coupon-{order.id[:12]}",
                provider_reference=order.merchant_reference,
                status="paid",
                amount_received_minor=0,
                raw_payload={"coupon_code": coupon.code, "discount_minor": discount_minor},
                payment_mode="COUPON_100",
                payment_method_summary=f"100% Coupon ({coupon.code})",
            ),
            event_source="coupon_100",
            post_commit_emails=post_commit_emails,
        )
        record_from_context(
            session,
            context,
            action="billing.checkout.settled_by_coupon",
            target_type="billing_checkout_session",
            target_id=checkout.id,
            metadata={"plan_code": plan.plan_code, "coupon_code": coupon.code},
        )
        session.commit()
        _dispatch_post_commit_emails(session, post_commit_emails)
        return checkout_response(checkout)

    readiness = provider_readiness()
    if readiness["provider_disabled"]:
        checkout.status = BillingCheckoutStatus.PROVIDER_DISABLED
    elif readiness["mock"]:
        provider_order_id = f"mock-{order.id}"
        checkout.status = BillingCheckoutStatus.PAYMENT_PENDING
        checkout.provider_order_id = provider_order_id
        checkout.provider_checkout_url = (
            f"{str(settings.public_app_url).rstrip('/')}/app/admin/billing"
            f"?checkout_session={checkout.id}&provider=mock"
        )
        order.status = BillingPaymentOrderStatus.PENDING
        order.provider_order_id = provider_order_id
        order.payment_url = checkout.provider_checkout_url
    else:
        profitability = margin_readiness(session)
        if profitability.blocked:
            checkout.status = BillingCheckoutStatus.PROVIDER_DISABLED
            checkout.metadata_json = {
                **dict(checkout.metadata_json or {}),
                "provider_disabled_reason": "margin_readiness_blocked",
            }
            session.add_all([checkout, order])
            record_from_context(
                session,
                context,
                action="billing.checkout.blocked_margin_readiness",
                target_type="billing_checkout_session",
                target_id=checkout.id,
                metadata={"plan_code": plan.plan_code},
            )
            session.commit()
            return checkout_response(checkout)
        checkout_id = checkout.id
        order_id = order.id
        checkout_type_val = checkout.checkout_type
        plan_code_val = plan.plan_code
        plan_display_name = plan.display_name
        merchant_order_id = order.merchant_reference
        total_amount_minor = checkout.total_amount_minor
        currency_val = checkout.currency
        customer_name = account.billing_name or context.company.name
        customer_email = account.billing_email
        customer_phone = account.billing_phone
        customer_gstin = account.gstin
        customer_id = account.provider_customer_id
        return_url = build_pine_labs_return_url(settings, checkout_session=checkout_id)
        failure_url = build_pine_labs_return_url(
            settings,
            checkout_session=checkout_id,
            return_status="failed",
        )
        webhook_url = build_pine_labs_webhook_url(settings)
        use_hosted_checkout = bool(settings.pine_labs_payment_order_path)

        # Phase 1 commit: persist CREATED checkout + payment order before
        # external Pine Labs HTTP so no DB transaction or lock is held across I/O.
        session.commit()
        try:
            gateway = PineLabsGatewayClient()
            if use_hosted_checkout and hasattr(gateway, "create_checkout_order"):
                result = gateway.create_checkout_order(
                    merchant_order_id=merchant_order_id,
                    amount_minor=total_amount_minor,
                    currency=currency_val,
                    customer_name=customer_name,
                    customer_email=customer_email,
                    customer_phone=customer_phone,
                    description=f"CaseOps {plan_display_name}",
                    return_url=return_url,
                    failure_url=failure_url,
                    customer_id=customer_id,
                    gstin=customer_gstin,
                    merchant_metadata={
                        "plan_code": plan_code_val,
                        "checkout_type": checkout_type_val,
                    },
                )
            else:
                result = gateway.create_payment_link(
                    merchant_order_id=merchant_order_id,
                    amount_minor=total_amount_minor,
                    currency=currency_val,
                    customer_name=customer_name,
                    customer_email=customer_email,
                    customer_phone=customer_phone,
                    description=f"CaseOps {plan_display_name}",
                    return_url=return_url,
                    failure_url=failure_url,
                    webhook_url=webhook_url,
                    gstin=customer_gstin,
                )
        except Exception as exc:
            failed_checkout = session.scalar(
                select(BillingCheckoutSession)
                .where(BillingCheckoutSession.id == checkout_id)
                .with_for_update()
                .execution_options(populate_existing=True)
            )
            failed_order = session.scalar(
                select(BillingPaymentOrder)
                .where(BillingPaymentOrder.id == order_id)
                .with_for_update()
                .execution_options(populate_existing=True)
            )
            if failed_checkout is not None:
                if failed_checkout.status == BillingCheckoutStatus.CREATED:
                    failed_checkout.status = BillingCheckoutStatus.FAILED
                failed_checkout.metadata_json = {
                    **dict(failed_checkout.metadata_json or {}),
                    "provider_error_type": type(exc).__name__,
                }
            if (
                failed_order is not None
                and failed_order.status == BillingPaymentOrderStatus.CREATED
            ):
                failed_order.status = BillingPaymentOrderStatus.FAILED
            record_from_context(
                session,
                context,
                action="billing.checkout.provider_failed",
                target_type="billing_checkout_session",
                target_id=checkout_id,
                metadata={
                    "checkout_type": checkout_type_val,
                    "plan_code": plan_code_val,
                    "error_type": type(exc).__name__,
                },
            )
            session.commit()
            if isinstance(exc, HTTPException):
                raise
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail="Pine Labs could not initiate checkout. Please try again shortly.",
            ) from exc

        # Phase 2 write: reload checkout & order in a short transaction and
        # persist the gateway link + audit trail without regressing a checkout
        # or payment order already settled by a concurrent webhook/status sync.
        checkout = session.scalar(
            select(BillingCheckoutSession)
            .where(BillingCheckoutSession.id == checkout_id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        order = session.scalar(
            select(BillingPaymentOrder)
            .where(BillingPaymentOrder.id == order_id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        if checkout is None or order is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Checkout not found after payment link creation.",
            )
        if checkout.status == BillingCheckoutStatus.CREATED:
            checkout.status = BillingCheckoutStatus.PAYMENT_PENDING
        if not checkout.provider_order_id and result.provider_order_id:
            checkout.provider_order_id = result.provider_order_id
        if not checkout.provider_checkout_url and result.payment_url:
            checkout.provider_checkout_url = result.payment_url
        if order.status == BillingPaymentOrderStatus.CREATED:
            order.status = BillingPaymentOrderStatus.PENDING
        if not order.provider_order_id and result.provider_order_id:
            order.provider_order_id = result.provider_order_id
        if not order.provider_link_id and result.provider_link_id:
            order.provider_link_id = result.provider_link_id
        if not order.payment_url and result.payment_url:
            order.payment_url = result.payment_url
        if not order.provider_payload_json:
            order.provider_payload_json = redact_provider_payload(result.raw_payload)
        record_from_context(
            session,
            context,
            action="billing.checkout.created",
            target_type="billing_checkout_session",
            target_id=checkout.id,
            metadata={"checkout_type": checkout_type_val, "plan_code": plan_code_val},
        )
        session.commit()
        return checkout_response(checkout)
    record_from_context(
        session,
        context,
        action="billing.checkout.created",
        target_type="billing_checkout_session",
        target_id=checkout.id,
        metadata={"checkout_type": checkout.checkout_type, "plan_code": plan.plan_code},
    )
    session.commit()
    return checkout_response(checkout)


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


def get_checkout(
    session: Session,
    *,
    context: SessionContext,
    session_id: str,
) -> BillingCheckoutResponse:
    checkout = session.scalar(
        select(BillingCheckoutSession).where(
            BillingCheckoutSession.id == session_id,
            BillingCheckoutSession.company_id == context.company.id,
        )
    )
    if checkout is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Checkout not found.")
    return checkout_response(checkout)


def _order_for_checkout(session: Session, checkout: BillingCheckoutSession) -> BillingPaymentOrder:
    order = session.scalar(
        select(BillingPaymentOrder)
        .where(BillingPaymentOrder.checkout_session_id == checkout.id)
        .order_by(BillingPaymentOrder.created_at.desc())
        .limit(1)
    )
    if order is None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Checkout does not have a payment order.",
        )
    return order


def _fetch_live_status_for_checkout_order(
    checkout: BillingCheckoutSession,
    order: BillingPaymentOrder,
) -> PineLabsPaymentStatusResult:
    gateway = PineLabsGatewayClient()
    if checkout.checkout_type == "subscription_mandate" and (
        order.provider_subscription_id or checkout.provider_subscription_id
    ):
        sub_id = str(order.provider_subscription_id or checkout.provider_subscription_id)
        return gateway.fetch_payment_status(provider_order_id=sub_id, resource_type="subscription")
    if order.provider_link_id:
        return gateway.fetch_payment_status(
            provider_order_id=order.provider_link_id,
            resource_type="payment_link",
        )
    assert order.provider_order_id is not None
    return gateway.fetch_payment_status(
        provider_order_id=order.provider_order_id,
        resource_type="payment_link" if order.provider_order_id.startswith("pl-") else "order",
    )


def sync_checkout_session_by_id(
    session: Session,
    *,
    checkout_id: str,
) -> BillingCheckoutResponse:
    """Server-side status sync used by Pine Labs return redirect callback (no session cookie)."""

    checkout = session.get(BillingCheckoutSession, checkout_id)
    if checkout is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Checkout not found.")
    if checkout.status in {BillingCheckoutStatus.PAID, BillingCheckoutStatus.PROVIDER_DISABLED}:
        return checkout_response(checkout)
    order = _order_for_checkout(session, checkout)
    if (
        not order.provider_order_id
        and not order.provider_link_id
        and not order.provider_subscription_id
    ):
        return checkout_response(checkout)

    company_id = checkout.company_id
    order_id = order.id
    checker = getattr(session, "has_read_only_unlocked_transaction", None)
    if callable(checker) and checker():
        session.rollback()
    result = _fetch_live_status_for_checkout_order(checkout, order)

    checkout = session.scalar(
        select(BillingCheckoutSession)
        .where(
            BillingCheckoutSession.id == checkout_id,
            BillingCheckoutSession.company_id == company_id,
        )
        .execution_options(populate_existing=True)
    )
    order = session.scalar(
        select(BillingPaymentOrder)
        .where(
            BillingPaymentOrder.id == order_id,
            BillingPaymentOrder.company_id == company_id,
        )
        .execution_options(populate_existing=True)
    )
    if checkout is None or order is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Checkout not found.")
    post_commit_emails: list[tuple[str, str]] = []
    apply_billing_payment_result(
        session,
        order=order,
        result=result,
        event_source="return_callback_sync",
        post_commit_emails=post_commit_emails,
    )
    session.commit()
    _dispatch_post_commit_emails(session, post_commit_emails)
    return checkout_response(checkout)


def sync_checkout(
    session: Session,
    *,
    context: SessionContext,
    session_id: str,
    client_platform: str | None = "web",
) -> BillingCheckoutResponse:
    from caseops_api.services.saas_wallet_and_invoicing import assert_checkout_platform_allowed

    assert_checkout_platform_allowed(client_platform)
    checkout = session.scalar(
        select(BillingCheckoutSession).where(
            BillingCheckoutSession.id == session_id,
            BillingCheckoutSession.company_id == context.company.id,
        )
    )
    if checkout is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Checkout not found.")
    if checkout.status == BillingCheckoutStatus.PROVIDER_DISABLED:
        record_from_context(
            session,
            context,
            action="billing.checkout.sync_provider_disabled",
            target_type="billing_checkout_session",
            target_id=checkout.id,
        )
        session.commit()
        return checkout_response(checkout)
    order = _order_for_checkout(session, checkout)
    readiness = provider_readiness()
    if readiness["mock"]:
        mock_status = str((checkout.metadata_json or {}).get("mock_status") or "paid")
        result = PineLabsPaymentStatusResult(
            provider_order_id=order.provider_order_id,
            provider_reference=order.merchant_reference,
            status=mock_status,
            amount_received_minor=checkout.total_amount_minor if mock_status == "paid" else 0,
            raw_payload={"mock": True, "status": mock_status},
        )
    elif order.provider_order_id or order.provider_link_id or order.provider_subscription_id:
        checkout_id = checkout.id
        order_id = order.id
        company_id = context.company.id
        checker = getattr(session, "has_read_only_unlocked_transaction", None)
        if callable(checker) and checker():
            session.rollback()
        result = _fetch_live_status_for_checkout_order(checkout, order)
        checkout = session.scalar(
            select(BillingCheckoutSession)
            .where(
                BillingCheckoutSession.id == checkout_id,
                BillingCheckoutSession.company_id == company_id,
            )
            .execution_options(populate_existing=True)
        )
        order = session.scalar(
            select(BillingPaymentOrder)
            .where(
                BillingPaymentOrder.id == order_id,
                BillingPaymentOrder.company_id == company_id,
            )
            .execution_options(populate_existing=True)
        )
        if checkout is None or order is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Checkout not found.")
    else:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Checkout cannot be synced before provider order creation.",
        )
    post_commit_emails: list[tuple[str, str]] = []
    apply_billing_payment_result(
        session,
        order=order,
        result=result,
        event_source="status_sync",
        post_commit_emails=post_commit_emails,
    )
    record_from_context(
        session,
        context,
        action="billing.checkout.synced",
        target_type="billing_checkout_session",
        target_id=checkout.id,
        metadata={"status": result.status},
    )
    session.commit()
    _dispatch_post_commit_emails(session, post_commit_emails)
    return checkout_response(checkout)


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


def _activate_subscription_from_checkout(
    session: Session,
    *,
    checkout: BillingCheckoutSession,
    order: BillingPaymentOrder,
) -> None:
    if checkout.checkout_type in {"wallet_topup", "manual_invoice"}:
        return
    subscription = session.get(BillingSubscription, checkout.subscription_id)
    if subscription is None:
        return
    plan = session.get(BillingPlanVersion, checkout.plan_version_id)
    if plan is None:
        return
    now = _now()
    if (
        checkout.checkout_type in PLAN_CHECKOUT_TYPES
        or checkout.checkout_type == "subscription_mandate"
    ):
        interval = str((checkout.metadata_json or {}).get("interval") or "month")
        subscription.plan_version_id = plan.id
        subscription.plan_version = plan
        subscription.status = BillingSubscriptionStatus.ACTIVE
        subscription.segment = plan.segment
        subscription.billing_interval = interval
        subscription.current_period_start = now
        subscription.current_period_end = _period_end(now, interval)
        subscription.cancel_at_period_end = False
        subscription.provider = "pine_labs_plural"
        subscription.source = "self_service"
        subscription.externally_billable = True
        if checkout.checkout_type == "subscription_mandate":
            subscription.provider_subscription_id = (
                order.provider_subscription_id
                or checkout.provider_subscription_id
                or subscription.provider_subscription_id
            )
            subscription.mandate_status = BillingMandateStatus.ACTIVE
            subscription.mandate_payment_mode = order.payment_mode or "UPI"
            subscription.mandate_max_amount_minor = (
                subscription.mandate_max_amount_minor or checkout.total_amount_minor
            )
            subscription.mandate_last_debited_at = now
            subscription.mandate_next_debit_at = subscription.current_period_end
        item = session.scalar(
            select(BillingSubscriptionItem).where(
                BillingSubscriptionItem.subscription_id == subscription.id,
                BillingSubscriptionItem.item_type == "base_plan",
                BillingSubscriptionItem.status == "active",
            )
        )
        if item is None:
            item = BillingSubscriptionItem(
                subscription_id=subscription.id,
                item_code=plan.plan_code,
                item_type="base_plan",
            )
            session.add(item)
        item.item_code = plan.plan_code
        item.amount_minor = checkout.amount_minor
        item.currency = checkout.currency
        item.interval = interval
        item.status = "active"
        entitlements = resolve_entitlements(session, subscription)
        grant_included_monthly_credits(
            session,
            subscription=subscription,
            entitlements=entitlements,
        )
    elif checkout.checkout_type in TOPUP_CHECKOUT_TYPES:
        entitlements = _plan_entitlements(plan)
        quantity = int((checkout.metadata_json or {}).get("quantity") or 1)
        credit_topup = int(entitlements.get("ai_credits_topup") or 0) * quantity
        if credit_topup > 0:
            expiry_months = int(entitlements.get("expires_after_months") or 12)
            _append_credit_ledger(
                session,
                company_id=checkout.company_id,
                subscription_id=subscription.id,
                credit_bucket="topup",
                event_type=BillingCreditLedgerEventType.TOPUP_PURCHASE,
                delta=credit_topup,
                reason=f"Purchased {plan.display_name}.",
                source_object_type="billing_payment_order",
                source_object_id=order.id,
                expires_at=now + timedelta(days=31 * expiry_months),
            )
        else:
            interval = str((checkout.metadata_json or {}).get("interval") or "one_time")
            item_type = "add_on" if checkout.checkout_type == "addon" else "one_time_add_on"
            item_status = "active" if checkout.checkout_type == "addon" else "purchased"
            item = BillingSubscriptionItem(
                subscription_id=subscription.id,
                item_code=plan.plan_code,
                item_type=item_type,
                quantity=quantity,
                amount_minor=checkout.amount_minor,
                currency=checkout.currency,
                interval=interval,
                status=item_status,
                provider_item_id=order.provider_order_id,
                metadata_json={"payment_order_id": order.id, "checkout_session_id": checkout.id},
            )
            session.add(item)
            session.flush()
            record_audit(
                session,
                company_id=checkout.company_id,
                action="billing.add_on.activated",
                target_type="billing_subscription_item",
                target_id=item.id,
                actor_type=AuditActorType.SYSTEM,
                actor_label="billing_payment",
                metadata={
                    "add_on_code": plan.plan_code,
                    "interval": interval,
                    "item_type": item_type,
                    "source": "checkout",
                    "payment_order_id": order.id,
                },
            )


def _record_coupon_redemption_if_applied(
    session: Session,
    *,
    checkout: BillingCheckoutSession,
    order: BillingPaymentOrder,
) -> None:
    meta = checkout.metadata_json or {}
    coupon_id = meta.get("coupon_id")
    if not coupon_id:
        return
    coupon = session.scalar(
        select(BillingCoupon).where(BillingCoupon.id == str(coupon_id)).with_for_update()
    )
    if coupon is None:
        return
    existing = session.scalar(
        select(BillingCouponRedemption.id).where(
            BillingCouponRedemption.coupon_id == coupon.id,
            BillingCouponRedemption.company_id == checkout.company_id,
            BillingCouponRedemption.subscription_id == checkout.subscription_id,
        )
    )
    if existing:
        return
    coupon.redeemed_count = int(coupon.redeemed_count or 0) + 1
    session.add(
        BillingCouponRedemption(
            coupon_id=coupon.id,
            company_id=checkout.company_id,
            subscription_id=checkout.subscription_id,
            redeemed_by_membership_id=checkout.created_by_membership_id,
            discount_amount_minor=int(meta.get("discount_minor") or 0),
        )
    )
    session.add(coupon)


def _record_refund_accounting(
    session: Session,
    *,
    order: BillingPaymentOrder,
    checkout: BillingCheckoutSession,
    result: PineLabsPaymentStatusResult,
    is_partial: bool,
) -> None:
    """Idempotently record refund, credit note, wallet reversal, invoice & rollup updates."""

    from caseops_api.services.production_safety import resolve_finance_references
    from caseops_api.services.saas_wallet_and_invoicing import reverse_wallet_credit_for_refund

    gross_paid = int(order.amount_paid_minor or (order.amount_minor + order.tax_amount_minor))
    refund_gross = int(result.amount_received_minor or 0)
    if refund_gross <= 0 or (not is_partial and refund_gross >= gross_paid):
        refund_gross = gross_paid
    refund_ref = (
        result.provider_payment_id
        or result.provider_reference
        or f"pl-refund-{order.id[:12]}-{refund_gross}"
    )

    # Proportional taxable & GST split for Refund Record, Credit Note + Profit Rollup reversal.
    if gross_paid > 0 and refund_gross < gross_paid:
        cn_tax = int(
            (Decimal(refund_gross) * Decimal(int(order.tax_amount_minor)) / Decimal(gross_paid))
            .quantize(Decimal("1"), rounding=ROUND_HALF_UP)
        )
        cn_taxable = max(0, refund_gross - cn_tax)
    else:
        cn_taxable = int(order.amount_minor)
        cn_tax = int(order.tax_amount_minor)

    refund_row = session.scalar(
        select(BillingRefundRecord).where(
            BillingRefundRecord.company_id == order.company_id,
            BillingRefundRecord.payment_order_id == order.id,
            or_(
                BillingRefundRecord.provider_refund_id == refund_ref,
                BillingRefundRecord.status == "pending",
            ),
        )
    )
    if refund_row is None:
        refund_references = resolve_finance_references(
            session,
            company_id=order.company_id,
            subscription_id=order.subscription_id,
            payment_order_id=order.id,
        )
        refund_row = BillingRefundRecord(
            company_id=refund_references.company_id,
            subscription_id=refund_references.subscription_id,
            payment_order_id=refund_references.payment_order_id,
            provider=order.provider,
            provider_order_id=order.provider_order_id,
            provider_refund_id=refund_ref,
            status="processed",
            reason="Pine Labs refund processed",
            amount_minor=refund_gross,
            tax_reversal_minor=cn_tax,
            currency=order.currency,
            processed_at=_now(),
            payload_json={
                "event_type": result.event_type,
                "partial": is_partial,
                "raw": redact_provider_payload(result.raw_payload),
            },
        )
        session.add(refund_row)
        session.flush()
    else:
        if refund_row.status == "processed" and refund_row.provider_refund_id == refund_ref:
            return
        refund_row.provider_order_id = refund_row.provider_order_id or order.provider_order_id
        refund_row.provider_refund_id = refund_ref
        refund_row.status = "processed"
        refund_row.amount_minor = refund_gross
        refund_row.tax_reversal_minor = cn_tax
        refund_row.processed_at = refund_row.processed_at or _now()
        session.add(refund_row)
        session.flush()

    existing_cn = session.scalar(
        select(BillingCreditNote).where(BillingCreditNote.refund_record_id == refund_row.id)
    )
    if existing_cn is None:
        today = company_id_today(session, order.company_id, at=_now())
        cn_number = f"CO-CN-{today.strftime('%Y%m%d')}-{refund_row.id[:8].upper()}"
        credit_note_references = resolve_finance_references(
            session,
            company_id=order.company_id,
            subscription_id=order.subscription_id,
            payment_order_id=order.id,
            refund_record_id=refund_row.id,
        )
        session.add(
            BillingCreditNote(
                company_id=credit_note_references.company_id,
                subscription_id=credit_note_references.subscription_id,
                payment_order_id=credit_note_references.payment_order_id,
                refund_record_id=credit_note_references.refund_record_id,
                credit_note_number=cn_number,
                status="issued",
                reason=refund_row.reason or "Refund credit note",
                amount_minor=cn_taxable,
                tax_amount_minor=cn_tax,
                currency=order.currency,
                issued_on=today,
                metadata_json={"provider_refund_id": refund_ref, "partial": is_partial},
            )
        )

    if checkout.checkout_type == "wallet_topup":
        reverse_wallet_credit_for_refund(
            session,
            order=order,
            refund_gross_minor=refund_gross,
            refund_reference=refund_ref,
        )

    if order.invoice_id:
        inv = session.get(BillingManualInvoice, order.invoice_id)
        if inv is not None:
            if not is_partial and refund_gross >= gross_paid:
                inv.status = "refunded"
            inv.amount_received_minor = max(0, int(inv.amount_received_minor or 0) - refund_gross)
            session.add(inv)

    period_start, period_end = _month_window(order.paid_at or _now())
    rollup = session.scalar(
        select(BillingProfitRollup).where(
            BillingProfitRollup.company_id == order.company_id,
            BillingProfitRollup.period_start == period_start,
            BillingProfitRollup.period_end == period_end,
        )
    )
    if rollup is not None:
        rollup.recognized_revenue_minor = max(
            0, (rollup.recognized_revenue_minor or 0) - cn_taxable
        )
        rollup.tax_collected_minor = max(0, (rollup.tax_collected_minor or 0) - cn_tax)
        rollup.gross_profit_minor = rollup.recognized_revenue_minor - (
            rollup.total_variable_cost_minor or 0
        )
        if rollup.recognized_revenue_minor > 0:
            rollup.gross_margin_bps = round(
                rollup.gross_profit_minor * 10_000 / rollup.recognized_revenue_minor
            )
        session.add(rollup)


def apply_billing_payment_result(
    session: Session,
    *,
    order: BillingPaymentOrder,
    result: PineLabsPaymentStatusResult,
    event_source: str,
    post_commit_emails: list[tuple[str, str]] | None = None,
) -> None:
    from caseops_api.services.saas_wallet_and_invoicing import (
        credit_wallet_from_payment,
        dispatch_billing_email_best_effort,
        issue_saas_invoice_for_payment,
    )

    checkout = order.checkout_session
    if checkout is None:
        return
    normalized = result.status
    event_key = (result.event_type or "").strip().lower().replace(".", "_")
    if event_key in {"refund_failed", "payment_refund_failed"}:
        pending_refund = session.scalar(
            select(BillingRefundRecord)
            .where(
                BillingRefundRecord.company_id == order.company_id,
                BillingRefundRecord.payment_order_id == order.id,
                BillingRefundRecord.status == "pending",
            )
            .order_by(BillingRefundRecord.created_at.desc())
            .limit(1)
        )
        if pending_refund is not None:
            pending_refund.status = "failed"
            session.add(pending_refund)
        record_audit(
            session,
            company_id=order.company_id,
            action="billing.refund.failed",
            target_type="billing_payment_order",
            target_id=order.id,
            actor_type=AuditActorType.SYSTEM,
            actor_label=event_source,
            metadata={"event_type": result.event_type},
        )
        return

    if normalized == "paid":
        if order.status in {BillingPaymentOrderStatus.PAID, BillingPaymentOrderStatus.REFUNDED}:
            return
        order.status = BillingPaymentOrderStatus.PAID
        order.amount_paid_minor = result.amount_received_minor or checkout.total_amount_minor
        order.provider_order_id = result.provider_order_id or order.provider_order_id
        order.provider_payment_id = (
            result.provider_payment_id or result.provider_reference or order.provider_payment_id
        )
        if result.payment_mode:
            order.payment_mode = result.payment_mode
        if result.payment_method_summary:
            order.payment_method_summary = result.payment_method_summary
        if result.acquirer_rrn:
            order.acquirer_rrn = result.acquirer_rrn
        if result.provider_subscription_id:
            order.provider_subscription_id = result.provider_subscription_id
        order.provider_payload_json = redact_provider_payload(result.raw_payload)
        order.paid_at = _now()
        checkout.status = BillingCheckoutStatus.PAID
        checkout.provider_order_id = order.provider_order_id
        checkout.provider_payment_id = order.provider_payment_id
        if order.provider_subscription_id and not checkout.provider_subscription_id:
            checkout.provider_subscription_id = order.provider_subscription_id
        _activate_subscription_from_checkout(session, checkout=checkout, order=order)
        _record_coupon_redemption_if_applied(session, checkout=checkout, order=order)
        _create_or_update_profit_rollup(session, order=order, checkout=checkout)
        invoice = issue_saas_invoice_for_payment(session, order=order, checkout=checkout)
        if checkout.checkout_type == "wallet_topup":
            credit_wallet_from_payment(session, order=order, checkout=checkout, invoice=invoice)
        if post_commit_emails is not None:
            post_commit_emails.append((invoice.id, order.company_id))
        else:
            company = session.get(Company, order.company_id)
            if company is not None:
                dispatch_billing_email_best_effort(
                    session,
                    invoice=invoice,
                    company=company,
                    kind="payment_receipt",
                )
    elif normalized in {"failed", "cancelled", "expired"}:
        if order.status == BillingPaymentOrderStatus.PAID:
            return
        was_already_failed = order.status == BillingPaymentOrderStatus.FAILED
        order.status = (
            BillingPaymentOrderStatus.CANCELLED
            if normalized in {"cancelled", "expired"}
            else BillingPaymentOrderStatus.FAILED
        )
        order.provider_payload_json = redact_provider_payload(result.raw_payload)
        order.failed_at = _now()
        checkout.status = (
            BillingCheckoutStatus.CANCELLED
            if normalized in {"cancelled", "expired"}
            else BillingCheckoutStatus.FAILED
        )
        if normalized == "failed" and not was_already_failed:
            from caseops_api.services.saas_wallet_and_invoicing import (
                notify_billing_payment_failed,
            )

            notify_billing_payment_failed(session, order=order, checkout=checkout)
    elif normalized in {"refunded", "partially_refunded"}:
        if order.status != BillingPaymentOrderStatus.PAID:
            return
        is_partial = normalized == "partially_refunded"
        if not is_partial:
            order.status = BillingPaymentOrderStatus.REFUNDED
        order.provider_payload_json = redact_provider_payload(result.raw_payload)
        _record_refund_accounting(
            session,
            order=order,
            checkout=checkout,
            result=result,
            is_partial=is_partial,
        )
    else:
        if order.status not in TERMINAL_ORDER_STATUSES:
            order.status = BillingPaymentOrderStatus.PENDING
            checkout.status = BillingCheckoutStatus.PAYMENT_PENDING
    session.add_all([order, checkout])
    _record_usage_event_for_payment(session, order=order, source=event_source)


def _record_usage_event_for_payment(
    session: Session,
    *,
    order: BillingPaymentOrder,
    source: str,
) -> None:
    if order.status != BillingPaymentOrderStatus.PAID:
        return
    existing = session.scalar(
        select(BillingUsageEvent.id).where(
            BillingUsageEvent.company_id == order.company_id,
            BillingUsageEvent.source_type == "billing_payment_order",
            BillingUsageEvent.source_id == order.id,
        )
    )
    if existing:
        return
    session.add(
        BillingUsageEvent(
            company_id=order.company_id,
            subscription_id=order.subscription_id,
            usage_type="payment_gateway",
            quantity=1,
            unit="order",
            estimated_cost_minor=_estimated_payment_gateway_cost_minor(
                session,
                order.amount_paid_minor,
            ),
            source_type="billing_payment_order",
            source_id=order.id,
            metadata_json={"source": source},
        )
    )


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


def assert_ai_credits_available(
    session: Session,
    *,
    company_id: str | None,
    estimated_credits: int,
    client_platform: str | None = "web",
) -> None:
    from caseops_api.services.saas_wallet_and_invoicing import normalize_client_platform

    if not company_id or estimated_credits <= 0:
        return
    # This check runs immediately before the external provider call.  Keep the
    # entire preflight read-only so no SQLite writer lock can span provider
    # latency or block a concurrent lifecycle transaction.  Successful calls
    # materialize the projected grant/expiry state in ``debit_ai_credits``.
    with session.no_autoflush:
        account = session.scalar(
            select(BillingAccount).where(BillingAccount.company_id == company_id)
        )
        wallet_rate = get_settings().billing_wallet_credit_rate_minor
        wallet_balance = int(account.wallet_balance_minor or 0) if account is not None else 0
        billing_mode = account.billing_mode if account is not None else BillingMode.SUBSCRIPTION

        # Strict prepaid_wallet fence: always verify wallet balance regardless of plan credit cap.
        if billing_mode == BillingMode.PREPAID_WALLET:
            needed_minor = estimated_credits * wallet_rate
            if wallet_balance < needed_minor:
                detail = (
                    "Insufficient workspace usage balance for this action. "
                    "Contact your workspace administrator."
                    if normalize_client_platform(client_platform) == "ios"
                    else (
                        "Insufficient prepaid wallet balance for this AI action. "
                        "Please load funds into your CaseOps wallet."
                    )
                )
                raise HTTPException(
                    status_code=status.HTTP_402_PAYMENT_REQUIRED,
                    detail=detail,
                )
            return

        subscription = _latest_subscription(session, company_id)
        if subscription is None:
            # Preserve the established unrestricted behaviour for tenants
            # that have not entered the explicit billing bootstrap workflow.
            return
        if trial_has_ended(subscription):
            raise HTTPException(
                status_code=status.HTTP_402_PAYMENT_REQUIRED, detail=TRIAL_ENDED_DETAIL
            )
        entitlements = resolve_entitlements(session, subscription)
        if entitlements.get("ai_credits_monthly") is None:
            return
        projected = _projected_ai_credit_balance(
            session,
            subscription=subscription,
            entitlements=entitlements,
        )
        if projected < estimated_credits:
            # Only HYBRID mode spills over onto wallet; SUBSCRIPTION never raids wallet.
            if billing_mode == BillingMode.HYBRID:
                shortfall = estimated_credits - max(0, projected)
                wallet_needed = shortfall * wallet_rate
                if wallet_balance >= wallet_needed and wallet_needed > 0:
                    return
            raise HTTPException(
                status_code=status.HTTP_402_PAYMENT_REQUIRED,
                detail="AI credit balance is insufficient for this action.",
            )


def debit_ai_credits(
    session: Session,
    *,
    company_id: str | None,
    actor_membership_id: str | None,
    matter_id: str | None,
    purpose: str,
    credits: int,
    source_object_type: str | None = None,
    source_object_id: str | None = None,
    client_platform: str | None = "web",
    provider: str | None = None,
) -> None:
    from caseops_api.core.automated_test_context import paid_providers_blocked_for_request
    from caseops_api.services.paid_provider_safety import is_automated_qa_bot_company_slug
    from caseops_api.services.saas_wallet_and_invoicing import (
        build_usage_narration,
        debit_wallet_for_usage,
    )

    if not company_id or credits <= 0:
        return
    company = session.get(Company, company_id)
    if company is None:
        return
    normalized_provider = (provider or "").strip().lower()
    is_qa_bot_tenant = is_automated_qa_bot_company_slug(company.slug)
    if is_qa_bot_tenant:
        # Automated QA bot workspaces run exclusively on MockProvider at zero
        # external cost. Never debit credits or accumulate synthetic AI cost
        # rows in platform usage/profit reports for bot accounts.
        return
    is_zero_cost_call = (
        normalized_provider in {"mock", "noop", "off"}
        or paid_providers_blocked_for_request()
    )
    resolved_provider_key = (
        "mock"
        if is_zero_cost_call
        else (normalized_provider or get_settings().llm_provider or "llm")
    )

    def _effective_llm_cost_minor() -> int:
        if is_zero_cost_call:
            return 0
        cost_minor, _ = effective_cost_minor(
            session,
            category="llm",
            provider=resolved_provider_key,
        )
        return cost_minor

    account = session.scalar(select(BillingAccount).where(BillingAccount.company_id == company_id))
    billing_mode = account.billing_mode if account is not None else BillingMode.SUBSCRIPTION
    subscription = _subscription_for_gate(session, company)
    wallet_rate = get_settings().billing_wallet_credit_rate_minor
    narration = build_usage_narration(
        session,
        purpose_or_feature=purpose,
        credits=credits,
        matter_id=matter_id,
        actor_membership_id=actor_membership_id,
    )

    # Prepaid Wallet mode ALWAYS debits wallet (even if subscription has unlimited credits).
    if billing_mode == BillingMode.PREPAID_WALLET:
        debit_wallet_for_usage(
            session,
            company_id=company_id,
            amount_minor=credits * wallet_rate,
            narration=narration,
            category="ai_generation",
            feature_key=purpose,
            provider_key=resolved_provider_key,
            quantity=credits,
            unit="credit",
            actor_membership_id=actor_membership_id,
            matter_id=matter_id,
            subscription_id=subscription.id if subscription else None,
            reference_code=source_object_id,
            client_platform=client_platform,
        )
        llm_cost_minor = _effective_llm_cost_minor()
        record_usage(
            session,
            company_id=company_id,
            subscription_id=subscription.id if subscription else None,
            usage_type="ai_credit",
            feature_key="ai_generation",
            provider_key=resolved_provider_key,
            quantity=credits,
            unit="credit",
            actor_membership_id=actor_membership_id,
            matter_id=matter_id,
            credits_debited=credits,
            estimated_cost_minor=credits * llm_cost_minor,
            purpose=purpose,
            display_label=narration[:255],
            source_type=source_object_type,
            source_id=source_object_id,
            metadata={
                "billed_from": "prepaid_wallet",
                "wallet_charge_minor": credits * wallet_rate,
            },
        )
        return

    if subscription is None:
        return
    entitlements = resolve_entitlements(session, subscription)
    if entitlements.get("ai_credits_monthly") is None:
        llm_cost_minor = _effective_llm_cost_minor()
        record_usage(
            session,
            company_id=company_id,
            subscription_id=subscription.id,
            usage_type="ai_credit",
            feature_key="ai_generation",
            provider_key=resolved_provider_key,
            quantity=credits,
            unit="credit",
            actor_membership_id=actor_membership_id,
            matter_id=matter_id,
            credits_debited=credits,
            estimated_cost_minor=credits * llm_cost_minor,
            purpose=purpose,
            display_label=narration[:255],
            source_type=source_object_type,
            source_id=source_object_id,
        )
        return

    # Preflight projects these mutations without writing so an external
    # provider is never called while the SQLite writer lock is retained.
    # Materialize them only after a successful, schema-valid completion and
    # immediately before the usage debit.
    grant_included_monthly_credits(
        session,
        subscription=subscription,
        entitlements=entitlements,
    )
    expire_due_ai_credits(session, company_id=company_id)

    current_credits = _latest_credit_balance(session, company_id)
    wallet_billed_minor = 0

    if (
        billing_mode == BillingMode.HYBRID
        and current_credits < credits
        and account is not None
        and int(account.wallet_balance_minor or 0) > 0
    ):
        from_credits = max(0, current_credits)
        wallet_credits = credits - from_credits
        wallet_charge_minor = wallet_credits * wallet_rate
        if from_credits > 0:
            credit_narration = build_usage_narration(
                session,
                purpose_or_feature=purpose,
                credits=from_credits,
                matter_id=matter_id,
                actor_membership_id=actor_membership_id,
            )
            _append_credit_ledger(
                session,
                company_id=company_id,
                subscription_id=subscription.id,
                credit_bucket="pooled",
                event_type=BillingCreditLedgerEventType.USAGE_DEBIT,
                delta=-from_credits,
                reason=credit_narration,
                source_object_type=source_object_type,
                source_object_id=source_object_id,
                actor_membership_id=actor_membership_id,
            )
        if int(account.wallet_balance_minor or 0) >= wallet_charge_minor:
            wallet_narration = build_usage_narration(
                session,
                purpose_or_feature=purpose,
                credits=wallet_credits,
                matter_id=matter_id,
                actor_membership_id=actor_membership_id,
                extra=(
                    f"wallet overflow ({wallet_credits} of {credits} credits)"
                    if from_credits > 0
                    else None
                ),
            )
            debit_wallet_for_usage(
                session,
                company_id=company_id,
                amount_minor=wallet_charge_minor,
                narration=wallet_narration,
                category="ai_generation",
                feature_key=purpose,
                provider_key=resolved_provider_key,
                quantity=wallet_credits,
                unit="credit",
                actor_membership_id=actor_membership_id,
                matter_id=matter_id,
                subscription_id=subscription.id,
                reference_code=source_object_id,
                client_platform=client_platform,
            )
            wallet_billed_minor = wallet_charge_minor
        else:
            _append_credit_ledger(
                session,
                company_id=company_id,
                subscription_id=subscription.id,
                credit_bucket="pooled",
                event_type=BillingCreditLedgerEventType.USAGE_DEBIT,
                delta=-wallet_credits,
                reason=narration,
                source_object_type=source_object_type,
                source_object_id=source_object_id,
                actor_membership_id=actor_membership_id,
            )
    else:
        _append_credit_ledger(
            session,
            company_id=company_id,
            subscription_id=subscription.id,
            credit_bucket="pooled",
            event_type=BillingCreditLedgerEventType.USAGE_DEBIT,
            delta=-credits,
            reason=narration,
            source_object_type=source_object_type,
            source_object_id=source_object_id,
            actor_membership_id=actor_membership_id,
        )

    llm_cost_minor = _effective_llm_cost_minor()
    record_usage(
        session,
        company_id=company_id,
        subscription_id=subscription.id,
        usage_type="ai_credit",
        feature_key="ai_generation",
        provider_key=resolved_provider_key,
        quantity=credits,
        unit="credit",
        actor_membership_id=actor_membership_id,
        matter_id=matter_id,
        credits_debited=credits,
        estimated_cost_minor=credits * llm_cost_minor,
        purpose=purpose,
        display_label=narration[:255],
        source_type=source_object_type,
        source_id=source_object_id,
        metadata={"wallet_charge_minor": wallet_billed_minor} if wallet_billed_minor else None,
    )


def estimate_ai_credits_for_call(
    *,
    purpose: str,
    prompt_tokens: int,
    completion_tokens: int,
) -> int:
    token_total = max(prompt_tokens + completion_tokens, 1)
    base = max(1, round(token_total / 4_000))
    normalized_purpose = (purpose or "").strip().lower()
    if normalized_purpose in {
        "matter_file_qa",
        "hearing_pack",
        "draft",
        "draft_generation",
        "draft_revision",
        "drafting_preview",
        "contract_review",
        "notice_generation",
    }:
        return max(base, 2)
    if normalized_purpose.startswith("legal_update"):
        return 0
    return base


def _assert_trial_open(
    session: Session,
    subscription: BillingSubscription,
    *,
    context: SessionContext,
    target_type: str = "company",
) -> None:
    if not trial_has_ended(subscription):
        return
    trial_end = _to_aware(subscription.trial_end)
    record_from_context(
        session,
        context,
        action="billing_limit.trial_ended_blocked",
        target_type=target_type,
        target_id=context.company.id if target_type == "company" else None,
        result=AuditResult.DENIED,
        metadata={"trial_end": trial_end.isoformat() if trial_end else None},
    )
    raise HTTPException(status_code=status.HTTP_402_PAYMENT_REQUIRED, detail=TRIAL_ENDED_DETAIL)


def assert_user_limit(session: Session, *, context: SessionContext, role: MembershipRole) -> None:
    subscription = _subscription_for_gate(session, context.company)
    if subscription is None:
        return
    _assert_trial_open(session, subscription, context=context)
    entitlements = resolve_entitlements(session, subscription)
    internal, viewers = _membership_counts(session, context.company.id)
    if role == MembershipRole.VIEWER:
        limit = _coerce_int(entitlements.get("users_viewer_limit"))
        used = viewers
        action = "billing_limit.viewer_user_blocked"
    else:
        limit = _coerce_int(entitlements.get("users_internal_limit"))
        used = internal
        action = "billing_limit.internal_user_blocked"
    if limit is not None and used + 1 > limit:
        record_from_context(
            session,
            context,
            action=action,
            target_type="company",
            target_id=context.company.id,
            result=AuditResult.DENIED,
            metadata={"used": used, "limit": limit, "requested_role": role},
        )
        raise HTTPException(
            status_code=status.HTTP_402_PAYMENT_REQUIRED,
            detail="Billing plan user limit reached.",
        )


def assert_matter_limit(session: Session, *, context: SessionContext) -> None:
    subscription = _subscription_for_gate(session, context.company)
    if subscription is None:
        return
    _assert_trial_open(session, subscription, context=context)
    entitlements = resolve_entitlements(session, subscription)
    limit = _coerce_int(entitlements.get("matters_active_limit"))
    used = _active_matter_count(session, context.company.id)
    if limit is not None and used + 1 > limit:
        record_from_context(
            session,
            context,
            action="billing_limit.active_matter_blocked",
            target_type="company",
            target_id=context.company.id,
            result=AuditResult.DENIED,
            metadata={"used": used, "limit": limit},
        )
        raise HTTPException(
            status_code=status.HTTP_402_PAYMENT_REQUIRED,
            detail="Billing plan active matter limit reached.",
        )


def tracked_case_remaining_capacity(
    session: Session,
    *,
    context: SessionContext,
) -> int | None:
    """Return remaining tracked-case capacity, or ``None`` when unlimited."""

    subscription = _subscription_for_gate(session, context.company)
    if subscription is None:
        return None
    if trial_has_ended(subscription):
        return 0
    entitlements = resolve_entitlements(session, subscription)
    limit = _coerce_int(entitlements.get("tracked_cases_limit"))
    if limit is None:
        return None
    used = _tracked_case_count(session, context.company.id)
    return max(0, limit - used)


def assert_tracked_case_limit(session: Session, *, context: SessionContext) -> None:
    subscription = _subscription_for_gate(session, context.company)
    if subscription is not None:
        _assert_trial_open(session, subscription, context=context, target_type="tracked_case")
    remaining = tracked_case_remaining_capacity(session, context=context)
    if remaining is not None and remaining < 1:
        record_from_context(
            session,
            context,
            action="billing_limit.tracked_case_blocked",
            target_type="tracked_case",
            result=AuditResult.DENIED,
            metadata={"remaining": remaining},
        )
        raise HTTPException(
            status_code=status.HTTP_402_PAYMENT_REQUIRED,
            detail="Billing plan tracked case limit reached.",
        )


def assert_manual_refresh_limit(
    session: Session,
    *,
    context: SessionContext,
    tracked_case_id: str | None = None,
) -> None:
    subscription = _subscription_for_gate(session, context.company)
    if subscription is None:
        return
    _assert_trial_open(session, subscription, context=context, target_type="tracked_case")
    entitlements = resolve_entitlements(session, subscription)
    limit = _coerce_int(entitlements.get("manual_case_refreshes_daily"))
    used = _manual_refreshes_today(session, context.company)
    if limit is not None and used + 1 > limit:
        record_from_context(
            session,
            context,
            action="billing_limit.manual_refresh_blocked",
            target_type="tracked_case",
            target_id=tracked_case_id,
            result=AuditResult.DENIED,
            metadata={"used_today": used, "limit": limit},
        )
        raise HTTPException(
            status_code=status.HTTP_402_PAYMENT_REQUIRED,
            detail="Daily manual case refresh limit reached.",
        )


def record_manual_refresh_usage(
    session: Session,
    *,
    context: SessionContext,
    tracked_case_id: str | None,
) -> None:
    from caseops_api.core.automated_test_context import paid_providers_blocked_for_request
    from caseops_api.services.paid_provider_safety import is_automated_qa_bot_company_slug
    from caseops_api.services.saas_wallet_and_invoicing import (
        build_usage_narration,
        debit_wallet_for_usage,
    )

    is_zero_cost = (
        paid_providers_blocked_for_request()
        or is_automated_qa_bot_company_slug(context.company.slug)
    )
    if is_automated_qa_bot_company_slug(context.company.slug):
        return
    subscription = _subscription_for_gate(session, context.company)
    if is_zero_cost:
        case_refresh_cost_minor = 0
    else:
        case_refresh_cost_minor, _ = effective_cost_minor(
            session,
            category="case_refresh",
            provider="case_tracking",
        )
    narration = build_usage_narration(
        session,
        purpose_or_feature="case_tracking_manual_refresh",
        quantity=1,
        unit="refresh",
        tracked_case_id=tracked_case_id,
        actor_membership_id=context.membership.id,
    )
    account = session.scalar(
        select(BillingAccount).where(BillingAccount.company_id == context.company.id)
    )
    if (
        account is not None
        and account.billing_mode == BillingMode.PREPAID_WALLET
        and case_refresh_cost_minor > 0
        and int(account.wallet_balance_minor or 0) >= case_refresh_cost_minor
    ):
        debit_wallet_for_usage(
            session,
            company_id=context.company.id,
            amount_minor=case_refresh_cost_minor,
            narration=narration,
            category="case_refresh",
            feature_key="case_tracking_manual_refresh",
            provider_key="ecourtsindia",
            quantity=1,
            unit="refresh",
            actor_membership_id=context.membership.id,
            tracked_case_id=tracked_case_id,
            subscription_id=subscription.id if subscription is not None else None,
            reference_code=tracked_case_id,
        )
    record_usage(
        session,
        company_id=context.company.id,
        subscription_id=subscription.id if subscription is not None else None,
        usage_type="case_refresh",
        feature_key="case_tracking_manual_refresh",
        provider_key="ecourtsindia",
        quantity=1,
        unit="refresh",
        actor_membership_id=context.membership.id,
        tracked_case_id=tracked_case_id,
        estimated_cost_minor=case_refresh_cost_minor,
        display_label=narration[:255],
        source_type="tracked_case",
        source_id=tracked_case_id,
    )


def effective_storage_quota(session: Session, *, company: Company) -> int | None:
    # Storage summaries and workspace reads must be side-effect free. The old
    # gate helper called ensure_grandfathered_subscription(), which takes
    # FOR UPDATE locks on Company/BillingAccount even for a GET. An async
    # request could then wait on those locks before FastAPI had a chance to
    # finalize the read request's session, starving the event loop. Explicit
    # billing and mutation workflows remain responsible for creating state.
    subscription = _latest_subscription(session, company.id)
    if subscription is not None and trial_has_ended(subscription):
        # Read-only after the trial: stored files stay readable, and any new
        # upload exceeds a zero quota.
        return 0
    entitlements = current_entitlements_for_company(session, company.id)
    return _coerce_int(entitlements.get("storage_bytes_limit"))


def _breakdown_rows(rows: Iterable[tuple[Any, Any, Any, Any]]) -> list[BillingUsageBreakdownRow]:
    result = []
    for key, label, quantity, credits in rows:
        result.append(
            BillingUsageBreakdownRow(
                key=str(key or "unknown"),
                label=str(label or key or "Unknown"),
                quantity=int(quantity or 0),
                credits=int(credits or 0),
            )
        )
    return result


def usage_report(
    session: Session,
    *,
    context: SessionContext,
    period_start: datetime | None = None,
    period_end: datetime | None = None,
    commit_writes: bool = False,
) -> BillingUsageReportResponse:
    from caseops_api.services.saas_wallet_and_invoicing import _PURPOSE_LABELS

    subscription = ensure_grandfathered_subscription(session, context.company)
    entitlements = resolve_entitlements(session, subscription)
    if period_start is None or period_end is None:
        period_start = _to_aware(subscription.current_period_start) or _month_window()[0]
        period_end = _to_aware(subscription.current_period_end) or _month_window()[1]
    base_filters = [
        BillingUsageAttribution.company_id == context.company.id,
        BillingUsageAttribution.tenant_visible.is_(True),
        BillingUsageAttribution.created_at >= period_start,
        BillingUsageAttribution.created_at < period_end,
    ]
    raw_by_feature = session.execute(
        select(
            BillingUsageAttribution.feature_key,
            func.coalesce(func.sum(BillingUsageAttribution.provider_units), 0),
            func.coalesce(func.sum(BillingUsageAttribution.credits_debited), 0),
        )
        .where(*base_filters)
        .group_by(BillingUsageAttribution.feature_key)
        .order_by(func.sum(BillingUsageAttribution.provider_units).desc())
    )
    by_feature_rows = [
        BillingUsageBreakdownRow(
            key=str(key or "unknown"),
            label=_PURPOSE_LABELS.get(str(key or "").strip().lower())
            or str(key or "Unknown").replace("_", " ").replace(":", " — ").title(),
            quantity=int(quantity or 0),
            credits=int(credits or 0),
        )
        for key, quantity, credits in raw_by_feature
    ]
    by_user = session.execute(
        select(
            BillingUsageAttribution.actor_membership_id,
            func.coalesce(User.full_name, User.email, "System / Automated"),
            func.coalesce(func.sum(BillingUsageAttribution.provider_units), 0),
            func.coalesce(func.sum(BillingUsageAttribution.credits_debited), 0),
        )
        .join(
            CompanyMembership,
            CompanyMembership.id == BillingUsageAttribution.actor_membership_id,
            isouter=True,
        )
        .join(User, User.id == CompanyMembership.user_id, isouter=True)
        .where(*base_filters)
        .group_by(
            BillingUsageAttribution.actor_membership_id,
            User.full_name,
            User.email,
        )
    )
    by_matter = session.execute(
        select(
            BillingUsageAttribution.matter_id,
            Matter.title,
            func.coalesce(func.sum(BillingUsageAttribution.provider_units), 0),
            func.coalesce(func.sum(BillingUsageAttribution.credits_debited), 0),
        )
        .join(Matter, Matter.id == BillingUsageAttribution.matter_id, isouter=True)
        .where(*base_filters)
        .group_by(BillingUsageAttribution.matter_id, Matter.title)
    )
    by_case = session.execute(
        select(
            BillingUsageAttribution.tracked_case_id,
            TrackedCase.case_title,
            func.coalesce(func.sum(BillingUsageAttribution.provider_units), 0),
            func.coalesce(func.sum(BillingUsageAttribution.credits_debited), 0),
        )
        .join(TrackedCase, TrackedCase.id == BillingUsageAttribution.tracked_case_id, isouter=True)
        .where(*base_filters)
        .group_by(BillingUsageAttribution.tracked_case_id, TrackedCase.case_title)
    )
    daily = session.execute(
        select(
            func.date(BillingUsageAttribution.created_at),
            func.date(BillingUsageAttribution.created_at),
            func.coalesce(func.sum(BillingUsageAttribution.provider_units), 0),
            func.coalesce(func.sum(BillingUsageAttribution.credits_debited), 0),
        )
        .where(*base_filters)
        .group_by(func.date(BillingUsageAttribution.created_at))
        .order_by(func.date(BillingUsageAttribution.created_at).asc())
    )
    report = BillingUsageReportResponse(
        period_start=period_start,
        period_end=period_end,
        snapshot=_usage_snapshot(
            session,
            company=context.company,
            subscription=subscription,
            entitlements=entitlements,
        ),
        by_feature=by_feature_rows,
        by_user=_breakdown_rows(by_user),
        by_matter=_breakdown_rows(by_matter),
        by_tracked_case=_breakdown_rows(by_case),
        daily=_breakdown_rows(daily),
        by_provider=provider_spend_rows(
            session,
            company=context.company,
        ),
    )
    if commit_writes:
        _commit_if_transaction_writes(session)
    return report


def credit_ledger(
    session: Session,
    *,
    context: SessionContext,
    commit_writes: bool = False,
) -> BillingCreditLedgerResponse:
    ensure_grandfathered_subscription(session, context.company)
    expire_due_ai_credits(session, company_id=context.company.id)
    rows = list(
        session.scalars(
            select(BillingCreditLedger)
            .where(BillingCreditLedger.company_id == context.company.id)
            .order_by(BillingCreditLedger.created_at.desc())
            .limit(500)
        )
    )
    response = BillingCreditLedgerResponse(
        rows=[
            BillingCreditLedgerRecord(
                id=row.id,
                credit_bucket=row.credit_bucket,
                event_type=row.event_type,
                delta=row.delta,
                balance_after=row.balance_after,
                reason=row.reason,
                source_object_type=row.source_object_type,
                source_object_id=row.source_object_id,
                expires_at=row.expires_at,
                created_at=row.created_at,
            )
            for row in rows
        ]
    )
    if commit_writes:
        _commit_if_transaction_writes(session)
    return response


def list_invoices(session: Session, *, context: SessionContext) -> BillingInvoiceListResponse:
    from caseops_api.services.saas_wallet_and_invoicing import (
        DEFAULT_GST_RATE_BPS,
        compute_gst_split,
        financial_year_for_date,
        get_active_seller_profile,
        resolve_buyer_state,
    )

    seller = get_active_seller_profile(session)
    account = ensure_billing_account(session, context.company)
    default_buyer_code, default_buyer_state = resolve_buyer_state(
        account,
        fallback_state_code=seller.state_code,
        fallback_state_name=seller.state_name,
    )
    invoices = list(
        session.scalars(
            select(BillingManualInvoice)
            .where(BillingManualInvoice.company_id == context.company.id)
            .order_by(BillingManualInvoice.issued_on.desc(), BillingManualInvoice.created_at.desc())
        )
    )
    records: list[BillingInvoiceRecord] = []
    for invoice in invoices:
        cgst = int(invoice.cgst_amount_minor or 0)
        sgst = int(invoice.sgst_amount_minor or 0)
        igst = int(invoice.igst_amount_minor or 0)
        if invoice.tax_amount_minor > 0 and cgst == 0 and sgst == 0 and igst == 0:
            _, cgst, sgst, igst = compute_gst_split(
                invoice.amount_minor,
                tax_rate_bps=invoice.tax_rate_bps or DEFAULT_GST_RATE_BPS,
                seller_state_code=seller.state_code,
                buyer_state_code=invoice.place_of_supply_code or default_buyer_code,
                explicit_tax_minor=invoice.tax_amount_minor,
            )
        records.append(
            BillingInvoiceRecord(
                id=invoice.id,
                invoice_number=invoice.invoice_number,
                invoice_type=invoice.invoice_type or "manual",
                financial_year=invoice.financial_year
                or (financial_year_for_date(invoice.issued_on) if invoice.issued_on else None),
                receipt_number=invoice.receipt_number,
                sac_code=invoice.sac_code or seller.sac_code or "998314",
                place_of_supply=invoice.place_of_supply or default_buyer_state,
                place_of_supply_code=invoice.place_of_supply_code or default_buyer_code,
                amount_minor=invoice.amount_minor,
                tax_amount_minor=invoice.tax_amount_minor,
                cgst_amount_minor=cgst,
                sgst_amount_minor=sgst,
                igst_amount_minor=igst,
                total_amount_minor=invoice.amount_minor + invoice.tax_amount_minor,
                amount_received_minor=invoice.amount_received_minor,
                tds_deducted_minor=int(invoice.tds_deducted_minor or 0),
                currency=invoice.currency,
                status=invoice.status,
                issued_on=invoice.issued_on,
                due_on=invoice.due_on,
                paid_on=invoice.paid_on,
                payment_mode=invoice.payment_mode,
                payment_reference=invoice.payment_reference,
                payment_utr=invoice.payment_utr,
                payment_link_url=invoice.payment_link_url,
                payment_link_expires_at=invoice.payment_link_expires_at,
                invoice_emailed_at=invoice.invoice_emailed_at,
                receipt_emailed_at=invoice.receipt_emailed_at,
            )
        )
    return BillingInvoiceListResponse(invoices=records)


def credit_ledger_csv(session: Session, *, context: SessionContext) -> bytes:
    """Export AI credit ledger with unsigned credits_added/credits_used columns (Excel safe)."""

    rows = credit_ledger(session, context=context, commit_writes=False).rows
    return csv_bytes(
        [
            "created_at",
            "bucket",
            "event_type",
            "credits_added",
            "credits_used",
            "balance_after",
            "reason",
            "source_type",
            "source_id",
            "expires_at",
        ],
        (
            (
                row.created_at,
                row.credit_bucket,
                row.event_type,
                row.delta if row.delta > 0 else 0,
                abs(row.delta) if row.delta < 0 else 0,
                row.balance_after,
                row.reason,
                row.source_object_type,
                row.source_object_id,
                row.expires_at,
            )
            for row in rows
        ),
    )


def payments_csv(session: Session, *, context: SessionContext) -> bytes:
    from caseops_api.services.saas_wallet_and_invoicing import list_tenant_payments

    rows = list_tenant_payments(session, company_id=context.company.id, limit=500)
    return csv_bytes(
        [
            "created_at_utc",
            "created_at_ist",
            "paid_at_ist",
            "checkout_type",
            "merchant_reference",
            "invoice_number",
            "receipt_number",
            "status",
            "taxable_inr",
            "gst_inr",
            "total_inr",
            "amount_paid_inr",
            "currency",
            "payment_mode",
            "payment_method_summary",
            "acquirer_rrn",
            "client_platform",
        ],
        (
            (
                row["created_at"].isoformat()
                if isinstance(row["created_at"], datetime)
                else row["created_at"],
                row["created_at_ist"] or "",
                row["paid_at_ist"] or "",
                row["checkout_type"],
                row["merchant_reference"],
                row["invoice_number"] or "",
                row["receipt_number"] or "",
                row["status"],
                f"{int(row['amount_minor']) / 100:.2f}",
                f"{int(row['tax_amount_minor']) / 100:.2f}",
                f"{int(row['total_amount_minor']) / 100:.2f}",
                f"{int(row['amount_paid_minor']) / 100:.2f}",
                row["currency"],
                row["payment_mode"] or "",
                row["payment_method_summary"] or "",
                row["acquirer_rrn"] or "",
                row["client_platform"] or "web",
            )
            for row in rows
        ),
    )


def spend_csv(session: Session, *, context: SessionContext) -> bytes:
    report = usage_report(session, context=context, commit_writes=False)
    rows: list[tuple[Any, ...]] = []
    for row in report.by_feature:
        rows.append(("feature", row.key, row.label, row.quantity, row.credits))
    for row in report.by_provider:
        rows.append(
            (
                "provider",
                row.provider_key,
                row.label,
                f"{row.spent_minor / 100:.2f}",
                f"{row.budget_spent_minor / 100:.2f}",
            )
        )
    for row in report.by_user:
        rows.append(("user", row.key, row.label, row.quantity, row.credits))
    for row in report.by_matter:
        rows.append(("matter", row.key, row.label, row.quantity, row.credits))
    return csv_bytes(
        ["section", "key", "label", "quantity_or_spent_inr", "credits_or_budget_inr"],
        rows,
    )


def statement_csv(session: Session, *, context: SessionContext) -> bytes:
    from caseops_api.services.saas_wallet_and_invoicing import (
        get_active_seller_profile,
        list_wallet_ledger,
    )

    current = current_billing_state(session, context, commit_writes=False)
    seller = get_active_seller_profile(session)
    invoices = list_invoices(session, context=context).invoices
    wallet_data = list_wallet_ledger(session, company=context.company, limit=200)
    sub = current["subscription"]
    acct = current.get("billing_account")
    rows: list[tuple[Any, ...]] = [
        ("seller", seller.legal_name, f"GSTIN {seller.gstin}", "0.00", "0.00", ""),
        (
            "workspace",
            context.company.name,
            sub.plan_code if sub else "",
            "0.00",
            "0.00",
            _status_label(sub.status if sub else ""),
        ),
        (
            "wallet_balance",
            "Prepaid INR Wallet",
            acct.billing_mode if acct else "",
            f"{wallet_data['wallet_balance_minor'] / 100:.2f}",
            "0.00",
            "INR",
        ),
        (
            "ai_credit_balance",
            "Remaining AI Credits",
            str(current["usage"].ai_credits_remaining),
            "0.00",
            "0.00",
            "credits",
        ),
    ]
    for invoice in invoices:
        rows.append(
            (
                "invoice",
                invoice.invoice_number,
                invoice.receipt_number or invoice.payment_utr or invoice.payment_reference or "",
                f"{invoice.amount_received_minor / 100:.2f}",
                f"{invoice.total_amount_minor / 100:.2f}",
                _status_label(invoice.status),
            )
        )
    for entry in wallet_data["entries"][:100]:
        credit_inr = (
            f"{abs(entry['amount_minor']) / 100:.2f}" if entry["direction"] == "credit" else "0.00"
        )
        debit_inr = (
            f"{abs(entry['amount_minor']) / 100:.2f}" if entry["direction"] == "debit" else "0.00"
        )
        rows.append(
            (
                f"wallet_{entry['direction']}",
                entry["reference_code"] or entry["category"],
                f"{entry['timestamp_ist']} | {entry['narration']}",
                credit_inr,
                debit_inr,
                f"Bal INR {entry['balance_after_minor'] / 100:.2f}",
            )
        )
    return csv_bytes(
        [
            "kind",
            "reference",
            "description",
            "credit_or_paid_inr",
            "debit_or_billed_inr",
            "status_or_balance",
        ],
        rows,
    )


def _ascii_pdf_text(value: object) -> str:
    """Compatibility name; all PDF text now follows the lossless font policy."""
    from caseops_api.services.pdf_layout import pdf_text

    return pdf_text(value)


def _pdf_bytes(title: str, rows: Iterable[tuple[str, object]], **options: object) -> bytes:
    return _render_saas_pdf(title, rows, **options).body  # type: ignore[arg-type]


def _status_label(status: str | None) -> str:
    return (status or "").replace("_", " ").capitalize()


def _render_saas_pdf(
    title: str,
    rows: Iterable[tuple[str, object]],
    *,
    document_number: str = "",
    recipient: str | None = None,
    watermark_text: str | None = "CaseOps",
    verification_url: str | None = None,
    issuer_name: str = "Orchestrum Technologies LLP",
    issuer_lines: tuple[str, ...] | None = None,
) -> RenderedBillingDocument:
    """ENH-001: CaseOps's own billing PDFs use the shared branded layout.

    CaseOps is the issuer here, so the letterhead is CaseOps and its GSTIN; the
    tenant's firm branding never appears on an invoice CaseOps issues to it.
    """
    from caseops_api.services.pdf_layout import write_wrapped_table

    entries = [(label, value) for label, value in rows]

    def body(pdf) -> None:
        if recipient:
            pdf.set_font("Helvetica", "B", 9)
            pdf.multi_cell(
                0,
                5,
                _ascii_pdf_text(f"Bill to: {recipient}"),
                new_x="LMARGIN",
                new_y="NEXT",
            )
            pdf.ln(2)
        write_wrapped_table(
            pdf,
            headings=("Item", "Detail"),
            rows=[(_ascii_pdf_text(label), _ascii_pdf_text(value)) for label, value in entries],
            weights=(32, 68),
            font_size=8.5,
        )

    resolved_lines = issuer_lines or (f"GSTIN: {get_settings().billing_company_gstin}",)
    document = BillingDocument(
        title=title,
        document_number=document_number,
        issuer=DocumentIssuer(
            name=issuer_name,
            detail_lines=resolved_lines,
        ),
        author=issuer_name,
        watermark_text=watermark_text,
        verification_url=verification_url,
    )
    return render_billing_document(document, body)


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


def invoice_download_json(
    session: Session,
    *,
    context: SessionContext,
    invoice_id: str,
) -> bytes:
    from caseops_api.services.saas_wallet_and_invoicing import (
        buyer_snapshot_dict,
        financial_year_for_date,
        get_active_seller_profile,
        seller_snapshot_dict,
    )

    invoice = _invoice_for_tenant(session, context=context, invoice_id=invoice_id)
    seller_profile = get_active_seller_profile(session)
    account = ensure_billing_account(session, context.company)
    seller_info = invoice.seller_snapshot_json or seller_snapshot_dict(seller_profile)
    buyer_info = invoice.buyer_snapshot_json or buyer_snapshot_dict(
        context.company, account, seller=seller_profile
    )
    payload = {
        "id": invoice.id,
        "invoice_number": invoice.invoice_number,
        "receipt_number": invoice.receipt_number,
        "financial_year": invoice.financial_year
        or (financial_year_for_date(invoice.issued_on) if invoice.issued_on else None),
        "invoice_type": invoice.invoice_type or "manual",
        "sac_code": invoice.sac_code or seller_profile.sac_code,
        "place_of_supply": invoice.place_of_supply or buyer_info.get("state_name"),
        "place_of_supply_code": invoice.place_of_supply_code or buyer_info.get("state_code"),
        "seller": {
            "name": seller_info.get("legal_name") or seller_profile.legal_name,
            "trade_name": seller_info.get("trade_name") or "CaseOps",
            "gstin": seller_info.get("gstin") or seller_profile.gstin,
            "pan": seller_info.get("pan") or seller_profile.pan,
            "state_name": seller_info.get("state_name") or seller_profile.state_name,
            "state_code": seller_info.get("state_code") or seller_profile.state_code,
            "registered_address": seller_info.get("registered_address")
            or seller_profile.registered_address,
        },
        "buyer": buyer_info,
        "company": {
            "id": context.company.id,
            "name": context.company.name,
            "slug": context.company.slug,
        },
        "line_items": invoice.line_items_json or [],
        "amount_minor": invoice.amount_minor,
        "tax_amount_minor": invoice.tax_amount_minor,
        "cgst_amount_minor": int(invoice.cgst_amount_minor or 0),
        "sgst_amount_minor": int(invoice.sgst_amount_minor or 0),
        "igst_amount_minor": int(invoice.igst_amount_minor or 0),
        "total_amount_minor": invoice.amount_minor + invoice.tax_amount_minor,
        "amount_received_minor": invoice.amount_received_minor,
        "tds_deducted_minor": invoice.tds_deducted_minor,
        "currency": invoice.currency,
        "status": invoice.status,
        "issued_on": invoice.issued_on.isoformat() if invoice.issued_on else None,
        "due_on": invoice.due_on.isoformat() if invoice.due_on else None,
        "paid_on": invoice.paid_on.isoformat() if invoice.paid_on else None,
        "payment_mode": invoice.payment_mode,
        "payment_reference": invoice.payment_reference,
        "payment_utr": invoice.payment_utr,
        "payment_link_url": invoice.payment_link_url,
        "po_number": invoice.po_number,
    }
    return json.dumps(payload, separators=(",", ":"), sort_keys=True).encode("utf-8")


def invoice_download_pdf(
    session: Session,
    *,
    context: SessionContext,
    invoice_id: str,
) -> bytes:
    from caseops_api.services.saas_wallet_and_invoicing import render_saas_tax_invoice_pdf

    invoice = _invoice_for_tenant(session, context=context, invoice_id=invoice_id)
    rendered = render_saas_tax_invoice_pdf(
        session,
        invoice=invoice,
        company=context.company,
        membership_id=context.membership.id,
    )
    return rendered.body


def statement_pdf(session: Session, *, context: SessionContext) -> bytes:
    from caseops_api.services.saas_wallet_and_invoicing import (
        buyer_snapshot_dict,
        get_active_seller_profile,
        list_wallet_ledger,
    )

    current = current_billing_state(session, context, commit_writes=False)
    seller = get_active_seller_profile(session)
    account = ensure_billing_account(session, context.company)
    buyer = buyer_snapshot_dict(context.company, account, seller=seller)
    invoices = list_invoices(session, context=context).invoices
    wallet_data = list_wallet_ledger(session, company=context.company, limit=25)
    ledger = credit_ledger(session, context=context, commit_writes=False).rows[:15]
    statement_day = company_today(context.company, at=_now())
    sub = current["subscription"]
    rows: list[tuple[str, object]] = [
        ("Workspace", str(buyer.get("legal_name") or context.company.name)),
        ("Customer GSTIN", str(buyer.get("gstin") or "Unregistered / B2C")),
        ("Place of supply", f"{buyer.get('state_name') or ''} ({buyer.get('state_code') or ''})"),
        ("Statement date", format_display_date(statement_day)),
        ("Subscription", sub.plan_name if sub else ""),
        ("Status", _status_label(sub.status if sub else "")),
        ("Billing mode", _status_label(account.billing_mode)),
        ("Prepaid wallet balance", format_money_minor(wallet_data["wallet_balance_minor"], "INR")),
        ("Total wallet loaded", format_money_minor(wallet_data["total_credited_minor"], "INR")),
        ("Total wallet debited", format_money_minor(wallet_data["total_debited_minor"], "INR")),
        ("AI credit balance", current["usage"].ai_credits_remaining),
        ("Invoices count", len(invoices)),
    ]
    for invoice in invoices[:20]:
        gst_info = (
            f"CGST {format_money_minor(invoice.cgst_amount_minor, invoice.currency)} + "
            f"SGST {format_money_minor(invoice.sgst_amount_minor, invoice.currency)}"
            if (invoice.cgst_amount_minor or invoice.sgst_amount_minor)
            else f"IGST {format_money_minor(invoice.igst_amount_minor, invoice.currency)}"
        )
        rcp_part = f" | Receipt {invoice.receipt_number}" if invoice.receipt_number else ""
        ref_val = invoice.payment_utr or invoice.payment_reference
        utr_part = f" | Ref {ref_val}" if ref_val else ""
        rows.append(
            (
                f"Invoice {invoice.invoice_number}",
                f"{_status_label(invoice.status)} | total "
                f"{format_money_minor(invoice.total_amount_minor, invoice.currency)} "
                f"({gst_info}){rcp_part}{utr_part}",
            )
        )
    for entry in wallet_data["entries"][:15]:
        sign = "+" if entry["direction"] == "credit" else "-"
        amt_str = format_money_minor(abs(entry["amount_minor"]), "INR")
        bal_str = format_money_minor(entry["balance_after_minor"], "INR")
        rows.append(
            (
                f"Wallet {entry['direction']}",
                f"{entry['timestamp_ist']} | {sign}{amt_str} "
                f"| Bal {bal_str} | {entry['narration']}",
            )
        )
    for row in ledger:
        rows.append(
            (
                "Credit ledger",
                f"{row.event_type} | delta {row.delta} | balance {row.balance_after}",
            )
        )
    issuer_lines = (
        f"Trade name: {seller.trade_name} | GSTIN: {seller.gstin} | PAN: {seller.pan}",
        f"State: {seller.state_name} ({seller.state_code}) | SAC: {seller.sac_code}",
        f"{seller.registered_address} | {seller.billing_email}",
    )
    return _pdf_bytes(
        "CaseOps Billing Statement",
        rows,
        document_number=(
            f"Statement {format_display_date(statement_day)}"
        ),
        recipient=str(buyer.get("legal_name") or context.company.name),
        issuer_name=seller.legal_name,
        issuer_lines=issuer_lines,
    )


def cancel_subscription(
    session: Session,
    *,
    context: SessionContext,
    client_platform: str | None = "web",
) -> BillingSubscriptionRecord:
    from caseops_api.services.saas_wallet_and_invoicing import assert_checkout_platform_allowed

    assert_checkout_platform_allowed(client_platform)
    subscription = ensure_grandfathered_subscription(session, context.company)
    readiness = provider_readiness()
    live_sub_id = (
        subscription.provider_subscription_id
        if subscription.provider_subscription_id
        and not str(subscription.provider_subscription_id).startswith("mock-")
        and not readiness["provider_disabled"]
        and not readiness["mock"]
        and subscription.mandate_status
        in {
            BillingMandateStatus.ACTIVE,
            BillingMandateStatus.PAUSED,
            BillingMandateStatus.PENDING,
        }
        else None
    )
    if live_sub_id:
        sub_id = subscription.id
        session.commit()
        try:
            PineLabsGatewayClient().cancel_subscription(subscription_id=live_sub_id)
        except Exception as exc:
            logger.warning(
                "Pine Labs cancel_subscription failed for %s: %s", live_sub_id, type(exc).__name__
            )
            if isinstance(exc, HTTPException):
                raise
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail=(
                    "Pine Labs could not cancel the recurring UPI AutoPay mandate. "
                    "Please try again."
                ),
            ) from exc
        subscription = session.scalar(
            select(BillingSubscription)
            .options(selectinload(BillingSubscription.plan_version))
            .where(BillingSubscription.id == sub_id)
            .with_for_update()
        )
        assert subscription is not None

    subscription.cancel_at_period_end = True
    subscription.cancelled_at = _now()
    if subscription.mandate_status in {
        BillingMandateStatus.ACTIVE,
        BillingMandateStatus.PAUSED,
        BillingMandateStatus.PENDING,
    }:
        subscription.mandate_status = BillingMandateStatus.CANCELLED
    record_from_context(
        session,
        context,
        action="billing.subscription.cancel_requested",
        target_type="billing_subscription",
        target_id=subscription.id,
    )
    session.commit()
    return _subscription_record(subscription)


def reactivate_subscription(
    session: Session,
    *,
    context: SessionContext,
    client_platform: str | None = "web",
) -> BillingSubscriptionRecord:
    from caseops_api.services.saas_wallet_and_invoicing import assert_checkout_platform_allowed

    assert_checkout_platform_allowed(client_platform)
    subscription = ensure_grandfathered_subscription(session, context.company)
    subscription.cancel_at_period_end = False
    if subscription.status == BillingSubscriptionStatus.CANCELLED:
        subscription.status = BillingSubscriptionStatus.ACTIVE
    record_from_context(
        session,
        context,
        action="billing.subscription.reactivated",
        target_type="billing_subscription",
        target_id=subscription.id,
    )
    session.commit()
    return _subscription_record(subscription)


def export_credit_ledger_audited(session: Session, *, context: SessionContext) -> bytes:
    content = credit_ledger_csv(session, context=context)
    record_from_context(
        session,
        context,
        action="billing.credit_ledger.exported",
        target_type="billing_credit_ledger",
    )
    session.commit()
    return content


def download_invoice_audited(
    session: Session,
    *,
    context: SessionContext,
    invoice_id: str,
    fmt: Literal["pdf", "json"],
) -> tuple[bytes, str, str]:
    invoice = _invoice_for_tenant(session, context=context, invoice_id=invoice_id)
    safe_number = (invoice.invoice_number or invoice.id).replace("/", "-").replace(" ", "_")
    if fmt == "json":
        content = invoice_download_json(session, context=context, invoice_id=invoice_id)
        media_type = "application/json"
        filename = f"caseops-invoice-{safe_number}.json"
    else:
        content = invoice_download_pdf(session, context=context, invoice_id=invoice_id)
        media_type = "application/pdf"
        filename = f"caseops-invoice-{safe_number}.pdf"
    record_from_context(
        session,
        context,
        action="billing.invoice.downloaded",
        target_type="billing_manual_invoice",
        target_id=invoice_id,
    )
    session.commit()
    return content, media_type, filename


def download_receipt_audited(
    session: Session,
    *,
    context: SessionContext,
    invoice_id: str,
) -> tuple[bytes, str, str]:
    from caseops_api.services.saas_wallet_and_invoicing import render_saas_payment_receipt_pdf

    invoice = _invoice_for_tenant(session, context=context, invoice_id=invoice_id)
    rendered = render_saas_payment_receipt_pdf(
        session,
        invoice=invoice,
        company=context.company,
        membership_id=context.membership.id,
    )
    record_from_context(
        session,
        context,
        action="billing.receipt.downloaded",
        target_type="billing_manual_invoice",
        target_id=invoice.id,
        metadata={"receipt_number": invoice.receipt_number},
    )
    session.commit()
    safe_name = (invoice.receipt_number or invoice.invoice_number or invoice.id).replace("/", "-")
    return rendered.body, "application/pdf", f"caseops-receipt-{safe_name}.pdf"


def export_payments_audited(session: Session, *, context: SessionContext) -> bytes:
    content = payments_csv(session, context=context)
    record_from_context(
        session,
        context,
        action="billing.payments.exported",
        target_type="billing_payment_order",
    )
    session.commit()
    return content


def download_statement_audited(
    session: Session,
    *,
    context: SessionContext,
    fmt: Literal["csv", "pdf"],
) -> tuple[bytes, str, str]:
    if fmt == "pdf":
        content = statement_pdf(session, context=context)
        media_type = "application/pdf"
        filename = "caseops-billing-statement.pdf"
    else:
        content = statement_csv(session, context=context)
        media_type = "text/csv; charset=utf-8"
        filename = "caseops-billing-statement.csv"
    record_from_context(
        session,
        context,
        action="billing.statement.downloaded",
        target_type="billing_statement",
    )
    session.commit()
    return content, media_type, filename


def export_spend_report_audited(session: Session, *, context: SessionContext) -> bytes:
    content = spend_csv(session, context=context)
    record_from_context(
        session,
        context,
        action="billing.spend_report.exported",
        target_type="billing_usage_report",
    )
    session.commit()
    return content


def create_demo_request(
    session: Session,
    payload: DemoRequest,
    *,
    automated: bool = False,
    commit: bool = False,
) -> DemoRequestResponse:
    response = admit_demo(session, payload, automated=automated)
    # The scheduled worker owns transport; HTTP only acknowledges the durable outbox.
    if commit and session.in_transaction():
        session.commit()
    return response


def assert_trial_start_allowed(session: Session, payload: TrialStartRequest) -> None:
    email = str(payload.owner_email).strip().lower()
    domain = email.rsplit("@", 1)[-1] if "@" in email else ""
    mobile = (payload.mobile or "").strip() or None
    gstin = (payload.gstin or "").strip().upper() or None
    filters = [func.lower(BillingEnrollment.contact_email) == email]
    if domain and domain not in FREE_TRIAL_DOMAIN_EXEMPTIONS:
        filters.append(func.lower(BillingEnrollment.contact_email).like(f"%@{domain}"))
    if mobile:
        filters.append(BillingEnrollment.contact_mobile == mobile)
    if gstin:
        filters.append(func.upper(BillingEnrollment.gstin) == gstin)
    existing = session.scalar(
        select(BillingEnrollment.id)
        .where(
            BillingEnrollment.status == "trial_started",
            or_(*filters),
        )
        .limit(1)
    )
    if existing:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="A trial already exists for this email domain, mobile, or GSTIN.",
        )


def start_trial_for_company(
    session: Session,
    *,
    company: Company,
    selected_plan: str | None = None,
    coupon_code: str | None = None,
) -> BillingSubscription:
    account = ensure_billing_account(session, company)
    trial_plan = _get_plan(session, "trial")
    now = _now()
    existing = _latest_subscription(session, company.id)
    if existing is not None:
        subscription = existing
    else:
        subscription = BillingSubscription(company_id=company.id)
        session.add(subscription)
    subscription.billing_account_id = account.id
    subscription.plan_version_id = trial_plan.id
    subscription.status = BillingSubscriptionStatus.TRIALING
    subscription.segment = trial_plan.segment
    subscription.billing_interval = "one_time"
    subscription.trial_start = now
    subscription.trial_end = now + timedelta(days=14)
    subscription.current_period_start = now
    subscription.current_period_end = subscription.trial_end
    subscription.source = "trial_signup"
    subscription.externally_billable = False
    subscription.metadata_json = {
        "selected_plan": selected_plan,
        "coupon_code": coupon_code,
    }
    session.flush()
    session.add(
        BillingSubscriptionItem(
            subscription_id=subscription.id,
            item_code=trial_plan.plan_code,
            item_type="base_plan",
            quantity=1,
            amount_minor=0,
            interval="one_time",
            status="active",
        )
    )
    grant_included_monthly_credits(
        session,
        subscription=subscription,
        entitlements=_plan_entitlements(trial_plan),
    )
    return subscription


def complete_trial_signup(
    session: Session,
    *,
    company_id: str,
    payload: TrialStartRequest,
) -> BillingSubscription:
    company = session.get(Company, company_id)
    if company is None:
        raise NotFoundError("Company not found.")
    subscription = start_trial_for_company(
        session,
        company=company,
        selected_plan=payload.selected_plan,
        coupon_code=payload.coupon_code,
    )
    session.add(
        BillingEnrollment(
            company_id=company.id,
            contact_name=payload.owner_full_name,
            contact_email=str(payload.owner_email).lower(),
            contact_mobile=payload.mobile,
            company_name=payload.company_name,
            segment=payload.company_type,
            selected_plan=payload.selected_plan,
            source=payload.source,
            status="trial_started",
            gstin=payload.gstin,
            coupon_code=payload.coupon_code,
        )
    )
    session.commit()
    return subscription


_SUBSCRIPTION_LIFECYCLE_EVENTS = frozenset(
    {
        "subscription_activated",
        "subscription_charged",
        "subscription_paused",
        "subscription_resumed",
        "subscription_cancelled",
        "subscription_canceled",
        "subscription_halted",
        "subscription_completed",
        "subscription_expired",
        "presentation_failed",
    }
)


def handle_billing_provider_event(
    session: Session,
    *,
    payload: dict[str, object],
    raw_body: bytes,
    signature: str | None,
    webhook_id: str | None,
    webhook_timestamp: datetime | None,
) -> tuple[bool, str | None, bool]:
    from caseops_api.services.saas_wallet_and_invoicing import handle_subscription_webhook_event

    result = PineLabsGatewayClient().parse_webhook_payload(payload)
    event_id = _extract_provider_event_id(payload, raw_body=raw_body, webhook_id=webhook_id)
    provider_sub_id = result.provider_subscription_id or _extract_first(
        payload, "subscription_id", "mandate_id"
    )
    existing = None
    if webhook_id:
        existing = session.scalar(
            select(BillingProviderEvent).where(
                BillingProviderEvent.provider == "pine_labs_plural",
                BillingProviderEvent.webhook_id == webhook_id,
            )
        )
    if existing is None and event_id:
        existing = session.scalar(
            select(BillingProviderEvent).where(
                BillingProviderEvent.provider == "pine_labs_plural",
                BillingProviderEvent.provider_event_id == event_id,
            )
        )
    if existing is not None:
        existing.last_seen_at = _now()
        existing.retry_count += 1
        session.commit()
        return True, result.provider_order_id or provider_sub_id, True

    normalized_event_type = (
        str(result.event_type or payload.get("event_type") or payload.get("type") or "")
        .strip()
        .lower()
        .replace(".", "_")
    )
    is_subscription_lifecycle = (
        bool(provider_sub_id) and normalized_event_type in _SUBSCRIPTION_LIFECYCLE_EVENTS
    )

    has_matching_subscription = False
    if provider_sub_id:
        has_matching_subscription = bool(
            session.scalar(
                select(BillingSubscription.id)
                .where(BillingSubscription.provider_subscription_id == provider_sub_id)
                .limit(1)
            )
            or session.scalar(
                select(BillingCheckoutSession.id)
                .where(BillingCheckoutSession.provider_subscription_id == provider_sub_id)
                .limit(1)
            )
        )

    order = None
    if not (is_subscription_lifecycle and has_matching_subscription):
        order = _load_billing_order(
            session,
            provider_order_id=result.provider_order_id,
            provider_reference=result.provider_reference,
        )

    if order is None and not has_matching_subscription:
        # Leave unrelated Matter AR webhooks untouched for services.payments.
        return False, result.provider_order_id, False

    event = BillingProviderEvent(
        provider="pine_labs_plural",
        provider_event_id=event_id,
        webhook_id=webhook_id,
        webhook_timestamp=webhook_timestamp,
        signature_digest=_webhook_signature_digest(signature),
        event_type=str(
            result.event_type
            or payload.get("event_type")
            or payload.get("type")
            or "payment_status"
        ),
        provider_order_id=result.provider_order_id,
        provider_payment_id=result.provider_payment_id or result.provider_reference,
        provider_subscription_id=provider_sub_id,
        resource_id=result.provider_order_id or provider_sub_id,
        payload_json=redact_provider_payload(payload),
        processing_status="received",
    )
    session.add(event)

    post_commit_emails: list[tuple[str, str]] = []
    if is_subscription_lifecycle and has_matching_subscription:
        handled = handle_subscription_webhook_event(
            session,
            event=event,
            payload=payload,
            result=result,
            post_commit_emails=post_commit_emails,
        )
        if not handled:
            event.processing_status = "ignored"
        session.commit()
        _dispatch_post_commit_emails(session, post_commit_emails)
        return handled, result.provider_order_id or provider_sub_id, False

    if order is not None:
        previous_status = order.status
        apply_billing_payment_result(
            session,
            order=order,
            result=result,
            event_source="webhook",
            post_commit_emails=post_commit_emails,
        )
        if previous_status == BillingPaymentOrderStatus.PAID and result.status not in {
            "paid",
            "refunded",
            "partially_refunded",
        } and normalized_event_type not in {"refund_failed", "payment_refund_failed"}:
            event.processing_status = "ignored_out_of_order"
        else:
            event.processing_status = "processed"
        session.commit()
        _dispatch_post_commit_emails(session, post_commit_emails)
        return True, result.provider_order_id, False

    handled = handle_subscription_webhook_event(
        session,
        event=event,
        payload=payload,
        result=result,
        post_commit_emails=post_commit_emails,
    )
    if not handled:
        event.processing_status = "ignored"
    session.commit()
    _dispatch_post_commit_emails(session, post_commit_emails)
    return handled, result.provider_order_id or provider_sub_id, False


def _load_billing_order(
    session: Session,
    *,
    provider_order_id: str | None,
    provider_reference: str | None = None,
) -> BillingPaymentOrder | None:
    keys = [key for key in (provider_order_id, provider_reference) if key]
    if not keys:
        return None
    return session.scalar(
        select(BillingPaymentOrder)
        .options(selectinload(BillingPaymentOrder.checkout_session))
        .where(
            or_(
                BillingPaymentOrder.provider_order_id.in_(keys),
                BillingPaymentOrder.provider_payment_id.in_(keys),
                BillingPaymentOrder.provider_link_id.in_(keys),
                BillingPaymentOrder.merchant_reference.in_(keys),
            )
        )
    )


def _extract_provider_event_id(
    payload: dict[str, object],
    *,
    raw_body: bytes | None = None,
    webhook_id: str | None = None,
) -> str | None:
    """Extract a top-level provider event ID; NEVER fall back to nested data.id (order/sub ID)."""

    for key in ("event_id", "webhook_event_id", "notification_id", "id"):
        value = payload.get(key)
        if value is None or isinstance(value, (dict, list)):
            continue
        text = str(value).strip()
        if text:
            return text
    if webhook_id and webhook_id.strip():
        return webhook_id.strip()
    if raw_body is not None:
        return f"sha256:{hashlib.sha256(raw_body).hexdigest()[:32]}"
    return None


def _webhook_signature_digest(signature: str | None) -> str | None:
    if not signature:
        return None
    return hashlib.sha256(signature.encode("utf-8")).hexdigest()


def _extract_first(payload: dict[str, object], *keys: str) -> str | None:
    for key in keys:
        value = payload.get(key)
        if value is None:
            continue
        text = str(value).strip()
        if text:
            return text
    data = payload.get("data")
    if isinstance(data, dict):
        return _extract_first(data, *keys)
    return None


def platform_mrr_minor(session: Session) -> int:
    # Catalogue interval alternatives are not additional subscriptions.
    prices = session.execute(
        select(BillingPlanPrice.interval, func.sum(BillingPlanPrice.amount_minor))
        .join(
            BillingSubscription,
            and_(
                BillingSubscription.plan_version_id == BillingPlanPrice.plan_version_id,
                BillingSubscription.billing_interval == BillingPlanPrice.interval,
            ),
        )
        .where(
            BillingSubscription.status.in_(ACTIVE_SUBSCRIPTION_STATUSES),
            BillingPlanPrice.interval.in_(("month", "year")),
        )
        .group_by(BillingPlanPrice.interval)
    )
    return sum(
        int(amount or 0) if interval == "month" else round(int(amount or 0) / 12)
        for interval, amount in prices
    )


def platform_overview(session: Session) -> PlatformOverviewResponse:
    active_subscriptions = int(
        session.scalar(
            select(func.count(BillingSubscription.id)).where(
                BillingSubscription.status.in_(ACTIVE_SUBSCRIPTION_STATUSES)
            )
        )
        or 0
    )
    trial_count = int(
        session.scalar(
            select(func.count(BillingSubscription.id)).where(
                BillingSubscription.status == BillingSubscriptionStatus.TRIALING
            )
        )
        or 0
    )
    failed_payments = int(
        session.scalar(
            select(func.count(BillingPaymentOrder.id)).where(
                BillingPaymentOrder.status == BillingPaymentOrderStatus.FAILED
            )
        )
        or 0
    )
    mrr = platform_mrr_minor(session)
    profit_rows = list(session.scalars(select(BillingProfitRollup)))
    recognized = sum(row.recognized_revenue_minor for row in profit_rows)
    gross_revenue = sum(row.gross_revenue_minor for row in profit_rows)
    costs = sum(row.total_variable_cost_minor for row in profit_rows)
    gross_profit = sum(row.gross_profit_minor for row in profit_rows)
    margin = round(gross_profit * 10_000 / recognized) if recognized else None
    alerts = [
        {
            "company_id": row.company_id,
            "gross_margin_bps": row.gross_margin_bps,
            "gross_profit_minor": row.gross_profit_minor,
        }
        for row in profit_rows
        if row.gross_profit_minor < 0
        or (row.gross_margin_bps is not None and row.gross_margin_bps < 4000)
    ]
    alerts.extend(case_refresh_guardrail_warnings(session))
    return PlatformOverviewResponse(
        mrr_minor=mrr,
        arr_minor=mrr * 12,
        active_subscriptions=active_subscriptions,
        trial_count=trial_count,
        failed_payments=failed_payments,
        gross_revenue_minor=gross_revenue,
        recognized_revenue_minor=recognized,
        total_variable_cost_minor=costs,
        gross_profit_minor=gross_profit,
        gross_margin_bps=margin,
        margin_alerts=alerts,
    )


def platform_company_billing_detail(session: Session, company_id: str) -> dict[str, Any]:
    company = session.get(Company, company_id)
    if company is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Company not found.")
    subscription = ensure_grandfathered_subscription(session, company)
    entitlements = resolve_entitlements(session, subscription)
    account = ensure_billing_account(session, company)
    return {
        "company": {"id": company.id, "name": company.name, "slug": company.slug},
        "billing_account": _account_record(account),
        "subscription": _subscription_record(subscription),
        "entitlements": entitlements,
        "usage": _usage_snapshot(
            session,
            company=company,
            subscription=subscription,
            entitlements=entitlements,
        ),
        "invoices": list_invoices_for_company(session, company_id=company_id),
    }


def list_invoices_for_company(session: Session, *, company_id: str) -> list[dict[str, Any]]:
    rows = list(
        session.scalars(
            select(BillingManualInvoice)
            .where(BillingManualInvoice.company_id == company_id)
            .order_by(BillingManualInvoice.issued_on.desc())
        )
    )
    return [
        {
            "id": row.id,
            "invoice_number": row.invoice_number,
            "status": row.status,
            "amount_minor": row.amount_minor,
            "tax_amount_minor": row.tax_amount_minor,
            "amount_received_minor": row.amount_received_minor,
            "issued_on": row.issued_on.isoformat(),
            "due_on": row.due_on.isoformat() if row.due_on else None,
        }
        for row in rows
    ]


MAX_TRIAL_EXTENSION_DAYS = 90
_MAX_TRIAL_EXTENSION_HISTORY = 20


def _trial_extension_days_used(subscription: BillingSubscription) -> int:
    raw = (subscription.metadata_json or {}).get("trial_extension_days", 0)
    try:
        return max(0, int(raw))
    except (TypeError, ValueError):
        return 0


def _is_trial_subscription(subscription: BillingSubscription) -> bool:
    if subscription.status == BillingSubscriptionStatus.TRIALING:
        return True
    if subscription.status == BillingSubscriptionStatus.EXPIRED:
        if subscription.plan_version is not None and subscription.plan_version.plan_code == "trial":
            return True
        if subscription.trial_end is not None:
            return True
    return False


def serialize_trial_workspace_record(
    company: Company,
    subscription: BillingSubscription,
    *,
    now: datetime | None = None,
) -> dict[str, Any]:
    now_dt = now or _now()
    used = _trial_extension_days_used(subscription)
    is_trial = _is_trial_subscription(subscription)
    remaining = max(0, MAX_TRIAL_EXTENSION_DAYS - used) if is_trial else 0
    trial_start = _to_aware(subscription.trial_start)
    trial_end = _to_aware(subscription.trial_end)
    expired = bool(
        is_trial
        and (
            subscription.status == BillingSubscriptionStatus.EXPIRED
            or (trial_end is not None and trial_end <= now_dt)
        )
    )
    company_type = (
        company.company_type.value
        if hasattr(company.company_type, "value")
        else str(company.company_type or "")
    )
    return {
        "company_id": company.id,
        "company_name": company.name,
        "company_slug": company.slug,
        "company_type": company_type,
        "is_active": bool(company.is_active),
        "subscription_id": subscription.id,
        "subscription_status": str(subscription.status),
        "plan_code": subscription.plan_version.plan_code if subscription.plan_version else None,
        "trial_start": trial_start,
        "trial_end": trial_end,
        "trial_expired": expired,
        "extension_days_used": used,
        "extension_days_remaining": remaining,
        "max_extension_days": MAX_TRIAL_EXTENSION_DAYS,
        "can_extend": bool(is_trial and remaining > 0),
    }


def list_platform_trial_workspaces(
    session: Session,
    *,
    q: str | None = None,
    after_company_id: str | None = None,
    limit: int = 50,
) -> tuple[list[dict[str, Any]], str | None, bool]:
    """List workspaces whose current subscription is a trial (active or expired)."""
    if not 1 <= limit <= 100:
        raise ValueError("Trial list limit must be between 1 and 100.")
    newer_sub = aliased(BillingSubscription)
    has_newer_subscription = (
        select(newer_sub.id)
        .where(
            newer_sub.company_id == BillingSubscription.company_id,
            or_(
                newer_sub.created_at > BillingSubscription.created_at,
                and_(
                    newer_sub.created_at == BillingSubscription.created_at,
                    newer_sub.id > BillingSubscription.id,
                ),
            ),
        )
        .exists()
    )
    has_non_trial_active = (
        select(newer_sub.id)
        .where(
            newer_sub.company_id == BillingSubscription.company_id,
            newer_sub.id != BillingSubscription.id,
            newer_sub.status.in_(
                (
                    BillingSubscriptionStatus.ACTIVE,
                    BillingSubscriptionStatus.GRACE,
                    BillingSubscriptionStatus.MANUAL_ACTIVE,
                )
            ),
        )
        .exists()
    )
    query = (
        select(Company, BillingSubscription)
        .join(BillingSubscription, BillingSubscription.company_id == Company.id)
        .options(selectinload(BillingSubscription.plan_version))
        .where(
            or_(
                BillingSubscription.status == BillingSubscriptionStatus.TRIALING,
                and_(
                    BillingSubscription.status == BillingSubscriptionStatus.EXPIRED,
                    BillingSubscription.trial_end.is_not(None),
                ),
            ),
            ~has_newer_subscription,
            ~has_non_trial_active,
        )
    )
    term = (q or "").strip().lower()
    if term:
        query = query.where(
            or_(
                func.lower(Company.name).contains(term),
                func.lower(Company.slug).contains(term),
            )
        )
    if after_company_id:
        query = query.where(Company.id > after_company_id)
    rows = list(session.execute(query.order_by(Company.id.asc()).limit(limit + 1)).all())
    now = _now()
    page_rows = rows[:limit]
    items = [serialize_trial_workspace_record(comp, sub, now=now) for comp, sub in page_rows]
    has_more = len(rows) > limit
    last_id = page_rows[-1][0].id if has_more and page_rows else None
    return items, last_id, has_more


def extend_company_trial(
    session: Session,
    *,
    company_id: str,
    extension_days: int,
    reason: str,
    actor_user_id: str,
    actor_realm: str,
    actor_role: str,
) -> tuple[Company, BillingSubscription, dict[str, Any]]:
    """Extend a trial workspace by 1..90 days (capped at 90 cumulative days / 3 months)."""
    from caseops_api.core.problem_details import ProblemHTTPException
    from caseops_api.db.session import serialize_sqlite_writer

    if isinstance(extension_days, bool) or not (1 <= extension_days <= MAX_TRIAL_EXTENSION_DAYS):
        raise ProblemHTTPException(
            status.HTTP_400_BAD_REQUEST,
            problem_type="trial_extension_invalid_days",
            detail=f"Trial extension must be between 1 and {MAX_TRIAL_EXTENSION_DAYS} days.",
            extras={"code": "trial_extension_invalid_days"},
        )
    cleaned_reason = reason.strip()
    if len(cleaned_reason) < 3:
        raise ProblemHTTPException(
            status.HTTP_400_BAD_REQUEST,
            problem_type="trial_extension_reason_required",
            detail="Provide a short reason (at least 3 characters) for extending the trial.",
            extras={"code": "trial_extension_reason_required"},
        )

    serialize_sqlite_writer(session)
    company = session.scalar(
        select(Company)
        .where(Company.id == company_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if company is None:
        raise ProblemHTTPException(
            status.HTTP_404_NOT_FOUND,
            problem_type="company_not_found",
            detail="Company not found.",
            extras={"code": "company_not_found"},
        )
    subscriptions = list(
        session.scalars(
            select(BillingSubscription)
            .options(selectinload(BillingSubscription.plan_version))
            .where(BillingSubscription.company_id == company.id)
            .order_by(BillingSubscription.created_at.desc(), BillingSubscription.id.desc())
            .with_for_update()
            .execution_options(populate_existing=True)
        )
    )
    has_non_trial_active = any(
        row.status
        in {
            BillingSubscriptionStatus.ACTIVE,
            BillingSubscriptionStatus.GRACE,
            BillingSubscriptionStatus.MANUAL_ACTIVE,
        }
        for row in subscriptions
    )
    subscription = next(
        (row for row in subscriptions if row.status in ACTIVE_SUBSCRIPTION_STATUSES),
        subscriptions[0] if subscriptions else None,
    )
    if has_non_trial_active or subscription is None or not _is_trial_subscription(subscription):
        raise ProblemHTTPException(
            status.HTTP_409_CONFLICT,
            problem_type="trial_extension_not_eligible",
            detail="Only trial workspaces can have their trial period extended.",
            extras={"code": "trial_extension_not_eligible"},
        )

    used = _trial_extension_days_used(subscription)
    remaining = max(0, MAX_TRIAL_EXTENSION_DAYS - used)
    if extension_days > remaining:
        raise ProblemHTTPException(
            status.HTTP_400_BAD_REQUEST,
            problem_type="trial_extension_limit_exceeded",
            detail=(
                f"Cannot extend trial by {extension_days} days; "
                f"{remaining} of the {MAX_TRIAL_EXTENSION_DAYS}-day (3-month) "
                "maximum extension remains."
            ),
            extras={
                "code": "trial_extension_limit_exceeded",
                "remaining_days": remaining,
                "max_extension_days": MAX_TRIAL_EXTENSION_DAYS,
            },
        )

    now = _now()
    previous_trial_end = _to_aware(subscription.trial_end)
    base_end = max(now, previous_trial_end) if previous_trial_end is not None else now
    new_trial_end = base_end + timedelta(days=extension_days)

    subscription.status = BillingSubscriptionStatus.TRIALING
    subscription.trial_start = subscription.trial_start or now
    subscription.trial_end = new_trial_end
    subscription.current_period_start = subscription.current_period_start or now
    subscription.current_period_end = new_trial_end

    meta = dict(subscription.metadata_json or {})
    meta["trial_extension_days"] = used + extension_days
    history = list(meta.get("trial_extensions") or [])[-(_MAX_TRIAL_EXTENSION_HISTORY - 1) :]
    history.append(
        {
            "added_days": extension_days,
            "previous_trial_end": previous_trial_end.isoformat() if previous_trial_end else None,
            "new_trial_end": new_trial_end.isoformat(),
            "reason": cleaned_reason,
            "actor_user_id": actor_user_id,
            "actor_realm": actor_realm,
            "actor_role": actor_role,
            "extended_at": now.isoformat(),
        }
    )
    meta["trial_extensions"] = history
    subscription.metadata_json = meta
    session.add(subscription)
    session.flush()
    return company, subscription, serialize_trial_workspace_record(company, subscription, now=now)


def platform_mutate_subscription(
    session: Session,
    *,
    company_id: str,
    payload: PlatformSubscriptionMutation,
    platform_admin: PlatformAdminMembership,
    context: SessionContext,
) -> dict[str, Any]:
    company = session.get(Company, company_id)
    if company is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Company not found.")
    subscription = ensure_grandfathered_subscription(session, company)
    if payload.plan_code:
        plan = _get_plan(session, payload.plan_code)
        subscription.plan_version_id = plan.id
        subscription.segment = plan.segment
    subscription.billing_interval = payload.billing_interval
    subscription.status = payload.status
    subscription.source = "platform_admin"
    subscription.externally_billable = False if payload.status == "manual_active" else True
    subscription.current_period_start = subscription.current_period_start or _now()
    subscription.current_period_end = (
        None
        if subscription.billing_interval == "custom"
        else _period_end(subscription.current_period_start, subscription.billing_interval)
    )
    record_platform_audit(
        session,
        context=context,
        platform_admin=platform_admin,
        action="platform.subscription.updated",
        target_type="billing_subscription",
        target_id=subscription.id,
        company_id=company_id,
        metadata={"reason": payload.reason, "status": payload.status},
    )
    session.commit()
    return platform_company_billing_detail(session, company_id)


def platform_set_subscription_add_on(
    session: Session,
    *,
    company_id: str,
    payload: PlatformAddOnMutation,
    platform_admin: PlatformAdminMembership,
    context: SessionContext,
) -> dict[str, Any]:
    """Activate or end a recurring add-on on a company's subscription.

    This is the invoice-billed path: the platform admin activates what the
    tenant requested once the invoice is settled, and ends it when it lapses.
    """

    company = session.get(Company, company_id)
    if company is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Company not found.")
    subscription = ensure_grandfathered_subscription(session, company)
    add_on = _get_plan(session, payload.add_on_code)
    if add_on.segment != "add_on" or any(price.interval == "one_time" for price in add_on.prices):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Only a recurring add-on can be activated on a subscription.",
        )
    active = _active_add_on_items(session, subscription=subscription, add_on_code=add_on.plan_code)
    if payload.status == "active":
        _assert_add_on_on_sale(add_on)
        _assert_add_on_allowed(add_on, subscription)
        price = _select_price(add_on, payload.billing_interval)
        if active:
            item = active[0]
        else:
            item = BillingSubscriptionItem(
                item_code=add_on.plan_code, item_type="add_on", quantity=1, status="active"
            )
            # Through the relationship, so this session's loaded subscription
            # resolves the new item below.
            subscription.items.append(item)
        item.interval = price.interval
        item.amount_minor = price.amount_minor
        item.currency = price.currency
        item.metadata_json = {"source": "platform_admin"}
        items = [item]
    else:
        if not active:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"{add_on.display_name} is not active for this company.",
            )
        for item in active:
            item.status = "ended"
        items = active
    session.flush()
    verb = "activated" if payload.status == "active" else "ended"
    metadata = {
        "add_on_code": add_on.plan_code,
        "billing_interval": payload.billing_interval,
        "reason": payload.reason,
    }
    for item in items:
        record_platform_audit(
            session,
            context=context,
            platform_admin=platform_admin,
            action=f"platform.subscription.add_on_{verb}",
            target_type="billing_subscription_item",
            target_id=item.id,
            company_id=company_id,
            metadata=metadata,
        )
        record_audit(
            session,
            company_id=company_id,
            action=f"billing.add_on.{verb}",
            target_type="billing_subscription_item",
            target_id=item.id,
            actor_type=AuditActorType.SYSTEM,
            actor_label="platform_admin",
            metadata={**metadata, "source": "platform_admin"},
        )
    session.commit()
    return platform_company_billing_detail(session, company_id)


def platform_grant_credits(
    session: Session,
    *,
    company_id: str,
    payload: PlatformGrantCreditsRequest,
    platform_admin: PlatformAdminMembership,
    context: SessionContext,
) -> dict[str, Any]:
    company = session.get(Company, company_id)
    if company is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Company not found.")
    subscription = ensure_grandfathered_subscription(session, company)
    ledger = _append_credit_ledger(
        session,
        company_id=company_id,
        subscription_id=subscription.id,
        credit_bucket="manual",
        event_type=BillingCreditLedgerEventType.MANUAL_ADMIN_GRANT,
        delta=payload.credits,
        reason=payload.reason,
        platform_admin_id=platform_admin.id,
        expires_at=_now() + timedelta(days=365),
    )
    record_platform_audit(
        session,
        context=context,
        platform_admin=platform_admin,
        action="platform.credits.granted",
        target_type="billing_credit_ledger",
        target_id=ledger.id,
        company_id=company_id,
        metadata={"credits": payload.credits, "reason": payload.reason},
    )
    session.commit()
    return {"ledger_id": ledger.id, "balance_after": ledger.balance_after}


def platform_create_manual_invoice(
    session: Session,
    *,
    payload: PlatformManualInvoiceCreateRequest,
    platform_admin: PlatformAdminMembership,
    context: SessionContext,
) -> dict[str, Any]:
    from caseops_api.services.saas_wallet_and_invoicing import (
        DEFAULT_GST_RATE_BPS,
        buyer_snapshot_dict,
        compute_gst_split,
        financial_year_for_date,
        get_active_seller_profile,
        seller_snapshot_dict,
    )

    references = resolve_finance_references(
        session,
        company_id=payload.company_id,
        subscription_id=payload.subscription_id,
    )
    issued_on = company_id_today(session, payload.company_id, at=_now())
    company = session.get(Company, references.company_id)
    seller = get_active_seller_profile(session)
    account = ensure_billing_account(session, company) if company is not None else None
    buyer = (
        buyer_snapshot_dict(company, account, seller=seller)
        if company is not None
        else {
            "company_id": references.company_id,
            "state_code": seller.state_code,
            "state_name": seller.state_name,
        }
    )
    total_tax, cgst, sgst, igst = compute_gst_split(
        payload.amount_minor,
        tax_rate_bps=DEFAULT_GST_RATE_BPS,
        seller_state_code=seller.state_code,
        buyer_state_code=str(buyer.get("state_code") or seller.state_code),
        explicit_tax_minor=payload.tax_amount_minor,
    )
    row = BillingManualInvoice(
        company_id=references.company_id,
        subscription_id=references.subscription_id,
        payment_order_id=references.payment_order_id,
        checkout_session_id=references.checkout_session_id,
        invoice_type="manual",
        financial_year=financial_year_for_date(issued_on),
        invoice_number=payload.invoice_number,
        po_number=payload.po_number,
        sac_code=seller.sac_code,
        place_of_supply=str(buyer.get("state_name") or seller.state_name),
        place_of_supply_code=str(buyer.get("state_code") or seller.state_code),
        tax_rate_bps=DEFAULT_GST_RATE_BPS if total_tax > 0 else 0,
        amount_minor=payload.amount_minor,
        tax_amount_minor=total_tax,
        cgst_amount_minor=cgst,
        sgst_amount_minor=sgst,
        igst_amount_minor=igst,
        issued_on=issued_on,
        due_on=payload.due_on,
        seller_snapshot_json=seller_snapshot_dict(seller),
        buyer_snapshot_json=buyer,
        line_items_json=[
            {
                "description": payload.reason[:200],
                "sac_code": seller.sac_code,
                "quantity": 1,
                "unit_price_minor": payload.amount_minor,
                "taxable_minor": payload.amount_minor,
                "tax_minor": total_tax,
                "total_minor": payload.amount_minor + total_tax,
            }
        ],
        created_by_platform_admin_id=platform_admin.id,
        metadata_json={"reason": payload.reason},
    )
    session.add(row)
    session.flush()
    record_platform_audit(
        session,
        context=context,
        platform_admin=platform_admin,
        action="platform.manual_invoice.created",
        target_type="billing_manual_invoice",
        target_id=row.id,
        company_id=payload.company_id,
        metadata={"reason": payload.reason},
    )
    session.commit()
    return {
        "id": row.id,
        "invoice_number": row.invoice_number,
        "status": row.status,
        "amount_minor": row.amount_minor,
        "tax_amount_minor": row.tax_amount_minor,
        "total_amount_minor": row.amount_minor + row.tax_amount_minor,
    }


def platform_list_manual_invoices(
    session: Session,
    *,
    company_id: str | None = None,
    status_filter: str | None = None,
    limit: int = 100,
) -> list[dict[str, Any]]:
    filters = []
    if company_id:
        filters.append(BillingManualInvoice.company_id == company_id.strip())
    if status_filter:
        filters.append(BillingManualInvoice.status == status_filter.strip().lower())
    rows = list(
        session.execute(
            select(BillingManualInvoice, Company.name, Company.slug)
            .join(Company, Company.id == BillingManualInvoice.company_id, isouter=True)
            .where(*filters)
            .order_by(
                BillingManualInvoice.issued_on.desc(),
                BillingManualInvoice.created_at.desc(),
            )
            .limit(min(max(1, limit), 500))
        )
    )
    return [
        {
            "id": inv.id,
            "company_id": inv.company_id,
            "company_name": comp_name or "",
            "company_slug": comp_slug or "",
            "invoice_number": inv.invoice_number,
            "receipt_number": inv.receipt_number,
            "invoice_type": inv.invoice_type or "manual",
            "financial_year": inv.financial_year,
            "status": inv.status,
            "amount_minor": inv.amount_minor,
            "tax_amount_minor": inv.tax_amount_minor,
            "total_amount_minor": inv.amount_minor + inv.tax_amount_minor,
            "amount_received_minor": inv.amount_received_minor,
            "tds_deducted_minor": int(inv.tds_deducted_minor or 0),
            "currency": inv.currency,
            "issued_on": inv.issued_on.isoformat() if inv.issued_on else None,
            "due_on": inv.due_on.isoformat() if inv.due_on else None,
            "paid_on": inv.paid_on.isoformat() if inv.paid_on else None,
            "payment_mode": inv.payment_mode,
            "payment_reference": inv.payment_reference,
            "payment_utr": inv.payment_utr,
            "payment_link_url": inv.payment_link_url,
            "payment_link_expires_at": inv.payment_link_expires_at,
            "invoice_emailed_at": inv.invoice_emailed_at,
            "receipt_emailed_at": inv.receipt_emailed_at,
        }
        for inv, comp_name, comp_slug in rows
    ]


def platform_mark_manual_invoice_paid(
    session: Session,
    *,
    invoice_id: str,
    payload: PlatformManualInvoicePaidRequest,
    platform_admin: PlatformAdminMembership,
    context: SessionContext,
) -> dict[str, Any]:
    from caseops_api.services.saas_wallet_and_invoicing import (
        next_billing_document_number,
    )

    row = session.get(BillingManualInvoice, invoice_id)
    if row is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Invoice not found.")
    row.amount_received_minor = payload.amount_received_minor
    row.tds_deducted_minor = payload.tds_deducted_minor
    row.payment_reference = payload.payment_reference
    row.payment_mode = row.payment_mode or "MANUAL"
    row.paid_on = payload.paid_on or company_id_today(session, row.company_id, at=_now())
    total_due = int(row.amount_minor) + int(row.tax_amount_minor)
    total_settled = int(row.amount_received_minor) + int(row.tds_deducted_minor)
    row.status = "paid" if total_settled >= total_due else "partially_paid"
    if not row.receipt_number and row.status in {"paid", "partially_paid"}:
        receipt_no, _ = next_billing_document_number(
            session, doc_kind="receipt", issued_on=row.paid_on
        )
        row.receipt_number = receipt_no
    record_platform_audit(
        session,
        context=context,
        platform_admin=platform_admin,
        action="platform.manual_invoice.marked_paid",
        target_type="billing_manual_invoice",
        target_id=row.id,
        company_id=row.company_id,
        metadata={
            "reason": payload.reason,
            "payment_reference": payload.payment_reference,
            "receipt_number": row.receipt_number,
        },
    )
    target_invoice_id = row.id
    target_company_id = row.company_id
    should_email = row.status == "paid"
    session.commit()
    if should_email:
        _dispatch_post_commit_emails(session, [(target_invoice_id, target_company_id)])
    return {
        "id": row.id,
        "status": row.status,
        "amount_received_minor": row.amount_received_minor,
        "receipt_number": row.receipt_number,
    }


def platform_provider_events(
    session: Session,
    *,
    q: str | None = None,
    processing_status: str | None = None,
    event_type: str | None = None,
    limit: int = 100,
) -> list[dict[str, Any]]:
    filters = []
    if q:
        needle = f"%{q}%"
        filters.append(
            or_(
                BillingProviderEvent.provider_event_id.ilike(needle),
                BillingProviderEvent.provider_order_id.ilike(needle),
                BillingProviderEvent.provider_subscription_id.ilike(needle),
                BillingProviderEvent.webhook_id.ilike(needle),
            )
        )
    if processing_status:
        filters.append(BillingProviderEvent.processing_status == processing_status.strip().lower())
    if event_type:
        filters.append(BillingProviderEvent.event_type.ilike(f"%{event_type.strip()}%"))
    rows = list(
        session.scalars(
            select(BillingProviderEvent)
            .where(*filters)
            .order_by(BillingProviderEvent.first_seen_at.desc())
            .limit(min(max(1, limit), 500))
        )
    )
    return [
        {
            "id": row.id,
            "provider": row.provider,
            "provider_event_id": row.provider_event_id,
            "webhook_id": row.webhook_id,
            "event_type": row.event_type,
            "provider_order_id": row.provider_order_id,
            "provider_subscription_id": row.provider_subscription_id,
            "processing_status": row.processing_status,
            "first_seen_at": row.first_seen_at,
            "received_at": row.first_seen_at,
            "processed_at": row.last_seen_at,
            "error_message": row.error,
            "retry_count": row.retry_count,
        }
        for row in rows
    ]


def platform_usage_report_statement():
    return (
        select(
            BillingUsageAttribution.company_id,
            BillingUsageAttribution.feature_key,
            func.coalesce(func.sum(BillingUsageAttribution.provider_units), 0),
            func.coalesce(func.sum(BillingUsageAttribution.credits_debited), 0),
            func.coalesce(func.sum(BillingUsageAttribution.estimated_internal_cost_minor), 0),
        )
        .group_by(BillingUsageAttribution.company_id, BillingUsageAttribution.feature_key)
        .order_by(BillingUsageAttribution.company_id.asc())
    )


def platform_usage_report(session: Session) -> list[dict[str, Any]]:
    rows = list(session.execute(platform_usage_report_statement()))
    return [
        {
            "company_id": company_id,
            "feature_key": feature_key,
            "quantity": int(quantity or 0),
            "credits": int(credits or 0),
            "estimated_internal_cost_minor": int(cost or 0),
        }
        for company_id, feature_key, quantity, credits, cost in rows
    ]


def platform_profit_report_statement():
    return (
        select(BillingProfitRollup, Company.name)
        .join(Company, BillingProfitRollup.company_id == Company.id, isouter=True)
        .order_by(BillingProfitRollup.period_start.desc(), BillingProfitRollup.company_id.asc())
    )


def platform_profit_report(session: Session) -> list[dict[str, Any]]:
    rows = list(session.execute(platform_profit_report_statement()))
    return [_profit_rollup_record(row, company_name=company_name) for row, company_name in rows]


def platform_company_profitability(session: Session) -> list[dict[str, Any]]:
    rows = list(
        session.execute(
            select(
                Company.id,
                Company.name,
                func.coalesce(func.sum(BillingProfitRollup.gross_revenue_minor), 0),
                func.coalesce(func.sum(BillingProfitRollup.recognized_revenue_minor), 0),
                func.coalesce(func.sum(BillingProfitRollup.tax_collected_minor), 0),
                func.coalesce(func.sum(BillingProfitRollup.discount_minor), 0),
                func.coalesce(func.sum(BillingProfitRollup.payment_gateway_cost_minor), 0),
                func.coalesce(func.sum(BillingProfitRollup.llm_cost_minor), 0),
                func.coalesce(func.sum(BillingProfitRollup.embedding_cost_minor), 0),
                func.coalesce(func.sum(BillingProfitRollup.case_refresh_cost_minor), 0),
                func.coalesce(func.sum(BillingProfitRollup.document_processing_cost_minor), 0),
                func.coalesce(func.sum(BillingProfitRollup.storage_cost_minor), 0),
                func.coalesce(func.sum(BillingProfitRollup.manual_support_cost_minor), 0),
                func.coalesce(func.sum(BillingProfitRollup.manual_research_cost_minor), 0),
                func.coalesce(func.sum(BillingProfitRollup.total_variable_cost_minor), 0),
                func.coalesce(func.sum(BillingProfitRollup.gross_profit_minor), 0),
            )
            .join(BillingProfitRollup, BillingProfitRollup.company_id == Company.id, isouter=True)
            .group_by(Company.id, Company.name)
            .order_by(func.sum(BillingProfitRollup.gross_profit_minor).desc())
        )
    )
    result = []
    for (
        company_id,
        name,
        gross_revenue,
        revenue,
        tax,
        discount,
        gateway_cost,
        llm_cost,
        embedding_cost,
        case_refresh_cost,
        document_cost,
        storage_cost,
        support_cost,
        research_cost,
        cost,
        profit,
    ) in rows:
        margin = round(int(profit or 0) * 10_000 / int(revenue or 1)) if revenue else None
        result.append(
            {
                "company_id": company_id,
                "company_name": name,
                "gross_revenue_minor": int(gross_revenue or 0),
                "recognized_revenue_minor": int(revenue or 0),
                "tax_minor": int(tax or 0),
                "discounts_minor": int(discount or 0),
                "payment_provider_cost_minor": int(gateway_cost or 0),
                "payment_gateway_cost_minor": int(gateway_cost or 0),
                "llm_cost_minor": int(llm_cost or 0),
                "embedding_cost_minor": int(embedding_cost or 0),
                "case_refresh_cost_minor": int(case_refresh_cost or 0),
                "document_processing_cost_minor": int(document_cost or 0),
                "storage_cost_minor": int(storage_cost or 0),
                "manual_support_cost_minor": int(support_cost or 0),
                "manual_research_cost_minor": int(research_cost or 0),
                "total_variable_cost_minor": int(cost or 0),
                "gross_profit_minor": int(profit or 0),
                "gross_margin_bps": margin,
                "loss_risk": int(profit or 0) < 0 or (margin is not None and margin < 4000),
            }
        )
    return result


def _profit_rollup_record(
    row: BillingProfitRollup,
    *,
    company_name: str | None = None,
) -> dict[str, Any]:
    return {
        "company_id": row.company_id,
        "company_name": company_name,
        "period_start": row.period_start,
        "period_end": row.period_end,
        "gross_revenue_minor": row.gross_revenue_minor,
        "recognized_revenue_minor": row.recognized_revenue_minor,
        "tax_minor": row.tax_collected_minor,
        "tax_collected_minor": row.tax_collected_minor,
        "discounts_minor": row.discount_minor,
        "discount_minor": row.discount_minor,
        "payment_provider_cost_minor": row.payment_gateway_cost_minor,
        "payment_gateway_cost_minor": row.payment_gateway_cost_minor,
        "llm_cost_minor": row.llm_cost_minor,
        "embedding_cost_minor": row.embedding_cost_minor,
        "case_refresh_cost_minor": row.case_refresh_cost_minor,
        "document_processing_cost_minor": row.document_processing_cost_minor,
        "storage_cost_minor": row.storage_cost_minor,
        "manual_support_cost_minor": row.manual_support_cost_minor,
        "manual_research_cost_minor": row.manual_research_cost_minor,
        "total_variable_cost_minor": row.total_variable_cost_minor,
        "gross_profit_minor": row.gross_profit_minor,
        "gross_margin_bps": row.gross_margin_bps,
        "status": row.status,
    }


def platform_profit_csv(session: Session) -> bytes:
    return csv_bytes(
        [
            "company_id",
            "company_name",
            "period_start",
            "period_end",
            "gross_revenue_minor",
            "recognized_revenue_minor",
            "tax_minor",
            "discounts_minor",
            "payment_provider_cost_minor",
            "llm_cost_minor",
            "embedding_cost_minor",
            "case_refresh_cost_minor",
            "document_processing_cost_minor",
            "storage_cost_minor",
            "manual_support_cost_minor",
            "manual_research_cost_minor",
            "total_variable_cost_minor",
            "gross_profit_minor",
            "gross_margin_bps",
        ],
        (
            (
                row["company_id"],
                row.get("company_name"),
                row["period_start"],
                row["period_end"],
                row["gross_revenue_minor"],
                row["recognized_revenue_minor"],
                row["tax_minor"],
                row["discounts_minor"],
                row["payment_provider_cost_minor"],
                row["llm_cost_minor"],
                row["embedding_cost_minor"],
                row["case_refresh_cost_minor"],
                row["document_processing_cost_minor"],
                row["storage_cost_minor"],
                row["manual_support_cost_minor"],
                row["manual_research_cost_minor"],
                row["total_variable_cost_minor"],
                row["gross_profit_minor"],
                row["gross_margin_bps"],
            )
            for row in platform_profit_report(session)
        ),
    )


def platform_revenue_csv(session: Session) -> bytes:
    rows = list(
        session.scalars(
            select(BillingPaymentOrder)
            .where(BillingPaymentOrder.status == BillingPaymentOrderStatus.PAID)
            .order_by(BillingPaymentOrder.paid_at.desc())
        )
    )
    return csv_bytes(
        ["paid_at", "company_id", "merchant_reference", "amount_paid_minor", "tax_amount_minor"],
        (
            (
                row.paid_at,
                row.company_id,
                row.merchant_reference,
                row.amount_paid_minor,
                row.tax_amount_minor,
            )
            for row in rows
        ),
    )


def platform_create_coupon(
    session: Session,
    *,
    payload: PlatformCouponCreateRequest,
    platform_admin: PlatformAdminMembership,
    context: SessionContext,
) -> dict[str, Any]:
    row = BillingCoupon(
        code=payload.code.strip().upper(),
        description=payload.description,
        discount_type=payload.discount_type,
        discount_value=payload.discount_value,
        currency=payload.currency,
        duration=payload.duration,
        duration_periods=payload.duration_periods,
        max_redemptions=payload.max_redemptions,
        valid_until=payload.valid_until,
        created_by_platform_admin_id=platform_admin.id,
    )
    session.add(row)
    session.flush()
    record_platform_audit(
        session,
        context=context,
        platform_admin=platform_admin,
        action="platform.coupon.created",
        target_type="billing_coupon",
        target_id=row.id,
        metadata={"code": row.code, "reason": payload.reason},
    )
    session.commit()
    return {"id": row.id, "code": row.code, "status": row.status}


def platform_list_coupons(session: Session) -> list[dict[str, Any]]:
    rows = list(session.scalars(select(BillingCoupon).order_by(BillingCoupon.created_at.desc())))
    return [
        {
            "id": row.id,
            "code": row.code,
            "discount_type": row.discount_type,
            "discount_value": row.discount_value,
            "status": row.status,
            "redeemed_count": row.redeemed_count,
        }
        for row in rows
    ]


def platform_set_overage_policy(
    session: Session,
    *,
    company_id: str,
    payload: PlatformOveragePolicyRequest,
    platform_admin: PlatformAdminMembership,
    context: SessionContext,
) -> dict[str, Any]:
    row = session.scalar(
        select(BillingOveragePolicy).where(BillingOveragePolicy.company_id == company_id)
    )
    if row is None:
        row = BillingOveragePolicy(company_id=company_id)
        session.add(row)
    session.flush()
    row.overage_allowed = payload.overage_allowed
    row.unit_prices_json = payload.unit_prices
    row.cap_amount_minor = payload.cap_amount_minor
    row.ends_at = payload.ends_at
    row.approved_by_platform_admin_id = platform_admin.id
    row.reason = payload.reason
    record_platform_audit(
        session,
        context=context,
        platform_admin=platform_admin,
        action="platform.overage_policy.updated",
        target_type="billing_overage_policy",
        target_id=row.id,
        company_id=company_id,
        metadata={"reason": payload.reason},
    )
    session.commit()
    return {
        "id": row.id,
        "company_id": row.company_id,
        "overage_allowed": row.overage_allowed,
        "cap_amount_minor": row.cap_amount_minor,
    }
