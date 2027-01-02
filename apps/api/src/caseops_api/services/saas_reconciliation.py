"""Automated Pine Labs Online payment, UPI mandate, invoice & settlement reconciliation."""

from __future__ import annotations

import hashlib
import json
import logging
from datetime import UTC, date, datetime, timedelta
from typing import Any

from fastapi import HTTPException, status
from sqlalchemy import or_, select
from sqlalchemy.orm import Session, selectinload

from caseops_api.db.models import (
    BillingCheckoutStatus,
    BillingMandateStatus,
    BillingManualInvoice,
    BillingPaymentOrder,
    BillingPaymentOrderStatus,
    BillingPlanPrice,
    BillingProviderEvent,
    BillingProviderFeeReconciliation,
    BillingReconciliationException,
    BillingSettlementImport,
    BillingSettlementRow,
    BillingSubscription,
    BillingSubscriptionStatus,
    Company,
    PlatformAdminMembership,
)
from caseops_api.services.pine_labs import PineLabsGatewayClient
from caseops_api.services.platform_audit import record_platform_audit
from caseops_api.services.provider_costs import estimate_payment_gateway_cost_minor
from caseops_api.services.session_context import SessionContext
from caseops_api.services.tenant_time import DEFAULT_TENANT_TIMEZONE, tenant_today

logger = logging.getLogger(__name__)


def _now() -> datetime:
    return datetime.now(UTC)


def reconcile_pending_payment_orders(
    session: Session,
    *,
    max_orders: int = 50,
    stale_after_hours: int = 24,
) -> dict[str, int]:
    """Poll Pine Labs for pending SaaS payment orders and settle any completed payments."""

    from caseops_api.services.saas_billing import (
        _dispatch_post_commit_emails,
        apply_billing_payment_result,
        provider_readiness,
    )

    readiness = provider_readiness()
    now = _now()
    cutoff_expire = now - timedelta(hours=stale_after_hours)
    counts = {"checked": 0, "settled": 0, "failed": 0, "expired": 0, "errors": 0}

    pending_orders = list(
        session.scalars(
            select(BillingPaymentOrder)
            .options(selectinload(BillingPaymentOrder.checkout_session))
            .where(
                BillingPaymentOrder.status.in_(
                    (
                        BillingPaymentOrderStatus.CREATED,
                        BillingPaymentOrderStatus.PENDING,
                        BillingPaymentOrderStatus.AUTHORIZED,
                    )
                )
            )
            .order_by(BillingPaymentOrder.created_at.asc())
            .limit(max_orders)
        )
    )

    gateway = PineLabsGatewayClient()
    for order in pending_orders:
        counts["checked"] += 1
        created_at = (
            order.created_at.replace(tzinfo=UTC)
            if order.created_at.tzinfo is None
            else order.created_at
        )
        checkout_type = order.checkout_session.checkout_type if order.checkout_session else ""
        if (
            not order.provider_order_id
            and not order.provider_link_id
            and not order.provider_subscription_id
        ):
            if created_at < cutoff_expire:
                order.status = BillingPaymentOrderStatus.CANCELLED
                if order.checkout_session and order.checkout_session.status in {
                    BillingCheckoutStatus.CREATED,
                    BillingCheckoutStatus.PAYMENT_PENDING,
                }:
                    order.checkout_session.status = BillingCheckoutStatus.EXPIRED
                counts["expired"] += 1
            continue

        if readiness["provider_disabled"] or readiness["mock"]:
            # Do not auto-mark mock orders paid during background sweep.
            continue

        resource_type = "order"
        if checkout_type == "subscription_mandate" and order.provider_subscription_id:
            provider_ref = order.provider_subscription_id
            resource_type = "subscription"
        elif order.provider_link_id and (
            not order.provider_order_id or checkout_type == "manual_invoice"
        ):
            provider_ref = order.provider_link_id
            resource_type = "payment_link"
        else:
            provider_ref = order.provider_order_id or order.provider_link_id
        assert provider_ref is not None
        order_id = order.id
        session.commit()
        try:
            if resource_type != "order":
                try:
                    result = gateway.fetch_payment_status(
                        provider_order_id=provider_ref,
                        resource_type=resource_type,
                    )
                except TypeError:
                    result = gateway.fetch_payment_status(provider_order_id=provider_ref)
            else:
                result = gateway.fetch_payment_status(provider_order_id=provider_ref)
        except Exception as exc:  # pragma: no cover - network error resilience
            logger.warning("Reconcile poll failed for order %s: %s", order_id, type(exc).__name__)
            counts["errors"] += 1
            continue

        refreshed = session.scalar(
            select(BillingPaymentOrder)
            .options(selectinload(BillingPaymentOrder.checkout_session))
            .where(BillingPaymentOrder.id == order_id)
            .with_for_update()
        )
        if refreshed is None:
            continue
        previous = refreshed.status
        post_commit_emails: list[tuple[str, str]] = []
        apply_billing_payment_result(
            session,
            order=refreshed,
            result=result,
            event_source="scheduled_reconcile",
            post_commit_emails=post_commit_emails,
        )
        if (
            refreshed.status == BillingPaymentOrderStatus.PAID
            and previous != BillingPaymentOrderStatus.PAID
        ):
            counts["settled"] += 1
        elif refreshed.status in {
            BillingPaymentOrderStatus.FAILED,
            BillingPaymentOrderStatus.CANCELLED,
        }:
            counts["failed"] += 1
        elif created_at < cutoff_expire and refreshed.status == BillingPaymentOrderStatus.PENDING:
            refreshed.status = BillingPaymentOrderStatus.CANCELLED
            if refreshed.checkout_session:
                refreshed.checkout_session.status = BillingCheckoutStatus.EXPIRED
            counts["expired"] += 1
        session.commit()
        _dispatch_post_commit_emails(session, post_commit_emails)

    session.commit()
    return counts


