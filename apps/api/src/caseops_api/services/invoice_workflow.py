"""Extended matter invoice workflow service (BUG-045, BUG-067, OC Enhancement §10–§11).

Implements:
- BUG-045: Draft invoice editing (PATCH) strictly blocked once issued/paid/void/rejected (409).
- BUG-067: Approve & issue ``NEEDS_REVIEW`` (or ``DRAFT``) invoices -> ``ISSUED``, keeping
  ``amount_received_minor = 0`` (never marking Paid on issue) and automatically emailing the
  issued invoice PDF to outside counsel / recipient (never on draft).
- OC Enhancement §10–§11:
  - Reject invoice with mandatory reason (preserved in history, excluded from Approved Spend).
  - Void unpaid invoice with reason (preserved in history, excluded from Approved Spend).
  - Partial & full manual payments via ``MatterInvoicePayment`` with overpayment guard (422)
    and ``ISSUED -> PARTIALLY_PAID -> PAID`` transitions only when paid == total.
  - Revised invoice creation inserting a NEW ``MatterInvoice`` row with a fresh immutable
    ``invoice_number`` and ``supersedes_invoice_id = old.id`` (never violating the PostgreSQL
    immutability trigger on ``matter_invoices.invoice_number``) while excluding superseded
    rows from all totals.
"""

from __future__ import annotations

from datetime import date, datetime
from typing import Literal

from fastapi import HTTPException, status
from pydantic import AliasChoices, BaseModel, Field, field_validator, model_validator
from sqlalchemy import select
from sqlalchemy.orm import Session, joinedload, selectinload

from caseops_api.db.models import (
    CompanyMembership,
    InAppNotification,
    InAppNotificationStatus,
    InvoiceStatus,
    Matter,
    MatterActivity,
    MatterBillingProfile,
    MatterInvoice,
    MatterInvoiceLineItem,
    MatterInvoicePayment,
    MatterOutsideCounselAssignment,
    OutsideCounsel,
    OutsideCounselTask,
    PortalUser,
)
from caseops_api.services.audit import record_from_context
from caseops_api.services.billing_document_verification import (
    SOURCE_MATTER_INVOICE,
    revoke_verifications,
)
from caseops_api.services.capabilities import membership_has_capability
from caseops_api.services.display_dates import format_display_date
from caseops_api.services.field_validation import (
    validate_meaningful_text,
    validate_sac_hsn,
)
from caseops_api.services.matter_access import assert_access
from caseops_api.services.matter_billing import (
    calculate_invoice_tax,
    default_invoice_due_on,
    format_money_minor,
    linked_outside_counsel,
    normalise_gstin,
    render_invoice_pdf,
)
from caseops_api.services.matter_operational_guard import require_operational_matter
from caseops_api.services.portal_mailer import (
    send_issued_invoice_email,
    send_oc_portal_notification_email,
)
from caseops_api.services.session_context import SessionContext
from caseops_api.services.tenant_time import company_today

# ---------- Pydantic schemas ----------


class DraftInvoiceLineItemInput(BaseModel):
    description: str = Field(min_length=1, max_length=500)
    category: str | None = Field(default="fixed_fee", max_length=80)
    sac_hsn: str | None = Field(default=None, max_length=32)
    duration_minutes: int | None = Field(default=None, ge=1, le=24 * 60 * 31)
    quantity: float | None = Field(default=None, gt=0)
    unit_rate_amount_minor: int | None = Field(default=None, ge=0)
    amount_minor: int | None = Field(default=None, ge=0)

    @field_validator("description")
    @classmethod
    def _clean_description(cls, value: str) -> str:
        res = validate_meaningful_text(
            value, field_label="Line item description", required=True, min_length=2, max_length=500
        )
        assert res is not None
        return res

    @field_validator("sac_hsn")
    @classmethod
    def _clean_sac(cls, value: str | None) -> str | None:
        return validate_sac_hsn(value)

    def computed_line_total_minor(self) -> int:
        if self.amount_minor is not None:
            return self.amount_minor
        if self.unit_rate_amount_minor is not None and self.quantity is not None:
            return round(self.unit_rate_amount_minor * self.quantity)
        if self.unit_rate_amount_minor is not None and self.duration_minutes is not None:
            return round(self.unit_rate_amount_minor * self.duration_minutes / 60)
        if self.unit_rate_amount_minor is not None:
            return self.unit_rate_amount_minor
        raise ValueError("Each line item requires amount_minor or unit_rate_amount_minor.")


class DraftInvoiceUpdateRequest(BaseModel):
    client_name: str | None = Field(default=None, max_length=255)
    client_billing_name: str | None = Field(default=None, max_length=255)
    client_billing_address: str | None = Field(default=None, max_length=1000)
    client_gstin: str | None = Field(default=None, max_length=32)
    place_of_supply: str | None = Field(default=None, max_length=120)
    sac_hsn: str | None = Field(default=None, max_length=32)
    issued_on: date | None = None
    due_on: date | None = None
    notes: str | None = Field(default=None, max_length=4000)
    tds_deducted_minor: int | None = Field(default=None, ge=0)
    payment_adjustment_minor: int | None = Field(default=None, ge=0)
    tax_amount_minor: int | None = Field(default=None, ge=0)
    line_items: list[DraftInvoiceLineItemInput] | None = Field(default=None, min_length=1)

    @field_validator("sac_hsn")
    @classmethod
    def _clean_sac(cls, value: str | None) -> str | None:
        return validate_sac_hsn(value)

    @field_validator("client_gstin")
    @classmethod
    def _clean_gstin(cls, value: str | None) -> str | None:
        if value is None or not value.strip():
            return None
        return normalise_gstin(value)

    @model_validator(mode="after")
    def _validate_dates(self) -> DraftInvoiceUpdateRequest:
        if self.issued_on and self.due_on and self.due_on < self.issued_on:
            raise ValueError("Due date cannot be earlier than the issue date.")
        return self


class InvoiceIssueOcRequest(BaseModel):
    recipient_email: str | None = Field(default=None, max_length=320)
    notes: str | None = Field(default=None, max_length=4000)


class InvoiceRejectRequest(BaseModel):
    rejection_reason: str = Field(min_length=3, max_length=2000)

    @field_validator("rejection_reason")
    @classmethod
    def _validate_reason(cls, value: str) -> str:
        res = validate_meaningful_text(
            value,
            field_label="Rejection reason",
            required=True,
            min_length=3,
            max_length=2000,
            allow_multiline=True,
        )
        assert res is not None
        return res


class InvoiceVoidOcRequest(BaseModel):
    reason: str | None = Field(default=None, max_length=2000)


class InvoicePaymentCreateRequest(BaseModel):
    amount_minor: int = Field(gt=0)
    paid_on: date
    payment_mode: str = Field(min_length=2, max_length=64)
    payment_reference: str | None = Field(
        default=None,
        max_length=160,
        validation_alias=AliasChoices("payment_reference", "reference_number"),
    )
    notes: str | None = Field(default=None, max_length=2000)

    @field_validator("payment_mode")
    @classmethod
    def _validate_mode(cls, value: str) -> str:
        res = validate_meaningful_text(
            value, field_label="Payment mode", required=True, min_length=2, max_length=64
        )
        assert res is not None
        return res


