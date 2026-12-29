from __future__ import annotations

import hashlib
import json
import logging
import uuid
from datetime import UTC, datetime
from typing import Literal
from urllib.parse import urlencode

from fastapi import HTTPException, status
from sqlalchemy import or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, joinedload, selectinload
from starlette.datastructures import Headers

from caseops_api.core.settings import get_settings
from caseops_api.db.models import (
    BillingCheckoutSession,
    BillingPaymentOrder,
    CompanyMembership,
    Matter,
    MatterInvoice,
    MatterInvoicePaymentAttempt,
    PaymentAttemptStatus,
    PaymentWebhookEvent,
)
from caseops_api.schemas.billing import (
    InvoicePaymentAttemptRecord,
    PaymentLinkCreateRequest,
    PaymentWebhookAckResponse,
)
from caseops_api.services.audit import record_from_context
from caseops_api.services.capabilities import (
    membership_has_capability,
    static_capabilities_for_role,
)
from caseops_api.services.matter_access import assert_access
from caseops_api.services.matters import _append_activity
from caseops_api.services.pine_labs import (
    PineLabsGatewayClient,
    PineLabsPaymentStatusResult,
    WebhookSecretNotConfigured,
    dump_provider_payload,
    redact_provider_payload,
    verify_pine_labs_plural_signature,
    verify_pine_labs_return_signature,
    verify_pine_labs_signature,
)
from caseops_api.services.saas_billing import handle_billing_provider_event
from caseops_api.services.session_context import SessionContext

logger = logging.getLogger(__name__)

_PAYMENT_LINK_PROVIDER_FAILURE_DETAIL = (
    "Pine Labs could not create the payment link. Please try again; "
    "if the problem continues, contact support."
)
_PAYMENT_STATUS_PROVIDER_FAILURE_DETAIL = (
    "Pine Labs could not refresh the payment status. Please try again; "
    "if the problem continues, contact support."
)


def _payment_attempt_record(attempt: MatterInvoicePaymentAttempt) -> InvoicePaymentAttemptRecord:
    return InvoicePaymentAttemptRecord(
        id=attempt.id,
        invoice_id=attempt.invoice_id,
        initiated_by_membership_id=attempt.initiated_by_membership_id,
        initiated_by_name=(
            attempt.initiated_by_membership.user.full_name
            if attempt.initiated_by_membership and attempt.initiated_by_membership.user
            else None
        ),
        provider=attempt.provider,
        merchant_order_id=attempt.merchant_order_id,
        provider_order_id=attempt.provider_order_id,
        status=attempt.status,
        amount_minor=attempt.amount_minor,
        amount_received_minor=attempt.amount_received_minor,
        currency=attempt.currency,
        customer_name=attempt.customer_name,
        customer_email=attempt.customer_email,
        customer_phone=attempt.customer_phone,
        payment_url=attempt.payment_url,
        provider_reference=attempt.provider_reference,
        last_webhook_at=attempt.last_webhook_at,
        created_at=attempt.created_at,
        updated_at=attempt.updated_at,
    )


def _get_gateway_client() -> PineLabsGatewayClient:
    return PineLabsGatewayClient()


def _get_invoice(
    session: Session,
    *,
    company_id: str,
    matter_id: str,
    invoice_id: str,
    lock_for_update: bool = False,
    context: SessionContext | None = None,
    required_level: Literal["view", "edit", "manage"] = "edit",
) -> MatterInvoice:
    if context is not None:
        assert_access(
            session,
            context=context,
            matter_id=matter_id,
            required_level=required_level,
        )
    if lock_for_update:
        # Lock first, then load: the read below then sees the committed status.
        session.execute(
            select(MatterInvoice.id)
            .where(
                MatterInvoice.id == invoice_id,
                MatterInvoice.matter_id == matter_id,
                MatterInvoice.company_id == company_id,
            )
            .with_for_update()
        )
    invoice = session.scalar(
        select(MatterInvoice)
        .options(
            joinedload(MatterInvoice.issued_by_membership).joinedload(CompanyMembership.user),
            selectinload(MatterInvoice.payment_attempts)
            .joinedload(MatterInvoicePaymentAttempt.initiated_by_membership)
            .joinedload(CompanyMembership.user),
            selectinload(MatterInvoice.line_items),
        )
        .join(Matter, Matter.id == MatterInvoice.matter_id)
        .where(
            MatterInvoice.id == invoice_id,
            MatterInvoice.matter_id == matter_id,
            Matter.company_id == company_id,
        )
    )
    if not invoice:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Invoice not found.")
    if context is not None and invoice.matter_id != matter_id:
        assert_access(
            session,
            context=context,
            matter_id=invoice.matter_id,
            required_level=required_level,
        )
    return invoice