def sync_pine_labs_settlements(
    session: Session,
    *,
    start_date: date | None = None,
    end_date: date | None = None,
    platform_admin: PlatformAdminMembership | None = None,
) -> dict[str, int]:
    """Fetch Pine Labs bank settlement batches by UTR and reconcile against BillingPaymentOrder."""

    from caseops_api.services.saas_billing import provider_readiness

    readiness = provider_readiness()
    counts = {"batches_fetched": 0, "rows_imported": 0, "matched": 0, "exceptions": 0, "errors": 0}
    if readiness["provider_disabled"] or readiness["mock"]:
        return counts

    today = tenant_today(DEFAULT_TENANT_TIMEZONE)
    resolved_end = end_date or today
    resolved_start = start_date or (resolved_end - timedelta(days=7))
    gateway = PineLabsGatewayClient()
    if hasattr(gateway, "list_all_settlements"):
        batches = gateway.list_all_settlements(
            start_date=resolved_start.isoformat(),
            end_date=resolved_end.isoformat(),
        )
    else:
        batches = gateway.list_settlements(
            start_date=resolved_start.isoformat(),
            end_date=resolved_end.isoformat(),
        )

    for batch in batches:
        counts["batches_fetched"] += 1
        source_key = f"pine-labs-utr-{batch.utr_number}"
        existing_import = session.scalar(
            select(BillingSettlementImport).where(
                BillingSettlementImport.provider == "pine_labs_plural",
                BillingSettlementImport.source_filename == source_key,
            )
        )
        if existing_import is not None:
            continue

        if not batch.transactions and batch.utr_number:
            try:
                batch = gateway.get_settlement_by_utr(utr=batch.utr_number)
            except Exception as exc:  # pragma: no cover - defensive
                logger.warning(
                    "Settlement UTR detail failed for %s: %s (will retry next cycle)",
                    batch.utr_number,
                    type(exc).__name__,
                )
                counts["errors"] += 1
                continue

        file_hash = hashlib.sha256(
            json.dumps(batch.raw_payload, sort_keys=True, default=str).encode("utf-8")
        ).hexdigest()
        import_row = BillingSettlementImport(
            provider="pine_labs_plural",
            source_filename=source_key,
            settlement_period_start=resolved_start,
            settlement_period_end=resolved_end,
            imported_by_platform_admin_id=platform_admin.id if platform_admin else None,
            status="processing",
            metadata_json={
                "file_sha256": file_hash,
                "utr_number": batch.utr_number,
                "bank_name": batch.bank_name,
            },
        )
        session.add(import_row)
        session.flush()

        txns = batch.transactions or [
            {
                "order_id": None,
                "payment_id": None,
                "utr_number": batch.utr_number,
                "transaction_amount_minor": batch.actual_transaction_amount_minor,
                "platform_fee_minor": batch.total_mdr_minor or batch.total_deduction_amount_minor,
                "gst_on_fee_minor": batch.total_gst_minor,
                "settled_amount_minor": batch.total_amount_minor,
            }
        ]
        matched = 0
        exceptions = 0
        for row_idx, txn in enumerate(txns):
            provider_order_id = (
                str(txn.get("order_id") or txn.get("provider_order_id") or "").strip() or None
            )
            provider_payment_id = (
                str(txn.get("payment_id") or txn.get("transaction_id") or "").strip() or None
            )
            txn_amount = (
                int(txn["transaction_amount_minor"])
                if txn.get("transaction_amount_minor") is not None
                else _coerce_txn_minor(
                    txn.get("transaction_amount") or txn.get("order_amount") or txn.get("amount")
                )
            )
            fee_minor = (
                int(txn["platform_fee_minor"])
                if txn.get("platform_fee_minor") is not None
                else _coerce_txn_minor(
                    txn.get("platform_fee") or txn.get("mdr_amount") or txn.get("fee")
                )
            )
            tax_minor = (
                int(txn["gst_on_fee_minor"])
                if txn.get("gst_on_fee_minor") is not None
                else _coerce_txn_minor(
                    txn.get("gst_on_fee")
                    or txn.get("gst_amount")
                    or txn.get("tax_on_fee")
                    or txn.get("tax")
                )
            )
            net_minor = (
                int(txn["settled_amount_minor"])
                if txn.get("settled_amount_minor") is not None
                else _coerce_txn_minor(txn.get("settled_amount") or txn.get("net_amount"))
            ) or max(0, txn_amount - fee_minor - tax_minor)

            order = _match_payment_order(
                session,
                provider_order_id=provider_order_id,
                provider_payment_id=provider_payment_id,
            )
            row_hash = hashlib.sha256(
                json.dumps(
                    {
                        "utr": batch.utr_number,
                        "idx": row_idx,
                        "order_id": provider_order_id,
                        "payment_id": provider_payment_id,
                        "amount": txn_amount,
                    },
                    sort_keys=True,
                ).encode("utf-8")
            ).hexdigest()
            sanitized_raw = {
                k: v for k, v in txn.items() if k.lower() not in {"card_number", "vpa", "email"}
            }
            if batch.utr_number:
                sanitized_raw["utr_number"] = batch.utr_number
            row = BillingSettlementRow(
                settlement_import_id=import_row.id,
                row_hash=row_hash,
                provider="pine_labs_plural",
                payment_order_id=order.id if order else None,
                provider_order_id=provider_order_id,
                provider_payment_id=provider_payment_id,
                settlement_status="settled",
                reconciliation_status="matched" if order is not None else "exception",
                amount_minor=txn_amount,
                provider_fee_minor=fee_minor,
                tax_minor=tax_minor,
                net_settlement_minor=net_minor,
                currency="INR",
                settled_on=_parse_date(batch.settled_date) or resolved_end,
                raw_row_json=sanitized_raw,
            )
            session.add(row)
            session.flush()
            counts["rows_imported"] += 1

            if order is None:
                exceptions += 1
                session.add(
                    BillingReconciliationException(
                        settlement_import_id=import_row.id,
                        settlement_row_id=row.id,
                        exception_type="unknown_provider_order_id",
                        severity="critical",
                        status="open",
                        details_json={
                            "utr": batch.utr_number,
                            "provider_order_id": provider_order_id,
                        },
                    )
                )
                continue

            matched += 1
            counts["matched"] += 1
            if batch.utr_number and not order.acquirer_rrn:
                order.acquirer_rrn = batch.utr_number
                session.add(order)
            if order.invoice_id and batch.utr_number:
                inv = session.get(BillingManualInvoice, order.invoice_id)
                if inv is not None and not inv.payment_utr:
                    inv.payment_utr = batch.utr_number
                    session.add(inv)

            expected_amount = int(
                order.amount_paid_minor or (order.amount_minor + order.tax_amount_minor)
            )
            if txn_amount and expected_amount and txn_amount != expected_amount:
                exceptions += 1
                session.add(
                    BillingReconciliationException(
                        settlement_import_id=import_row.id,
                        settlement_row_id=row.id,
                        payment_order_id=order.id,
                        exception_type="amount_mismatch",
                        severity="high",
                        amount_delta_minor=txn_amount - expected_amount,
                        status="open",
                        details_json={
                            "expected_amount_minor": expected_amount,
                            "actual_amount_minor": txn_amount,
                            "utr": batch.utr_number,
                        },
                    )
                )

            expected_fee = estimate_payment_gateway_cost_minor(
                session,
                amount_minor=expected_amount,
                provider="pine_labs_plural",
            )
            fee_delta = fee_minor - expected_fee
            session.add(
                BillingProviderFeeReconciliation(
                    provider="pine_labs_plural",
                    settlement_row_id=row.id,
                    payment_order_id=order.id,
                    expected_fee_minor=expected_fee,
                    actual_fee_minor=fee_minor,
                    delta_minor=fee_delta,
                    status="matched" if abs(fee_delta) <= 100 else "exception",
                )
            )
            if abs(fee_delta) > 100:
                exceptions += 1
                session.add(
                    BillingReconciliationException(
                        settlement_import_id=import_row.id,
                        settlement_row_id=row.id,
                        payment_order_id=order.id,
                        exception_type="provider_fee_mismatch",
                        severity="medium",
                        amount_delta_minor=fee_delta,
                        status="open",
                        details_json={
                            "expected_fee_minor": expected_fee,
                            "actual_fee_minor": fee_minor,
                        },
                    )
                )

            expected_mdr_gst = round(fee_minor * 18 / 100) if fee_minor > 0 else 0
            if (
                fee_minor > 0
                and (tax_minor > 0 or expected_mdr_gst > 100)
                and abs(tax_minor - expected_mdr_gst) > 100
            ):
                exceptions += 1
                session.add(
                    BillingReconciliationException(
                        settlement_import_id=import_row.id,
                        settlement_row_id=row.id,
                        payment_order_id=order.id,
                        exception_type="tax_mismatch",
                        severity="medium",
                        amount_delta_minor=tax_minor - expected_mdr_gst,
                        status="open",
                        details_json={
                            "expected_mdr_gst_minor": expected_mdr_gst,
                            "actual_mdr_gst_minor": tax_minor,
                        },
                    )
                )

        import_row.row_count = len(txns)
        import_row.matched_count = matched
        import_row.exception_count = exceptions
        import_row.status = "exceptions" if exceptions else "reconciled"
        counts["exceptions"] += exceptions
        session.add(import_row)
        session.commit()

    return counts


