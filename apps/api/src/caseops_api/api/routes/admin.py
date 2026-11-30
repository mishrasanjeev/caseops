"""Admin-scoped routes (PRD §10).

Right now: audit-export only. As §10.1/§10.2/§10.5 land they all hang
off this module under the `admin` tag.
"""

from __future__ import annotations

import csv
import io
import json
from collections.abc import Iterator
from datetime import UTC, datetime, timedelta
from typing import Annotated, Any, Literal

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query, Request, status
from fastapi.responses import StreamingResponse
from sqlalchemy import func, select

from caseops_api.api.dependencies import (
    DbSession,
    require_capability,
)
from caseops_api.core.problem_details import ProblemHTTPException
from caseops_api.db.models import AuditEvent, AuditExportJob, AuditResult
from caseops_api.db.session import get_session_factory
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
    enqueue_export,
    get_export_job,
    list_export_jobs,
    read_export_bytes,
    run_export_job,
    visible_ip_audit_events_filter,
)
from caseops_api.services.calendar_sync import (
    outlook_tenant_configuration_status,
    process_durable_google_calendar_sync,
    process_durable_outlook_sync,
    test_outlook_tenant_configuration,
    update_outlook_tenant_configuration,
)
from caseops_api.services.csv_security import csv_safe_mapping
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
    require_recent_step_up,
    tenant_security_policy,
    tenant_security_policy_record,
    update_tenant_security_policy,
)
from caseops_api.services.session_context import SessionContext
from caseops_api.services.storage_governance import (
    get_firm_storage_summary,
    update_firm_storage_quota,
)

router = APIRouter()
# Capability gate: the dependency itself rejects with 403 before the
# handler runs, so the handler receives an already-authorised context.
AuditExporter = Annotated[SessionContext, Depends(require_capability("audit:export"))]


def _parse_iso(value: str | None, *, field: str) -> datetime | None:
    if not value:
        return None
    try:
        return datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"{field} must be an ISO-8601 timestamp.",
        ) from exc


_AUDIT_COLUMNS = [
    "id",
    "created_at",
    "company_id",
    "actor_type",
    "actor_membership_id",
    "actor_label",
    "matter_id",
    "action",
    "target_type",
    "target_id",
    "result",
    "metadata",
    "request_id",
]


def _event_row(event: AuditEvent) -> dict[str, object]:
    return {
        "id": event.id,
        "created_at": event.created_at.isoformat(),
        "company_id": event.company_id,
        "actor_type": event.actor_type,
        "actor_membership_id": event.actor_membership_id,
        "actor_label": event.actor_label,
        "matter_id": event.matter_id,
        "action": event.action,
        "target_type": event.target_type,
        "target_id": event.target_id,
        "result": event.result,
        "metadata": (json.loads(event.metadata_json) if event.metadata_json else None),
        "request_id": event.request_id,
    }


# The synchronous export must finish inside the 120 s request ceiling that
# Cloud Run and the web client's download both apply, so one download holds at
# most this many rows. A wider window is refused with a typed 422 before any
# byte is sent; tenants that need more use POST /api/admin/audit/export/async.
AUDIT_EXPORT_MAX_ROWS = 50_000
# Rows fetched per server-side cursor round trip while the file streams.
AUDIT_EXPORT_BATCH_SIZE = 1_000
AUDIT_EXPORT_ROW_CAP_PROBLEM = "audit_export_row_cap_exceeded"


class AuditExportCapExceededDuringStream(RuntimeError):
    """More rows appeared mid-stream than the cap allows; abort, never truncate."""