class InvoiceReviseRequest(BaseModel):
    invoice_number: str | None = Field(default=None, min_length=1, max_length=80)
    issued_on: date | None = None
    due_on: date | None = None
    notes: str | None = Field(default=None, max_length=4000)
    linked_task_ids: list[str] | None = None
    line_items: list[DraftInvoiceLineItemInput] = Field(min_length=1)

    @model_validator(mode="after")
    def _validate_dates(self) -> InvoiceReviseRequest:
        if self.issued_on and self.due_on and self.due_on < self.issued_on:
            raise ValueError("Due date cannot be earlier than the issue date.")
        return self


class InvoiceLinkedTaskSummary(BaseModel):
    id: str
    title: str
    status: str


class MatterInvoicePaymentRecord(BaseModel):
    id: str
    invoice_id: str
    matter_id: str
    amount_minor: int
    currency: str
    paid_on: date
    payment_mode: str
    payment_reference: str | None = None
    notes: str | None = None
    recorded_by_membership_id: str | None = None
    recorded_by_name: str | None = None
    created_at: datetime


class InvoiceEmailDeliveryStatus(BaseModel):
    attempted: bool = False
    delivered: bool = False
    recipient_email: str | None = None
    error: str | None = None


class InvoiceLineItemExtendedRecord(BaseModel):
    id: str
    invoice_id: str
    time_entry_id: str | None = None
    description: str
    category: str | None = None
    sac_hsn: str | None = None
    duration_minutes: int | None = None
    unit_rate_amount_minor: int | None = None
    line_total_amount_minor: int
    created_at: datetime


class InvoiceWorkflowRecord(BaseModel):
    id: str
    company_id: str
    matter_id: str
    invoice_number: str
    status: Literal["draft", "needs_review", "issued", "partially_paid", "paid", "rejected", "void"]
    currency: str
    client_name: str | None = None
    client_billing_name: str | None = None
    client_billing_address: str | None = None
    client_gstin: str | None = None
    place_of_supply: str | None = None
    sac_hsn: str | None = None
    firm_legal_name: str | None = None
    firm_address: str | None = None
    firm_gstin: str | None = None
    firm_pan: str | None = None
    subtotal_amount_minor: int
    taxable_value_minor: int
    cgst_amount_minor: int
    sgst_amount_minor: int
    igst_amount_minor: int
    tax_amount_minor: int
    tds_deducted_minor: int
    payment_adjustment_minor: int
    total_amount_minor: int
    amount_received_minor: int
    balance_due_minor: int
    issued_on: date
    due_on: date | None = None
    notes: str | None = None
    submitted_by_portal_user_id: str | None = None
    outside_counsel_id: str | None = None
    outside_counsel_name: str | None = None
    outside_counsel_email: str | None = None
    outside_counsel_assignment_id: str | None = None
    agreed_fee_minor: int | None = None
    supersedes_invoice_id: str | None = None
    superseded_by_invoice_id: str | None = None
    is_superseded: bool = False
    rejection_reason: str | None = None
    linked_task_ids: list[str] = Field(default_factory=list)
    linked_tasks: list[InvoiceLinkedTaskSummary] = Field(default_factory=list)
    line_items: list[InvoiceLineItemExtendedRecord] = Field(default_factory=list)
    payments: list[MatterInvoicePaymentRecord] = Field(default_factory=list)
    email_delivery: InvoiceEmailDeliveryStatus | None = None
    created_at: datetime
    updated_at: datetime


class MatterInvoicesExtendedResponse(BaseModel):
    invoices: list[InvoiceWorkflowRecord]


class MatterInvoicePaymentsListResponse(BaseModel):
    invoice_id: str
    total_amount_minor: int
    amount_received_minor: int
    balance_due_minor: int
    payments: list[MatterInvoicePaymentRecord]


# ---------- Internal helpers ----------


def _require_capability(session: Session, context: SessionContext, capability: str) -> None:
    if not membership_has_capability(session, context.membership, capability):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"This invoice action requires {capability}.",
        )


def _get_matter_checked(
    session: Session,
    *,
    context: SessionContext,
    matter_id: str,
    operational_op: str | None = None,
) -> Matter:
    matter = session.scalar(
        select(Matter).where(Matter.id == matter_id, Matter.company_id == context.company.id)
    )
    if matter is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Matter not found.")
    assert_access(session, context=context, matter=matter)
    if operational_op is not None:
        matter = require_operational_matter(session, matter=matter, operation=operational_op)
    return matter


def _get_invoice_locked(
    session: Session,
    *,
    company_id: str,
    matter_id: str,
    invoice_id: str,
) -> MatterInvoice:
    invoice = session.scalar(
        select(MatterInvoice)
        .options(selectinload(MatterInvoice.line_items))
        .where(
            MatterInvoice.id == invoice_id,
            MatterInvoice.matter_id == matter_id,
            MatterInvoice.company_id == company_id,
        )
        .with_for_update()
    )
    if invoice is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Invoice not found.")
    return invoice


def _resolve_oc_contact(
    session: Session,
    *,
    invoice: MatterInvoice,
) -> tuple[str | None, str | None]:
    """Return ``(email, display_name)`` for an outside counsel invoice."""
    counsel = (
        session.get(OutsideCounsel, invoice.outside_counsel_id)
        if invoice.outside_counsel_id
        else None
    )
    portal_user = (
        session.get(PortalUser, invoice.submitted_by_portal_user_id)
        if invoice.submitted_by_portal_user_id
        else None
    )
    if counsel is None and portal_user is not None:
        counsel = linked_outside_counsel(
            session,
            company_id=invoice.company_id,
            matter_id=invoice.matter_id,
            email=portal_user.email,
        )
    email = (
        (counsel.primary_contact_email if counsel else None)
        or (portal_user.email if portal_user else None)
    )
    name = (
        (counsel.primary_contact_name if counsel else None)
        or (counsel.name if counsel else None)
        or (portal_user.full_name if portal_user else None)
        or invoice.firm_legal_name
    )
    return email, name


def _emit_invoice_notification(
    session: Session,
    *,
    company_id: str,
    matter: Matter,
    invoice: MatterInvoice,
    actor_membership_id: str,
    event_type: str,
    source_suffix: str,
    title: str,
    body: str,
) -> None:
    recipient_ids: set[str] = set()
    if matter.responsible_lawyer_membership_id:
        recipient_ids.add(matter.responsible_lawyer_membership_id)
    if invoice.issued_by_membership_id:
        recipient_ids.add(invoice.issued_by_membership_id)
    recipient_ids.discard(actor_membership_id)
    for recipient_id in sorted(recipient_ids):
        existing = session.scalar(
            select(InAppNotification.id).where(
                InAppNotification.recipient_membership_id == recipient_id,
                InAppNotification.event_type == event_type,
                InAppNotification.source_type == "matter_invoice",
                InAppNotification.source_id == f"{invoice.id}:{source_suffix}",
            )
        )
        if existing is not None:
            continue
        session.add(
            InAppNotification(
                company_id=company_id,
                recipient_membership_id=recipient_id,
                event_type=event_type,
                source_type="matter_invoice",
                source_id=f"{invoice.id}:{source_suffix}",
                matter_id=matter.id,
                title=title[:255],
                body=body,
                status=InAppNotificationStatus.UNREAD,
                metadata_json={"invoice_id": invoice.id, "invoice_number": invoice.invoice_number},
            )
        )


