from __future__ import annotations

from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Annotated, NoReturn

from fastapi import APIRouter, Depends, Query
from fastapi.responses import StreamingResponse

from caseops_api.api.dependencies import DbSession, get_current_context
from caseops_api.core.problem_details import ProblemHTTPException
from caseops_api.db.models import PlatformAdminMembership
from caseops_api.schemas.authorities import (
    CorpusPipelineBudgetResponse,
    CorpusRtbfTakedownRequest,
    CorpusRtbfTakedownResponse,
)
from caseops_api.schemas.forum_catalog import (
    ForumAliasVerificationStatus,
    ForumCatalogAliasCreateRequest,
    ForumCatalogAliasListResponse,
    ForumCatalogAliasRecord,
    ForumCatalogAliasUpdateRequest,
)
from caseops_api.schemas.integrations import (
    ConnectorHealthListResponse,
    ConnectorRegistryResponse,
)
from caseops_api.schemas.production_safety import (
    CaseTrackingSupportMatrixCreateRequest,
    CaseTrackingSupportMatrixResponse,
    CaseTrackingSupportMatrixUpdateRequest,
    CreditNoteCreateRequest,
    FinanceListResponse,
    FinanceRecordRequest,
    PasswordResetReadinessResponse,
    PineLabsActivationDecisionRequest,
    PineLabsUATReadinessResponse,
    PineLabsUATRunCreateRequest,
    PlatformOperationalReadinessRecord,
    PlatformProductionReadinessResponse,
    ProductionBillingSignoffResponse,
    SecretRotationEvidenceListResponse,
    SecretRotationEvidenceRequest,
    SettlementImportRequest,
    SettlementImportResponse,
    TDSReconciliationCreateRequest,
)
from caseops_api.schemas.provider_costs import (
    MarginReadinessResponse,
    MarginSimulationListResponse,
    MarginSimulationRecord,
    MarginSimulationRunRequest,
    ProviderCostProfileCreateRequest,
    ProviderCostProfileListResponse,
    ProviderCostProfileRecord,
    ProviderCostProfileUpdateRequest,
)
from caseops_api.schemas.saas_billing import (
    InvoicePaymentLinkRequest,
    InvoicePaymentLinkResponse,
    PlatformAddOnMutation,
    PlatformCouponCreateRequest,
    PlatformGrantCreditsRequest,
    PlatformManualInvoiceCreateRequest,
    PlatformManualInvoicePaidRequest,
    PlatformOveragePolicyRequest,
    PlatformOverviewResponse,
    PlatformReasonRequest,
    PlatformReconcilePineLabsRequest,
    PlatformReconcilePineLabsResponse,
    PlatformResolveExceptionRequest,
    PlatformSellerProfileRecord,
    PlatformSellerProfileUpdateRequest,
    PlatformSubscriptionMutation,
    PlatformTrialExtendRequest,
    PlatformTrialRecord,
    PlatformTrialsResponse,
    PlatformWalletAdjustRequest,
)
from caseops_api.services.billing_demo import (
    delete_platform_demo_enrollment,
    list_platform_billing_enrollments,
    retry_platform_enrollment_notification,
)
from caseops_api.services.connector_health import list_platform_connector_health
from caseops_api.services.forum_catalog import (
    ForumCatalogAliasError,
    create_forum_catalog_alias,
    list_forum_catalog_aliases,
    update_forum_catalog_alias,
)
from caseops_api.services.integrations import connector_registry
from caseops_api.services.platform_admin import (
    require_platform_admin,
)
from caseops_api.services.platform_audit import record_platform_audit
from caseops_api.services.production_safety import (
    create_chargeback_record,
    create_credit_note,
    create_refund_record,
    create_support_matrix_row,
    create_tds_row,
    finance_export_csv,
    import_settlement_rows,
    latest_or_create_uat_run,
    list_finance_rows,
    list_operational_readiness_evidence,
    list_secret_rotation_evidence,
    list_support_matrix,
    password_reset_readiness,
    pine_labs_uat_readiness,
    production_billing_signoff_status,
    production_readiness_status,
    record_pine_labs_activation_decision,
    record_secret_rotation_evidence,
    support_matrix_admin_record,
    update_support_matrix_row,
)
from caseops_api.services.provider_costs import (
    create_provider_cost_profile,
    list_margin_simulations,
    list_provider_cost_profiles,
    margin_readiness,
    run_margin_simulation,
    update_provider_cost_profile,
)
from caseops_api.services.saas_billing import (
    extend_company_trial,
    list_platform_trial_workspaces,
    platform_company_billing_detail,
    platform_company_profitability,
    platform_create_coupon,
    platform_create_manual_invoice,
    platform_grant_credits,
    platform_list_coupons,
    platform_list_manual_invoices,
    platform_mark_manual_invoice_paid,
    platform_mutate_subscription,
    platform_overview,
    platform_profit_csv,
    platform_profit_report,
    platform_provider_events,
    platform_revenue_csv,
    platform_set_overage_policy,
    platform_set_subscription_add_on,
    platform_usage_report,
)
from caseops_api.services.security import require_recent_step_up, require_step_up_always
from caseops_api.services.session_context import SessionContext

router = APIRouter()
PlatformContext = Annotated[SessionContext, Depends(get_current_context)]


@dataclass(frozen=True)
class PlatformRouteContext:
    context: SessionContext
    platform_admin: PlatformAdminMembership


def require_platform_capability(platform_capability: str):
    def _dep(context: PlatformContext, session: DbSession) -> PlatformRouteContext:
        return PlatformRouteContext(
            context=context,
            platform_admin=require_platform_admin(
                session,
                context,
                capability=platform_capability,
            ),
        )

    return _dep


PlatformBillingManager = Annotated[
    PlatformRouteContext,
    Depends(require_platform_capability("platform:billing_manage")),
]
PlatformManualOverride = Annotated[
    PlatformRouteContext,
    Depends(require_platform_capability("platform:manual_override")),
]
PlatformPaymentReconciler = Annotated[
    PlatformRouteContext,
    Depends(require_platform_capability("platform:payment_reconcile")),
]
PlatformPlanManager = Annotated[
    PlatformRouteContext,
    Depends(require_platform_capability("platform:plan_manage")),
]
PlatformUsageViewer = Annotated[
    PlatformRouteContext,
    Depends(require_platform_capability("platform:usage_view")),
]
PlatformCatalogManager = Annotated[
    PlatformRouteContext,
    Depends(require_platform_capability("platform:catalog_manage")),
]


