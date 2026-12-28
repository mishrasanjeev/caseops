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
    BillingProviderEvent,
    BillingProviderFeeReconciliation,
    BillingReconciliationException,
    BillingSettlementImport,
    BillingSettlementRow,
    BillingSubscription,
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

    from caseops_api.services.saas_billing import apply_billing_payment_result, provider_readiness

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
        if not order.provider_order_id and not order.provider_link_id:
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

        provider_ref = order.provider_order_id or order.provider_link_id
        assert provider_ref is not None
        order_id = order.id
        session.commit()
        try:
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
        apply_billing_payment_result(
            session,
            order=refreshed,
            result=result,
            event_source="scheduled_reconcile",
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
    counts = {"batches_fetched": 0, "rows_imported": 0, "matched": 0, "exceptions": 0}
    if readiness["provider_disabled"] or readiness["mock"]:
        return counts

    today = tenant_today(DEFAULT_TENANT_TIMEZONE)
    resolved_end = end_date or today
    resolved_start = start_date or (resolved_end - timedelta(days=7))
    gateway = PineLabsGatewayClient()
    batches = gateway.list_settlements(
        start_date=resolved_start.isoformat(),
        end_date=resolved_end.isoformat(),
    )

    for batch in batches:
        counts["batches_fetched"] += 1
        if not batch.transactions and batch.utr_number:
            try:
                batch = gateway.get_settlement_by_utr(utr=batch.utr_number)
            except Exception as exc:  # pragma: no cover - defensive
                logger.warning(
                    "Settlement UTR detail failed for %s: %s", batch.utr_number, type(exc).__name__
                )

        source_key = f"pine-labs-utr-{batch.utr_number}"
        existing_import = session.scalar(
            select(BillingSettlementImport).where(
                BillingSettlementImport.provider == "pine_labs_plural",
                BillingSettlementImport.source_filename == source_key,
            )
        )
        if existing_import is not None:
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
                "transaction_amount": batch.actual_transaction_amount_minor,
                "platform_fee": batch.total_deduction_amount_minor,
                "gst_on_fee": 0,
                "settled_amount": batch.total_amount_minor,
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
            txn_amount = _coerce_txn_minor(
                txn.get("transaction_amount") or txn.get("order_amount") or txn.get("amount")
            )
            fee_minor = _coerce_txn_minor(
                txn.get("platform_fee") or txn.get("mdr_amount") or txn.get("fee")
            )
            tax_minor = _coerce_txn_minor(
                txn.get("gst_on_fee") or txn.get("tax_on_fee") or txn.get("tax")
            )
            net_minor = _coerce_txn_minor(
                txn.get("settled_amount") or txn.get("net_amount")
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
            if tax_minor > 0 and fee_minor > 0 and abs(tax_minor - expected_mdr_gst) > 100:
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


def reconcile_mandates_and_pending_invoices(
    session: Session,
    *,
    send_pending_invoice_links: bool = True,
) -> dict[str, int]:
    """Sync active/pending UPI AutoPay mandates and ensure pending invoices have payment links."""

    from caseops_api.services.saas_billing import provider_readiness
    from caseops_api.services.saas_wallet_and_invoicing import ensure_invoice_payment_link

    counts = {"mandates_synced": 0, "pending_invoices_notified": 0, "errors": 0}
    readiness = provider_readiness()

    if not readiness["provider_disabled"] and not readiness["mock"]:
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
                if refreshed is not None:
                    refreshed.mandate_status = res.mandate_status
                    session.add(refreshed)
                    session.commit()
                    counts["mandates_synced"] += 1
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
            if company is None:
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
                    counts["pending_invoices_notified"] += 1
            except Exception as exc:  # pragma: no cover - resilience
                logger.warning(
                    "Pending invoice link generation failed for %s: %s", inv.id, type(exc).__name__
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

    from caseops_api.services.saas_billing import _load_billing_order, apply_billing_payment_result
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
    )
    event.retry_count = int(event.retry_count or 0) + 1
    event.last_seen_at = _now()

    if order is not None:
        apply_billing_payment_result(
            session,
            order=order,
            result=result,
            event_source="admin_reprocess",
        )
        event.processing_status = "processed"
        event.error = None
    elif handle_subscription_webhook_event(session, event=event, payload=payload, result=result):
        event.error = None
    else:
        event.processing_status = "ignored"
        event.error = "No matching SaaS payment order or subscription found."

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
            send_pending_invoice_links=send_pending_invoice_links,
        )
    if context is not None and platform_admin is not None:
        record_platform_audit(
            session,
            context=context,
            platform_admin=platform_admin,
            action="platform.finance.reconcile_pine_labs",
            target_type="billing_reconciliation",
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