# Attempt states whose money has actually been collected. REFUNDED is
# deliberately absent: that money has been returned, and crediting it would show
# a settled invoice that is not settled.
_CREDITED_ATTEMPT_STATUSES: frozenset[str] = frozenset(
    {
        PaymentAttemptStatus.PAID.value,
        PaymentAttemptStatus.PARTIALLY_PAID.value,
    }
)


def _attempt_collected_minor(attempt: MatterInvoicePaymentAttempt) -> int:
    """What an attempt actually collected, tolerating pre-fix rows.

    Before EH-SGR-03 the webhook wrote its paid-with-no-amount fallback to the
    INVOICE and left ``attempt.amount_received_minor`` at 0, because the adjacent
    line only ever took ``max(attempt.amount_received_minor, result.amount)``.
    Production therefore holds settled invoices whose attempts record zero.

    Deriving naively from those rows recomputes a paid invoice to nothing and
    re-opens the full balance - corrupting stored accounting data rather than
    merely displaying it wrongly. A ``paid`` attempt reporting zero collected is
    self-contradictory, so it is read as having collected its full amount.

    ``partially_paid`` gets no such treatment: a partial genuinely can be zero so
    far, and inflating it would mark an unpaid invoice as settled.
    """
    status = str(attempt.status)
    if status not in _CREDITED_ATTEMPT_STATUSES:
        return 0
    if attempt.amount_received_minor == 0 and status == PaymentAttemptStatus.PAID.value:
        return attempt.amount_minor
    return attempt.amount_received_minor


def recalculate_invoice_collection(invoice: MatterInvoice) -> None:
    """Recompute the invoice's collected total from its payment attempts.

    EH-SGR-03: this previously ratcheted a running maximum -

        invoice.amount_received_minor = max(invoice.amount_received_minor, incoming)

    which kept the largest single attempt rather than the sum. An invoice settled
    as 600 then 400 was credited 600, leaving the client chased for money already
    paid.

    Deriving the total from the attempts instead makes the operation idempotent:
    replaying a webhook, or receiving one out of order, converges on the same
    answer rather than depending on arrival sequence.
    """
    attempts = list(invoice.payment_attempts)
    if not attempts:
        # Nothing to derive from. An invoice may carry a receipt recorded
        # outside the attempt flow, and zeroing it here would re-open a
        # settled balance against a client who has already paid.
        return

    collected = sum(_attempt_collected_minor(attempt) for attempt in attempts)
    invoice.amount_received_minor = collected
    invoice.balance_due_minor = max(
        invoice.total_amount_minor
        - collected
        - invoice.tds_deducted_minor
        - invoice.payment_adjustment_minor,
        0,
    )
    if invoice.balance_due_minor == 0 and (collected or invoice.total_amount_minor == 0):
        invoice.status = "paid"
    elif collected > 0:
        invoice.status = "partially_paid"
    elif invoice.status == "draft":
        invoice.status = "issued"


def _has_payment_capability(
    session: Session,
    membership: CompanyMembership,
    capability: str,
) -> bool:
    if isinstance(membership, CompanyMembership):
        return membership_has_capability(session, membership, capability)
    return capability in static_capabilities_for_role(getattr(membership, "role", ""))