def _serialize_invoices_extended(
    session: Session,
    *,
    company_id: str,
    invoices: list[MatterInvoice],
    email_delivery_by_id: dict[str, InvoiceEmailDeliveryStatus] | None = None,
) -> list[InvoiceWorkflowRecord]:
    if not invoices:
        return []
    invoice_ids = [inv.id for inv in invoices]
    # Find any invoice in the company that supersedes one of these invoices.
    superseded_by: dict[str, str] = {}
    for child_id, parent_id in session.execute(
        select(MatterInvoice.id, MatterInvoice.supersedes_invoice_id).where(
            MatterInvoice.company_id == company_id,
            MatterInvoice.supersedes_invoice_id.in_(invoice_ids),
        )
    ):
        if parent_id:
            superseded_by[parent_id] = child_id

    # Payments
    payment_rows = list(
        session.scalars(
            select(MatterInvoicePayment)
            .where(
                MatterInvoicePayment.company_id == company_id,
                MatterInvoicePayment.invoice_id.in_(invoice_ids),
            )
            .order_by(MatterInvoicePayment.paid_on.asc(), MatterInvoicePayment.created_at.asc())
        )
    )
    member_ids = {
        p.recorded_by_membership_id for p in payment_rows if p.recorded_by_membership_id
    }
    member_names: dict[str, str] = {}
    if member_ids:
        for member in session.scalars(
            select(CompanyMembership)
            .options(joinedload(CompanyMembership.user))
            .where(CompanyMembership.id.in_(list(member_ids)))
        ):
            if member.user is not None:
                member_names[member.id] = member.user.full_name
    payments_by_invoice: dict[str, list[MatterInvoicePaymentRecord]] = {}
    for p in payment_rows:
        payments_by_invoice.setdefault(p.invoice_id, []).append(
            MatterInvoicePaymentRecord(
                id=p.id,
                invoice_id=p.invoice_id,
                matter_id=p.matter_id,
                amount_minor=p.amount_minor,
                currency=p.currency,
                paid_on=p.paid_on,
                payment_mode=p.payment_mode,
                payment_reference=p.payment_reference,
                notes=p.notes,
                recorded_by_membership_id=p.recorded_by_membership_id,
                recorded_by_name=member_names.get(p.recorded_by_membership_id or ""),
                created_at=p.created_at,
            )
        )

    # Linked tasks, counsel, assignments
    all_task_ids: set[str] = set()
    counsel_ids: set[str] = set()
    portal_user_ids: set[str] = set()
    assignment_ids: set[str] = set()
    for inv in invoices:
        for tid in inv.linked_task_ids_json or []:
            all_task_ids.add(str(tid))
        if inv.outside_counsel_id:
            counsel_ids.add(inv.outside_counsel_id)
        if inv.submitted_by_portal_user_id:
            portal_user_ids.add(inv.submitted_by_portal_user_id)
        if inv.outside_counsel_assignment_id:
            assignment_ids.add(inv.outside_counsel_assignment_id)

    tasks_map = (
        {
            t.id: t
            for t in session.scalars(
                select(OutsideCounselTask).where(OutsideCounselTask.id.in_(list(all_task_ids)))
            )
        }
        if all_task_ids
        else {}
    )
    counsels_map = (
        {
            c.id: c
            for c in session.scalars(
                select(OutsideCounsel).where(OutsideCounsel.id.in_(list(counsel_ids)))
            )
        }
        if counsel_ids
        else {}
    )
    portal_users_map = (
        {
            u.id: u
            for u in session.scalars(
                select(PortalUser).where(PortalUser.id.in_(list(portal_user_ids)))
            )
        }
        if portal_user_ids
        else {}
    )
    assignments_map = (
        {
            a.id: a
            for a in session.scalars(
                select(MatterOutsideCounselAssignment).where(
                    MatterOutsideCounselAssignment.id.in_(list(assignment_ids))
                )
            )
        }
        if assignment_ids
        else {}
    )

    records: list[InvoiceWorkflowRecord] = []
    for inv in invoices:
        counsel = counsels_map.get(inv.outside_counsel_id or "")
        portal_user = portal_users_map.get(inv.submitted_by_portal_user_id or "")
        assignment = assignments_map.get(inv.outside_counsel_assignment_id or "")
        linked_ids = [str(tid) for tid in (inv.linked_task_ids_json or [])]
        linked_tasks = [
            InvoiceLinkedTaskSummary(
                id=tasks_map[tid].id,
                title=tasks_map[tid].title,
                status=str(tasks_map[tid].status),
            )
            for tid in linked_ids
            if tid in tasks_map
        ]
        sup_by = superseded_by.get(inv.id)
        records.append(
            InvoiceWorkflowRecord(
                id=inv.id,
                company_id=inv.company_id,
                matter_id=inv.matter_id,
                invoice_number=inv.invoice_number,
                status=str(inv.status),  # type: ignore[arg-type]
                currency=inv.currency,
                client_name=inv.client_name,
                client_billing_name=inv.client_billing_name,
                client_billing_address=inv.client_billing_address,
                client_gstin=inv.client_gstin,
                place_of_supply=inv.place_of_supply,
                sac_hsn=inv.sac_hsn,
                firm_legal_name=inv.firm_legal_name,
                firm_address=inv.firm_address,
                firm_gstin=inv.firm_gstin,
                firm_pan=inv.firm_pan,
                subtotal_amount_minor=inv.subtotal_amount_minor,
                taxable_value_minor=inv.taxable_value_minor,
                cgst_amount_minor=inv.cgst_amount_minor,
                sgst_amount_minor=inv.sgst_amount_minor,
                igst_amount_minor=inv.igst_amount_minor,
                tax_amount_minor=inv.tax_amount_minor,
                tds_deducted_minor=inv.tds_deducted_minor,
                payment_adjustment_minor=inv.payment_adjustment_minor,
                total_amount_minor=inv.total_amount_minor,
                amount_received_minor=inv.amount_received_minor,
                balance_due_minor=inv.balance_due_minor,
                issued_on=inv.issued_on,
                due_on=inv.due_on,
                notes=inv.notes,
                submitted_by_portal_user_id=inv.submitted_by_portal_user_id,
                outside_counsel_id=inv.outside_counsel_id,
                outside_counsel_name=(
                    counsel.name
                    if counsel is not None
                    else (portal_user.full_name if portal_user is not None else inv.firm_legal_name)
                    if inv.submitted_by_portal_user_id
                    else None
                ),
                outside_counsel_email=(
                    (counsel.primary_contact_email if counsel else None)
                    or (portal_user.email if portal_user else None)
                ),
                outside_counsel_assignment_id=inv.outside_counsel_assignment_id,
                agreed_fee_minor=assignment.budget_amount_minor if assignment else None,
                supersedes_invoice_id=inv.supersedes_invoice_id,
                superseded_by_invoice_id=sup_by,
                is_superseded=sup_by is not None,
                rejection_reason=inv.rejection_reason,
                linked_task_ids=linked_ids,
                linked_tasks=linked_tasks,
                line_items=[
                    InvoiceLineItemExtendedRecord(
                        id=li.id,
                        invoice_id=li.invoice_id,
                        time_entry_id=li.time_entry_id,
                        description=li.description,
                        category=li.category,
                        sac_hsn=li.sac_hsn,
                        duration_minutes=li.duration_minutes,
                        unit_rate_amount_minor=li.unit_rate_amount_minor,
                        line_total_amount_minor=li.line_total_amount_minor,
                        created_at=li.created_at,
                    )
                    for li in inv.line_items
                ],
                payments=payments_by_invoice.get(inv.id, []),
                email_delivery=(email_delivery_by_id or {}).get(inv.id),
                created_at=inv.created_at,
                updated_at=inv.updated_at,
            )
        )
    return records