def _stream_audit_events(
    filters: list[Any], *, row_bound: int, cap_enforced: bool
) -> Iterator[AuditEvent]:
    """Yield the window's rows in (created_at, id) order from a server-side
    cursor, holding at most one batch of ORM rows in memory at a time.

    The request session is finalized when the route returns, so the stream
    reads through its own short-lived session.
    """
    stmt = (
        select(AuditEvent)
        .where(*filters)
        .order_by(AuditEvent.created_at.asc(), AuditEvent.id.asc())
        .limit(row_bound + 1 if cap_enforced else row_bound)
        .execution_options(yield_per=AUDIT_EXPORT_BATCH_SIZE)
    )
    with get_session_factory()() as session:
        emitted = 0
        for event in session.scalars(stmt):
            if emitted == row_bound:
                # Rows committed late into the counted window would push the
                # file past the cap. Breaking the stream makes the download
                # fail visibly instead of ending as a complete-looking file.
                raise AuditExportCapExceededDuringStream(
                    f"Audit export window grew past {row_bound} rows while streaming."
                )
            emitted += 1
            yield event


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
    since_dt = _parse_iso(since, field="since")
    until_dt = _parse_iso(until, field="until")
    if since_dt is None and until_dt is None:
        # Default to the last 30 days so accidental clicks don't stream
        # the entire history of a busy tenant.
        until_dt = datetime.now(UTC)
        since_dt = until_dt - timedelta(days=30)
    elif until_dt is None:
        # Pin an open upper bound to the request time, so rows written while
        # the file streams (this export's own audit row included) cannot
        # enlarge the window after it was counted against the cap.
        until_dt = datetime.now(UTC)

    # The same IP ethical-wall filter as the async export, on both the cap
    # count and the streamed rows, so neither the file nor a 422 reveals
    # activity on a docket the caller cannot see.
    filters: list[Any] = [
        AuditEvent.company_id == context.company.id,
        visible_ip_audit_events_filter(session, context=context),
    ]
    if since_dt is not None:
        filters.append(AuditEvent.created_at >= since_dt)
    filters.append(AuditEvent.created_at <= until_dt)
    if action:
        filters.append(AuditEvent.action == action)

    # A caller-supplied `limit` at or under the cap is an explicit request for
    # the first N rows. Otherwise the whole window must fit under the cap, or
    # the export is refused before any byte is sent: never a silent cut-off.
    explicit_limit = limit is not None and 0 < limit <= AUDIT_EXPORT_MAX_ROWS
    row_bound = limit if explicit_limit and limit is not None else AUDIT_EXPORT_MAX_ROWS
    matched = session.scalar(
        select(func.count()).select_from(
            select(AuditEvent.id).where(*filters).limit(row_bound + 1).subquery()
        )
    ) or 0
    metadata: dict[str, object] = {
        "since": since_dt.isoformat() if since_dt else None,
        "until": until_dt.isoformat(),
        "action_filter": action,
        "format": format,
    }
    if matched > row_bound and not explicit_limit:
        record_from_context(
            session,
            context,
            action="audit.exported",
            target_type="audit_export",
            target_id=None,
            result=AuditResult.DENIED,
            metadata={
                **metadata,
                "reason": AUDIT_EXPORT_ROW_CAP_PROBLEM,
                "row_cap": AUDIT_EXPORT_MAX_ROWS,
            },
            commit=True,
        )
        raise ProblemHTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            problem_type=AUDIT_EXPORT_ROW_CAP_PROBLEM,
            detail=(
                f"This export matches more than {AUDIT_EXPORT_MAX_ROWS:,} audit events, "
                "the most one download can hold. Narrow the Since and Until dates "
                "or add an action filter, then download again."
            ),
            extras={"row_cap": AUDIT_EXPORT_MAX_ROWS},
        )
    row_count = min(matched, row_bound)

    # Record the export itself so compliance can see who downloaded what.
    record_from_context(
        session,
        context,
        action="audit.exported",
        target_type="audit_export",
        target_id=None,
        metadata={**metadata, "row_count": row_count},
        commit=True,
    )
    events = _stream_audit_events(filters, row_bound=row_bound, cap_enforced=not explicit_limit)
    # One response chunk per batch of rows, not per row: per-chunk overhead
    # dominated the time to send a large window.
    batch_size = AUDIT_EXPORT_BATCH_SIZE

    stamp = datetime.now(UTC).strftime("%Y%m%d")
    filename_base = f"audit-{context.company.slug}-{stamp}"

    if format == "csv":

        def iter_csv():
            buffer = io.StringIO()
            writer = csv.DictWriter(buffer, fieldnames=_AUDIT_COLUMNS)
            writer.writeheader()
            pending = 0
            for event in events:
                row = _event_row(event)
                row["metadata"] = (
                    json.dumps(row["metadata"], separators=(",", ":"))
                    if row["metadata"] is not None
                    else ""
                )
                writer.writerow(csv_safe_mapping(row))
                pending += 1
                if pending == batch_size:
                    yield buffer.getvalue().encode("utf-8")
                    buffer.seek(0)
                    buffer.truncate()
                    pending = 0
            yield buffer.getvalue().encode("utf-8")

        return StreamingResponse(
            iter_csv(),
            media_type="text/csv",
            headers={"Content-Disposition": f'attachment; filename="{filename_base}.csv"'},
        )

    def iter_jsonl():
        lines: list[str] = []
        for event in events:
            lines.append(json.dumps(_event_row(event), separators=(",", ":")) + "\n")
            if len(lines) == batch_size:
                yield "".join(lines).encode("utf-8")
                lines.clear()
        if lines:
            yield "".join(lines).encode("utf-8")

    return StreamingResponse(
        iter_jsonl(),
        media_type="application/x-ndjson",
        headers={"Content-Disposition": f'attachment; filename="{filename_base}.jsonl"'},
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


# ---------------------------------------------------------------------------
# Tenant AI policy (PG-107) — workspace owner/admin can flip the
# predictive-bench-strategy gate. Default = false (evidence-only).
# ---------------------------------------------------------------------------


from pydantic import BaseModel, Field  # noqa: E402

from caseops_api.db.models import TenantAIPolicy  # noqa: E402

WorkspaceAdmin = Annotated[SessionContext, Depends(require_capability("workspace:admin"))]


@router.get(
    "/security-policy",
    response_model=TenantSecurityPolicyRecord,
    summary="Read tenant MFA policy without exposing MFA secrets.",
)
def get_security_policy(
    context: WorkspaceAdmin,
    session: DbSession,
) -> TenantSecurityPolicyRecord:
    row = tenant_security_policy(session, company_id=context.company.id, create=True)
    assert row is not None
    session.commit()
    return tenant_security_policy_record(row)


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
    period_start = _parse_iso(since, field="since")
    period_end = _parse_iso(until, field="until")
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


class TenantAIPolicyResponse(BaseModel):
    company_id: str
    predictive_bench_strategy_enabled: bool
    # PG-005 Sprint 11 (2026-05-01) — admin-disabled drafting templates.
    disabled_template_types: list[str] = Field(default_factory=list)
    workspace_assistant_enabled: bool
    allowed_models_assistant: list[str] = Field(default_factory=list)
    assistant_retention_days: int
    policy_version: int


class TenantAIPolicyPatchRequest(BaseModel):
    predictive_bench_strategy_enabled: bool | None = None
    disabled_template_types: list[str] | None = None
    workspace_assistant_enabled: bool | None = None
    allowed_models_assistant: list[str] | None = None
    assistant_retention_days: int | None = Field(default=None, ge=1, le=3650)
    expected_version: int | None = Field(default=None, ge=1)


def _ensure_policy_row(session, company_id: str) -> TenantAIPolicy:
    row = session.scalar(select(TenantAIPolicy).where(TenantAIPolicy.company_id == company_id))
    if row is None:
        row = TenantAIPolicy(company_id=company_id)
        session.add(row)
        session.flush()
    return row


def _parse_disabled_templates(raw: str | None) -> list[str]:
    if not raw:
        return []
    try:
        parsed = json.loads(raw)
    except json.JSONDecodeError:
        return []
    return [str(x) for x in parsed if isinstance(x, str)] if isinstance(parsed, list) else []


@router.get(
    "/tenant-ai-policy",
    response_model=TenantAIPolicyResponse,
    summary="Read this workspace's AI policy (PG-107 + Sprint 11 governance).",
)
def get_tenant_ai_policy(
    context: WorkspaceAdmin,
    session: DbSession,
) -> TenantAIPolicyResponse:
    row = _ensure_policy_row(session, context.company.id)
    response = TenantAIPolicyResponse(
        company_id=row.company_id,
        predictive_bench_strategy_enabled=bool(
            getattr(row, "predictive_bench_strategy_enabled", False)
        ),
        disabled_template_types=_parse_disabled_templates(
            getattr(row, "disabled_template_types_json", None)
        ),
        workspace_assistant_enabled=bool(row.workspace_assistant_enabled),
        allowed_models_assistant=_parse_disabled_templates(
            row.allowed_models_assistant_json
        ),
        assistant_retention_days=int(row.assistant_retention_days),
        policy_version=int(row.policy_version),
    )
    # A read never persists the flushed default row; closing the session
    # discarded it anyway. Discard it here so the SQLite write lock is not
    # held until the request's teardown runs on the event loop.
    session.rollback()
    return response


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
    row = _ensure_policy_row(session, context.company.id)
    if payload.expected_version is not None and payload.expected_version != row.policy_version:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={
                "type": "tenant_ai_policy_version_conflict",
                "detail": "The tenant AI policy changed after it was loaded.",
                "current_version": row.policy_version,
            },
        )
    audit_metadata: dict = {}

    if payload.predictive_bench_strategy_enabled is not None:
        before = bool(getattr(row, "predictive_bench_strategy_enabled", False))
        row.predictive_bench_strategy_enabled = bool(payload.predictive_bench_strategy_enabled)
        audit_metadata["predictive_bench_strategy_enabled"] = {
            "before": before,
            "after": bool(payload.predictive_bench_strategy_enabled),
        }

    if payload.disabled_template_types is not None:
        before_list = _parse_disabled_templates(getattr(row, "disabled_template_types_json", None))
        # Validate each value against the canonical DraftTemplateType set
        # so a typo can't silently disable nothing.
        from caseops_api.schemas.drafting_templates import DraftTemplateType

        valid_types = {t.value for t in DraftTemplateType}
        cleaned: list[str] = []
        for t in payload.disabled_template_types:
            if t in valid_types and t not in cleaned:
                cleaned.append(t)
        row.disabled_template_types_json = json.dumps(cleaned)
        audit_metadata["disabled_template_types"] = {
            "before": before_list,
            "after": cleaned,
        }

    if payload.workspace_assistant_enabled is not None:
        before = bool(row.workspace_assistant_enabled)
        after = bool(payload.workspace_assistant_enabled)
        if before != after:
            row.workspace_assistant_enabled = after
            audit_metadata["workspace_assistant_enabled"] = {
                "before": before,
                "after": after,
            }

    if payload.allowed_models_assistant is not None:
        if len(payload.allowed_models_assistant) > 16:
            raise HTTPException(status_code=422, detail="At most 16 assistant models are allowed.")
        before_list = _parse_disabled_templates(row.allowed_models_assistant_json)
        cleaned_models: list[str] = []
        for raw_model in payload.allowed_models_assistant:
            model = raw_model.strip()
            if not model or len(model) > 120:
                raise HTTPException(
                    status_code=422,
                    detail="Assistant model names must contain 1 to 120 characters.",
                )
            if model not in cleaned_models:
                cleaned_models.append(model)
        if before_list != cleaned_models:
            row.allowed_models_assistant_json = json.dumps(cleaned_models)
            audit_metadata["allowed_models_assistant"] = {
                "before": before_list,
                "after": cleaned_models,
            }

    if payload.assistant_retention_days is not None:
        before = int(row.assistant_retention_days)
        after = int(payload.assistant_retention_days)
        if before != after:
            row.assistant_retention_days = after
            audit_metadata["assistant_retention_days"] = {
                "before": before,
                "after": after,
            }

    if audit_metadata:
        row.policy_version += 1
    session.flush()
    if audit_metadata:
        audit_metadata["policy_version"] = row.policy_version
        record_from_context(
            session,
            context,
            action="tenant_ai_policy.updated",
            target_type="tenant_ai_policy",
            target_id=row.id,
            metadata=audit_metadata,
        )
    session.commit()
    return TenantAIPolicyResponse(
        company_id=row.company_id,
        predictive_bench_strategy_enabled=bool(row.predictive_bench_strategy_enabled),
        disabled_template_types=_parse_disabled_templates(
            getattr(row, "disabled_template_types_json", None)
        ),
        workspace_assistant_enabled=bool(row.workspace_assistant_enabled),
        allowed_models_assistant=_parse_disabled_templates(
            row.allowed_models_assistant_json
        ),
        assistant_retention_days=int(row.assistant_retention_days),
        policy_version=int(row.policy_version),
    )
