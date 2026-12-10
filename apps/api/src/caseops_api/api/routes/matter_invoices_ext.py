"""Extended matter invoice workflow endpoints (BUG-045, BUG-067, OC Enhancement §10–§11).

Mounted under ``/api/matters`` in ``api/router.py`` with tag ``matter-invoices``.
"""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, status

from caseops_api.api.dependencies import (
    DbSession,
    get_current_context,
    require_capability,
)
from caseops_api.services.invoice_workflow import (
    DraftInvoiceUpdateRequest,
    InvoiceIssueOcRequest,
    InvoicePaymentCreateRequest,
    InvoiceRejectRequest,
    InvoiceReviseRequest,
    InvoiceVoidOcRequest,
    InvoiceWorkflowRecord,
    MatterInvoicePaymentsListResponse,
    MatterInvoicesExtendedResponse,
    issue_oc_or_draft_invoice,
    list_invoice_payments,
    list_matter_invoices_extended,
    record_invoice_payment,
    reject_matter_invoice,
    revise_matter_invoice,
    update_draft_invoice,
    void_oc_matter_invoice,
)
from caseops_api.services.session_context import SessionContext

router = APIRouter()
CurrentContext = Annotated[SessionContext, Depends(get_current_context)]
InvoiceIssuer = Annotated[SessionContext, Depends(require_capability("invoices:issue"))]
InvoiceVoider = Annotated[SessionContext, Depends(require_capability("invoices:void"))]


@router.get(
    "/{matter_id}/invoices-ext",
    response_model=MatterInvoicesExtendedResponse,
    summary="List matter invoices with OC review, payment history, and revision metadata",
    tags=["matter-invoices"],
)
def get_matter_invoices_extended(
    matter_id: str,
    context: CurrentContext,
    session: DbSession,
) -> MatterInvoicesExtendedResponse:
    return list_matter_invoices_extended(session, context=context, matter_id=matter_id)


@router.patch(
    "/{matter_id}/invoices/{invoice_id}",
    response_model=InvoiceWorkflowRecord,
    summary="Edit a draft matter invoice before issuance (BUG-045)",
    tags=["matter-invoices"],
)
def patch_matter_draft_invoice(
    matter_id: str,
    invoice_id: str,
    payload: DraftInvoiceUpdateRequest,
    context: InvoiceIssuer,
    session: DbSession,
) -> InvoiceWorkflowRecord:
    return update_draft_invoice(
        session,
        context=context,
        matter_id=matter_id,
        invoice_id=invoice_id,
        payload=payload,
    )


@router.post(
    "/{matter_id}/invoices/{invoice_id}/issue-oc",
    response_model=InvoiceWorkflowRecord,
    summary="Approve and issue an outside counsel or draft invoice and email the invoice PDF",
    tags=["matter-invoices"],
)
def post_issue_oc_or_draft_invoice(
    matter_id: str,
    invoice_id: str,
    context: InvoiceIssuer,
    session: DbSession,
    payload: InvoiceIssueOcRequest | None = None,
) -> InvoiceWorkflowRecord:
    return issue_oc_or_draft_invoice(
        session,
        context=context,
        matter_id=matter_id,
        invoice_id=invoice_id,
        payload=payload,
    )


@router.post(
    "/{matter_id}/invoices/{invoice_id}/reject",
    response_model=InvoiceWorkflowRecord,
    summary="Reject an outside counsel or draft invoice with a mandatory reason",
    tags=["matter-invoices"],
)
def post_reject_matter_invoice(
    matter_id: str,
    invoice_id: str,
    payload: InvoiceRejectRequest,
    context: InvoiceIssuer,
    session: DbSession,
) -> InvoiceWorkflowRecord:
    return reject_matter_invoice(
        session,
        context=context,
        matter_id=matter_id,
        invoice_id=invoice_id,
        payload=payload,
    )


@router.post(
    "/{matter_id}/invoices/{invoice_id}/void-oc",
    response_model=InvoiceWorkflowRecord,
    summary="Void an unpaid outside counsel or matter invoice with an optional reason",
    tags=["matter-invoices"],
)
def post_void_oc_matter_invoice(
    matter_id: str,
    invoice_id: str,
    context: InvoiceVoider,
    session: DbSession,
    payload: InvoiceVoidOcRequest | None = None,
) -> InvoiceWorkflowRecord:
    return void_oc_matter_invoice(
        session,
        context=context,
        matter_id=matter_id,
        invoice_id=invoice_id,
        payload=payload,
    )


@router.get(
    "/{matter_id}/invoices/{invoice_id}/payments",
    response_model=MatterInvoicePaymentsListResponse,
    summary="List recorded payments against an invoice",
    tags=["matter-invoices"],
)
def get_matter_invoice_payments(
    matter_id: str,
    invoice_id: str,
    context: CurrentContext,
    session: DbSession,
) -> MatterInvoicePaymentsListResponse:
    return list_invoice_payments(
        session, context=context, matter_id=matter_id, invoice_id=invoice_id
    )


@router.post(
    "/{matter_id}/invoices/{invoice_id}/payments",
    response_model=InvoiceWorkflowRecord,
    status_code=status.HTTP_201_CREATED,
    summary="Record a partial or full payment against an issued invoice",
    tags=["matter-invoices"],
)
def post_matter_invoice_payment(
    matter_id: str,
    invoice_id: str,
    payload: InvoicePaymentCreateRequest,
    context: InvoiceIssuer,
    session: DbSession,
) -> InvoiceWorkflowRecord:
    return record_invoice_payment(
        session,
        context=context,
        matter_id=matter_id,
        invoice_id=invoice_id,
        payload=payload,
    )


@router.post(
    "/{matter_id}/invoices/{invoice_id}/revise",
    response_model=InvoiceWorkflowRecord,
    status_code=status.HTTP_201_CREATED,
    summary="Create a revised invoice superseding an unpaid, rejected, or void invoice",
    tags=["matter-invoices"],
)
def post_revise_matter_invoice(
    matter_id: str,
    invoice_id: str,
    payload: InvoiceReviseRequest,
    context: InvoiceIssuer,
    session: DbSession,
) -> InvoiceWorkflowRecord:
    return revise_matter_invoice(
        session,
        context=context,
        matter_id=matter_id,
        invoice_id=invoice_id,
        payload=payload,
    )