# ---------- Public workflow services ----------


def list_matter_invoices_extended(
    session: Session,
    *,
    context: SessionContext,
    matter_id: str,
) -> MatterInvoicesExtendedResponse:
    matter = _get_matter_checked(session, context=context, matter_id=matter_id)
    invoices = list(
        session.scalars(
            select(MatterInvoice)
            .options(selectinload(MatterInvoice.line_items))
            .where(
                MatterInvoice.company_id == context.company.id,
                MatterInvoice.matter_id == matter.id,
            )
            .order_by(MatterInvoice.created_at.desc())
        )
    )
    return MatterInvoicesExtendedResponse(
        invoices=_serialize_invoices_extended(
            session, company_id=context.company.id, invoices=invoices
        )
    )


def update_draft_invoice(
    session: Session,
    *,
    context: SessionContext,
    matter_id: str,
    invoice_id: str,
    payload: DraftInvoiceUpdateRequest,
) -> InvoiceWorkflowRecord:
    """Edit a draft invoice in place; strictly forbidden (409) once issued/paid/void/rejected."""
    _require_capability(session, context, "invoices:issue")
    matter = _get_matter_checked(
        session, context=context, matter_id=matter_id, operational_op="edit a draft invoice"
    )
    invoice = _get_invoice_locked(
        session, company_id=context.company.id, matter_id=matter.id, invoice_id=invoice_id
    )
    if invoice.status != InvoiceStatus.DRAFT:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=(
                "Only draft invoices can be edited. Issued, paid, rejected, or void "
                "invoices cannot be modified."
            ),
        )

    updates = payload.model_dump(exclude_unset=True)
    if "issued_on" in updates and updates["issued_on"] is not None:
        invoice.issued_on = updates["issued_on"]
    if "due_on" in updates:
        invoice.due_on = updates["due_on"]
    if invoice.due_on is not None and invoice.due_on < invoice.issued_on:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Due date cannot be earlier than the issue date.",
        )

    for attr in (
        "client_name",
        "client_billing_name",
        "client_billing_address",
        "client_gstin",
        "place_of_supply",
        "sac_hsn",
        "notes",
    ):
        if attr in updates:
            val = updates[attr]
            setattr(invoice, attr, val.strip() if isinstance(val, str) and val.strip() else None)
    if "tds_deducted_minor" in updates and updates["tds_deducted_minor"] is not None:
        invoice.tds_deducted_minor = updates["tds_deducted_minor"]
    if "payment_adjustment_minor" in updates and updates["payment_adjustment_minor"] is not None:
        invoice.payment_adjustment_minor = updates["payment_adjustment_minor"]

    if payload.line_items is not None:
        # Clear via the relationship so SQLAlchemy's delete-orphan cascade removes
        # prior draft line items without leaving deleted instances in invoice.line_items.
        invoice.line_items.clear()
        session.flush()
        subtotal = 0
        for item in payload.line_items:
            try:
                line_total = item.computed_line_total_minor()
            except ValueError as exc:
                raise HTTPException(
                    status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)
                ) from exc
            invoice.line_items.append(
                MatterInvoiceLineItem(
                    invoice_id=invoice.id,
                    description=item.description.strip(),
                    category=item.category,
                    sac_hsn=item.sac_hsn or invoice.sac_hsn,
                    duration_minutes=item.duration_minutes,
                    unit_rate_amount_minor=(
                        item.unit_rate_amount_minor
                        if item.unit_rate_amount_minor is not None
                        else line_total
                    ),
                    line_total_amount_minor=line_total,
                )
            )
            subtotal += line_total
        session.flush()
    else:
        subtotal = sum(li.line_total_amount_minor for li in invoice.line_items)

    billing_profile = (
        session.get(MatterBillingProfile, invoice.billing_profile_id)
        if invoice.billing_profile_id
        else None
    )
    if (
        billing_profile is None
        and "tax_amount_minor" in updates
        and updates["tax_amount_minor"] is not None
    ):
        tax_amount = updates["tax_amount_minor"]
        invoice.subtotal_amount_minor = subtotal
        invoice.taxable_value_minor = subtotal
        invoice.cgst_amount_minor = 0
        invoice.sgst_amount_minor = 0
        invoice.igst_amount_minor = tax_amount
        invoice.tax_amount_minor = tax_amount
        invoice.total_amount_minor = subtotal + tax_amount
        invoice.balance_due_minor = max(
            0,
            invoice.total_amount_minor
            - invoice.amount_received_minor
            - invoice.tds_deducted_minor
            - invoice.payment_adjustment_minor,
        )
    else:
        tax = calculate_invoice_tax(
            profile=billing_profile,
            taxable_value_minor=subtotal,
            client_gstin=invoice.client_gstin,
            amount_received_minor=invoice.amount_received_minor,
            tds_deducted_minor=invoice.tds_deducted_minor,
            payment_adjustment_minor=invoice.payment_adjustment_minor,
            place_of_supply=invoice.place_of_supply,
        )
        invoice.subtotal_amount_minor = subtotal
        invoice.taxable_value_minor = tax.taxable_value_minor
        invoice.cgst_amount_minor = tax.cgst_amount_minor
        invoice.sgst_amount_minor = tax.sgst_amount_minor
        invoice.igst_amount_minor = tax.igst_amount_minor
        invoice.tax_amount_minor = tax.tax_amount_minor
        invoice.total_amount_minor = tax.total_amount_minor
        invoice.balance_due_minor = tax.balance_due_minor

    session.add(invoice)
    session.add(
        MatterActivity(
            matter_id=matter.id,
            actor_membership_id=context.membership.id,
            event_type="invoice_draft_updated",
            title=f"Draft invoice updated: {invoice.invoice_number}",
            detail=(
                f"Updated draft total to {invoice.total_amount_minor} "
                f"{invoice.currency} minor units."
            ),
        )
    )
    record_from_context(
        session,
        context,
        action="matter_invoice.draft_updated",
        target_type="matter_invoice",
        target_id=invoice.id,
        matter_id=matter.id,
        metadata={
            "invoice_number": invoice.invoice_number,
            "subtotal_amount_minor": invoice.subtotal_amount_minor,
            "tax_amount_minor": invoice.tax_amount_minor,
            "total_amount_minor": invoice.total_amount_minor,
        },
        commit=False,
    )
    session.commit()
    refreshed = session.scalar(
        select(MatterInvoice)
        .options(selectinload(MatterInvoice.line_items))
        .where(MatterInvoice.id == invoice.id)
    )
    assert refreshed is not None
    return _serialize_invoices_extended(
        session, company_id=context.company.id, invoices=[refreshed]
    )[0]