def create_invoice_payment_link(
    session: Session,
    *,
    context: SessionContext,
    matter_id: str,
    invoice_id: str,
    payload: PaymentLinkCreateRequest,
    webhook_url: str,
) -> InvoicePaymentAttemptRecord:
    if not _has_payment_capability(session, context.membership, "invoices:send_payment_link"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Starting Pine Labs payment collection requires invoices:send_payment_link.",
        )

    # BUG-016: a draft can now be voided. The invoice row stays locked through
    # the provider call, so a concurrent void either waits and then sees the
    # issued invoice, or commits first and this request sees "void" below
    # instead of turning it back into "issued".
    invoice = _get_invoice(
        session,
        company_id=context.company.id,
        matter_id=matter_id,
        invoice_id=invoice_id,
        lock_for_update=True,
        context=context,
        required_level="edit",
    )
    # Never log request path values. Snapshot the resolved identifiers before a
    # provider failure can roll back and expire the ORM instances.
    canonical_company_id = context.company.id
    canonical_matter_id = invoice.matter_id
    canonical_invoice_id = invoice.id
    if invoice.status == "void":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Void invoices cannot be sent to Pine Labs for collection.",
        )
    if invoice.balance_due_minor <= 0:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="This invoice has no balance due for collection.",
        )

    settings = get_settings()
    if not settings.pine_labs_payment_links_enabled:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Pine Labs payment links are disabled on this environment.",
        )

    amount_minor = payload.amount_minor or invoice.balance_due_minor
    attempt_seq = len(invoice.payment_attempts) + 1
    raw_merchant_order_id = f"{context.company.slug}-{invoice.invoice_number}-{attempt_seq}"
    if len(raw_merchant_order_id) <= 48:
        merchant_order_id = raw_merchant_order_id
    else:
        slug_prefix = f"{context.company.slug}-"
        suffix = f"-{attempt_seq}-{uuid.uuid4().hex[:6]}"
        inv_room = max(4, 48 - len(slug_prefix) - len(suffix))
        merchant_order_id = f"{slug_prefix}{invoice.invoice_number[-inv_room:]}{suffix}"[:48]
    attempt = MatterInvoicePaymentAttempt(
        company_id=context.company.id,
        invoice_id=invoice.id,
        initiated_by_membership_id=context.membership.id,
        merchant_order_id=merchant_order_id,
        amount_minor=amount_minor,
        currency=invoice.currency,
        customer_name=payload.customer_name or invoice.client_name,
        customer_email=payload.customer_email,
        customer_phone=payload.customer_phone,
        status=PaymentAttemptStatus.PENDING,
    )
    session.add(attempt)
    session.flush()

    gateway_client = _get_gateway_client()
    public_app_url = str(settings.public_app_url).rstrip("/")
    return_url = f"{public_app_url}/app/matters/{matter_id}/billing"

    try:
        gateway_result = gateway_client.create_payment_link(
            merchant_order_id=attempt.merchant_order_id,
            amount_minor=attempt.amount_minor,
            currency=attempt.currency,
            customer_name=attempt.customer_name,
            customer_email=attempt.customer_email,
            customer_phone=attempt.customer_phone,
            description=payload.description or invoice.notes,
            return_url=return_url,
            webhook_url=webhook_url,
        )
    except Exception as exc:
        session.rollback()
        if (
            isinstance(exc, HTTPException)
            and exc.status_code != status.HTTP_502_BAD_GATEWAY
        ):
            raise
        logger.error(
            "Pine Labs payment link creation failed "
            "company_id=%s matter_id=%s invoice_id=%s provider_error_type=%s",
            canonical_company_id,
            canonical_matter_id,
            canonical_invoice_id,
            type(exc).__name__,
        )
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=_PAYMENT_LINK_PROVIDER_FAILURE_DETAIL,
        ) from exc

    attempt.provider_order_id = gateway_result.provider_order_id
    attempt.payment_url = gateway_result.payment_url
    attempt.provider_reference = gateway_result.provider_reference
    attempt.provider_payload_json = dump_provider_payload(
        redact_provider_payload(gateway_result.raw_payload),
    )
    attempt.status = gateway_result.status
    invoice.pine_labs_payment_url = gateway_result.payment_url
    invoice.pine_labs_order_id = gateway_result.provider_order_id or attempt.merchant_order_id
    was_draft = invoice.status == "draft"
    if was_draft:
        invoice.status = "issued"
    session.add_all([attempt, invoice])
    _append_activity(
        session,
        matter_id=matter_id,
        actor_membership_id=context.membership.id,
        event_type="pine_labs_payment_link_created",
        title="Pine Labs payment link created",
        detail=f"{invoice.invoice_number} is ready for collection.",
    )
    session.flush()
    record_from_context(
        session,
        context,
        action="invoice.payment_link_issued",
        target_type="invoice",
        target_id=invoice.id,
        matter_id=matter_id,
        metadata={
            "invoice_number": invoice.invoice_number,
            "attempt_id": attempt.id,
            "amount_minor": invoice.total_amount_minor,
            "currency": invoice.currency,
        },
    )
    if was_draft:
        from caseops_api.services.invoice_notifications import (
            queue_invoice_client_notifications,
        )

        matter = invoice.matter or session.get(Matter, invoice.matter_id)
        if matter is not None:
            queue_invoice_client_notifications(
                session,
                matter=matter,
                invoice=invoice,
                event_type="invoice_issued",
                actor_membership_id=context.membership.id,
                context=context,
            )
    session.commit()
    refreshed_attempt = session.scalar(
        select(MatterInvoicePaymentAttempt)
        .options(
            joinedload(MatterInvoicePaymentAttempt.initiated_by_membership).joinedload(
                CompanyMembership.user
            ),
        )
        .where(MatterInvoicePaymentAttempt.id == attempt.id)
    )
    assert refreshed_attempt is not None
    return _payment_attempt_record(refreshed_attempt)