def _subscription_renewal_gross_minor(session: Session, sub: BillingSubscription) -> int:
    if sub.plan_version_id:
        price = session.scalar(
            select(BillingPlanPrice)
            .where(
                BillingPlanPrice.plan_version_id == sub.plan_version_id,
                BillingPlanPrice.interval == sub.billing_interval,
                BillingPlanPrice.effective_until.is_(None),
            )
            .order_by(BillingPlanPrice.effective_from.desc())
            .limit(1)
        )
        if price is not None and price.amount_minor:
            from caseops_api.services.saas_billing import _calculate_amounts

            _, _, total_minor = _calculate_amounts(price, quantity=1)
            return total_minor
    return 0


def _parse_utc_timestamp(value: object) -> datetime | None:
    if isinstance(value, datetime):
        return value.replace(tzinfo=UTC) if value.tzinfo is None else value
    if isinstance(value, str) and value.strip():
        try:
            parsed = datetime.fromisoformat(value.strip())
            return parsed.replace(tzinfo=UTC) if parsed.tzinfo is None else parsed
        except ValueError:
            return None
    return None


def reconcile_mandates_and_pending_invoices(
    session: Session,
    *,
    sync_mandates: bool = True,
    send_pending_invoice_links: bool = True,
) -> dict[str, int]:
    """Sync active/pending UPI AutoPay mandates, trigger NPCI 24h pre-debit
    notifications/debits, ensure pending invoices have payment links, and
    dispatch automated due-soon/overdue payment reminders."""

    from caseops_api.services.matter_billing import format_money_minor
    from caseops_api.services.notification_delivery import notify_billing_admin_alert
    from caseops_api.services.saas_billing import _dispatch_post_commit_emails, provider_readiness
    from caseops_api.services.saas_wallet_and_invoicing import (
        _finalize_mandate_activation,
        dispatch_billing_email_best_effort,
        ensure_invoice_payment_link,
    )
    from caseops_api.services.tenant_time import company_today

    counts = {
        "mandates_synced": 0,
        "pre_debit_notified": 0,
        "debits_executed": 0,
        "pending_invoices_notified": 0,
        "payment_reminders_sent": 0,
        "errors": 0,
    }
    readiness = provider_readiness()
    now = _now()

    if sync_mandates and not readiness["provider_disabled"] and not readiness["mock"]:
        gateway = PineLabsGatewayClient()
        subs = list(
            session.scalars(
                select(BillingSubscription).where(
                    BillingSubscription.provider_subscription_id.is_not(None),
                    BillingSubscription.mandate_status.in_(
                        (
                            BillingMandateStatus.PENDING,
                            BillingMandateStatus.ACTIVE,
                            BillingMandateStatus.PAUSED,
                        )
                    ),
                )
            )
        )
        for sub in subs:
            provider_sub_id = sub.provider_subscription_id
            if not provider_sub_id:
                continue
            sub_id = sub.id
            session.commit()
            try:
                res = gateway.fetch_subscription(subscription_id=provider_sub_id)
                refreshed = session.get(BillingSubscription, sub_id)
                if refreshed is None:
                    continue
                prev_mandate = refreshed.mandate_status
                post_commit_emails: list[tuple[str, str]] = []
                refreshed.mandate_status = res.mandate_status
                if (
                    prev_mandate == BillingMandateStatus.PENDING
                    and res.mandate_status == BillingMandateStatus.ACTIVE
                ):
                    inv = _finalize_mandate_activation(
                        session,
                        subscription=refreshed,
                        provider_sub_id=provider_sub_id,
                        checkout=None,
                    )
                    if inv is not None:
                        post_commit_emails.append((inv.id, refreshed.company_id))
                elif res.mandate_status == BillingMandateStatus.HALTED:
                    refreshed.status = BillingSubscriptionStatus.PAST_DUE
                    if prev_mandate != BillingMandateStatus.HALTED:
                        notify_billing_admin_alert(
                            session,
                            company_id=refreshed.company_id,
                            event_type="billing_mandate_halted",
                            source_id=f"mandate_halted:{refreshed.id}:{now.date().isoformat()}",
                            title="UPI AutoPay mandate halted",
                            body=(
                                "Your recurring UPI AutoPay mandate was halted by your bank or "
                                "UPI app. Open Billing to review your mandate or settle renewal."
                            ),
                            action_path="/app/admin/billing?section=mandate",
                            critical=True,
                            include_email=True,
                        )
                elif res.mandate_status == BillingMandateStatus.CANCELLED:
                    refreshed.cancel_at_period_end = True
                session.add(refreshed)
                session.commit()
                _dispatch_post_commit_emails(session, post_commit_emails)
                counts["mandates_synced"] += 1

                # NPCI UPI AutoPay recurring cycle: 24h Pre-Debit Notification -> Debit Execution.
                if (
                    refreshed.mandate_status == BillingMandateStatus.ACTIVE
                    and not refreshed.cancel_at_period_end
                    and refreshed.mandate_next_debit_at is not None
                ):
                    next_debit = (
                        refreshed.mandate_next_debit_at.replace(tzinfo=UTC)
                        if refreshed.mandate_next_debit_at.tzinfo is None
                        else refreshed.mandate_next_debit_at
                    )
                    cycle_key = next_debit.date().isoformat()
                    meta = dict(refreshed.metadata_json or {})
                    hours_until_due = (next_debit - now).total_seconds() / 3600.0
                    if (
                        24.0 <= hours_until_due <= 48.0
                        and meta.get("pre_debit_notified_cycle") != cycle_key
                    ):
                        renewal_gross = _subscription_renewal_gross_minor(session, refreshed)
                        if renewal_gross > 0:
                            pres_ref = f"CO-PDN-{refreshed.id[:12]}-{cycle_key.replace('-', '')}"
                            session.commit()
                            pdn = gateway.send_subscription_pre_debit_notification(
                                subscription_id=provider_sub_id,
                                merchant_presentation_reference=pres_ref,
                                amount_minor=renewal_gross,
                                due_date=next_debit,
                            )
                            refreshed = session.get(BillingSubscription, sub_id)
                            if refreshed is not None:
                                meta = dict(refreshed.metadata_json or {})
                                meta["pre_debit_notified_cycle"] = cycle_key
                                meta["pre_debit_presentation_id"] = pdn.presentation_id
                                meta["pre_debit_merchant_ref"] = pres_ref
                                meta["pre_debit_notified_at"] = now.isoformat()
                                refreshed.metadata_json = meta
                                session.add(refreshed)
                                notify_billing_admin_alert(
                                    session,
                                    company_id=refreshed.company_id,
                                    event_type="billing_mandate_pre_debit",
                                    source_id=f"mandate_pre_debit:{refreshed.id}:{cycle_key}",
                                    title="Upcoming UPI AutoPay renewal",
                                    body=(
                                        "Your CaseOps subscription renewal of "
                                        f"{format_money_minor(renewal_gross, 'INR')} "
                                        f"is scheduled for UPI AutoPay auto-debit on {cycle_key}."
                                    ),
                                    action_path="/app/admin/billing?section=mandate",
                                    critical=False,
                                    include_email=True,
                                )
                                session.commit()
                                counts["pre_debit_notified"] += 1
                    elif (
                        next_debit <= now
                        and meta.get("pre_debit_notified_cycle") == cycle_key
                        and meta.get("pre_debit_executed_cycle") != cycle_key
                        and meta.get("pre_debit_presentation_id")
                    ):
                        notified_at_raw = meta.get("pre_debit_notified_at")
                        elapsed_ok = True
                        if isinstance(notified_at_raw, str):
                            try:
                                notified_at = datetime.fromisoformat(notified_at_raw)
                                if notified_at.tzinfo is None:
                                    notified_at = notified_at.replace(tzinfo=UTC)
                                elapsed_ok = (now - notified_at) >= timedelta(hours=24)
                            except ValueError:
                                elapsed_ok = True
                        if elapsed_ok:
                            pres_id = str(meta["pre_debit_presentation_id"])
                            pres_ref = str(
                                meta.get("pre_debit_merchant_ref")
                                or f"CO-EXE-{refreshed.id[:12]}-{cycle_key.replace('-', '')}"
                            )
                            session.commit()
                            gateway.execute_subscription_debit(
                                presentation_id=pres_id,
                                merchant_presentation_reference=pres_ref,
                            )
                            refreshed = session.get(BillingSubscription, sub_id)
                            if refreshed is not None:
                                meta = dict(refreshed.metadata_json or {})
                                meta["pre_debit_executed_cycle"] = cycle_key
                                meta["pre_debit_executed_at"] = now.isoformat()
                                refreshed.metadata_json = meta
                                session.add(refreshed)
                                session.commit()
                                counts["debits_executed"] += 1
            except Exception as exc:  # pragma: no cover - resilience
                logger.warning("Mandate sync failed for %s: %s", sub_id, type(exc).__name__)
                counts["errors"] += 1

    if send_pending_invoice_links and not readiness["provider_disabled"]:
        pending_invoices = list(
            session.scalars(
                select(BillingManualInvoice)
                .where(
                    BillingManualInvoice.status.in_(("issued", "partially_paid")),
                    BillingManualInvoice.invoice_emailed_at.is_(None),
                )
                .order_by(BillingManualInvoice.issued_on.asc())
                .limit(25)
            )
        )
        for inv in pending_invoices:
            company = session.get(Company, inv.company_id)
            if company is None or not company.is_active:
                continue
            try:
                out = ensure_invoice_payment_link(
                    session,
                    invoice=inv,
                    company=company,
                    client_platform="web",
                    send_email=True,
                )
                if out.get("payment_link_url"):
                    amount_fmt = format_money_minor(
                        int(out.get("amount_due_minor") or 0), inv.currency
                    )
                    notify_billing_admin_alert(
                        session,
                        company_id=company.id,
                        event_type="billing_invoice_issued",
                        source_id=f"invoice_issued:{inv.id}",
                        title=f"Pending GST invoice {inv.invoice_number}",
                        body=(
                            f"GST Tax Invoice {inv.invoice_number} ({amount_fmt}) is ready "
                            "for online payment via Pine Labs or Prepaid Wallet."
                        ),
                        action_path=f"/app/admin/billing?pay_invoice={inv.id}",
                        critical=False,
                        include_email=not bool(out.get("emailed")),
                    )
                    session.commit()
                    counts["pending_invoices_notified"] += 1
            except Exception as exc:  # pragma: no cover - resilience
                logger.warning(
                    "Pending invoice link generation failed for %s: %s", inv.id, type(exc).__name__
                )
                counts["errors"] += 1

        # Automated due-soon (<= 3 days, 48h debounce) & overdue (72h debounce, max 5) reminders.
        reminder_candidates = list(
            session.scalars(
                select(BillingManualInvoice)
                .where(
                    BillingManualInvoice.status.in_(("issued", "partially_paid")),
                    BillingManualInvoice.invoice_emailed_at.is_not(None),
                    BillingManualInvoice.due_on.is_not(None),
                )
                .order_by(BillingManualInvoice.due_on.asc())
                .limit(50)
            )
        )
        for inv in reminder_candidates:
            company = session.get(Company, inv.company_id)
            if company is None or not company.is_active or inv.due_on is None:
                continue
            today_local = company_today(company, at=now)
            days_until_due = (inv.due_on - today_local).days
            if days_until_due > 3:
                continue
            meta = dict(inv.metadata_json or {})
            reminder_count = int(meta.get("reminder_count") or 0)
            if reminder_count >= 5:
                continue
            debounce_hours = 72 if days_until_due < 0 else 48
            last_touch = _parse_utc_timestamp(
                meta.get("last_reminder_at")
            ) or _parse_utc_timestamp(inv.invoice_emailed_at)
            if last_touch is not None and (now - last_touch) < timedelta(hours=debounce_hours):
                continue
            try:
                out = ensure_invoice_payment_link(
                    session,
                    invoice=inv,
                    company=company,
                    client_platform="web",
                    send_email=False,
                )
                emailed, _err = dispatch_billing_email_best_effort(
                    session,
                    invoice=inv,
                    company=company,
                    kind="payment_reminder",
                )
                amount_fmt = format_money_minor(
                    int(out.get("amount_due_minor") or 0), inv.currency
                )
                is_overdue = days_until_due < 0
                alerted = notify_billing_admin_alert(
                    session,
                    company_id=company.id,
                    event_type=(
                        "billing_invoice_overdue" if is_overdue else "billing_invoice_due_soon"
                    ),
                    source_id=f"invoice_reminder:{inv.id}:{reminder_count + 1}",
                    title=(
                        f"Overdue GST invoice {inv.invoice_number}"
                        if is_overdue
                        else f"Payment reminder: GST invoice {inv.invoice_number}"
                    ),
                    body=(
                        f"Invoice {inv.invoice_number} ({amount_fmt}) "
                        + (
                            f"was due on {inv.due_on.isoformat()}."
                            if is_overdue
                            else f"is due on {inv.due_on.isoformat()}."
                        )
                        + " Open Billing to pay online via Pine Labs or Prepaid Wallet."
                    ),
                    action_path=f"/app/admin/billing?pay_invoice={inv.id}",
                    critical=is_overdue,
                    include_email=not emailed,
                )
                if emailed or alerted > 0:
                    if not emailed:
                        updated_meta = dict(inv.metadata_json or {})
                        updated_meta["last_reminder_at"] = now.isoformat()
                        updated_meta["reminder_count"] = reminder_count + 1
                        inv.metadata_json = updated_meta
                        session.add(inv)
                    session.commit()
                    counts["payment_reminders_sent"] += 1
            except Exception as exc:  # pragma: no cover - resilience
                logger.warning(
                    "Payment reminder dispatch failed for %s: %s", inv.id, type(exc).__name__
                )
                counts["errors"] += 1

    return counts