def issue_oc_or_draft_invoice(
    session: Session,
    *,
    context: SessionContext,
    matter_id: str,
    invoice_id: str,
    payload: InvoiceIssueOcRequest | None = None,
) -> InvoiceWorkflowRecord:
    """Approve & issue a NEEDS_REVIEW or DRAFT invoice, render PDF, and email PDF attachment.

    Approval/Issuance is strictly separate from Payment: ``amount_received_minor`` stays 0
    until an actual payment is recorded.
    """
    _require_capability(session, context, "invoices:issue")
    matter = _get_matter_checked(
        session, context=context, matter_id=matter_id, operational_op="issue an invoice"
    )
    invoice = _get_invoice_locked(
        session, company_id=context.company.id, matter_id=matter.id, invoice_id=invoice_id
    )
    if invoice.status not in {InvoiceStatus.NEEDS_REVIEW, InvoiceStatus.DRAFT}:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Only draft or needs-review invoices can be issued.",
        )
    already_superseded = session.scalar(
        select(MatterInvoice.id).where(
            MatterInvoice.company_id == context.company.id,
            MatterInvoice.supersedes_invoice_id == invoice.id,
        )
    )
    if already_superseded is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="A superseded invoice cannot be issued.",
        )

    previous_status = str(invoice.status)
    invoice.status = InvoiceStatus.ISSUED
    invoice.issued_by_membership_id = context.membership.id
    invoice.rejection_reason = None
    # Issuing NEVER marks an invoice paid.
    invoice.balance_due_minor = max(
        0,
        invoice.total_amount_minor
        - invoice.amount_received_minor
        - invoice.tds_deducted_minor
        - invoice.payment_adjustment_minor,
    )
    if payload and payload.notes and payload.notes.strip():
        invoice.notes = payload.notes.strip()
    session.add(invoice)
    session.add(
        MatterActivity(
            matter_id=matter.id,
            actor_membership_id=context.membership.id,
            event_type="invoice_issued",
            title=f"Invoice issued: {invoice.invoice_number}",
            detail=(
                f"{invoice.invoice_number} approved and issued with total "
                f"{format_money_minor(invoice.total_amount_minor, invoice.currency)}."
            ),
        )
    )
    _emit_invoice_notification(
        session,
        company_id=context.company.id,
        matter=matter,
        invoice=invoice,
        actor_membership_id=context.membership.id,
        event_type="oc_invoice_issued",
        source_suffix="issued",
        title=f"Invoice issued: {invoice.invoice_number}",
        body=(
            f"{context.user.full_name} issued invoice {invoice.invoice_number} "
            f"on {matter.matter_code}."
        ),
    )
    record_from_context(
        session,
        context,
        action="matter_invoice.issued",
        target_type="matter_invoice",
        target_id=invoice.id,
        matter_id=matter.id,
        metadata={
            "invoice_number": invoice.invoice_number,
            "previous_status": previous_status,
            "total_amount_minor": invoice.total_amount_minor,
            "balance_due_minor": invoice.balance_due_minor,
            "outside_counsel_invoice": bool(invoice.submitted_by_portal_user_id),
        },
        commit=False,
    )
    recipient_email, recipient_name = _resolve_oc_contact(session, invoice=invoice)
    if payload and payload.recipient_email and payload.recipient_email.strip():
        recipient_email = payload.recipient_email.strip().lower()
    from caseops_api.services.invoice_notifications import (
        queue_invoice_client_notifications,
    )

    queued_client_comms = queue_invoice_client_notifications(
        session,
        matter=matter,
        invoice=invoice,
        event_type="invoice_issued",
        actor_membership_id=context.membership.id,
        context=context,
    )
    queued_client_by_email = {
        (comm.recipient_email or "").strip().lower(): comm.id
        for comm in queued_client_comms
        if comm.recipient_email
    }
    is_oc_invoice = bool(invoice.submitted_by_portal_user_id or invoice.outside_counsel_id)
    session.commit()

    # Reload with matter + line_items for PDF rendering (no DB lock held across SendGrid I/O).
    refreshed = session.scalar(
        select(MatterInvoice)
        .options(joinedload(MatterInvoice.matter), selectinload(MatterInvoice.line_items))
        .where(MatterInvoice.id == invoice.id)
    )
    assert refreshed is not None
    pdf_bytes, _filename, checksum = render_invoice_pdf(
        session, context=context, invoice=refreshed
    )

    delivery = InvoiceEmailDeliveryStatus(
        attempted=False, delivered=False, recipient_email=recipient_email, error=None
    )
    normalized_recipient = recipient_email.strip().lower() if recipient_email else ""
    if (
        not is_oc_invoice
        and normalized_recipient
        and normalized_recipient in queued_client_by_email
    ):
        from caseops_api.db.models import Communication, CommunicationStatus

        queued_comm = session.get(Communication, queued_client_by_email[normalized_recipient])
        meta = (
            queued_comm.metadata_json
            if queued_comm and isinstance(queued_comm.metadata_json, dict)
            else {}
        )
        delivery = InvoiceEmailDeliveryStatus(
            attempted=True,
            delivered=bool(
                queued_comm is not None and queued_comm.status == CommunicationStatus.SENT
            ),
            recipient_email=recipient_email,
            error=str(meta["dispatch_error"]) if meta.get("dispatch_error") else None,
        )
    elif recipient_email:
        from caseops_api.services.notification_links import build_public_action_url

        portal_path = (
            f"/portal/oc/matters/{matter.id}" if is_oc_invoice else f"/portal/matters/{matter.id}"
        )
        delivered, error = send_issued_invoice_email(
            to_email=recipient_email,
            recipient_name=recipient_name,
            company_display_name=context.company.name,
            matter_title=matter.title,
            invoice_number=refreshed.invoice_number,
            issued_on=refreshed.issued_on,
            total_amount_minor=refreshed.total_amount_minor,
            currency=refreshed.currency,
            pdf_bytes=pdf_bytes,
            action_url=build_public_action_url(portal_path),
        )
        delivery = InvoiceEmailDeliveryStatus(
            attempted=True,
            delivered=delivered,
            recipient_email=recipient_email,
            error=error,
        )
        record_from_context(
            session,
            context,
            action="matter_invoice.issued_email_dispatched",
            target_type="matter_invoice",
            target_id=refreshed.id,
            matter_id=matter.id,
            metadata={
                "invoice_number": refreshed.invoice_number,
                "delivered": delivered,
                "error": error,
                "pdf_checksum": checksum,
                "pdf_attached": True,
            },
            commit=True,
        )

    return _serialize_invoices_extended(
        session,
        company_id=context.company.id,
        invoices=[refreshed],
        email_delivery_by_id={refreshed.id: delivery},
    )[0]