def sync_invoice_payment_link(
    session: Session,
    *,
    context: SessionContext,
    matter_id: str,
    invoice_id: str,
) -> InvoicePaymentAttemptRecord:
    if not _has_payment_capability(session, context.membership, "payments:sync"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Syncing Pine Labs payment status requires the payments:sync capability.",
        )

    invoice = _get_invoice(
        session,
        company_id=context.company.id,
        matter_id=matter_id,
        invoice_id=invoice_id,
        context=context,
        required_level="edit",
    )
    # Use only the tenant-scoped identifiers resolved from the database in logs.
    canonical_company_id = context.company.id
    canonical_matter_id = invoice.matter_id
    canonical_invoice_id = invoice.id
    latest_attempt = invoice.payment_attempts[0] if invoice.payment_attempts else None
    if not latest_attempt or not latest_attempt.provider_order_id:
        # BUG-016 Hari 2026-04-21: the raw 404 was confusing when the
        # invoice simply hadn't been shared with the client yet. The
        # button text is "Sync" but there's nothing to sync until a
        # pay-link is issued. Make the precondition explicit so the
        # user knows what step is missing.
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=(
                "Sync is only available after a Pay Link has been "
                "issued for this invoice. Click Pay Link first — once "
                "the client opens or pays it, Sync will fetch the latest "
                "status from Pine Labs."
            ),
        )

    gateway_client = _get_gateway_client()
    try:
        result = gateway_client.fetch_payment_status(
            provider_order_id=latest_attempt.provider_order_id
        )
    except Exception as exc:
        if (
            isinstance(exc, HTTPException)
            and exc.status_code != status.HTTP_502_BAD_GATEWAY
        ):
            raise
        logger.error(
            "Pine Labs payment status sync failed "
            "company_id=%s matter_id=%s invoice_id=%s "
            "payment_attempt_id=%s provider_error_type=%s",
            canonical_company_id,
            canonical_matter_id,
            canonical_invoice_id,
            latest_attempt.id,
            type(exc).__name__,
        )
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=_PAYMENT_STATUS_PROVIDER_FAILURE_DETAIL,
        ) from exc

    _apply_payment_result(
        session,
        invoice=invoice,
        attempt=latest_attempt,
        result=result,
        actor_membership_id=context.membership.id,
        event_type="pine_labs_payment_status_synced",
        title="Pine Labs payment status synced",
    )
    session.commit()
    refreshed_attempt = session.scalar(
        select(MatterInvoicePaymentAttempt).options(
            joinedload(MatterInvoicePaymentAttempt.initiated_by_membership).joinedload(
                CompanyMembership.user
            )
        )
        .where(MatterInvoicePaymentAttempt.id == latest_attempt.id)
    )
    assert refreshed_attempt is not None
    return _payment_attempt_record(refreshed_attempt)


