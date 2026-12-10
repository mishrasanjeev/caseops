"""Admin-scoped routes (PRD §10).

Right now: audit-export only. As §10.1/§10.2/§10.5 land they all hang
off this module under the `admin` tag.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import Annotated, Literal

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query, Request, status
from fastapi.responses import StreamingResponse

from caseops_api.api.dependencies import (
    DbSession,
    require_capability,
)
from caseops_api.db.models import AuditExportJob
from caseops_api.schemas.ai_token_governance import (
    AITokenGovernancePatchRequest,
    AITokenGovernanceSummary,
)
from caseops_api.schemas.audit import (
    AuditExportAsyncRequest,
    AuditExportJobListResponse,
    AuditExportJobRecord,
)
from caseops_api.schemas.calendar import (
    OutlookDurableSyncReplayRequest,
    OutlookDurableSyncReplayResponse,
    OutlookReadinessTestResponse,
    OutlookTenantConfigurationResponse,
    OutlookTenantConfigurationUpdateRequest,
)
from caseops_api.schemas.google_workspace import (
    GoogleWorkspaceReadinessTestResponse,
    GoogleWorkspaceTenantConfigurationResponse,
    GoogleWorkspaceTenantConfigurationUpdateRequest,
)
from caseops_api.schemas.microsoft365 import (
    Microsoft365ReadinessTestResponse,
    Microsoft365TenantConfigurationResponse,
    Microsoft365TenantConfigurationUpdateRequest,
)
from caseops_api.schemas.oauth_redirect import public_origin
from caseops_api.schemas.production_safety import TenantEnterpriseReadinessResponse
from caseops_api.schemas.security import (
    TenantSecurityPolicyRecord,
    TenantSecurityPolicyUpdateRequest,
)
from caseops_api.schemas.storage_governance import (
    FirmStorageQuotaPatchRequest,
    FirmStorageUsageSummary,
)
from caseops_api.services.ai_token_governance import (
    get_ai_token_governance_summary,
    update_ai_token_governance,
)
from caseops_api.services.audit import record_from_context
from caseops_api.services.audit_exports import (
    AUDIT_EXPORT_BATCH_SIZE,
    AUDIT_EXPORT_MAX_ROWS,
    AUDIT_EXPORT_ROW_CAP_PROBLEM,
    AuditExportCapExceededDuringStream,
    _event_row,
    enqueue_export,
    get_export_job,
    list_export_jobs,
    parse_iso_timestamp,
    prepare_sync_audit_export,
    read_export_bytes,
    run_export_job,
)
from caseops_api.services.calendar_sync import (
    outlook_tenant_configuration_status,
    process_durable_google_calendar_sync,
    process_durable_outlook_sync,
    test_outlook_tenant_configuration,
    update_outlook_tenant_configuration,
)
from caseops_api.services.document_dispatch import dispatch_ai_job
from caseops_api.services.google_workspace import (
    google_workspace_tenant_configuration_status,
    test_google_workspace_tenant_configuration,
    update_google_workspace_tenant_configuration,
)
from caseops_api.services.microsoft365 import (
    microsoft365_redirect_uri,
    microsoft365_tenant_configuration_status,
    test_microsoft365_tenant_configuration,
    update_microsoft365_tenant_configuration,
)
from caseops_api.services.production_safety import tenant_enterprise_readiness
from caseops_api.services.security import (
    get_tenant_security_policy_record,
    require_recent_step_up,
    update_tenant_security_policy,
)
from caseops_api.services.session_context import SessionContext
from caseops_api.services.storage_governance import (
    get_firm_storage_summary,
    update_firm_storage_quota,
)
from caseops_api.services.tenant_ai_policy import (
    TenantAIPolicyPatchRequest,
    TenantAIPolicyResponse,
    get_tenant_ai_policy_record,
    update_tenant_ai_policy,
)

router = APIRouter()
# Capability gate: the dependency itself rejects with 403 before the
# handler runs, so the handler receives an already-authorised context.
AuditExporter = Annotated[SessionContext, Depends(require_capability("audit:export"))]
WorkspaceAdmin = Annotated[SessionContext, Depends(require_capability("workspace:admin"))]


@router.get(
    "/audit/export",
    summary="Stream the tenant audit trail as JSONL or CSV",
    description=(
        "Defaults to the last 30 days; an open `until` is pinned to the request "
        f"time. One download holds at most {AUDIT_EXPORT_MAX_ROWS} rows: a wider "
        "window returns 422 `audit_export_row_cap_exceeded` with `row_cap`, and "
        "no partial file. A `limit` at or under the cap returns the first "
        "`limit` rows. Use `POST /api/admin/audit/export/async` for larger exports."
    ),
    response_class=StreamingResponse,
)
def export_audit_trail(
    context: AuditExporter,
    session: DbSession,
    since: str | None = None,
    until: str | None = None,
    action: str | None = None,
    limit: int | None = None,
    format: Literal["jsonl", "csv"] = "jsonl",
) -> StreamingResponse:
    stream, media_type, filename = prepare_sync_audit_export(
        session,
        context=context,
        since=since,
        until=until,
        action=action,
        limit=limit,
        fmt=format,
        max_rows=AUDIT_EXPORT_MAX_ROWS,
        batch_size=AUDIT_EXPORT_BATCH_SIZE,
        row_serializer=_event_row,
        audit_recorder=record_from_context,
    )
    return StreamingResponse(
        stream,
        media_type=media_type,
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


# ---------------------------------------------------------------------------
# Async export (§10.4)
# ---------------------------------------------------------------------------


def _job_record(job: AuditExportJob) -> AuditExportJobRecord:
    return AuditExportJobRecord(
        id=job.id,
        company_id=job.company_id,
        status=job.status,  # type: ignore[arg-type]
        format=job.format,  # type: ignore[arg-type]
        since=job.since,
        until=job.until,
        action_filter=job.action_filter,
        row_limit=job.row_limit,
        row_count=job.row_count,
        size_bytes=job.size_bytes,
        error=job.error,
        created_at=job.created_at,
        started_at=job.started_at,
        completed_at=job.completed_at,
        download_ready=bool(job.storage_key) and job.status == "completed",
    )


@router.post(
    "/audit/export/async",
    response_model=AuditExportJobRecord,
    status_code=status.HTTP_202_ACCEPTED,
    summary="Enqueue an async audit-trail export job",
    description=(
        "Creates an `AuditExportJob` row and schedules the worker. "
        "Respond with `202 Accepted` and the fresh job record. "
        "Poll `GET /api/admin/audit/export/jobs/{id}` for status; "
        "download with `GET /api/admin/audit/export/jobs/{id}/download` "
        "once `download_ready=true`. Use this path for tenants with "
        "millions of rows — the streaming sync endpoint stays the "
        "default for small exports."
    ),
)
def enqueue_audit_export(
    payload: AuditExportAsyncRequest,
    context: AuditExporter,
    session: DbSession,
    background_tasks: BackgroundTasks,
) -> AuditExportJobRecord:
    since_dt = payload.since
    until_dt = payload.until
    if since_dt is None and until_dt is None:
        until_dt = datetime.now(UTC)
        since_dt = until_dt - timedelta(days=30)
    job = enqueue_export(
        session,
        context=context,
        fmt=payload.format,
        since=since_dt,
        until=until_dt,
        action_filter=payload.action,
        row_limit=payload.row_limit,
    )
    record = _job_record(job)
    # Production wakes the independent AI job, which also drains pending
    # exports every minute; a failed wake leaves the committed row pending.
    dispatch_ai_job(
        session=session,
        background_tasks=background_tasks,
        job_id=record.id,
        runner=run_export_job,
    )
    return record


@router.get(
    "/audit/export/jobs",
    response_model=AuditExportJobListResponse,
    summary="List this tenant's audit-export jobs",
)
def list_audit_export_jobs(
    context: AuditExporter,
    session: DbSession,
    limit: Annotated[int, Query(ge=1, le=200)] = 25,
) -> AuditExportJobListResponse:
    jobs = list_export_jobs(session, context=context, limit=limit)
    return AuditExportJobListResponse(jobs=[_job_record(j) for j in jobs])


@router.get(
    "/audit/export/jobs/{job_id}",
    response_model=AuditExportJobRecord,
    summary="Get the status of an audit-export job",
)
def get_audit_export_job(
    job_id: str,
    context: AuditExporter,
    session: DbSession,
) -> AuditExportJobRecord:
    job = get_export_job(session, context=context, job_id=job_id)
    return _job_record(job)


@router.get(
    "/audit/export/jobs/{job_id}/download",
    response_class=StreamingResponse,
    summary="Stream the artifact of a completed audit-export job",
)
def download_audit_export_job(
    job_id: str,
    context: AuditExporter,
    session: DbSession,
) -> StreamingResponse:
    job = get_export_job(session, context=context, job_id=job_id)
    stream = read_export_bytes(job)
    ext = (job.format or "jsonl").lower()
    media = "text/csv" if ext == "csv" else "application/x-ndjson"
    filename = f"audit-{job.id}.{ext}"
    return StreamingResponse(
        stream,
        media_type=media,
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@router.get(
    "/security-policy",
    response_model=TenantSecurityPolicyRecord,
    summary="Read tenant MFA policy without exposing MFA secrets.",
)
def get_security_policy(
    context: WorkspaceAdmin,
    session: DbSession,
) -> TenantSecurityPolicyRecord:
    return get_tenant_security_policy_record(session, company_id=context.company.id)


@router.patch(
    "/security-policy",
    response_model=TenantSecurityPolicyRecord,
    summary="Update tenant MFA policy with a grace period for existing users.",
)
def patch_security_policy(
    payload: TenantSecurityPolicyUpdateRequest,
    context: WorkspaceAdmin,
    session: DbSession,
) -> TenantSecurityPolicyRecord:
    return update_tenant_security_policy(session, context=context, payload=payload)


@router.get(
    "/enterprise-readiness",
    response_model=TenantEnterpriseReadinessResponse,
    summary="Read enterprise identity, agent trust-plane, and AI governance readiness.",
)
def get_enterprise_readiness(
    context: WorkspaceAdmin,
    session: DbSession,
) -> TenantEnterpriseReadinessResponse:
    return tenant_enterprise_readiness(session, context=context)


def _microsoft_redirect_uri(request: Request) -> str:
    """The Microsoft redirect URI for the API origin this request reached.

    Outlook and Microsoft 365 setup pages both show this one value, and it is
    the callback the Outlook OAuth flow serves (OUTLOOK_OAUTH_CALLBACK_PATH).
    """

    return microsoft365_redirect_uri(
        public_origin(request.url.scheme, request.url.hostname, request.url.port)
    )


@router.get(
    "/outlook-configuration",
    response_model=OutlookTenantConfigurationResponse,
    summary=("Read the tenant Outlook provider readiness gate without exposing credential values."),
)
def get_outlook_configuration(
    request: Request,
    context: WorkspaceAdmin,
    session: DbSession,
) -> OutlookTenantConfigurationResponse:
    status_response = outlook_tenant_configuration_status(session, context=context)
    status_response.expected_redirect_uri = _microsoft_redirect_uri(request)
    return status_response


@router.patch(
    "/outlook-configuration",
    response_model=OutlookTenantConfigurationResponse,
    summary=(
        "Configure tenant Outlook OAuth readiness. Values are accepted from "
        "workspace admins but never echoed back."
    ),
)
def patch_outlook_configuration(
    payload: OutlookTenantConfigurationUpdateRequest,
    context: WorkspaceAdmin,
    session: DbSession,
) -> OutlookTenantConfigurationResponse:
    require_recent_step_up(
        session,
        context=context,
        purpose="connector_credential_change",
    )
    return update_outlook_tenant_configuration(
        session,
        context=context,
        payload=payload,
    )


@router.post(
    "/outlook-configuration/test",
    response_model=OutlookReadinessTestResponse,
    summary=("Run a safe Outlook provider readiness probe for the current workspace admin."),
)
def post_outlook_configuration_test(
    context: WorkspaceAdmin,
    session: DbSession,
) -> OutlookReadinessTestResponse:
    return test_outlook_tenant_configuration(session, context=context)


@router.get(
    "/google-workspace-configuration",
    response_model=GoogleWorkspaceTenantConfigurationResponse,
    summary=("Read the tenant Google Workspace readiness gate without exposing OAuth values."),
)
def get_google_workspace_configuration(
    context: WorkspaceAdmin,
    session: DbSession,
) -> GoogleWorkspaceTenantConfigurationResponse:
    return google_workspace_tenant_configuration_status(session, context=context)


@router.patch(
    "/google-workspace-configuration",
    response_model=GoogleWorkspaceTenantConfigurationResponse,
    summary=(
        "Configure tenant Google Workspace OAuth values for Calendar, Gmail, "
        "and Drive. Values are accepted once and never echoed back."
    ),
)
def patch_google_workspace_configuration(
    payload: GoogleWorkspaceTenantConfigurationUpdateRequest,
    context: WorkspaceAdmin,
    session: DbSession,
) -> GoogleWorkspaceTenantConfigurationResponse:
    require_recent_step_up(
        session,
        context=context,
        purpose="connector_credential_change",
    )
    return update_google_workspace_tenant_configuration(
        session,
        context=context,
        payload=payload,
    )


@router.post(
    "/google-workspace-configuration/test",
    response_model=GoogleWorkspaceReadinessTestResponse,
    summary=(
        "Run a safe tenant Google Workspace readiness probe without calling Google providers."
    ),
)
def post_google_workspace_configuration_test(
    context: WorkspaceAdmin,
    session: DbSession,
) -> GoogleWorkspaceReadinessTestResponse:
    return test_google_workspace_tenant_configuration(session, context=context)


@router.get(
    "/microsoft365-configuration",
    response_model=Microsoft365TenantConfigurationResponse,
    summary="Read the saved Microsoft 365 app-registration values without exposing secrets.",
)
def get_microsoft365_configuration(
    request: Request,
    context: WorkspaceAdmin,
    session: DbSession,
) -> Microsoft365TenantConfigurationResponse:
    return microsoft365_tenant_configuration_status(
        session, context=context, expected_redirect_uri=_microsoft_redirect_uri(request)
    )


@router.patch(
    "/microsoft365-configuration",
    response_model=Microsoft365TenantConfigurationResponse,
    summary="Save Microsoft 365 app-registration values; connects no account.",
)
def patch_microsoft365_configuration(
    request: Request,
    payload: Microsoft365TenantConfigurationUpdateRequest,
    context: WorkspaceAdmin,
    session: DbSession,
) -> Microsoft365TenantConfigurationResponse:
    require_recent_step_up(
        session,
        context=context,
        purpose="connector_credential_change",
    )
    return update_microsoft365_tenant_configuration(
        session,
        context=context,
        payload=payload,
        expected_redirect_uri=_microsoft_redirect_uri(request),
    )


@router.post(
    "/microsoft365-configuration/test",
    response_model=Microsoft365ReadinessTestResponse,
    summary="Check saved Microsoft 365 values and approvals without calling Microsoft.",
)
def post_microsoft365_configuration_test(
    request: Request,
    context: WorkspaceAdmin,
    session: DbSession,
) -> Microsoft365ReadinessTestResponse:
    return test_microsoft365_tenant_configuration(
        session, context=context, expected_redirect_uri=_microsoft_redirect_uri(request)
    )


@router.post(
    "/outlook-sync/replay",
    response_model=OutlookDurableSyncReplayResponse,
    summary=(
        "Replay this tenant's failed/dead-letter Outlook hearing sync rows "
        "without exposing provider payloads."
    ),
)
def post_outlook_sync_replay(
    payload: OutlookDurableSyncReplayRequest,
    context: WorkspaceAdmin,
    session: DbSession,
) -> OutlookDurableSyncReplayResponse:
    result = process_durable_outlook_sync(
        session,
        context=context,
        replay_failed_only=True,
        limit=payload.limit,
    )
    return OutlookDurableSyncReplayResponse(
        status=result.status,  # type: ignore[arg-type]
        adp20_readiness=result.adp20_readiness,  # type: ignore[arg-type]
        missing_config_names=list(result.missing_config_names),
        missing_approval_keys=list(result.missing_approval_keys),
        examined=result.examined,
        synced=result.synced,
        failed=result.failed,
        retry_scheduled=result.retry_scheduled,
        dead_lettered=result.dead_lettered,
        skipped=result.skipped,
        replayed=result.replayed,
    )


@router.post(
    "/google-calendar-sync/replay",
    response_model=OutlookDurableSyncReplayResponse,
    summary=(
        "Replay this tenant's failed/dead-letter Google Calendar sync rows "
        "without exposing provider payloads."
    ),
)
def post_google_calendar_sync_replay(
    payload: OutlookDurableSyncReplayRequest,
    context: WorkspaceAdmin,
    session: DbSession,
) -> OutlookDurableSyncReplayResponse:
    result = process_durable_google_calendar_sync(
        session,
        context=context,
        replay_failed_only=True,
        limit=payload.limit,
    )
    return OutlookDurableSyncReplayResponse(
        provider="google_calendar",
        status=result.status,  # type: ignore[arg-type]
        adp20_readiness=result.adp20_readiness,  # type: ignore[arg-type]
        missing_config_names=list(result.missing_config_names),
        missing_approval_keys=list(result.missing_approval_keys),
        examined=result.examined,
        synced=result.synced,
        failed=result.failed,
        retry_scheduled=result.retry_scheduled,
        dead_lettered=result.dead_lettered,
        skipped=result.skipped,
        replayed=result.replayed,
    )


@router.get(
    "/storage-governance",
    response_model=FirmStorageUsageSummary,
    summary="Read firm storage usage, quota, and matter/file rollups.",
)
def get_storage_governance(
    context: WorkspaceAdmin,
    session: DbSession,
) -> FirmStorageUsageSummary:
    return get_firm_storage_summary(
        session,
        company_id=context.company.id,
        context=context,
    )


@router.patch(
    "/storage-governance",
    response_model=FirmStorageUsageSummary,
    summary="Update this firm's storage quota. Null quota means unlimited.",
)
def patch_storage_governance(
    payload: FirmStorageQuotaPatchRequest,
    context: WorkspaceAdmin,
    session: DbSession,
) -> FirmStorageUsageSummary:
    return update_firm_storage_quota(
        session,
        context=context,
        quota_bytes=payload.quota_bytes,
    )


@router.get(
    "/ai-token-governance",
    response_model=AITokenGovernanceSummary,
    summary="Read firm AI token usage, quota, and ModelRun rollups.",
)
def get_ai_token_governance(
    context: WorkspaceAdmin,
    session: DbSession,
    since: str | None = Query(default=None),
    until: str | None = Query(default=None),
) -> AITokenGovernanceSummary:
    period_start = parse_iso_timestamp(since, field="since")
    period_end = parse_iso_timestamp(until, field="until")
    if period_start is not None and period_end is not None and period_start >= period_end:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="since must be earlier than until.",
        )
    return get_ai_token_governance_summary(
        session,
        company_id=context.company.id,
        period_start=period_start,
        period_end=period_end,
    )


@router.patch(
    "/ai-token-governance",
    response_model=AITokenGovernanceSummary,
    summary="Update monthly AI token quotas. Null quota means unlimited.",
)
def patch_ai_token_governance(
    payload: AITokenGovernancePatchRequest,
    context: WorkspaceAdmin,
    session: DbSession,
) -> AITokenGovernanceSummary:
    return update_ai_token_governance(
        session,
        context=context,
        firm_quota_tokens=payload.firm_quota_tokens,
        user_quota_tokens=payload.user_quota_tokens,
        warning_threshold_percent=payload.warning_threshold_percent,
    )


@router.get(
    "/tenant-ai-policy",
    response_model=TenantAIPolicyResponse,
    summary="Read this workspace's AI policy (PG-107 + Sprint 11 governance).",
)
def get_tenant_ai_policy(
    context: WorkspaceAdmin,
    session: DbSession,
) -> TenantAIPolicyResponse:
    return get_tenant_ai_policy_record(session, company_id=context.company.id)


@router.patch(
    "/tenant-ai-policy",
    response_model=TenantAIPolicyResponse,
    summary=(
        "Toggle predictive bench analytics + admin-disabled templates "
        "for this workspace (PG-107 + Sprint 11). Owner/admin only."
    ),
)
def patch_tenant_ai_policy(
    payload: TenantAIPolicyPatchRequest,
    context: WorkspaceAdmin,
    session: DbSession,
) -> TenantAIPolicyResponse:
    return update_tenant_ai_policy(session, context=context, payload=payload)


__all__ = [
    "AUDIT_EXPORT_BATCH_SIZE",
    "AUDIT_EXPORT_MAX_ROWS",
    "AUDIT_EXPORT_ROW_CAP_PROBLEM",
    "AuditExportCapExceededDuringStream",
    "TenantAIPolicyPatchRequest",
    "TenantAIPolicyResponse",
    "_event_row",
    "record_from_context",
    "router",
    "run_export_job",
]