def reject_matter_invoice(
    session: Session,
    *,
    context: SessionContext,
    matter_id: str,
    invoice_id: str,
    payload: InvoiceRejectRequest,
) -> InvoiceWorkflowRecord:
    """Reject an unissued/needs-review invoice with a mandatory reason; keep full history."""
    _require_capability(session, context, "invoices:issue")
    matter = _get_matter_checked(session, context=context, matter_id=matter_id)
    invoice = _get_invoice_locked(
        session, company_id=context.company.id, matter_id=matter.id, invoice_id=invoice_id
    )
    if invoice.status not in {InvoiceStatus.NEEDS_REVIEW, InvoiceStatus.DRAFT}:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Only needs-review or draft invoices can be rejected.",
        )
    if invoice.amount_received_minor > 0:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Invoices with recorded payments cannot be rejected.",
        )
    previous_status = str(invoice.status)
    invoice.status = InvoiceStatus.REJECTED
    invoice.rejection_reason = payload.rejection_reason.strip()
    invoice.balance_due_minor = 0
    revoke_verifications(
        session,
        company_id=invoice.company_id,
        source_type=SOURCE_MATTER_INVOICE,
        source_id=invoice.id,
        reason="The invoice was rejected.",
    )
    session.add(invoice)
    session.add(
        MatterActivity(
            matter_id=matter.id,
            actor_membership_id=context.membership.id,
            event_type="invoice_rejected",
            title=f"Invoice rejected: {invoice.invoice_number}",
            detail=invoice.rejection_reason,
        )
    )
    _emit_invoice_notification(
        session,
        company_id=context.company.id,
        matter=matter,
        invoice=invoice,
        actor_membership_id=context.membership.id,
        event_type="oc_invoice_rejected",
        source_suffix="rejected",
        title=f"Invoice rejected: {invoice.invoice_number}",
        body=invoice.rejection_reason,
    )
    record_from_context(
        session,
        context,
        action="matter_invoice.rejected",
        target_type="matter_invoice",
        target_id=invoice.id,
        matter_id=matter.id,
        metadata={
            "invoice_number": invoice.invoice_number,
            "previous_status": previous_status,
            "reason_present": True,
        },
        commit=False,
    )
    recipient_email, recipient_name = _resolve_oc_contact(session, invoice=invoice)
    session.commit()

    if recipient_email:
        from caseops_api.services.notification_links import build_public_action_url

        send_oc_portal_notification_email(
            to_email=recipient_email,
            recipient_name=recipient_name,
            subject=f"Invoice {invoice.invoice_number} rejected — {matter.title}",
            body_text=(
                f"Hi {recipient_name or 'Counsel'},\n\n"
                f"{context.company.name} rejected invoice {invoice.invoice_number} "
                f"on {matter.matter_code} ({matter.title}).\n\n"
                f"Reason: {invoice.rejection_reason}\n\n"
                "You may submit a revised invoice referencing the updated details.\n\n— CaseOps"
            ),
            action_url=build_public_action_url(f"/portal/oc/matters/{matter.id}"),
        )

    refreshed = session.scalar(
        select(MatterInvoice)
        .options(selectinload(MatterInvoice.line_items))
        .where(MatterInvoice.id == invoice.id)
    )
    assert refreshed is not None
    return _serialize_invoices_extended(
        session, company_id=context.company.id, invoices=[refreshed]
    )[0]


def void_oc_matter_invoice(
    session: Session,
    *,
    context: SessionContext,
    matter_id: str,
    invoice_id: str,
    payload: InvoiceVoidOcRequest | None = None,
) -> InvoiceWorkflowRecord:
    """Void an unpaid NEEDS_REVIEW / DRAFT / ISSUED invoice and exclude from totals."""
    _require_capability(session, context, "invoices:void")
    matter = _get_matter_checked(session, context=context, matter_id=matter_id)
    invoice = _get_invoice_locked(
        session, company_id=context.company.id, matter_id=matter.id, invoice_id=invoice_id
    )
    if invoice.status not in {
        InvoiceStatus.NEEDS_REVIEW,
        InvoiceStatus.DRAFT,
        InvoiceStatus.ISSUED,
    } or invoice.amount_received_minor > 0:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Only unpaid draft, needs-review, or issued invoices can be voided.",
        )
    previous_status = str(invoice.status)
    for line in invoice.line_items:
        if line.time_entry_id is not None:
            line.time_entry_id = None
    reason = (payload.reason or "").strip() if payload and payload.reason else None
    invoice.status = InvoiceStatus.VOID
    invoice.balance_due_minor = 0
    if reason:
        invoice.rejection_reason = reason
    revoke_verifications(
        session,
        company_id=invoice.company_id,
        source_type=SOURCE_MATTER_INVOICE,
        source_id=invoice.id,
        reason=reason or "The invoice was voided.",
    )
    session.add(invoice)
    session.add(
        MatterActivity(
            matter_id=matter.id,
            actor_membership_id=context.membership.id,
            event_type="invoice_voided",
            title=f"Invoice voided: {invoice.invoice_number}",
            detail=reason or f"{invoice.invoice_number} voided.",
        )
    )
    record_from_context(
        session,
        context,
        action="matter_invoice.voided",
        target_type="matter_invoice",
        target_id=invoice.id,
        matter_id=matter.id,
        metadata={
            "invoice_number": invoice.invoice_number,
            "previous_status": previous_status,
            "reason_present": bool(reason),
        },
        commit=False,
    )
    session.commit()
    refreshed = session.scalar(
        select(MatterInvoice)
        .options(selectinload(MatterInvoice.line_items))
        .where(MatterInvoice.id == invoice.id)
    )
    assert refreshed is not None
    return _serialize_invoices_extended(
        session, company_id=context.company.id, invoices=[refreshed]
    )[0]