def _apply_payment_result(
    session: Session,
    *,
    invoice: MatterInvoice,
    attempt: MatterInvoicePaymentAttempt,
    result: PineLabsPaymentStatusResult,
    actor_membership_id: str | None,
    event_type: str,
    title: str,
) -> None:
    prev_status = str(invoice.status)
    prev_received = int(invoice.amount_received_minor or 0)
    attempt.provider_order_id = result.provider_order_id or attempt.provider_order_id
    attempt.provider_reference = result.provider_reference
    attempt.amount_received_minor = max(attempt.amount_received_minor, result.amount_received_minor)
    attempt.status = result.status
    attempt.provider_payload_json = dump_provider_payload(
        redact_provider_payload(result.raw_payload),
    )
    attempt.last_webhook_at = datetime.now(UTC)

    if result.status in {
        PaymentAttemptStatus.PAID,
        PaymentAttemptStatus.PARTIALLY_PAID,
        "paid",
        "partially_paid",
    }:
        # A `paid` webhook that carries no amount means the full attempt was
        # collected; record that on the attempt so the invoice total, which is
        # now derived from the attempts, sees it.
        if attempt.amount_received_minor == 0 and result.status in {
            PaymentAttemptStatus.PAID,
            "paid",
        }:
            attempt.amount_received_minor = attempt.amount_minor
        recalculate_invoice_collection(invoice)
    elif result.status in {PaymentAttemptStatus.REFUNDED, "refunded"}:
        # A refund removes this attempt's credit, and _CREDITED_ATTEMPT_STATUSES
        # already excludes REFUNDED - but only recalculation applies that. The
        # status was written above and then nothing recomputed the invoice, so a
        # fully refunded invoice went on reporting the money as collected, with
        # its activity trail agreeing. The ledger has to move when the money does.
        recalculate_invoice_collection(invoice)
    elif invoice.status == "draft":
        invoice.status = "issued"

    invoice.pine_labs_order_id = attempt.provider_order_id or attempt.merchant_order_id
    invoice.pine_labs_payment_url = attempt.payment_url
    session.add_all([attempt, invoice])
    _append_activity(
        session,
        matter_id=invoice.matter_id,
        actor_membership_id=actor_membership_id,
        event_type=event_type,
        title=title,
        detail=f"{invoice.invoice_number} is now {invoice.status}.",
    )

    if not isinstance(session, Session):
        return

    from caseops_api.services.invoice_notifications import (
        queue_invoice_client_notifications,
    )
    from caseops_api.services.tenant_time import company_id_today

    new_status = str(invoice.status)
    new_received = int(invoice.amount_received_minor or 0)
    delta_received = max(0, new_received - prev_received)
    matter = invoice.matter or session.get(Matter, invoice.matter_id)
    if matter is not None:
        if prev_status == "draft" and new_status == "issued":
            queue_invoice_client_notifications(
                session,
                matter=matter,
                invoice=invoice,
                event_type="invoice_issued",
                actor_membership_id=actor_membership_id,
            )
        elif new_status == "paid" and prev_status != "paid" and delta_received > 0:
            queue_invoice_client_notifications(
                session,
                matter=matter,
                invoice=invoice,
                event_type="invoice_full_payment",
                actor_membership_id=actor_membership_id,
                payment_amount_minor=(
                    delta_received or attempt.amount_received_minor or invoice.total_amount_minor
                ),
                payment_date=company_id_today(session, invoice.company_id),
                payment_mode="Online (Pine Labs)",
                payment_reference=attempt.provider_reference or attempt.provider_order_id,
                event_ref=f"attempt:{attempt.id}:paid",
            )
        elif new_status == "partially_paid" and delta_received > 0:
            queue_invoice_client_notifications(
                session,
                matter=matter,
                invoice=invoice,
                event_type="invoice_partial_payment",
                actor_membership_id=actor_membership_id,
                payment_amount_minor=delta_received,
                payment_date=company_id_today(session, invoice.company_id),
                payment_mode="Online (Pine Labs)",
                payment_reference=attempt.provider_reference or attempt.provider_order_id,
                event_ref=f"attempt:{attempt.id}:{new_received}",
            )


