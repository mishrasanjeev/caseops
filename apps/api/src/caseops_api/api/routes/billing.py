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
    BillingCheckoutRequest,
    BillingCheckoutResponse,
    BillingCreditLedgerResponse,
    BillingCurrentResponse,
    BillingInvoiceListResponse,
    BillingPlansResponse,
    BillingUsageReportResponse,
    DemoRequest,
    DemoRequestResponse,
    SubscriptionActionResponse,
    TrialStartRequest,
)
from caseops_api.services.identity import register_company_owner
from caseops_api.services.saas_billing import (
    assert_trial_start_allowed,
    cancel_subscription,
    complete_trial_signup,
    create_checkout,
    create_demo_request,
    credit_ledger,
    current_billing_state,
    download_invoice_audited,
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


@router.get("/plans", response_model=BillingPlansResponse)
def get_billing_plans(session: DbSession) -> BillingPlansResponse:
    return list_plan_catalog(session, public_only=True)


@router.get("/current", response_model=BillingCurrentResponse)
def get_current_billing(context: CurrentContext, session: DbSession) -> BillingCurrentResponse:
    return BillingCurrentResponse(**current_billing_state(session, context, commit_writes=True))


@router.post("/checkout", response_model=BillingCheckoutResponse)
def create_billing_checkout(
    payload: BillingCheckoutRequest,
    context: BillingAdmin,
    session: DbSession,
) -> BillingCheckoutResponse:
    return create_checkout(session, context=context, payload=payload)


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
    context: BillingAdmin,
    session: DbSession,
) -> BillingCheckoutResponse:
    return sync_checkout(session, context=context, session_id=session_id)


@router.post("/subscription/cancel", response_model=SubscriptionActionResponse)
def cancel_current_subscription(
    context: BillingAdmin,
    session: DbSession,
) -> SubscriptionActionResponse:
    subscription = cancel_subscription(session, context=context)
    return SubscriptionActionResponse(subscription=subscription)


@router.post("/subscription/reactivate", response_model=SubscriptionActionResponse)
def reactivate_current_subscription(
    context: BillingAdmin,
    session: DbSession,
) -> SubscriptionActionResponse:
    subscription = reactivate_subscription(session, context=context)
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


@router.get("/payments/export")
def export_payments(context: BillingAdmin, session: DbSession) -> StreamingResponse:
    require_recent_step_up(session, context=context, purpose="billing_export")
    content = export_payments_audited(session, context=context)
    return _download_response(
        content,
        filename="caseops-payments.csv",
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
    payload: AddOnCheckoutRequest,
    context: BillingAdmin,
    session: DbSession,
) -> BillingCheckoutResponse:
    return create_checkout(session, context=context, payload=payload)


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