def reprocess_provider_event_now(
    session: Session,
    *,
    event_id: str,
    reason: str,
    context: SessionContext,
    platform_admin: PlatformAdminMembership,
) -> dict[str, object]:
    """Re-execute processing for a stored Pine Labs BillingProviderEvent idempotently."""

    from caseops_api.services.saas_billing import (
        _dispatch_post_commit_emails,
        _load_billing_order,
        apply_billing_payment_result,
    )
    from caseops_api.services.saas_wallet_and_invoicing import handle_subscription_webhook_event

    event = session.get(BillingProviderEvent, event_id)
    if event is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Provider event not found.",
        )

    payload = dict(event.payload_json or {})
    result = PineLabsGatewayClient().parse_webhook_payload(payload)
    order = _load_billing_order(
        session,
        provider_order_id=result.provider_order_id or event.provider_order_id,
        provider_reference=result.provider_reference,
    )
    event.retry_count = int(event.retry_count or 0) + 1
    event.last_seen_at = _now()

    post_commit_emails: list[tuple[str, str]] = []
    event_key = (result.event_type or event.event_type or "").strip().lower().replace(".", "_")
    is_subscription_event = event_key.startswith("subscription_") or event_key.startswith(
        "mandate_"
    )
    try:
        handled = False
        if is_subscription_event or (order is None and result.provider_subscription_id):
            handled = handle_subscription_webhook_event(
                session,
                event=event,
                payload=payload,
                result=result,
                post_commit_emails=post_commit_emails,
            )
            if handled:
                event.error = None
        if not handled and order is not None:
            apply_billing_payment_result(
                session,
                order=order,
                result=result,
                event_source="admin_reprocess",
                post_commit_emails=post_commit_emails,
            )
            event.processing_status = "processed"
            event.error = None
            handled = True
        if not handled and not is_subscription_event:
            handled = handle_subscription_webhook_event(
                session,
                event=event,
                payload=payload,
                result=result,
                post_commit_emails=post_commit_emails,
            )
            if handled:
                event.error = None
        if not handled:
            event.processing_status = "ignored"
            event.error = "No matching SaaS payment order or subscription found."
    except Exception as exc:
        logger.warning(
            "Admin reprocess failed for provider event %s: %s", event.id, type(exc).__name__
        )
        event.processing_status = "failed"
        event.error = f"reprocess_failed:{type(exc).__name__}"

    session.add(event)
    record_platform_audit(
        session,
        context=context,
        platform_admin=platform_admin,
        action="platform.provider_event.reprocessed",
        target_type="billing_provider_event",
        target_id=event.id,
        reason=reason,
        metadata={"processing_status": event.processing_status, "retry_count": event.retry_count},
    )
    session.commit()
    _dispatch_post_commit_emails(session, post_commit_emails)
    return {
        "id": event.id,
        "status": event.processing_status,
        "retry_count": event.retry_count,
        "error": event.error,
    }