def _extract_provider_event_id(payload: dict[str, object]) -> str | None:
    for key in ("event_id", "webhook_event_id", "id", "notification_id", "reference_id"):
        value = payload.get(key)
        if value is None:
            continue
        text = str(value).strip()
        if text:
            return text
    return None


def _load_attempt_with_company(
    session: Session,
    *,
    provider_order_id: str | None,
    provider_reference: str | None = None,
) -> MatterInvoicePaymentAttempt | None:
    keys = [key for key in (provider_order_id, provider_reference) if key]
    if not keys:
        return None
    return session.scalar(
        select(MatterInvoicePaymentAttempt)
        .options(
            joinedload(MatterInvoicePaymentAttempt.invoice)
            .joinedload(MatterInvoice.matter)
            .joinedload(Matter.company),
        )
        .where(
            or_(
                MatterInvoicePaymentAttempt.provider_order_id.in_(keys),
                MatterInvoicePaymentAttempt.merchant_order_id.in_(keys),
                MatterInvoicePaymentAttempt.provider_reference.in_(keys),
            )
        )
    )


def _hash_webhook_signature(signature: str | None) -> str | None:
    if not signature:
        return None
    return hashlib.sha256(signature.encode("utf-8")).hexdigest()


def _parse_webhook_timestamp(raw: str | None) -> datetime | None:
    if not raw:
        return None
    cleaned = raw.strip()
    if not cleaned:
        return None
    try:
        return datetime.fromtimestamp(int(cleaned), tz=UTC)
    except (ValueError, OverflowError, OSError):
        return None


