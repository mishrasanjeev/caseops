from __future__ import annotations

from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Query, Request
from fastapi.responses import Response, StreamingResponse
from pydantic import Field

from caseops_api.api.dependencies import DbSession, get_current_context, require_capability
from caseops_api.core.cookies import issue_session_cookies
from caseops_api.core.rate_limit import bootstrap_rate_limit, limiter
from caseops_api.core.settings import get_settings
from caseops_api.schemas.companies import BootstrapCompanyRequest
from caseops_api.schemas.saas_billing import (
    AddOnCheckoutRequest,
    BillingAccountRecord,
    BillingAccountUpdateRequest,
    BillingCheckoutRequest,
    BillingCheckoutResponse,
    BillingCreditLedgerResponse,
    BillingCurrentResponse,
    BillingInvoiceListResponse,
    BillingPaymentListResponse,
    BillingPlansResponse,
    BillingTaxSummaryResponse,
    BillingUsageReportResponse,
    BillingWalletLedgerResponse,
    DemoRequest,
    DemoRequestResponse,
    InvoicePaymentLinkRequest,
    InvoicePaymentLinkResponse,
    InvoiceResendResponse,
    InvoiceWalletPaymentResponse,
    MandateActionLiteral,
    SubscriptionActionResponse,
    TrialStartRequest,
    UpiMandateCheckoutRequest,
    WalletTopupRequest,
)
from caseops_api.services.identity import register_company_owner
from caseops_api.services.saas_billing import (
    _account_record,
    _invoice_for_tenant,
    assert_trial_start_allowed,
    cancel_subscription,
    complete_trial_signup,
    create_checkout,
    create_demo_request,
    credit_ledger,
    current_billing_state,
    download_invoice_audited,
    download_receipt_audited,
    download_statement_audited,
    export_credit_ledger_audited,
    export_payments_audited,
    export_spend_report_audited,
    get_checkout,
    list_invoices,
    list_plan_catalog,
    reactivate_subscription,
    sync_checkout,
    usage_report,
)
from caseops_api.services.saas_wallet_and_invoicing import (
    build_tax_filing_summary,
    create_upi_mandate_subscription_checkout,
    create_wallet_topup_checkout,
    ensure_invoice_payment_link,
    export_tax_summary_csv_audited,
    export_wallet_ledger_csv_audited,
    get_or_create_billing_account,
    list_tenant_payments,
    list_wallet_ledger,
    manage_upi_mandate,
    normalize_financial_year,
    pay_invoice_with_wallet,
    resend_billing_invoice_audited,
    update_billing_account,
)
from caseops_api.services.security import require_recent_step_up
from caseops_api.services.session_context import SessionContext
from caseops_api.services.workspace_otp import (
    WorkspaceOtpSendRequest,
    WorkspaceOtpSendResponse,
    WorkspaceOtpVerifyRequest,
    WorkspaceOtpVerifyResponse,
    enforce_trial_otp_if_required,
    send_workspace_registration_otp,
    verify_workspace_registration_otp,
)

router = APIRouter()
CurrentContext = Annotated[SessionContext, Depends(get_current_context)]
BillingAdmin = Annotated[SessionContext, Depends(require_capability("workspace:admin"))]


class TrialStartWithOtpRequest(TrialStartRequest):
    otp_challenge_id: str | None = Field(default=None, max_length=36)
    otp_code: str | None = Field(default=None, min_length=6, max_length=6, pattern=r"^[0-9]{6}$")


