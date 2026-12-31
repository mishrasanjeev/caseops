"""Firm-scoped foreign-key resolution for platform finance records.

Extracted as a leaf module so ``production_safety``, ``saas_billing``, and
``saas_wallet_and_invoicing`` share the exact cross-firm integrity guard
without creating cyclic service imports.
"""

from __future__ import annotations

from dataclasses import dataclass

from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from caseops_api.db.models import (
    BillingCheckoutSession,
    BillingCreditNote,
    BillingManualInvoice,
    BillingPaymentOrder,
    BillingRefundRecord,
    BillingSubscription,
    Company,
)


@dataclass(frozen=True)
class FinanceReferences:
    """The firm of a platform finance record and the records it names.

    Every id here was found in the database and belongs to ``company_id``.
    """

    company_id: str | None
    subscription_id: str | None = None
    payment_order_id: str | None = None
    checkout_session_id: str | None = None
    refund_record_id: str | None = None
    invoice_id: str | None = None
    credit_note_id: str | None = None


# The order matters when no firm is named: the first record found decides the
# firm, and a payment order, the provider's own evidence, decides it first.
_FINANCE_REFERENCES = (
    ("payment_order_id", BillingPaymentOrder, "Payment order not found."),
    ("checkout_session_id", BillingCheckoutSession, "Checkout session not found."),
    ("subscription_id", BillingSubscription, "Subscription not found."),
    ("invoice_id", BillingManualInvoice, "Invoice not found."),
    ("credit_note_id", BillingCreditNote, "Credit note not found."),
    ("refund_record_id", BillingRefundRecord, "Refund record not found."),
)


def _lookup_id(value: str) -> bool:
    """Whether an id can name a row at all.

    An empty id names nothing. PostgreSQL rejects a NUL character in a text
    parameter with an error rather than finding no row, so such an id is
    answered here as not found, the same as on SQLite.
    """
    return bool(value) and "\x00" not in value


def resolve_finance_references(
    session: Session,
    *,
    company_id: str | None,
    subscription_id: str | None = None,
    payment_order_id: str | None = None,
    checkout_session_id: str | None = None,
    refund_record_id: str | None = None,
    invoice_id: str | None = None,
    credit_note_id: str | None = None,
) -> FinanceReferences:
    """Resolve the ids a platform finance record will store, within one firm.

    The finance records name their records through plain foreign keys, so the
    database accepts a record of any firm. Each id is looked up here instead
    and must belong to the firm the new row names. When the request names no
    firm, the first record found (in ``_FINANCE_REFERENCES`` order) decides
    it, and every other record must share it.

    A record of another firm, an id that does not exist (an empty string
    included) and a record that belongs to no firm all get the same 404 for
    that kind of record, and nothing is stored. A firm that does not exist is
    a 404 too.
    """
    firm: str | None = None
    if company_id is not None:
        if _lookup_id(company_id):
            firm = session.scalar(select(Company.id).where(Company.id == company_id))
        if firm is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND, detail="Company not found."
            )
    requested = {
        "payment_order_id": payment_order_id,
        "checkout_session_id": checkout_session_id,
        "subscription_id": subscription_id,
        "invoice_id": invoice_id,
        "credit_note_id": credit_note_id,
        "refund_record_id": refund_record_id,
    }
    resolved: dict[str, str | None] = {}
    for field, model, refusal in _FINANCE_REFERENCES:
        record_id = requested[field]
        if record_id is None:
            resolved[field] = None
            continue
        found = (
            session.execute(
                select(model.id, model.company_id).where(model.id == record_id)
            ).one_or_none()
            if _lookup_id(record_id)
            else None
        )
        if found is None or found.company_id is None or (
            firm is not None and found.company_id != firm
        ):
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=refusal)
        firm = found.company_id
        resolved[field] = found.id
    return FinanceReferences(company_id=firm, **resolved)


__all__ = [
    "FinanceReferences",
    "_FINANCE_REFERENCES",
    "_lookup_id",
    "resolve_finance_references",
]