def handle_pine_labs_webhook(
    session: Session,
    *,
    raw_body: bytes,
    headers: Headers,
) -> PaymentWebhookAckResponse:
    settings = get_settings()
    signature = (
        headers.get(settings.pine_labs_webhook_signature_header)
        or headers.get("x-webhook-signature")
    )
    webhook_id = (
        headers.get(settings.pine_labs_webhook_id_header)
        or headers.get("x-webhook-id")
    )
    webhook_timestamp_raw = (
        headers.get(settings.pine_labs_webhook_timestamp_header)
        or headers.get("x-webhook-timestamp")
    )
    webhook_timestamp = _parse_webhook_timestamp(webhook_timestamp_raw)

    if signature and webhook_id and webhook_timestamp_raw:
        try:
            plural_verified = verify_pine_labs_plural_signature(
                raw_body=raw_body,
                webhook_id=webhook_id,
                webhook_timestamp=webhook_timestamp_raw,
                signature=signature,
            )
        except WebhookSecretNotConfigured as exc:
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail=str(exc),
            ) from exc
        if not plural_verified:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Invalid Pine Labs webhook signature.",
            )
    else:
        legacy_signature = (
            headers.get("X-PineLabs-Signature")
            or headers.get("x-pinelabs-signature")
            or signature
        )
        try:
            signature_valid = verify_pine_labs_signature(
                raw_body=raw_body,
                signature=legacy_signature,
            )
        except WebhookSecretNotConfigured as exc:
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail=str(exc),
            ) from exc
        if not signature_valid:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Invalid Pine Labs webhook signature.",
            )
        signature = legacy_signature

    try:
        payload = json.loads(raw_body.decode("utf-8"))
    except (json.JSONDecodeError, ValueError, UnicodeDecodeError) as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Webhook payload must be valid JSON.",
        ) from exc
    if not isinstance(payload, dict):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Webhook payload must be a JSON object.",
        )

    # Route BOTH Standard Webhooks v1 and legacy HMAC verified payloads to SaaS billing first.
    # Unmatched payloads (e.g. tenant Matter AR invoices) return processed=False and fall through.
    processed, saas_order_id, already_processed = handle_billing_provider_event(
        session,
        payload=payload,
        raw_body=raw_body,
        signature=signature,
        webhook_id=webhook_id,
        webhook_timestamp=webhook_timestamp,
    )
    if processed:
        return PaymentWebhookAckResponse(
            accepted=True,
            provider="pine_labs",
            provider_order_id=saas_order_id,
            already_processed=already_processed,
        )

    gateway_client = _get_gateway_client()
    result = gateway_client.parse_webhook_payload(payload)
    provider_event_id = _extract_provider_event_id(payload) or webhook_id

    dup_predicates = []
    if provider_event_id:
        dup_predicates.append(PaymentWebhookEvent.provider_event_id == provider_event_id)
    if webhook_id:
        dup_predicates.append(PaymentWebhookEvent.webhook_id == webhook_id)
    if dup_predicates:
        existing_event = session.scalar(
            select(PaymentWebhookEvent).where(
                PaymentWebhookEvent.provider == "pine_labs",
                or_(*dup_predicates),
            )
        )
        if existing_event:
            return PaymentWebhookAckResponse(
                accepted=True,
                provider="pine_labs",
                provider_order_id=result.provider_order_id,
                already_processed=True,
            )

    event = PaymentWebhookEvent(
        provider="pine_labs",
        provider_event_id=provider_event_id,
        webhook_id=webhook_id,
        webhook_timestamp=webhook_timestamp,
        provider_order_id=result.provider_order_id,
        provider_payment_id=result.provider_reference,
        event_type=str(
            result.event_type
            or payload.get("event_type")
            or payload.get("type")
            or "payment_status"
        ),
        signature=_hash_webhook_signature(signature),
        payload_json=dump_provider_payload(redact_provider_payload(payload)),
        processing_status="received",
    )
    session.add(event)

    attempt = _load_attempt_with_company(
        session,
        provider_order_id=result.provider_order_id,
        provider_reference=result.provider_reference,
    )
    if not attempt:
        event.processing_status = "ignored"
        session.add(event)
        try:
            session.commit()
        except IntegrityError:
            session.rollback()
            return PaymentWebhookAckResponse(
                accepted=True,
                provider="pine_labs",
                provider_order_id=result.provider_order_id,
                already_processed=True,
            )
        return PaymentWebhookAckResponse(
            accepted=True,
            provider="pine_labs",
            provider_order_id=result.provider_order_id,
        )

    merchant_order_id = attempt.merchant_order_id or ""
    company_slug = attempt.invoice.matter.company.slug if attempt.invoice else ""
    if not merchant_order_id.startswith(f"{company_slug}-"):
        event.processing_status = "cross_tenant_rejected"
        session.add(event)
        session.commit()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Webhook tenant does not match the invoice tenant.",
        )

    invoice = session.scalar(
        select(MatterInvoice)
        .options(
            selectinload(MatterInvoice.payment_attempts),
            selectinload(MatterInvoice.line_items),
        )
        .where(MatterInvoice.id == attempt.invoice_id)
    )
    assert invoice is not None
    _apply_payment_result(
        session,
        invoice=invoice,
        attempt=attempt,
        result=result,
        actor_membership_id=None,
        event_type="pine_labs_webhook_received",
        title="Pine Labs webhook processed",
    )
    event.processing_status = "processed"
    session.add(event)
    try:
        session.commit()
    except IntegrityError:
        session.rollback()
        return PaymentWebhookAckResponse(
            accepted=True,
            provider="pine_labs",
            provider_order_id=result.provider_order_id,
            already_processed=True,
        )
    return PaymentWebhookAckResponse(
        accepted=True,
        provider="pine_labs",
        provider_order_id=result.provider_order_id,
    )