def _download_response(content: bytes, *, filename: str, media_type: str) -> StreamingResponse:
    return StreamingResponse(
        iter([content]),
        media_type=media_type,
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


def _client_platform(request: Request) -> str | None:
    return request.headers.get("X-CaseOps-Client-Platform")


@router.get("/plans", response_model=BillingPlansResponse)
def get_billing_plans(session: DbSession) -> BillingPlansResponse:
    return list_plan_catalog(session, public_only=True)


@router.get("/current", response_model=BillingCurrentResponse)
def get_current_billing(context: CurrentContext, session: DbSession) -> BillingCurrentResponse:
    return BillingCurrentResponse(**current_billing_state(session, context, commit_writes=True))


@router.get("/account", response_model=BillingAccountRecord)
def get_billing_account(context: CurrentContext, session: DbSession) -> BillingAccountRecord:
    account = get_or_create_billing_account(session, context.company)
    record = _account_record(account)
    assert record is not None
    return record


@router.patch("/account", response_model=BillingAccountRecord)
def patch_billing_account(
    payload: BillingAccountUpdateRequest,
    context: BillingAdmin,
    session: DbSession,
) -> BillingAccountRecord:
    account = update_billing_account(
        session,
        context=context,
        billing_name=payload.billing_name,
        billing_email=str(payload.billing_email) if payload.billing_email is not None else None,
        billing_phone=payload.billing_phone,
        gstin=payload.gstin,
        pan=payload.pan,
        billing_state=payload.billing_state,
        billing_state_code=payload.billing_state_code,
        billing_address=payload.billing_address,
        billing_mode=payload.billing_mode,
        low_balance_alert_minor=payload.low_balance_alert_minor,
    )
    record = _account_record(account)
    assert record is not None
    return record


@router.post("/checkout", response_model=BillingCheckoutResponse)
def create_billing_checkout(
    request: Request,
    payload: BillingCheckoutRequest,
    context: BillingAdmin,
    session: DbSession,
) -> BillingCheckoutResponse:
    return create_checkout(
        session,
        context=context,
        payload=payload,
        client_platform=_client_platform(request),
    )


@router.get("/checkout/{session_id}", response_model=BillingCheckoutResponse)
def get_billing_checkout(
    session_id: str,
    context: CurrentContext,
    session: DbSession,
) -> BillingCheckoutResponse:
    return get_checkout(session, context=context, session_id=session_id)


@router.post("/checkout/{session_id}/sync", response_model=BillingCheckoutResponse)
def sync_billing_checkout(
    session_id: str,
    request: Request,
    context: BillingAdmin,
    session: DbSession,
) -> BillingCheckoutResponse:
    return sync_checkout(
        session,
        context=context,
        session_id=session_id,
        client_platform=_client_platform(request),
    )


@router.post("/wallet/topup", response_model=BillingCheckoutResponse)
def create_billing_wallet_topup(
    request: Request,
    payload: WalletTopupRequest,
    context: BillingAdmin,
    session: DbSession,
) -> BillingCheckoutResponse:
    return create_wallet_topup_checkout(
        session,
        context=context,
        amount_minor=payload.amount_minor,
        client_platform=_client_platform(request),
        success_url=payload.success_url,
        cancel_url=payload.cancel_url,
    )


@router.get("/wallet/ledger", response_model=BillingWalletLedgerResponse)
def get_billing_wallet_ledger(
    context: CurrentContext,
    session: DbSession,
    direction: Literal["credit", "debit"] | None = Query(default=None),
    category: str | None = Query(default=None, max_length=64),
    q: str | None = Query(default=None, max_length=120),
    limit: int = Query(default=100, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
) -> BillingWalletLedgerResponse:
    data = list_wallet_ledger(
        session,
        company=context.company,
        direction=direction,
        category=category,
        search=q,
        limit=limit,
        offset=offset,
    )
    return BillingWalletLedgerResponse(**data)


@router.get("/wallet/ledger/export")
def export_billing_wallet_ledger(
    context: BillingAdmin,
    session: DbSession,
    direction: Literal["credit", "debit"] | None = Query(default=None),
    category: str | None = Query(default=None, max_length=64),
    q: str | None = Query(default=None, max_length=120),
) -> StreamingResponse:
    require_recent_step_up(session, context=context, purpose="billing_export")
    content = export_wallet_ledger_csv_audited(
        session,
        context=context,
        direction=direction,
        category=category,
        search=q,
    )
    return _download_response(
        content,
        filename="caseops-wallet-passbook.csv",
        media_type="text/csv; charset=utf-8",
    )


@router.post("/subscriptions/mandate", response_model=BillingCheckoutResponse)
def create_billing_upi_mandate(
    request: Request,
    payload: UpiMandateCheckoutRequest,
    context: BillingAdmin,
    session: DbSession,
) -> BillingCheckoutResponse:
    return create_upi_mandate_subscription_checkout(
        session,
        context=context,
        plan_code=payload.plan_code,
        interval=payload.interval,
        coupon_code=payload.coupon_code,
        client_platform=_client_platform(request),
        success_url=payload.success_url,
        cancel_url=payload.cancel_url,
    )


@router.post("/subscriptions/mandate/{action}", response_model=SubscriptionActionResponse)
def mutate_billing_upi_mandate(
    action: MandateActionLiteral,
    request: Request,
    context: BillingAdmin,
    session: DbSession,
) -> SubscriptionActionResponse:
    subscription = manage_upi_mandate(
        session,
        context=context,
        action=action,
        client_platform=_client_platform(request),
    )
    return SubscriptionActionResponse(subscription=subscription)


@router.post("/subscription/cancel", response_model=SubscriptionActionResponse)
def cancel_current_subscription(
    request: Request,
    context: BillingAdmin,
    session: DbSession,
) -> SubscriptionActionResponse:
    subscription = cancel_subscription(
        session,
        context=context,
        client_platform=_client_platform(request),
    )
    return SubscriptionActionResponse(subscription=subscription)


@router.post("/subscription/reactivate", response_model=SubscriptionActionResponse)
def reactivate_current_subscription(
    request: Request,
    context: BillingAdmin,
    session: DbSession,
) -> SubscriptionActionResponse:
    subscription = reactivate_subscription(
        session,
        context=context,
        client_platform=_client_platform(request),
    )
    return SubscriptionActionResponse(subscription=subscription)


@router.get("/usage", response_model=BillingUsageReportResponse)
def get_billing_usage(
    context: CurrentContext,
    session: DbSession,
) -> BillingUsageReportResponse:
    return usage_report(session, context=context, commit_writes=True)


@router.get("/credit-ledger", response_model=BillingCreditLedgerResponse)
def get_credit_ledger(
    context: CurrentContext,
    session: DbSession,
) -> BillingCreditLedgerResponse:
    return credit_ledger(session, context=context, commit_writes=True)


@router.get("/credit-ledger/export")
def export_credit_ledger(context: BillingAdmin, session: DbSession) -> StreamingResponse:
    require_recent_step_up(session, context=context, purpose="billing_export")
    content = export_credit_ledger_audited(session, context=context)
    return _download_response(
        content,
        filename="caseops-credit-ledger.csv",
        media_type="text/csv; charset=utf-8",
    )


@router.get("/invoices", response_model=BillingInvoiceListResponse)
def get_billing_invoices(
    context: CurrentContext,
    session: DbSession,
) -> BillingInvoiceListResponse:
    return list_invoices(session, context=context)


@router.post("/invoices/{invoice_id}/pay-link", response_model=InvoicePaymentLinkResponse)
def create_billing_invoice_payment_link(
    invoice_id: str,
    request: Request,
    context: BillingAdmin,
    session: DbSession,
    payload: InvoicePaymentLinkRequest | None = None,
) -> InvoicePaymentLinkResponse:
    invoice = _invoice_for_tenant(session, context=context, invoice_id=invoice_id)
    req = payload or InvoicePaymentLinkRequest()
    result = ensure_invoice_payment_link(
        session,
        invoice=invoice,
        company=context.company,
        context=context,
        client_platform=_client_platform(request),
        send_email=req.send_email,
        force_new=req.force_new,
    )
    return InvoicePaymentLinkResponse(**result)


@router.post(
    "/invoices/{invoice_id}/pay-with-wallet",
    response_model=InvoiceWalletPaymentResponse,
)
def pay_billing_invoice_with_wallet(
    invoice_id: str,
    request: Request,
    context: BillingAdmin,
    session: DbSession,
) -> InvoiceWalletPaymentResponse:
    result = pay_invoice_with_wallet(
        session,
        context=context,
        invoice_id=invoice_id,
        client_platform=_client_platform(request),
    )
    return InvoiceWalletPaymentResponse(**result)


@router.post("/invoices/{invoice_id}/resend", response_model=InvoiceResendResponse)
def resend_billing_invoice_email(
    invoice_id: str,
    request: Request,
    context: BillingAdmin,
    session: DbSession,
) -> InvoiceResendResponse:
    result = resend_billing_invoice_audited(
        session,
        context=context,
        invoice_id=invoice_id,
        client_platform=_client_platform(request),
    )
    return InvoiceResendResponse(**result)


@router.get("/invoices/{invoice_id}/download", response_model=None)
def download_billing_invoice(
    invoice_id: str,
    context: BillingAdmin,
    session: DbSession,
    format: Literal["pdf", "json"] = Query(default="pdf"),
) -> Response:
    require_recent_step_up(session, context=context, purpose="billing_export")
    content, media_type, filename = download_invoice_audited(
        session,
        context=context,
        invoice_id=invoice_id,
        fmt=format,
    )
    return Response(
        content=content,
        media_type=media_type,
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@router.get("/invoices/{invoice_id}/receipt", response_model=None)
def download_billing_receipt(
    invoice_id: str,
    context: BillingAdmin,
    session: DbSession,
) -> Response:
    require_recent_step_up(session, context=context, purpose="billing_export")
    content, media_type, filename = download_receipt_audited(
        session,
        context=context,
        invoice_id=invoice_id,
    )
    return Response(
        content=content,
        media_type=media_type,
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@router.get("/payments", response_model=BillingPaymentListResponse)
def get_billing_payments(
    context: CurrentContext,
    session: DbSession,
    limit: int = Query(default=100, ge=1, le=500),
) -> BillingPaymentListResponse:
    return BillingPaymentListResponse(
        payments=list_tenant_payments(session, company_id=context.company.id, limit=limit)
    )


@router.get("/payments/export")
def export_payments(context: BillingAdmin, session: DbSession) -> StreamingResponse:
    require_recent_step_up(session, context=context, purpose="billing_export")
    content = export_payments_audited(session, context=context)
    return _download_response(
        content,
        filename="caseops-payments.csv",
        media_type="text/csv; charset=utf-8",
    )


@router.get("/tax-summary", response_model=BillingTaxSummaryResponse)
def get_billing_tax_summary(
    context: CurrentContext,
    session: DbSession,
    financial_year: str | None = Query(default=None, max_length=16),
) -> BillingTaxSummaryResponse:
    summary = build_tax_filing_summary(
        session,
        company=context.company,
        financial_year=financial_year,
    )
    return BillingTaxSummaryResponse(**summary)


@router.get("/tax-summary/export")
def export_billing_tax_summary(
    context: BillingAdmin,
    session: DbSession,
    financial_year: str | None = Query(default=None, max_length=16),
) -> StreamingResponse:
    require_recent_step_up(session, context=context, purpose="billing_export")
    normalized_fy = normalize_financial_year(financial_year)
    content = export_tax_summary_csv_audited(
        session,
        context=context,
        financial_year=normalized_fy,
    )
    fy_suffix = (normalized_fy or "all").lower()
    return _download_response(
        content,
        filename=f"caseops-gstr2b-tax-summary-{fy_suffix}.csv",
        media_type="text/csv; charset=utf-8",
    )


@router.get("/statement", response_model=None)
def download_billing_statement(
    context: BillingAdmin,
    session: DbSession,
    format: Literal["csv", "pdf"] = Query(default="csv"),
) -> Response:
    require_recent_step_up(session, context=context, purpose="billing_export")
    content, media_type, filename = download_statement_audited(
        session,
        context=context,
        fmt=format,
    )
    if format == "pdf":
        return Response(
            content=content,
            media_type=media_type,
            headers={"Content-Disposition": f'attachment; filename="{filename}"'},
        )
    return _download_response(
        content,
        filename=filename,
        media_type=media_type,
    )


@router.get("/reports/spend", response_model=BillingUsageReportResponse)
def get_spend_report(context: CurrentContext, session: DbSession) -> BillingUsageReportResponse:
    return usage_report(session, context=context, commit_writes=True)


@router.get("/reports/spend/export")
def export_spend_report(context: BillingAdmin, session: DbSession) -> StreamingResponse:
    require_recent_step_up(session, context=context, purpose="billing_export")
    content = export_spend_report_audited(session, context=context)
    return _download_response(
        content,
        filename="caseops-spend-report.csv",
        media_type="text/csv; charset=utf-8",
    )


@router.get("/add-ons", response_model=BillingPlansResponse)
def get_billing_add_ons(session: DbSession) -> BillingPlansResponse:
    catalog = list_plan_catalog(session, public_only=True)
    return BillingPlansResponse(version=catalog.version, plans=[], add_ons=catalog.add_ons)


@router.post("/add-ons/checkout", response_model=BillingCheckoutResponse)
def create_add_on_checkout(
    request: Request,
    payload: AddOnCheckoutRequest,
    context: BillingAdmin,
    session: DbSession,
) -> BillingCheckoutResponse:
    return create_checkout(
        session,
        context=context,
        payload=payload,
        client_platform=_client_platform(request),
    )


@router.post(
    "/trials/otp/send",
    response_model=WorkspaceOtpSendResponse,
    summary="Send a 6-digit email OTP to verify work email before workspace creation.",
    tags=["billing"],
)
@limiter.limit(bootstrap_rate_limit)
def post_trial_registration_otp_send(
    request: Request,
    payload: WorkspaceOtpSendRequest,
    session: DbSession,
) -> WorkspaceOtpSendResponse:
    _ = request
    return send_workspace_registration_otp(session, payload=payload)


@router.post(
    "/trials/otp/verify",
    response_model=WorkspaceOtpVerifyResponse,
    summary="Verify the 6-digit email OTP issued for workspace creation.",
    tags=["billing"],
)
@limiter.limit(bootstrap_rate_limit)
def post_trial_registration_otp_verify(
    request: Request,
    payload: WorkspaceOtpVerifyRequest,
    session: DbSession,
) -> WorkspaceOtpVerifyResponse:
    _ = request
    return verify_workspace_registration_otp(session, payload=payload)


@router.post(
    "/trials",
    summary="Start a self-serve trial workspace after email OTP verification.",
    tags=["billing"],
)
@limiter.limit(bootstrap_rate_limit)
def start_trial(
    request: Request,
    response: Response,
    payload: TrialStartWithOtpRequest,
    session: DbSession,
) -> dict[str, object]:
    """Self-serve sign-up: create the workspace and start its 14-day trial."""
    assert_trial_start_allowed(session, payload)
    enforce_trial_otp_if_required(
        session,
        email=str(payload.owner_email),
        company_slug=payload.company_slug,
        otp_challenge_id=payload.otp_challenge_id,
        otp_code=payload.otp_code,
    )
    auth = register_company_owner(
        session,
        BootstrapCompanyRequest(
            company_name=payload.company_name,
            company_slug=payload.company_slug,
            company_type=payload.company_type,
            owner_full_name=payload.owner_full_name,
            owner_email=payload.owner_email,
            owner_password=payload.owner_password,
        ),
    )
    subscription = complete_trial_signup(
        session,
        company_id=auth.company.id,
        payload=payload,
    )
    # Same cookie issuance as /api/bootstrap/company so the web client lands
    # in the new workspace without an extra sign-in round-trip.
    settings = get_settings()
    issue_session_cookies(
        response,
        access_token=auth.access_token,
        ttl_seconds=settings.access_token_ttl_minutes * 60,
        env=settings.env,
    )
    return {
        "auth": auth.model_dump(mode="json"),
        "subscription_id": subscription.id,
        "trial_end": subscription.trial_end.isoformat() if subscription.trial_end else None,
    }


@router.post("/enrollments/demo-request", response_model=DemoRequestResponse)
@limiter.limit("5/hour")
def create_enrollment_demo_request(
    request: Request, payload: DemoRequest, session: DbSession
) -> DemoRequestResponse:
    return create_demo_request(
        session,
        payload,
        automated="x-caseops-automated-test" in request.headers,
        commit=True,
    )