def _download_response(content: bytes, *, filename: str) -> StreamingResponse:
    return StreamingResponse(
        iter([content]),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


def _raise_forum_alias_error(exc: ForumCatalogAliasError) -> NoReturn:
    raise ProblemHTTPException(
        status_code=exc.status_code,
        problem_type=exc.code,
        detail=str(exc),
        extras={"code": exc.code},
    ) from exc


@router.get("/forum-aliases", response_model=ForumCatalogAliasListResponse)
def get_platform_forum_aliases(
    route_context: PlatformCatalogManager,
    session: DbSession,
    q: Annotated[str | None, Query(max_length=120)] = None,
    verification_status: ForumAliasVerificationStatus | None = None,
    is_active: bool | None = None,
    limit: Annotated[int, Query(ge=1, le=200)] = 100,
) -> ForumCatalogAliasListResponse:
    aliases, has_more = list_forum_catalog_aliases(
        session,
        q=q,
        verification_status=verification_status,
        is_active=is_active,
        limit=limit,
    )
    record_platform_audit(
        session,
        context=route_context.context,
        platform_admin=route_context.platform_admin,
        action="platform.forum_aliases.viewed",
        target_type="forum_catalog_alias",
        metadata={
            "returned_count": len(aliases),
            "verification_status": verification_status,
            "is_active": is_active,
        },
        commit=True,
    )
    return ForumCatalogAliasListResponse(
        aliases=aliases,
        returned_count=len(aliases),
        limit=limit,
        has_more=has_more,
    )


@router.post("/forum-aliases", response_model=ForumCatalogAliasRecord)
def post_platform_forum_alias(
    payload: ForumCatalogAliasCreateRequest,
    route_context: PlatformCatalogManager,
    session: DbSession,
) -> ForumCatalogAliasRecord:
    require_recent_step_up(
        session,
        context=route_context.context,
        purpose="step_up",
        platform_admin=route_context.platform_admin,
    )
    try:
        record = create_forum_catalog_alias(
            session,
            platform_admin=route_context.platform_admin,
            forum_catalog_entry_id=payload.forum_catalog_entry_id,
            alias=payload.alias,
            alias_type=payload.alias_type,
            source_name=payload.source_name,
            source_url=str(payload.source_url) if payload.source_url else None,
            verification_status=payload.verification_status,
            is_active=payload.is_active,
        )
    except ForumCatalogAliasError as exc:
        _raise_forum_alias_error(exc)
    record_platform_audit(
        session,
        context=route_context.context,
        platform_admin=route_context.platform_admin,
        action="platform.forum_alias.created",
        target_type="forum_catalog_alias",
        target_id=record.id,
        reason=payload.reason,
        metadata={
            "forum_catalog_entry_id": record.forum_catalog_entry_id,
            "alias_type": record.alias_type,
            "verification_status": record.verification_status,
            "is_active": record.is_active,
        },
        commit=True,
    )
    return record


@router.patch("/forum-aliases/{alias_id}", response_model=ForumCatalogAliasRecord)
def patch_platform_forum_alias(
    alias_id: str,
    payload: ForumCatalogAliasUpdateRequest,
    route_context: PlatformCatalogManager,
    session: DbSession,
) -> ForumCatalogAliasRecord:
    require_recent_step_up(
        session,
        context=route_context.context,
        purpose="step_up",
        platform_admin=route_context.platform_admin,
    )
    update_fields = payload.model_dump(
        exclude={"expected_record_version", "reason"},
        exclude_unset=True,
    )
    if "source_url" in update_fields and update_fields["source_url"] is not None:
        update_fields["source_url"] = str(update_fields["source_url"])
    try:
        record = update_forum_catalog_alias(
            session,
            alias_id=alias_id,
            platform_admin=route_context.platform_admin,
            expected_record_version=payload.expected_record_version,
            updates=update_fields,
        )
    except ForumCatalogAliasError as exc:
        _raise_forum_alias_error(exc)
    record_platform_audit(
        session,
        context=route_context.context,
        platform_admin=route_context.platform_admin,
        action="platform.forum_alias.updated",
        target_type="forum_catalog_alias",
        target_id=record.id,
        reason=payload.reason,
        metadata={
            "changed_fields": sorted(update_fields),
            "record_version": record.record_version,
            "verification_status": record.verification_status,
            "is_active": record.is_active,
        },
        commit=True,
    )
    return record


@router.get("/overview", response_model=PlatformOverviewResponse)
def get_platform_overview(context: PlatformContext, session: DbSession) -> PlatformOverviewResponse:
    platform_admin = require_platform_admin(
        session,
        context,
        capability="platform:billing_view",
    )
    response = platform_overview(session)
    record_platform_audit(
        session,
        context=context,
        platform_admin=platform_admin,
        action="platform.overview.viewed",
        target_type="platform_overview",
        commit=True,
    )
    return response


@router.get("/enrollments")
def list_platform_enrollments(context: PlatformContext, session: DbSession) -> dict[str, object]:
    platform_admin = require_platform_admin(session, context, capability="platform:billing_view")
    return list_platform_billing_enrollments(
        session,
        context=context,
        platform_admin=platform_admin,
    )


@router.post("/enrollments/{enrollment_id}/retry-notification")
def retry_enrollment_notification(
    enrollment_id: str,
    payload: PlatformReasonRequest,
    route_context: PlatformBillingManager,
    session: DbSession,
) -> dict[str, str]:
    return retry_platform_enrollment_notification(
        session,
        enrollment_id=enrollment_id,
        reason=payload.reason,
        context=route_context.context,
        platform_admin=route_context.platform_admin,
    )


@router.delete("/enrollments/{enrollment_id}")
def delete_demo_enrollment(
    enrollment_id: str,
    payload: PlatformReasonRequest,
    route_context: PlatformBillingManager,
    session: DbSession,
) -> dict[str, str]:
    return delete_platform_demo_enrollment(
        session,
        enrollment_id=enrollment_id,
        reason=payload.reason,
        context=route_context.context,
        platform_admin=route_context.platform_admin,
    )


@router.get("/integrations", response_model=ConnectorRegistryResponse)
def get_platform_integrations(
    context: PlatformContext,
    session: DbSession,
) -> ConnectorRegistryResponse:
    platform_admin = require_platform_admin(session, context, capability="platform:usage_view")
    connectors = connector_registry(session, context=context, platform=True)
    record_platform_audit(
        session,
        context=context,
        platform_admin=platform_admin,
        action="platform.integrations.viewed",
        target_type="connector_registry",
        metadata={"connector_count": len(connectors)},
        commit=True,
    )
    return ConnectorRegistryResponse(connectors=connectors)


@router.get("/integrations/health", response_model=ConnectorHealthListResponse)
def get_platform_integrations_health(
    context: PlatformContext,
    session: DbSession,
) -> ConnectorHealthListResponse:
    platform_admin = require_platform_admin(session, context, capability="platform:usage_view")
    response = list_platform_connector_health(session)
    record_platform_audit(
        session,
        context=context,
        platform_admin=platform_admin,
        action="platform.integrations.health_viewed",
        target_type="connector_health",
        metadata={"record_count": len(response.health)},
        commit=True,
    )
    return response


@router.get("/cost-profiles", response_model=ProviderCostProfileListResponse)
def get_provider_cost_profiles(
    context: PlatformContext,
    session: DbSession,
) -> ProviderCostProfileListResponse:
    platform_admin = require_platform_admin(session, context, capability="platform:usage_view")
    profiles = list_provider_cost_profiles(session)
    record_platform_audit(
        session,
        context=context,
        platform_admin=platform_admin,
        action="platform.cost_profiles.viewed",
        target_type="provider_cost_profile",
        metadata={"profile_count": len(profiles)},
        commit=True,
    )
    return ProviderCostProfileListResponse(cost_profiles=profiles)


@router.post("/cost-profiles", response_model=ProviderCostProfileRecord)
def create_platform_cost_profile(
    payload: ProviderCostProfileCreateRequest,
    route_context: PlatformBillingManager,
    session: DbSession,
) -> ProviderCostProfileRecord:
    require_recent_step_up(
        session,
        context=route_context.context,
        purpose="cost_profile_change",
        platform_admin=route_context.platform_admin,
    )
    profile = create_provider_cost_profile(
        session,
        payload=payload,
        platform_admin=route_context.platform_admin,
    )
    record_platform_audit(
        session,
        context=route_context.context,
        platform_admin=route_context.platform_admin,
        action="platform.cost_profile.created",
        target_type="provider_cost_profile",
        target_id=profile.id,
        metadata={
            "category": profile.category,
            "provider": profile.provider,
            "currency": profile.currency,
        },
        commit=True,
    )
    return profile


@router.patch("/cost-profiles/{profile_id}", response_model=ProviderCostProfileRecord)
def patch_platform_cost_profile(
    profile_id: str,
    payload: ProviderCostProfileUpdateRequest,
    route_context: PlatformBillingManager,
    session: DbSession,
) -> ProviderCostProfileRecord:
    require_recent_step_up(
        session,
        context=route_context.context,
        purpose="cost_profile_change",
        platform_admin=route_context.platform_admin,
    )
    profile = update_provider_cost_profile(
        session,
        profile_id=profile_id,
        payload=payload,
        platform_admin=route_context.platform_admin,
    )
    record_platform_audit(
        session,
        context=route_context.context,
        platform_admin=route_context.platform_admin,
        action="platform.cost_profile.updated",
        target_type="provider_cost_profile",
        target_id=profile.id,
        metadata={
            "category": profile.category,
            "provider": profile.provider,
            "currency": profile.currency,
            "status": profile.status,
        },
        commit=True,
    )
    return profile


@router.get("/margin-simulations", response_model=MarginSimulationListResponse)
def get_margin_simulations(
    route_context: PlatformUsageViewer,
    session: DbSession,
) -> MarginSimulationListResponse:
    simulations = list_margin_simulations(session)
    record_platform_audit(
        session,
        context=route_context.context,
        platform_admin=route_context.platform_admin,
        action="platform.margin_simulations.viewed",
        target_type="billing_margin_simulation",
        metadata={"simulation_count": len(simulations)},
        commit=True,
    )
    return MarginSimulationListResponse(simulations=simulations)


@router.get("/margin-readiness", response_model=MarginReadinessResponse)
def get_margin_readiness(
    route_context: PlatformUsageViewer,
    session: DbSession,
) -> MarginReadinessResponse:
    readiness = margin_readiness(session)
    record_platform_audit(
        session,
        context=route_context.context,
        platform_admin=route_context.platform_admin,
        action="platform.margin_readiness.viewed",
        target_type="billing_margin_simulation",
        metadata={"blocked": readiness.blocked},
        commit=True,
    )
    return readiness


@router.post("/margin-simulations/run", response_model=MarginSimulationRecord)
def run_platform_margin_simulation(
    payload: MarginSimulationRunRequest,
    route_context: PlatformUsageViewer,
    session: DbSession,
) -> MarginSimulationRecord:
    simulation = run_margin_simulation(
        session,
        payload=payload,
        platform_admin=route_context.platform_admin,
    )
    record_platform_audit(
        session,
        context=route_context.context,
        platform_admin=route_context.platform_admin,
        action="platform.margin_simulation.ran",
        target_type="billing_margin_simulation",
        target_id=simulation.id,
        metadata={
            "scenario_name": simulation.scenario_name,
            "warning_count": len(simulation.warnings),
        },
        commit=True,
    )
    return simulation


@router.get("/companies/profitability")
def get_company_profitability(context: PlatformContext, session: DbSession) -> dict[str, object]:
    platform_admin = require_platform_admin(session, context, capability="platform:usage_view")
    rows = platform_company_profitability(session)
    record_platform_audit(
        session,
        context=context,
        platform_admin=platform_admin,
        action="platform.company_profitability.viewed",
        target_type="billing_profit_rollup",
        commit=True,
    )
    return {"companies": rows}


@router.get("/companies/{company_id}/billing")
def get_company_billing_detail(
    company_id: str,
    context: PlatformContext,
    session: DbSession,
) -> dict[str, object]:
    platform_admin = require_platform_admin(session, context, capability="platform:billing_view")
    response = platform_company_billing_detail(session, company_id)
    record_platform_audit(
        session,
        context=context,
        platform_admin=platform_admin,
        action="platform.company_billing.viewed",
        target_type="company",
        target_id=company_id,
        company_id=company_id,
        commit=True,
    )
    return response


@router.get("/trials", response_model=PlatformTrialsResponse)
def get_platform_trials(
    context: PlatformContext,
    session: DbSession,
    q: Annotated[str | None, Query(max_length=120)] = None,
    cursor: Annotated[str | None, Query(max_length=36)] = None,
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
) -> PlatformTrialsResponse:
    platform_admin = require_platform_admin(
        session,
        context,
        capability="platform:billing_view",
    )
    items, last_id, has_more = list_platform_trial_workspaces(
        session,
        q=q,
        after_company_id=cursor,
        limit=limit,
    )
    record_platform_audit(
        session,
        context=context,
        platform_admin=platform_admin,
        action="platform.trials.viewed",
        target_type="billing_subscription",
        metadata={"returned_count": len(items)},
        commit=True,
    )
    return PlatformTrialsResponse(
        items=[PlatformTrialRecord(**item) for item in items],
        generated_at=datetime.now(UTC),
        next_cursor=last_id,
        has_more=has_more,
    )


@router.post("/companies/{company_id}/trial/extend", response_model=PlatformTrialRecord)
def extend_platform_company_trial(
    company_id: str,
    payload: PlatformTrialExtendRequest,
    route_context: PlatformBillingManager,
    session: DbSession,
) -> PlatformTrialRecord:
    _, subscription, record = extend_company_trial(
        session,
        company_id=company_id,
        extension_days=payload.extension_days,
        reason=payload.reason,
        actor_user_id=route_context.context.user.id,
        actor_realm="platform_admin",
        actor_role=route_context.platform_admin.role,
    )
    record_platform_audit(
        session,
        context=route_context.context,
        platform_admin=route_context.platform_admin,
        action="platform.trial.extended",
        target_type="billing_subscription",
        target_id=subscription.id,
        company_id=company_id,
        reason=payload.reason.strip(),
        metadata={
            "extension_days": payload.extension_days,
            "extension_days_used": record["extension_days_used"],
            "new_trial_end": (
                record["trial_end"].isoformat() if record["trial_end"] is not None else None
            ),
        },
        commit=True,
    )
    return PlatformTrialRecord(**record)


@router.post("/companies/{company_id}/subscription")
def mutate_company_subscription(
    company_id: str,
    payload: PlatformSubscriptionMutation,
    route_context: PlatformBillingManager,
    session: DbSession,
) -> dict[str, object]:
    return platform_mutate_subscription(
        session,
        company_id=company_id,
        payload=payload,
        platform_admin=route_context.platform_admin,
        context=route_context.context,
    )


@router.post("/companies/{company_id}/subscription/suspend")
def suspend_company_subscription(
    company_id: str,
    payload: PlatformReasonRequest,
    route_context: PlatformBillingManager,
    session: DbSession,
) -> dict[str, object]:
    return platform_mutate_subscription(
        session,
        company_id=company_id,
        payload=PlatformSubscriptionMutation(status="suspended", reason=payload.reason),
        platform_admin=route_context.platform_admin,
        context=route_context.context,
    )


@router.post("/companies/{company_id}/subscription/resume")
def resume_company_subscription(
    company_id: str,
    payload: PlatformReasonRequest,
    route_context: PlatformBillingManager,
    session: DbSession,
) -> dict[str, object]:
    return platform_mutate_subscription(
        session,
        company_id=company_id,
        payload=PlatformSubscriptionMutation(status="active", reason=payload.reason),
        platform_admin=route_context.platform_admin,
        context=route_context.context,
    )


@router.post("/companies/{company_id}/subscription/add-ons")
def set_company_subscription_add_on(
    company_id: str,
    payload: PlatformAddOnMutation,
    route_context: PlatformBillingManager,
    session: DbSession,
) -> dict[str, object]:
    return platform_set_subscription_add_on(
        session,
        company_id=company_id,
        payload=payload,
        platform_admin=route_context.platform_admin,
        context=route_context.context,
    )


@router.post("/companies/{company_id}/credits/grant")
def grant_company_credits(
    company_id: str,
    payload: PlatformGrantCreditsRequest,
    route_context: PlatformManualOverride,
    session: DbSession,
) -> dict[str, object]:
    return platform_grant_credits(
        session,
        company_id=company_id,
        payload=payload,
        platform_admin=route_context.platform_admin,
        context=route_context.context,
    )


@router.post("/companies/{company_id}/wallet-adjust")
def adjust_company_wallet(
    company_id: str,
    payload: PlatformWalletAdjustRequest,
    route_context: PlatformManualOverride,
    session: DbSession,
) -> dict[str, object]:
    from caseops_api.services.saas_wallet_and_invoicing import admin_adjust_wallet_balance

    require_recent_step_up(
        session,
        context=route_context.context,
        purpose="billing_export",
        platform_admin=route_context.platform_admin,
    )
    return admin_adjust_wallet_balance(
        session,
        company_id=company_id,
        amount_minor=payload.amount_minor,
        narration=payload.narration,
        reason=payload.reason,
        context=route_context.context,
        platform_admin=route_context.platform_admin,
    )


@router.get("/manual-invoices")
def list_manual_invoices(
    route_context: PlatformBillingManager,
    session: DbSession,
    company_id: str | None = Query(default=None, max_length=36),
    status_filter: str | None = Query(default=None, alias="status", max_length=32),
    limit: int = Query(default=100, ge=1, le=500),
) -> dict[str, object]:
    rows = platform_list_manual_invoices(
        session,
        company_id=company_id,
        status_filter=status_filter,
        limit=limit,
    )
    record_platform_audit(
        session,
        context=route_context.context,
        platform_admin=route_context.platform_admin,
        action="platform.manual_invoices.viewed",
        target_type="billing_manual_invoice",
        company_id=company_id,
        metadata={"returned_count": len(rows), "status": status_filter},
        commit=True,
    )
    return {"invoices": rows}


@router.post("/manual-invoices")
def create_manual_invoice(
    payload: PlatformManualInvoiceCreateRequest,
    route_context: PlatformBillingManager,
    session: DbSession,
) -> dict[str, object]:
    return platform_create_manual_invoice(
        session,
        payload=payload,
        platform_admin=route_context.platform_admin,
        context=route_context.context,
    )


@router.post("/manual-invoices/{invoice_id}/mark-paid")
def mark_manual_invoice_paid(
    invoice_id: str,
    payload: PlatformManualInvoicePaidRequest,
    route_context: PlatformBillingManager,
    session: DbSession,
) -> dict[str, object]:
    return platform_mark_manual_invoice_paid(
        session,
        invoice_id=invoice_id,
        payload=payload,
        platform_admin=route_context.platform_admin,
        context=route_context.context,
    )


@router.post(
    "/manual-invoices/{invoice_id}/send-payment-link",
    response_model=InvoicePaymentLinkResponse,
)
def send_manual_invoice_payment_link(
    invoice_id: str,
    route_context: PlatformBillingManager,
    session: DbSession,
    payload: InvoicePaymentLinkRequest | None = None,
) -> InvoicePaymentLinkResponse:
    from caseops_api.services.saas_wallet_and_invoicing import (
        send_platform_manual_invoice_payment_link,
    )

    req = payload or InvoicePaymentLinkRequest()
    result = send_platform_manual_invoice_payment_link(
        session,
        invoice_id=invoice_id,
        send_email=req.send_email,
        force_new=req.force_new,
        context=route_context.context,
        platform_admin=route_context.platform_admin,
    )
    return InvoicePaymentLinkResponse(**result)


@router.get("/provider-events")
def search_provider_events(
    context: PlatformContext,
    session: DbSession,
    q: str | None = None,
    processing_status: str | None = Query(default=None, max_length=32),
    event_type: str | None = Query(default=None, max_length=80),
) -> dict[str, object]:
    platform_admin = require_platform_admin(
        session,
        context,
        capability="platform:payment_reconcile",
    )
    rows = platform_provider_events(
        session,
        q=q,
        processing_status=processing_status,
        event_type=event_type,
    )
    record_platform_audit(
        session,
        context=context,
        platform_admin=platform_admin,
        action="platform.provider_events.viewed",
        target_type="billing_provider_event",
        metadata={
            "q": q,
            "processing_status": processing_status,
            "event_type": event_type,
        },
        commit=True,
    )
    return {"events": rows}


@router.post("/provider-events/{event_id}/reprocess")
def reprocess_provider_event(
    event_id: str,
    payload: PlatformReasonRequest,
    route_context: PlatformPaymentReconciler,
    session: DbSession,
) -> dict[str, object]:
    from caseops_api.services.saas_reconciliation import reprocess_provider_event_now

    return reprocess_provider_event_now(
        session,
        event_id=event_id,
        reason=payload.reason,
        context=route_context.context,
        platform_admin=route_context.platform_admin,
    )


@router.get("/usage-report")
def get_platform_usage_report(context: PlatformContext, session: DbSession) -> dict[str, object]:
    platform_admin = require_platform_admin(session, context, capability="platform:usage_view")
    rows = platform_usage_report(session)
    record_platform_audit(
        session,
        context=context,
        platform_admin=platform_admin,
        action="platform.usage_report.viewed",
        target_type="billing_usage_attribution",
        commit=True,
    )
    return {"rows": rows}


@router.get("/profit-report")
def get_platform_profit_report(context: PlatformContext, session: DbSession) -> dict[str, object]:
    platform_admin = require_platform_admin(session, context, capability="platform:usage_view")
    rows = platform_profit_report(session)
    record_platform_audit(
        session,
        context=context,
        platform_admin=platform_admin,
        action="platform.profit_report.viewed",
        target_type="billing_profit_rollup",
        commit=True,
    )
    return {"rows": rows}


@router.get("/profit/export")
def export_platform_profit(context: PlatformContext, session: DbSession) -> StreamingResponse:
    platform_admin = require_platform_admin(session, context, capability="platform:usage_view")
    content = platform_profit_csv(session)
    record_platform_audit(
        session,
        context=context,
        platform_admin=platform_admin,
        action="platform.profit_report.exported",
        target_type="billing_profit_rollup",
        commit=True,
    )
    return _download_response(content, filename="caseops-platform-profit.csv")


@router.get("/revenue/export")
def export_platform_revenue(context: PlatformContext, session: DbSession) -> StreamingResponse:
    platform_admin = require_platform_admin(session, context, capability="platform:billing_view")
    content = platform_revenue_csv(session)
    record_platform_audit(
        session,
        context=context,
        platform_admin=platform_admin,
        action="platform.revenue_report.exported",
        target_type="billing_payment_order",
        commit=True,
    )
    return _download_response(content, filename="caseops-platform-revenue.csv")


@router.get("/coupons")
def list_coupons(context: PlatformContext, session: DbSession) -> dict[str, object]:
    platform_admin = require_platform_admin(session, context, capability="platform:plan_manage")
    rows = platform_list_coupons(session)
    record_platform_audit(
        session,
        context=context,
        platform_admin=platform_admin,
        action="platform.coupons.viewed",
        target_type="billing_coupon",
        commit=True,
    )
    return {"coupons": rows}


@router.post("/coupons")
def create_coupon(
    payload: PlatformCouponCreateRequest,
    route_context: PlatformPlanManager,
    session: DbSession,
) -> dict[str, object]:
    return platform_create_coupon(
        session,
        payload=payload,
        platform_admin=route_context.platform_admin,
        context=route_context.context,
    )


@router.put("/companies/{company_id}/overage-policy")
def set_overage_policy(
    company_id: str,
    payload: PlatformOveragePolicyRequest,
    route_context: PlatformBillingManager,
    session: DbSession,
) -> dict[str, object]:
    return platform_set_overage_policy(
        session,
        company_id=company_id,
        payload=payload,
        platform_admin=route_context.platform_admin,
        context=route_context.context,
    )


@router.get("/margin-alerts")
def get_margin_alerts(context: PlatformContext, session: DbSession) -> dict[str, object]:
    platform_admin = require_platform_admin(session, context, capability="platform:usage_view")
    overview = platform_overview(session)
    record_platform_audit(
        session,
        context=context,
        platform_admin=platform_admin,
        action="platform.margin_alerts.viewed",
        target_type="billing_profit_rollup",
        commit=True,
    )
    return {"alerts": overview.margin_alerts}


@router.post("/pine-labs/uat-runs", response_model=PineLabsUATReadinessResponse)
def create_pine_labs_uat_run(
    payload: PineLabsUATRunCreateRequest,
    route_context: PlatformPaymentReconciler,
    session: DbSession,
) -> PineLabsUATReadinessResponse:
    require_recent_step_up(
        session,
        context=route_context.context,
        purpose="payment_activation_change",
        platform_admin=route_context.platform_admin,
    )
    latest_or_create_uat_run(
        session,
        platform_admin=route_context.platform_admin,
        payload=payload,
    )
    readiness = pine_labs_uat_readiness(
        session,
        platform_admin=route_context.platform_admin,
    )
    record_platform_audit(
        session,
        context=route_context.context,
        platform_admin=route_context.platform_admin,
        action="platform.pine_labs_uat_run.created",
        target_type="pine_labs_uat_run",
        target_id=readiness.run_id,
        metadata={"environment": payload.environment, "provider_mode": payload.provider_mode},
        commit=True,
    )
    return readiness


@router.get("/pine-labs/uat-readiness", response_model=PineLabsUATReadinessResponse)
def get_pine_labs_uat_readiness(
    route_context: PlatformPaymentReconciler,
    session: DbSession,
) -> PineLabsUATReadinessResponse:
    readiness = pine_labs_uat_readiness(
        session,
        platform_admin=route_context.platform_admin,
    )
    record_platform_audit(
        session,
        context=route_context.context,
        platform_admin=route_context.platform_admin,
        action="platform.pine_labs_uat_readiness.viewed",
        target_type="pine_labs_uat_run",
        target_id=readiness.run_id,
        metadata={"complete": readiness.complete},
        commit=True,
    )
    return readiness


@router.post("/pine-labs/production-activation")
def post_pine_labs_production_activation_decision(
    payload: PineLabsActivationDecisionRequest,
    route_context: PlatformPaymentReconciler,
    session: DbSession,
) -> dict[str, object]:
    # A production-payment decision is action-scoped authority, not a general
    # console session.  Generic step-up rows and the no-enrolment grace path
    # must never authorize it.
    require_step_up_always(
        session,
        context=route_context.context,
        purpose="payment_activation_change",
    )
    return record_pine_labs_activation_decision(
        session,
        context=route_context.context,
        platform_admin=route_context.platform_admin,
        payload=payload,
    )


@router.get("/billing-signoff", response_model=ProductionBillingSignoffResponse)
def get_production_billing_signoff(
    route_context: PlatformBillingManager,
    session: DbSession,
) -> ProductionBillingSignoffResponse:
    response = production_billing_signoff_status(
        session,
        platform_admin=route_context.platform_admin,
    )
    record_platform_audit(
        session,
        context=route_context.context,
        platform_admin=route_context.platform_admin,
        action="platform.production_billing_signoff.viewed",
        target_type="production_billing_signoff",
        target_id=response.signoff_id,
        metadata={"complete": response.complete},
        commit=True,
    )
    return response


@router.get("/password-reset-readiness", response_model=PasswordResetReadinessResponse)
def get_password_reset_readiness(
    route_context: PlatformBillingManager,
    session: DbSession,
) -> PasswordResetReadinessResponse:
    response = password_reset_readiness()
    record_platform_audit(
        session,
        context=route_context.context,
        platform_admin=route_context.platform_admin,
        action="platform.password_reset_readiness.viewed",
        target_type="password_reset_readiness",
        metadata={
            "reset_link_domain": response.reset_link_domain,
            "provider_configured": response.provider_configured,
        },
        commit=True,
    )
    return response


@router.get("/production-readiness", response_model=PlatformProductionReadinessResponse)
def get_platform_production_readiness(
    route_context: PlatformBillingManager,
    session: DbSession,
) -> PlatformProductionReadinessResponse:
    response = production_readiness_status(
        session,
        platform_admin=route_context.platform_admin,
    )
    record_platform_audit(
        session,
        context=route_context.context,
        platform_admin=route_context.platform_admin,
        action="platform.production_readiness.viewed",
        target_type="platform_production_readiness",
        metadata={"ready": response.ready, "not_ready_count": len(response.not_ready_reasons)},
        commit=True,
    )
    return response


@router.get(
    "/secret-rotation-readiness",
    response_model=SecretRotationEvidenceListResponse,
)
def get_secret_rotation_readiness(
    route_context: PlatformBillingManager,
    session: DbSession,
) -> SecretRotationEvidenceListResponse:
    response = list_secret_rotation_evidence(session)
    record_platform_audit(
        session,
        context=route_context.context,
        platform_admin=route_context.platform_admin,
        action="platform.secret_rotation_readiness.viewed",
        target_type="connector_secret_rotation_evidence",
        metadata={"complete": response.complete, "record_count": len(response.records)},
        commit=True,
    )
    return response


@router.post(
    "/secret-rotation-readiness/evidence",
    response_model=SecretRotationEvidenceListResponse,
)
def post_secret_rotation_readiness_evidence(
    payload: SecretRotationEvidenceRequest,
    route_context: PlatformBillingManager,
    session: DbSession,
) -> SecretRotationEvidenceListResponse:
    require_recent_step_up(
        session,
        context=route_context.context,
        purpose="connector_credential_change",
        platform_admin=route_context.platform_admin,
    )
    return record_secret_rotation_evidence(
        session,
        context=route_context.context,
        platform_admin=route_context.platform_admin,
        payload=payload,
    )


@router.get(
    "/production-readiness/evidence",
    response_model=list[PlatformOperationalReadinessRecord],
)
def get_platform_operational_readiness_evidence(
    route_context: PlatformBillingManager,
    session: DbSession,
) -> list[PlatformOperationalReadinessRecord]:
    rows = list_operational_readiness_evidence(session)
    record_platform_audit(
        session,
        context=route_context.context,
        platform_admin=route_context.platform_admin,
        action="platform.operational_readiness_evidence.viewed",
        target_type="platform_operational_readiness_evidence",
        metadata={"record_count": len(rows)},
        commit=True,
    )
    return rows


@router.get("/seller-profile", response_model=PlatformSellerProfileRecord)
def get_platform_seller_profile(
    route_context: PlatformBillingManager,
    session: DbSession,
) -> PlatformSellerProfileRecord:
    from caseops_api.services.saas_wallet_and_invoicing import (
        get_active_seller_profile,
        seller_snapshot_dict,
    )

    profile = get_active_seller_profile(session)
    record_platform_audit(
        session,
        context=route_context.context,
        platform_admin=route_context.platform_admin,
        action="platform.seller_profile.viewed",
        target_type="billing_seller_profile",
        target_id=profile.id,
        commit=True,
    )
    return PlatformSellerProfileRecord(**seller_snapshot_dict(profile))


@router.put("/seller-profile", response_model=PlatformSellerProfileRecord)
def put_platform_seller_profile(
    payload: PlatformSellerProfileUpdateRequest,
    route_context: PlatformBillingManager,
    session: DbSession,
) -> PlatformSellerProfileRecord:
    from caseops_api.services.saas_wallet_and_invoicing import (
        seller_snapshot_dict,
        upsert_seller_profile,
    )

    require_recent_step_up(
        session,
        context=route_context.context,
        purpose="billing_export",
        platform_admin=route_context.platform_admin,
    )
    profile = upsert_seller_profile(
        session,
        legal_name=payload.legal_name,
        trade_name=payload.trade_name,
        gstin=payload.gstin,
        pan=payload.pan,
        state_name=payload.state_name,
        state_code=payload.state_code,
        sac_code=payload.sac_code,
        registered_address=payload.registered_address,
        billing_email=str(payload.billing_email),
        reason=payload.reason,
        platform_admin=route_context.platform_admin,
        context=route_context.context,
    )
    return PlatformSellerProfileRecord(**seller_snapshot_dict(profile))


@router.post("/finance/settlement-imports", response_model=SettlementImportResponse)
def post_settlement_import(
    payload: SettlementImportRequest,
    route_context: PlatformPaymentReconciler,
    session: DbSession,
) -> SettlementImportResponse:
    require_recent_step_up(
        session,
        context=route_context.context,
        purpose="billing_export",
        platform_admin=route_context.platform_admin,
    )
    return import_settlement_rows(
        session,
        context=route_context.context,
        platform_admin=route_context.platform_admin,
        payload=payload,
    )


@router.post("/finance/reconcile-pine-labs", response_model=PlatformReconcilePineLabsResponse)
def post_reconcile_pine_labs(
    route_context: PlatformPaymentReconciler,
    session: DbSession,
    payload: PlatformReconcilePineLabsRequest | None = None,
) -> PlatformReconcilePineLabsResponse:
    from caseops_api.services.saas_reconciliation import run_full_reconciliation

    require_recent_step_up(
        session,
        context=route_context.context,
        purpose="billing_export",
        platform_admin=route_context.platform_admin,
    )
    req = payload or PlatformReconcilePineLabsRequest()
    result = run_full_reconciliation(
        session,
        sync_pending_orders=req.sync_pending_orders,
        include_settlements=req.include_settlements,
        sync_mandates=req.sync_mandates,
        send_pending_invoice_links=req.send_pending_invoice_links,
        days_back=req.days_back,
        reason=req.reason,
        context=route_context.context,
        platform_admin=route_context.platform_admin,
    )
    return PlatformReconcilePineLabsResponse(**result)


@router.post("/finance/reconciliation-exceptions/{exception_id}/resolve")
def post_resolve_reconciliation_exception(
    exception_id: str,
    payload: PlatformResolveExceptionRequest,
    route_context: PlatformPaymentReconciler,
    session: DbSession,
) -> dict[str, object]:
    from caseops_api.services.saas_reconciliation import resolve_reconciliation_exception

    require_recent_step_up(
        session,
        context=route_context.context,
        purpose="billing_export",
        platform_admin=route_context.platform_admin,
    )
    return resolve_reconciliation_exception(
        session,
        exception_id=exception_id,
        resolution_notes=payload.resolution_notes,
        resolution_status=payload.resolution_status,
        context=route_context.context,
        platform_admin=route_context.platform_admin,
    )


@router.get("/finance/{report}", response_model=FinanceListResponse)
def get_finance_report(
    report: str,
    route_context: PlatformPaymentReconciler,
    session: DbSession,
) -> FinanceListResponse:
    rows = list_finance_rows(session, kind=report)
    record_platform_audit(
        session,
        context=route_context.context,
        platform_admin=route_context.platform_admin,
        action="platform.finance_report.viewed",
        target_type="billing_finance_report",
        target_id=report,
        metadata={"row_count": len(rows)},
        commit=True,
    )
    return FinanceListResponse(rows=rows)


@router.get("/finance/{report}/export")
def export_finance_report(
    report: str,
    route_context: PlatformPaymentReconciler,
    session: DbSession,
) -> StreamingResponse:
    require_recent_step_up(
        session,
        context=route_context.context,
        purpose="billing_export",
        platform_admin=route_context.platform_admin,
    )
    content = finance_export_csv(session, report=report)
    record_platform_audit(
        session,
        context=route_context.context,
        platform_admin=route_context.platform_admin,
        action="platform.finance_report.exported",
        target_type="billing_finance_report",
        target_id=report,
        commit=True,
    )
    return _download_response(content, filename=f"caseops-{report}.csv")


@router.post("/finance/refunds")
def post_refund_record(
    payload: FinanceRecordRequest,
    route_context: PlatformPaymentReconciler,
    session: DbSession,
) -> dict[str, object]:
    require_recent_step_up(
        session,
        context=route_context.context,
        purpose="billing_export",
        platform_admin=route_context.platform_admin,
    )
    return create_refund_record(
        session,
        context=route_context.context,
        platform_admin=route_context.platform_admin,
        payload=payload,
    )


@router.post("/finance/credit-notes")
def post_credit_note(
    payload: CreditNoteCreateRequest,
    route_context: PlatformPaymentReconciler,
    session: DbSession,
) -> dict[str, object]:
    require_recent_step_up(
        session,
        context=route_context.context,
        purpose="billing_export",
        platform_admin=route_context.platform_admin,
    )
    return create_credit_note(
        session,
        context=route_context.context,
        platform_admin=route_context.platform_admin,
        payload=payload,
    )


@router.post("/finance/chargebacks")
def post_chargeback_record(
    payload: FinanceRecordRequest,
    route_context: PlatformPaymentReconciler,
    session: DbSession,
) -> dict[str, object]:
    require_recent_step_up(
        session,
        context=route_context.context,
        purpose="billing_export",
        platform_admin=route_context.platform_admin,
    )
    return create_chargeback_record(
        session,
        context=route_context.context,
        platform_admin=route_context.platform_admin,
        payload=payload,
    )


@router.post("/finance/tds")
def post_tds_reconciliation_row(
    payload: TDSReconciliationCreateRequest,
    route_context: PlatformPaymentReconciler,
    session: DbSession,
) -> dict[str, object]:
    require_recent_step_up(
        session,
        context=route_context.context,
        purpose="billing_export",
        platform_admin=route_context.platform_admin,
    )
    return create_tds_row(
        session,
        context=route_context.context,
        platform_admin=route_context.platform_admin,
        payload=payload,
    )


@router.get("/case-tracking/support-matrix", response_model=CaseTrackingSupportMatrixResponse)
def get_platform_case_tracking_support_matrix(
    route_context: PlatformUsageViewer,
    session: DbSession,
) -> CaseTrackingSupportMatrixResponse:
    rows = list_support_matrix(session)
    record_platform_audit(
        session,
        context=route_context.context,
        platform_admin=route_context.platform_admin,
        action="platform.case_tracking_support_matrix.viewed",
        target_type="case_tracking_support_matrix",
        metadata={"row_count": len(rows)},
        commit=True,
    )
    return CaseTrackingSupportMatrixResponse(
        rows=[support_matrix_admin_record(row) for row in rows]
    )


@router.post("/case-tracking/support-matrix", response_model=CaseTrackingSupportMatrixResponse)
def post_platform_case_tracking_support_matrix(
    payload: CaseTrackingSupportMatrixCreateRequest,
    route_context: PlatformBillingManager,
    session: DbSession,
) -> CaseTrackingSupportMatrixResponse:
    require_recent_step_up(
        session,
        context=route_context.context,
        purpose="cost_profile_change",
        platform_admin=route_context.platform_admin,
    )
    row = create_support_matrix_row(
        session,
        context=route_context.context,
        platform_admin=route_context.platform_admin,
        payload=payload,
    )
    return CaseTrackingSupportMatrixResponse(rows=[row])


@router.patch(
    "/case-tracking/support-matrix/{row_id}",
    response_model=CaseTrackingSupportMatrixResponse,
)
def patch_platform_case_tracking_support_matrix(
    row_id: str,
    payload: CaseTrackingSupportMatrixUpdateRequest,
    route_context: PlatformBillingManager,
    session: DbSession,
) -> CaseTrackingSupportMatrixResponse:
    require_recent_step_up(
        session,
        context=route_context.context,
        purpose="cost_profile_change",
        platform_admin=route_context.platform_admin,
    )
    row = update_support_matrix_row(
        session,
        context=route_context.context,
        platform_admin=route_context.platform_admin,
        row_id=row_id,
        payload=payload,
    )
    return CaseTrackingSupportMatrixResponse(rows=[row])


@router.get(
    "/corpus/pipeline-budget",
    response_model=CorpusPipelineBudgetResponse,
    summary="Read Option 1 monthly INR corpus pipeline spend ledger and stage ceilings",
)
def get_platform_corpus_pipeline_budget(
    route_context: PlatformUsageViewer,
    session: DbSession,
    month: str | None = Query(default=None, pattern=r"^\d{4}-(0[1-9]|1[0-2])$"),
) -> CorpusPipelineBudgetResponse:
    from caseops_api.services.corpus_pipeline_budget import get_corpus_pipeline_budget_status

    status_payload = get_corpus_pipeline_budget_status(session, month=month)
    record_platform_audit(
        session,
        context=route_context.context,
        platform_admin=route_context.platform_admin,
        action="platform.corpus_pipeline_budget.viewed",
        target_type="corpus_pipeline_spend_month",
        target_id=str(status_payload["month"]),
        metadata={"total_admitted_minor": status_payload["total_admitted_minor"]},
        commit=True,
    )
    return CorpusPipelineBudgetResponse(**status_payload)


@router.post(
    "/corpus/rtbf-takedown",
    response_model=CorpusRtbfTakedownResponse,
    summary="Execute an atomic DPDP/RTBF tombstone and vector/archive purge",
)
def post_platform_corpus_rtbf_takedown(
    payload: CorpusRtbfTakedownRequest,
    route_context: PlatformBillingManager,
    session: DbSession,
) -> CorpusRtbfTakedownResponse:
    from caseops_api.services.judicial_case_graph import execute_rtbf_takedown

    require_recent_step_up(
        session,
        context=route_context.context,
        purpose="platform_admin_access",
        platform_admin=route_context.platform_admin,
    )
    try:
        result = execute_rtbf_takedown(
            session,
            docket_id=payload.docket_id,
            authority_document_id=payload.authority_document_id,
            cnr_number=payload.cnr_number,
            reason=payload.reason,
        )
    except ValueError as exc:
        raise ProblemHTTPException(status_code=400, detail=str(exc)) from exc
    record_platform_audit(
        session,
        context=route_context.context,
        platform_admin=route_context.platform_admin,
        action="platform.corpus_rtbf_takedown.executed",
        target_type="public_case_docket",
        target_id=payload.docket_id or payload.cnr_number or payload.authority_document_id,
        metadata={
            "dockets_removed": result.dockets_removed,
            "documents_removed": result.documents_removed,
            "chunks_deleted": result.chunks_deleted,
            "archive_objects_purged": result.archive_objects_purged,
        },
        commit=True,
    )
    return CorpusRtbfTakedownResponse(
        dockets_removed=result.dockets_removed,
        documents_removed=result.documents_removed,
        chunks_deleted=result.chunks_deleted,
        archive_objects_purged=result.archive_objects_purged,
        affected_docket_ids=list(result.affected_docket_ids),
        affected_document_ids=list(result.affected_document_ids),
    )