def handle_pine_labs_return_callback(
    session: Session,
    *,
    params: dict[str, str],
) -> str:
    """Process Pine Labs GET/POST browser return redirect safely and build the app destination URL.

    Never trusts raw redirect query/form parameters alone to mark an invoice or checkout PAID:
    verifies optional return signatures and triggers authoritative server-to-server status sync
    when live mode is active, then returns a strict same-origin `public_app_url` redirect target.
    """

    from caseops_api.services.saas_billing import (
        provider_readiness,
        sync_checkout_session_by_id,
    )

    settings = get_settings()
    public_app_url = str(settings.public_app_url).rstrip("/")

    # Optional Matter invoice return route (strict UUID check prevents open redirect / traversal).
    raw_matter_id = (params.get("matter_id") or "").strip()
    if raw_matter_id:
        try:
            validated_matter = str(uuid.UUID(raw_matter_id))
            return f"{public_app_url}/app/matters/{validated_matter}/billing?payment_return=1"
        except ValueError:
            pass

    checkout_id = (params.get("checkout_session") or "").strip()
    order_ref_keys = [
        value.strip()
        for value in (
            params.get("order_id"),
            params.get("payment_link_id"),
            params.get("subscription_id"),
            params.get("merchant_order_reference"),
            params.get("merchant_payment_link_reference"),
            params.get("merchant_subscription_reference"),
        )
        if value and value.strip()
    ]

    checkout: BillingCheckoutSession | None = None
    order: BillingPaymentOrder | None = None
    if checkout_id:
        checkout = session.get(BillingCheckoutSession, checkout_id)
        if checkout is not None:
            order = session.scalar(
                select(BillingPaymentOrder)
                .where(BillingPaymentOrder.checkout_session_id == checkout.id)
                .order_by(BillingPaymentOrder.created_at.desc())
                .limit(1)
            )
    if order is None and order_ref_keys:
        order = session.scalar(
            select(BillingPaymentOrder)
            .where(
                or_(
                    BillingPaymentOrder.provider_order_id.in_(order_ref_keys),
                    BillingPaymentOrder.provider_link_id.in_(order_ref_keys),
                    BillingPaymentOrder.merchant_reference.in_(order_ref_keys),
                )
            )
            .order_by(BillingPaymentOrder.created_at.desc())
            .limit(1)
        )
        if order is not None and order.checkout_session_id:
            checkout = session.get(BillingCheckoutSession, order.checkout_session_id)
    if checkout is None and order_ref_keys:
        checkout = session.scalar(
            select(BillingCheckoutSession)
            .where(
                or_(
                    BillingCheckoutSession.provider_order_id.in_(order_ref_keys),
                    BillingCheckoutSession.provider_payment_id.in_(order_ref_keys),
                    BillingCheckoutSession.provider_subscription_id.in_(order_ref_keys),
                )
            )
            .order_by(BillingCheckoutSession.created_at.desc())
            .limit(1)
        )

    supplied_sig = (
        params.get("signature")
        or params.get("digest")
        or params.get("ppc_DIA_SECRET")
        or ""
    ).strip()
    if supplied_sig and order is not None:
        try:
            sig_ok = verify_pine_labs_return_signature(params=params, signature=supplied_sig)
        except WebhookSecretNotConfigured:
            sig_ok = False
        if sig_ok:
            order.return_signature_verified = True
            session.add(order)
            session.commit()

    return_status = "returned"
    if checkout is not None:
        readiness = provider_readiness()
        if not readiness.get("provider_disabled") and not readiness.get("mock"):
            try:
                synced = sync_checkout_session_by_id(session, checkout_id=checkout.id)
                return_status = synced.status
            except Exception as exc:  # noqa: BLE001
                logger.warning(
                    "Best-effort Pine Labs return sync deferred checkout_id=%s err=%s",
                    checkout.id,
                    type(exc).__name__,
                )
                return_status = "pending"
        else:
            return_status = checkout.status

    safe_query: dict[str, str] = {"return_status": return_status}
    if checkout is not None:
        safe_query["checkout_session"] = checkout.id
    elif checkout_id:
        safe_query["checkout_session"] = checkout_id[:80]
    for key in ("wallet_topup", "mandate", "paid_invoice"):
        val = (params.get(key) or "").strip()
        if val:
            safe_query[key] = val[:80]
    return f"{public_app_url}/app/admin/billing?{urlencode(safe_query)}"