def resolve_reconciliation_exception(
    session: Session,
    *,
    exception_id: str,
    resolution_notes: str,
    resolution_status: str,
    context: SessionContext,
    platform_admin: PlatformAdminMembership,
) -> dict[str, object]:
    row = session.get(BillingReconciliationException, exception_id)
    if row is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Reconciliation exception not found.",
        )
    if resolution_status not in {"resolved", "ignored"}:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="resolution_status must be 'resolved' or 'ignored'.",
        )
    row.status = resolution_status
    row.resolved_by_platform_admin_id = platform_admin.id
    row.resolved_at = _now()
    row.details_json = {
        **dict(row.details_json or {}),
        "resolution_notes": resolution_notes.strip(),
    }
    session.add(row)
    record_platform_audit(
        session,
        context=context,
        platform_admin=platform_admin,
        action="platform.reconciliation_exception.resolved",
        target_type="billing_reconciliation_exception",
        target_id=row.id,
        reason=resolution_notes,
        metadata={"status": row.status, "exception_type": row.exception_type},
    )
    session.commit()
    return {
        "id": row.id,
        "status": row.status,
        "resolved_at": row.resolved_at.isoformat() if row.resolved_at else None,
    }


def run_full_reconciliation(
    session: Session,
    *,
    sync_pending_orders: bool = True,
    include_settlements: bool = True,
    sync_mandates: bool = True,
    send_pending_invoice_links: bool = True,
    days_back: int = 7,
    reason: str | None = None,
    context: SessionContext | None = None,
    platform_admin: PlatformAdminMembership | None = None,
) -> dict[str, Any]:
    summary: dict[str, Any] = {
        "ran_at": _now().isoformat(),
        "pending_orders": {},
        "settlements": {},
        "mandates_and_invoices": {},
    }
    if sync_pending_orders:
        summary["pending_orders"] = reconcile_pending_payment_orders(session)
    if include_settlements:
        today = tenant_today(DEFAULT_TENANT_TIMEZONE)
        summary["settlements"] = sync_pine_labs_settlements(
            session,
            start_date=today - timedelta(days=max(1, min(days_back, 90))),
            end_date=today,
            platform_admin=platform_admin,
        )
    if sync_mandates or send_pending_invoice_links:
        summary["mandates_and_invoices"] = reconcile_mandates_and_pending_invoices(
            session,
            sync_mandates=sync_mandates,
            send_pending_invoice_links=send_pending_invoice_links,
        )
    if context is not None and platform_admin is not None:
        record_platform_audit(
            session,
            context=context,
            platform_admin=platform_admin,
            action="platform.finance.reconcile_pine_labs",
            target_type="billing_reconciliation",
            reason=reason,
            metadata=summary,
            commit=True,
        )
    return summary