def record_invoice_payment(
    session: Session,
    *,
    context: SessionContext,
    matter_id: str,
    invoice_id: str,
    payload: InvoicePaymentCreateRequest,
) -> InvoiceWorkflowRecord:
    """Record a partial or full payment against an issued invoice (§10–§11).

    Prevents overpayment (422) and marks the invoice ``PAID`` ONLY when cumulative
    payments settle the full balance due.
    """
    _require_capability(session, context, "invoices:issue")
    matter = _get_matter_checked(session, context=context, matter_id=matter_id)
    invoice = _get_invoice_locked(
        session, company_id=context.company.id, matter_id=matter.id, invoice_id=invoice_id
    )
    if invoice.status not in {InvoiceStatus.ISSUED, InvoiceStatus.PARTIALLY_PAID}:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Payments can only be recorded against issued or partially paid invoices.",
        )
    superseded = session.scalar(
        select(MatterInvoice.id).where(
            MatterInvoice.company_id == context.company.id,
            MatterInvoice.supersedes_invoice_id == invoice.id,
        )
    )
    if superseded is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Cannot record a payment against a superseded invoice.",
        )

    net_payable = max(
        0,
        invoice.total_amount_minor - invoice.tds_deducted_minor - invoice.payment_adjustment_minor,
    )
    if invoice.amount_received_minor + payload.amount_minor > net_payable:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Payment amount exceeds the remaining invoice balance.",
        )

    payment = MatterInvoicePayment(
        company_id=context.company.id,
        matter_id=matter.id,
        invoice_id=invoice.id,
        amount_minor=payload.amount_minor,
        currency=invoice.currency,
        paid_on=payload.paid_on,
        payment_mode=payload.payment_mode.strip(),
        payment_reference=payload.payment_reference.strip() if payload.payment_reference else None,
        notes=payload.notes.strip() if payload.notes else None,
        recorded_by_membership_id=context.membership.id,
    )
    session.add(payment)
    session.flush()

    invoice.amount_received_minor += payload.amount_minor
    invoice.balance_due_minor = max(0, net_payable - invoice.amount_received_minor)
    invoice.status = (
        InvoiceStatus.PAID if invoice.balance_due_minor == 0 else InvoiceStatus.PARTIALLY_PAID
    )
    session.add(invoice)

    balance_label = format_money_minor(invoice.balance_due_minor, invoice.currency)
    paid_label = format_money_minor(payload.amount_minor, invoice.currency)
    session.add(
        MatterActivity(
            matter_id=matter.id,
            actor_membership_id=context.membership.id,
            event_type="invoice_payment_recorded",
            title=f"Payment recorded on {invoice.invoice_number}",
            detail=(
                f"Recorded {paid_label} via {payment.payment_mode} "
                f"on {format_display_date(payload.paid_on)}. "
                f"Remaining balance: {balance_label}."
            ),
        )
    )
    _emit_invoice_notification(
        session,
        company_id=context.company.id,
        matter=matter,
        invoice=invoice,
        actor_membership_id=context.membership.id,
        event_type="oc_invoice_payment_recorded",
        source_suffix=f"pay:{payment.id}",
        title=f"Payment recorded on {invoice.invoice_number}",
        body=f"{paid_label} paid via {payment.payment_mode}. Balance: {balance_label}.",
    )
    record_from_context(
        session,
        context,
        action="matter_invoice.payment_recorded",
        target_type="matter_invoice_payment",
        target_id=payment.id,
        matter_id=matter.id,
        metadata={
            "invoice_id": invoice.id,
            "invoice_number": invoice.invoice_number,
            "amount_minor": payload.amount_minor,
            "payment_mode": payment.payment_mode,
            "paid_on": payload.paid_on.isoformat(),
            "new_status": str(invoice.status),
            "remaining_balance_minor": invoice.balance_due_minor,
        },
        commit=False,
    )
    recipient_email, recipient_name = _resolve_oc_contact(session, invoice=invoice)
    from caseops_api.services.invoice_notifications import (
        queue_invoice_client_notifications,
    )

    queue_invoice_client_notifications(
        session,
        matter=matter,
        invoice=invoice,
        event_type=(
            "invoice_full_payment"
            if invoice.status == InvoiceStatus.PAID
            else "invoice_partial_payment"
        ),
        actor_membership_id=context.membership.id,
        context=context,
        payment_id=payment.id,
        payment_amount_minor=payload.amount_minor,
        payment_date=payload.paid_on,
        payment_mode=payment.payment_mode,
        payment_reference=payment.payment_reference,
    )
    session.commit()

    if recipient_email:
        from caseops_api.services.notification_links import build_public_action_url

        ref_line = (
            f"Reference: {payment.payment_reference}\n" if payment.payment_reference else ""
        )
        send_oc_portal_notification_email(
            to_email=recipient_email,
            recipient_name=recipient_name,
            subject=f"Payment recorded for invoice {invoice.invoice_number}",
            body_text=(
                f"Hi {recipient_name or 'Counsel'},\n\n"
                f"{context.company.name} recorded a payment against invoice "
                f"{invoice.invoice_number} on {matter.matter_code} ({matter.title}).\n\n"
                f"Amount Paid: {paid_label}\n"
                f"Payment Date: {format_display_date(payload.paid_on)}\n"
                f"Payment Mode: {payment.payment_mode}\n"
                f"{ref_line}"
                f"Remaining Balance: {balance_label}\n\n"
                "— CaseOps"
            ),
            action_url=build_public_action_url(f"/portal/oc/matters/{matter.id}"),
        )

    refreshed = session.scalar(
        select(MatterInvoice)
        .options(selectinload(MatterInvoice.line_items))
        .where(MatterInvoice.id == invoice.id)
    )
    assert refreshed is not None
    return _serialize_invoices_extended(
        session, company_id=context.company.id, invoices=[refreshed]
    )[0]


def list_invoice_payments(
    session: Session,
    *,
    context: SessionContext,
    matter_id: str,
    invoice_id: str,
) -> MatterInvoicePaymentsListResponse:
    matter = _get_matter_checked(session, context=context, matter_id=matter_id)
    invoice = session.scalar(
        select(MatterInvoice)
        .options(selectinload(MatterInvoice.line_items))
        .where(
            MatterInvoice.id == invoice_id,
            MatterInvoice.matter_id == matter.id,
            MatterInvoice.company_id == context.company.id,
        )
    )
    if invoice is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Invoice not found.")
    record = _serialize_invoices_extended(
        session, company_id=context.company.id, invoices=[invoice]
    )[0]
    return MatterInvoicePaymentsListResponse(
        invoice_id=invoice.id,
        total_amount_minor=invoice.total_amount_minor,
        amount_received_minor=invoice.amount_received_minor,
        balance_due_minor=invoice.balance_due_minor,
        payments=record.payments,
    )


def _allocate_revised_invoice_number(
    session: Session,
    *,
    company_id: str,
    base_invoice_number: str,
    requested_number: str | None,
) -> str:
    if requested_number and requested_number.strip():
        candidate = requested_number.strip()
        exists = session.scalar(
            select(MatterInvoice.id).where(
                MatterInvoice.company_id == company_id,
                MatterInvoice.invoice_number == candidate,
            )
        )
        if exists is not None:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="An invoice with this number already exists for the current company.",
            )
        return candidate

    root = base_invoice_number.split("-R")[0]
    rev = 1
    while True:
        candidate = f"{root}-R{rev}"[:80]
        exists = session.scalar(
            select(MatterInvoice.id).where(
                MatterInvoice.company_id == company_id,
                MatterInvoice.invoice_number == candidate,
            )
        )
        if exists is None:
            return candidate
        rev += 1