def _match_payment_order(
    session: Session,
    *,
    provider_order_id: str | None,
    provider_payment_id: str | None,
) -> BillingPaymentOrder | None:
    clauses = []
    if provider_order_id:
        clauses.append(BillingPaymentOrder.provider_order_id == provider_order_id)
        clauses.append(BillingPaymentOrder.merchant_reference == provider_order_id)
    if provider_payment_id:
        clauses.append(BillingPaymentOrder.provider_payment_id == provider_payment_id)
    if not clauses:
        return None
    return session.scalar(select(BillingPaymentOrder).where(or_(*clauses)).limit(1))


def _coerce_txn_minor(value: object) -> int:
    if value is None or isinstance(value, bool):
        return 0
    if isinstance(value, dict):
        return _coerce_txn_minor(value.get("value") or value.get("amount"))
    if isinstance(value, int):
        return value
    if isinstance(value, float):
        return round(value)
    text_val = str(value).strip()
    if not text_val:
        return 0
    try:
        if "." in text_val:
            return round(float(text_val) * 100)
        return int(text_val)
    except ValueError:
        return 0


def _parse_date(raw: str | None) -> date | None:
    if not raw:
        return None
    cleaned = str(raw).strip()[:10]
    try:
        return date.fromisoformat(cleaned)
    except ValueError:
        return None