def revise_matter_invoice(
    session: Session,
    *,
    context: SessionContext,
    matter_id: str,
    invoice_id: str,
    payload: InvoiceReviseRequest,
) -> InvoiceWorkflowRecord:
    """Create a NEW revised MatterInvoice row superseding an unpaid invoice (PG-trigger safe).

    NEVER mutates ``invoice_number`` on the existing row; inserts a new row with
    ``supersedes_invoice_id = old.id`` and excludes the old row from totals so there is
    zero double-counting.
    """
    _require_capability(session, context, "invoices:issue")
    matter = _get_matter_checked(
        session, context=context, matter_id=matter_id, operational_op="revise an invoice"
    )
    old_invoice = _get_invoice_locked(
        session, company_id=context.company.id, matter_id=matter.id, invoice_id=invoice_id
    )
    if old_invoice.amount_received_minor > 0 or old_invoice.status == InvoiceStatus.PAID:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Paid or partially paid invoices cannot be revised.",
        )
    already_superseded = session.scalar(
        select(MatterInvoice.id).where(
            MatterInvoice.company_id == context.company.id,
            MatterInvoice.supersedes_invoice_id == old_invoice.id,
        )
    )
    if already_superseded is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="This invoice has already been superseded by a newer revision.",
        )

    new_number = _allocate_revised_invoice_number(
        session,
        company_id=context.company.id,
        base_invoice_number=old_invoice.invoice_number,
        requested_number=payload.invoice_number,
    )
    issued_on = payload.issued_on or company_today(context.company)
    billing_profile = (
        session.get(MatterBillingProfile, old_invoice.billing_profile_id)
        if old_invoice.billing_profile_id
        else None
    )
    due_on = payload.due_on or default_invoice_due_on(billing_profile, issued_on)
    if due_on is not None and due_on < issued_on:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Due date cannot be earlier than the issue date.",
        )

    # Mark old invoice void if it wasn't already rejected/void, and zero its balance.
    if old_invoice.status not in {InvoiceStatus.REJECTED, InvoiceStatus.VOID}:
        old_invoice.status = InvoiceStatus.VOID
    old_invoice.balance_due_minor = 0
    revoke_verifications(
        session,
        company_id=old_invoice.company_id,
        source_type=SOURCE_MATTER_INVOICE,
        source_id=old_invoice.id,
        reason="Superseded by a revised invoice.",
    )
    session.add(old_invoice)

    is_oc = bool(old_invoice.submitted_by_portal_user_id)
    new_status = InvoiceStatus.NEEDS_REVIEW if is_oc else InvoiceStatus.DRAFT
    new_invoice = MatterInvoice(
        company_id=context.company.id,
        matter_id=matter.id,
        issued_by_membership_id=None if is_oc else context.membership.id,
        submitted_by_portal_user_id=old_invoice.submitted_by_portal_user_id,
        outside_counsel_id=old_invoice.outside_counsel_id,
        outside_counsel_assignment_id=old_invoice.outside_counsel_assignment_id,
        supersedes_invoice_id=old_invoice.id,
        linked_task_ids_json=(
            payload.linked_task_ids
            if payload.linked_task_ids is not None
            else old_invoice.linked_task_ids_json
        ),
        billing_profile_id=old_invoice.billing_profile_id,
        invoice_number=new_number,
        client_name=old_invoice.client_name,
        client_billing_name=old_invoice.client_billing_name,
        client_billing_address=old_invoice.client_billing_address,
        client_gstin=old_invoice.client_gstin,
        place_of_supply=old_invoice.place_of_supply,
        sac_hsn=old_invoice.sac_hsn,
        firm_legal_name=old_invoice.firm_legal_name,
        firm_address=old_invoice.firm_address,
        firm_gstin=old_invoice.firm_gstin,
        firm_pan=old_invoice.firm_pan,
        status=new_status,
        currency=old_invoice.currency,
        issued_on=issued_on,
        due_on=due_on,
        notes=payload.notes.strip() if payload.notes else old_invoice.notes,
        tds_deducted_minor=0,
        payment_adjustment_minor=0,
    )
    session.add(new_invoice)
    session.flush()

    subtotal = 0
    for item in payload.line_items:
        try:
            line_total = item.computed_line_total_minor()
        except ValueError as exc:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)
            ) from exc
        session.add(
            MatterInvoiceLineItem(
                invoice_id=new_invoice.id,
                description=item.description.strip(),
                category=item.category,
                sac_hsn=item.sac_hsn or new_invoice.sac_hsn,
                duration_minutes=item.duration_minutes,
                unit_rate_amount_minor=(
                    item.unit_rate_amount_minor
                    if item.unit_rate_amount_minor is not None
                    else line_total
                ),
                line_total_amount_minor=line_total,
            )
        )
        subtotal += line_total

    if is_oc:
        new_invoice.subtotal_amount_minor = subtotal
        new_invoice.taxable_value_minor = subtotal
        new_invoice.cgst_amount_minor = 0
        new_invoice.sgst_amount_minor = 0
        new_invoice.igst_amount_minor = 0
        new_invoice.tax_amount_minor = 0
        new_invoice.total_amount_minor = subtotal
        new_invoice.amount_received_minor = 0
        new_invoice.balance_due_minor = subtotal
    else:
        tax = calculate_invoice_tax(
            profile=billing_profile,
            taxable_value_minor=subtotal,
            client_gstin=new_invoice.client_gstin,
            amount_received_minor=0,
            tds_deducted_minor=0,
            payment_adjustment_minor=0,
            place_of_supply=new_invoice.place_of_supply,
        )
        new_invoice.subtotal_amount_minor = subtotal
        new_invoice.taxable_value_minor = tax.taxable_value_minor
        new_invoice.cgst_amount_minor = tax.cgst_amount_minor
        new_invoice.sgst_amount_minor = tax.sgst_amount_minor
        new_invoice.igst_amount_minor = tax.igst_amount_minor
        new_invoice.tax_amount_minor = tax.tax_amount_minor
        new_invoice.total_amount_minor = tax.total_amount_minor
        new_invoice.amount_received_minor = 0
        new_invoice.balance_due_minor = tax.balance_due_minor

    session.add(new_invoice)
    session.add(
        MatterActivity(
            matter_id=matter.id,
            actor_membership_id=context.membership.id,
            event_type="invoice_revised",
            title=f"Revised invoice created: {new_invoice.invoice_number}",
            detail=f"Supersedes {old_invoice.invoice_number}.",
        )
    )
    record_from_context(
        session,
        context,
        action="matter_invoice.revised",
        target_type="matter_invoice",
        target_id=new_invoice.id,
        matter_id=matter.id,
        metadata={
            "invoice_number": new_invoice.invoice_number,
            "supersedes_invoice_id": old_invoice.id,
            "superseded_invoice_number": old_invoice.invoice_number,
            "total_amount_minor": new_invoice.total_amount_minor,
        },
        commit=False,
    )
    session.commit()
    refreshed = session.scalar(
        select(MatterInvoice)
        .options(selectinload(MatterInvoice.line_items))
        .where(MatterInvoice.id == new_invoice.id)
    )
    assert refreshed is not None
    return _serialize_invoices_extended(
        session, company_id=context.company.id, invoices=[refreshed]
    )[0]
