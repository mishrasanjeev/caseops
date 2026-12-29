"""Unified durable async job endpoints (202 Accepted + polling + cancellation).

All enqueue routes validate permissions, operational posture, and payloads
synchronously, commit a durable ``AsyncAiJob`` row, wake ``caseops-ai-jobs``
via ``dispatch_ai_job``, and return ``202 Accepted`` immediately (<500 ms).
"""

from __future__ import annotations

import threading
import time
from collections import OrderedDict
from datetime import UTC, datetime
from typing import Annotated

from fastapi import (
    APIRouter,
    BackgroundTasks,
    Body,
    Depends,
    HTTPException,
    Query,
    Request,
    status,
)
from sqlalchemy import select

from caseops_api.api.dependencies import (
    DbSession,
    get_current_context,
    require_capability,
    require_role,
)
from caseops_api.core.rate_limit import ai_route_rate_limit, limiter, tenant_aware_key
from caseops_api.db.models import Contract, Draft, Matter, MembershipRole
from caseops_api.schemas.async_ai_jobs import AsyncAiJobListResponse, AsyncAiJobRecord
from caseops_api.schemas.brief_analysis import BriefAnalysisRequest
from caseops_api.schemas.case_tracking import BulkOrderImportStartRequest
from caseops_api.schemas.cause_lists import (
    OfficialCauseListAutoSyncRequest,
    OfficialCauseListSyncRequest,
)
from caseops_api.schemas.contracts import PartyClauseExtractionRequest
from caseops_api.schemas.drafts import DraftGenerateRequest
from caseops_api.schemas.ip_registry import IpOfficialFeedsSyncRequest
from caseops_api.schemas.matter_file_qa import MatterFileQARequest
from caseops_api.schemas.recommendations import RecommendationGenerateRequest
from caseops_api.services.async_ai_jobs import (
    cancel_async_ai_job,
    enqueue_async_ai_job,
    get_async_ai_job,
    list_async_ai_jobs,
    run_async_ai_job,
    to_async_ai_job_record,
)
from caseops_api.services.capabilities import membership_has_capability
from caseops_api.services.document_dispatch import dispatch_ai_job
from caseops_api.services.matter_access import assert_access
from caseops_api.services.matter_operational_guard import require_operational_matter
from caseops_api.services.recommendations import SUPPORTED_TYPES
from caseops_api.services.session_context import SessionContext

router = APIRouter()
CurrentContext = Annotated[SessionContext, Depends(get_current_context)]
AnyRoleContext = Annotated[SessionContext, Depends(require_role(*MembershipRole))]
RecommendationGenerator = Annotated[
    SessionContext, Depends(require_capability("recommendations:generate"))
]
DraftGenerator = Annotated[SessionContext, Depends(require_capability("drafts:generate"))]
HearingPackGenerator = Annotated[
    SessionContext, Depends(require_capability("hearing_packs:generate"))
]
AIGenerator = Annotated[SessionContext, Depends(require_capability("ai:generate"))]
ContractEditor = Annotated[SessionContext, Depends(require_capability("contracts:edit"))]
ResearchUser = Annotated[SessionContext, Depends(require_capability("authorities:search"))]
CauseListEditor = Annotated[SessionContext, Depends(require_capability("matters:write"))]
IpRegistrySyncer = Annotated[SessionContext, Depends(require_capability("ip:registry_sync"))]
LegalUpdateAdmin = Annotated[
    SessionContext, Depends(require_capability("notifications:manage"))
]
DocumentUploader = Annotated[SessionContext, Depends(require_capability("documents:upload"))]

_RECOMMENDATION_STAGE_LABELS: dict[str, str] = {
    "forum": "Queued for forum selection analysis",
    "authority": "Queued for authority recommendation analysis",
    "remedy": "Queued for remedy analysis",
    "next_best_action": "Queued for next-best action analysis",
    "litigation_strategy": "Queued for litigation strategy analysis",
}

STALLED_QUEUED_REWAKE_SECONDS = 20.0
_REWAKE_LOCK = threading.Lock()
_LAST_WAKE_BY_JOB_ID: OrderedDict[str, float] = OrderedDict()
_MAX_TRACKED_WAKES = 512


def _utc(value: datetime) -> datetime:
    return value.replace(tzinfo=UTC) if value.tzinfo is None else value.astimezone(UTC)


def _record_job_wake(job_id: str, *, now_mono: float | None = None) -> None:
    ts = time.monotonic() if now_mono is None else now_mono
    with _REWAKE_LOCK:
        _LAST_WAKE_BY_JOB_ID[job_id] = ts
        _LAST_WAKE_BY_JOB_ID.move_to_end(job_id)
        while len(_LAST_WAKE_BY_JOB_ID) > _MAX_TRACKED_WAKES:
            _LAST_WAKE_BY_JOB_ID.popitem(last=False)


def _acquire_rewake_slot(job_id: str, *, now_mono: float | None = None) -> bool:
    ts = time.monotonic() if now_mono is None else now_mono
    with _REWAKE_LOCK:
        last = _LAST_WAKE_BY_JOB_ID.get(job_id)
        if last is not None and (ts - last) < STALLED_QUEUED_REWAKE_SECONDS:
            return False
        _LAST_WAKE_BY_JOB_ID[job_id] = ts
        _LAST_WAKE_BY_JOB_ID.move_to_end(job_id)
        while len(_LAST_WAKE_BY_JOB_ID) > _MAX_TRACKED_WAKES:
            _LAST_WAKE_BY_JOB_ID.popitem(last=False)
        return True


def _dispatch_enqueued_ai_job(
    *,
    session: DbSession,
    background_tasks: BackgroundTasks,
    job_id: str,
    job_status: str,
    deduplicated: bool,
) -> None:
    if not deduplicated:
        _record_job_wake(job_id)
        dispatch_ai_job(
            session=session,
            background_tasks=background_tasks,
            job_id=job_id,
            runner=run_async_ai_job,
        )
    elif job_status == "queued" and _acquire_rewake_slot(job_id):
        dispatch_ai_job(
            session=session,
            background_tasks=background_tasks,
            job_id=job_id,
            runner=run_async_ai_job,
        )


def _load_accessible_matter(
    session: DbSession,
    *,
    context: SessionContext,
    matter_id: str,
    require_operational: bool = True,
    operation: str = "run a background AI operation",
) -> Matter:
    matter = session.scalar(
        select(Matter).where(Matter.id == matter_id, Matter.company_id == context.company.id)
    )
    if matter is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Matter not found.")
    assert_access(session, context=context, matter=matter)
    if require_operational:
        matter = require_operational_matter(
            session,
            matter=matter,
            operation=operation,
            lock_for_write=False,
        )
    return matter


def _load_accessible_contract(
    session: DbSession,
    *,
    context: SessionContext,
    contract_id: str,
) -> Contract:
    contract = session.scalar(
        select(Contract).where(
            Contract.id == contract_id, Contract.company_id == context.company.id
        )
    )
    if contract is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Contract not found.")
    if contract.linked_matter_id:
        _load_accessible_matter(
            session,
            context=context,
            matter_id=contract.linked_matter_id,
            require_operational=False,
        )
    return contract


@router.get(
    "/ai-jobs",
    response_model=AsyncAiJobListResponse,
    summary="List durable async AI and background sync jobs",
)
def get_ai_jobs(
    context: CurrentContext,
    session: DbSession,
    matter_id: str | None = Query(default=None),
    kind: str | None = Query(default=None),
    resource_id: str | None = Query(default=None),
    active_only: bool = Query(default=False),
    limit: int = Query(default=20, ge=1, le=50),
) -> AsyncAiJobListResponse:
    return list_async_ai_jobs(
        session,
        context=context,
        matter_id=matter_id,
        kind=kind,
        resource_id=resource_id,
        active_only=active_only,
        limit=limit,
    )


@router.get(
    "/ai-jobs/{job_id}",
    response_model=AsyncAiJobRecord,
    summary="Get status and result of a durable async AI job",
)
def get_ai_job(
    job_id: str,
    background_tasks: BackgroundTasks,
    context: CurrentContext,
    session: DbSession,
) -> AsyncAiJobRecord:
    record = get_async_ai_job(session, context=context, job_id=job_id)
    if record.status == "queued":
        queued_age = (datetime.now(UTC) - _utc(record.created_at)).total_seconds()
        if queued_age >= STALLED_QUEUED_REWAKE_SECONDS and _acquire_rewake_slot(record.id):
            session.rollback()
            dispatch_ai_job(
                session=session,
                background_tasks=background_tasks,
                job_id=record.id,
                runner=run_async_ai_job,
            )
    return record


@router.post(
    "/ai-jobs/{job_id}/cancel",
    response_model=AsyncAiJobRecord,
    summary="Cancel a queued or running async AI job",
)
def post_cancel_ai_job(
    job_id: str,
    context: AnyRoleContext,
    session: DbSession,
) -> AsyncAiJobRecord:
    return cancel_async_ai_job(session, context=context, job_id=job_id)


@router.post(
    "/matters/{matter_id}/recommendations/async",
    response_model=AsyncAiJobRecord,
    status_code=status.HTTP_202_ACCEPTED,
    summary=(
        "Queue a grounded matter recommendation "
        "(forum, authority, remedy, next-best action, strategy)"
    ),
)
@limiter.limit(ai_route_rate_limit, key_func=tenant_aware_key)
def enqueue_recommendation_job(
    request: Request,
    matter_id: str,
    payload: RecommendationGenerateRequest,
    background_tasks: BackgroundTasks,
    context: RecommendationGenerator,
    session: DbSession,
) -> AsyncAiJobRecord:
    if payload.type not in SUPPORTED_TYPES:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Unsupported recommendation type: {payload.type!r}.",
        )
    if payload.type == "litigation_strategy" and not membership_has_capability(
        session, context.membership, "strategy:generate"
    ):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Capability 'strategy:generate' is required for litigation strategy.",
        )
    _load_accessible_matter(
        session,
        context=context,
        matter_id=matter_id,
        require_operational=True,
        operation="generate a recommendation",
    )
    job, deduplicated = enqueue_async_ai_job(
        session,
        context=context,
        kind="recommendation_generate",
        matter_id=matter_id,
        resource_id=f"{matter_id}:{payload.type}",
        stage_label=_RECOMMENDATION_STAGE_LABELS.get(
            payload.type, "Queued for recommendation generation"
        ),
        payload={
            "matter_id": matter_id,
            "type": payload.type,
            "recommendation_context": payload.recommendation_context,
            "custom_goal": payload.custom_goal,
            "lawyer_thinking": payload.lawyer_thinking,
        },
    )
    _dispatch_enqueued_ai_job(
        session=session,
        background_tasks=background_tasks,
        job_id=job.id,
        job_status=job.status,
        deduplicated=deduplicated,
    )
    return to_async_ai_job_record(job, deduplicated=deduplicated)


@router.post(
    "/matters/{matter_id}/drafts/{draft_id}/generate/async",
    response_model=AsyncAiJobRecord,
    status_code=status.HTTP_202_ACCEPTED,
    summary="Queue grounded AI draft generation",
)
@limiter.limit(ai_route_rate_limit, key_func=tenant_aware_key)
def enqueue_draft_generate_job(
    request: Request,
    matter_id: str,
    draft_id: str,
    payload: DraftGenerateRequest,
    background_tasks: BackgroundTasks,
    context: DraftGenerator,
    session: DbSession,
) -> AsyncAiJobRecord:
    _load_accessible_matter(
        session,
        context=context,
        matter_id=matter_id,
        require_operational=True,
        operation="generate a draft version",
    )
    draft = session.scalar(
        select(Draft).where(
            Draft.id == draft_id,
            Draft.matter_id == matter_id,
            Draft.company_id == context.company.id,
        )
    )
    if draft is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Draft not found.")
    job, deduplicated = enqueue_async_ai_job(
        session,
        context=context,
        kind="draft_generate",
        matter_id=matter_id,
        resource_id=draft_id,
        payload={
            "matter_id": matter_id,
            "draft_id": draft_id,
            "focus_note": payload.focus_note,
            "template_key": payload.template_key,
            "court_profile": payload.court_profile,
        },
    )
    _dispatch_enqueued_ai_job(
        session=session,
        background_tasks=background_tasks,
        job_id=job.id,
        job_status=job.status,
        deduplicated=deduplicated,
    )
    return to_async_ai_job_record(job, deduplicated=deduplicated)


@router.post(
    "/matters/{matter_id}/hearings/{hearing_id}/pack/async",
    response_model=AsyncAiJobRecord,
    status_code=status.HTTP_202_ACCEPTED,
    summary="Queue grounded hearing pack generation",
)
@limiter.limit(ai_route_rate_limit, key_func=tenant_aware_key)
def enqueue_hearing_pack_job(
    request: Request,
    matter_id: str,
    hearing_id: str,
    background_tasks: BackgroundTasks,
    context: HearingPackGenerator,
    session: DbSession,
) -> AsyncAiJobRecord:
    _load_accessible_matter(
        session,
        context=context,
        matter_id=matter_id,
        require_operational=True,
        operation="generate a hearing pack",
    )
    job, deduplicated = enqueue_async_ai_job(
        session,
        context=context,
        kind="hearing_pack_generate",
        matter_id=matter_id,
        resource_id=hearing_id,
        payload={"matter_id": matter_id, "hearing_id": hearing_id},
    )
    _dispatch_enqueued_ai_job(
        session=session,
        background_tasks=background_tasks,
        job_id=job.id,
        job_status=job.status,
        deduplicated=deduplicated,
    )
    return to_async_ai_job_record(job, deduplicated=deduplicated)


@router.post(
    "/ai/matters/{matter_id}/file-qa/async",
    response_model=AsyncAiJobRecord,
    status_code=status.HTTP_202_ACCEPTED,
    summary="Queue matter file Q&A analysis",
)
@limiter.limit(ai_route_rate_limit, key_func=tenant_aware_key)
def enqueue_matter_file_qa_job(
    request: Request,
    matter_id: str,
    payload: MatterFileQARequest,
    background_tasks: BackgroundTasks,
    context: AIGenerator,
    session: DbSession,
) -> AsyncAiJobRecord:
    _load_accessible_matter(
        session,
        context=context,
        matter_id=matter_id,
        require_operational=False,
    )
    job, deduplicated = enqueue_async_ai_job(
        session,
        context=context,
        kind="matter_file_qa",
        matter_id=matter_id,
        resource_id=matter_id,
        payload={
            "matter_id": matter_id,
            "request": payload.model_dump(mode="json"),
        },
    )
    _dispatch_enqueued_ai_job(
        session=session,
        background_tasks=background_tasks,
        job_id=job.id,
        job_status=job.status,
        deduplicated=deduplicated,
    )
    return to_async_ai_job_record(job, deduplicated=deduplicated)


@router.post(
    "/ai/contracts/{contract_id}/clauses/extract/async",
    response_model=AsyncAiJobRecord,
    status_code=status.HTTP_202_ACCEPTED,
    summary="Queue AI contract clause extraction",
)
@limiter.limit(ai_route_rate_limit, key_func=tenant_aware_key)
def enqueue_contract_clauses_extract_job(
    request: Request,
    contract_id: str,
    background_tasks: BackgroundTasks,
    context: ContractEditor,
    session: DbSession,
    payload: Annotated[PartyClauseExtractionRequest | None, Body()] = None,
) -> AsyncAiJobRecord:
    contract = _load_accessible_contract(session, context=context, contract_id=contract_id)
    job, deduplicated = enqueue_async_ai_job(
        session,
        context=context,
        kind="contract_clauses_extract",
        matter_id=contract.linked_matter_id,
        resource_id=contract_id,
        payload={
            "contract_id": contract_id,
            "party_request": payload.model_dump(mode="json") if payload is not None else None,
        },
    )
    _dispatch_enqueued_ai_job(
        session=session,
        background_tasks=background_tasks,
        job_id=job.id,
        job_status=job.status,
        deduplicated=deduplicated,
    )
    return to_async_ai_job_record(job, deduplicated=deduplicated)


@router.post(
    "/ai/contracts/{contract_id}/obligations/extract/async",
    response_model=AsyncAiJobRecord,
    status_code=status.HTTP_202_ACCEPTED,
    summary="Queue AI contract obligation extraction",
)
@limiter.limit(ai_route_rate_limit, key_func=tenant_aware_key)
def enqueue_contract_obligations_extract_job(
    request: Request,
    contract_id: str,
    background_tasks: BackgroundTasks,
    context: ContractEditor,
    session: DbSession,
) -> AsyncAiJobRecord:
    contract = _load_accessible_contract(session, context=context, contract_id=contract_id)
    job, deduplicated = enqueue_async_ai_job(
        session,
        context=context,
        kind="contract_obligations_extract",
        matter_id=contract.linked_matter_id,
        resource_id=contract_id,
        payload={"contract_id": contract_id},
    )
    _dispatch_enqueued_ai_job(
        session=session,
        background_tasks=background_tasks,
        job_id=job.id,
        job_status=job.status,
        deduplicated=deduplicated,
    )
    return to_async_ai_job_record(job, deduplicated=deduplicated)


@router.post(
    "/ai/contracts/{contract_id}/playbook/compare/async",
    response_model=AsyncAiJobRecord,
    status_code=status.HTTP_202_ACCEPTED,
    summary="Queue AI contract playbook comparison",
)
@limiter.limit(ai_route_rate_limit, key_func=tenant_aware_key)
def enqueue_contract_playbook_compare_job(
    request: Request,
    contract_id: str,
    background_tasks: BackgroundTasks,
    context: AIGenerator,
    session: DbSession,
) -> AsyncAiJobRecord:
    contract = _load_accessible_contract(session, context=context, contract_id=contract_id)
    job, deduplicated = enqueue_async_ai_job(
        session,
        context=context,
        kind="contract_playbook_compare",
        matter_id=contract.linked_matter_id,
        resource_id=contract_id,
        payload={"contract_id": contract_id},
    )
    _dispatch_enqueued_ai_job(
        session=session,
        background_tasks=background_tasks,
        job_id=job.id,
        job_status=job.status,
        deduplicated=deduplicated,
    )
    return to_async_ai_job_record(job, deduplicated=deduplicated)


@router.post(
    "/research/brief-analysis/analyze/async",
    response_model=AsyncAiJobRecord,
    status_code=status.HTTP_202_ACCEPTED,
    summary="Queue corpus-grounded opposing brief analysis",
)
@limiter.limit(ai_route_rate_limit, key_func=tenant_aware_key)
def enqueue_brief_analysis_job(
    request: Request,
    payload: BriefAnalysisRequest,
    background_tasks: BackgroundTasks,
    context: ResearchUser,
    session: DbSession,
) -> AsyncAiJobRecord:
    if payload.matter_id:
        _load_accessible_matter(
            session,
            context=context,
            matter_id=payload.matter_id,
            require_operational=False,
        )
    job, deduplicated = enqueue_async_ai_job(
        session,
        context=context,
        kind="brief_analysis",
        matter_id=payload.matter_id,
        resource_id=payload.matter_id or "workspace",
        payload={"request": payload.model_dump(mode="json")},
    )
    _dispatch_enqueued_ai_job(
        session=session,
        background_tasks=background_tasks,
        job_id=job.id,
        job_status=job.status,
        deduplicated=deduplicated,
    )
    return to_async_ai_job_record(job, deduplicated=deduplicated)


@router.post(
    "/matters/{matter_id}/summary/regenerate/async",
    response_model=AsyncAiJobRecord,
    status_code=status.HTTP_202_ACCEPTED,
    summary="Queue grounded matter executive summary regeneration",
)
@limiter.limit(ai_route_rate_limit, key_func=tenant_aware_key)
def enqueue_matter_summary_regenerate_job(
    request: Request,
    matter_id: str,
    background_tasks: BackgroundTasks,
    context: AIGenerator,
    session: DbSession,
) -> AsyncAiJobRecord:
    _load_accessible_matter(
        session,
        context=context,
        matter_id=matter_id,
        require_operational=False,
    )
    job, deduplicated = enqueue_async_ai_job(
        session,
        context=context,
        kind="matter_summary_regenerate",
        matter_id=matter_id,
        resource_id=matter_id,
        payload={"matter_id": matter_id},
    )
    _dispatch_enqueued_ai_job(
        session=session,
        background_tasks=background_tasks,
        job_id=job.id,
        job_status=job.status,
        deduplicated=deduplicated,
    )
    return to_async_ai_job_record(job, deduplicated=deduplicated)


@router.post(
    "/cause-lists/official/auto-sync/async",
    response_model=AsyncAiJobRecord,
    status_code=status.HTTP_202_ACCEPTED,
    summary="Queue automated official cause list sync across Indian courts",
)
def enqueue_official_cause_list_auto_sync_job(
    payload: OfficialCauseListAutoSyncRequest,
    background_tasks: BackgroundTasks,
    context: CauseListEditor,
    session: DbSession,
) -> AsyncAiJobRecord:
    job, deduplicated = enqueue_async_ai_job(
        session,
        context=context,
        kind="official_cause_list_sync",
        resource_id=f"auto:{payload.listing_date.isoformat()}",
        payload={"mode": "auto_sync", "request": payload.model_dump(mode="json")},
    )
    _dispatch_enqueued_ai_job(
        session=session,
        background_tasks=background_tasks,
        job_id=job.id,
        job_status=job.status,
        deduplicated=deduplicated,
    )
    return to_async_ai_job_record(job, deduplicated=deduplicated)


@router.post(
    "/cause-lists/official/sync/async",
    response_model=AsyncAiJobRecord,
    status_code=status.HTTP_202_ACCEPTED,
    summary="Queue single-court official cause list sync",
)
def enqueue_official_cause_list_sync_job(
    payload: OfficialCauseListSyncRequest,
    background_tasks: BackgroundTasks,
    context: CauseListEditor,
    session: DbSession,
) -> AsyncAiJobRecord:
    job, deduplicated = enqueue_async_ai_job(
        session,
        context=context,
        kind="official_cause_list_sync",
        resource_id=f"single:{payload.court_name[:40]}",
        payload={"mode": "single", "request": payload.model_dump(mode="json")},
    )
    _dispatch_enqueued_ai_job(
        session=session,
        background_tasks=background_tasks,
        job_id=job.id,
        job_status=job.status,
        deduplicated=deduplicated,
    )
    return to_async_ai_job_record(job, deduplicated=deduplicated)


@router.post(
    "/ip/registry/sync-official-feeds/async",
    response_model=AsyncAiJobRecord,
    status_code=status.HTTP_202_ACCEPTED,
    summary="Queue official IP India registers and GI journal sync",
)
def enqueue_ip_official_feeds_sync_job(
    payload: IpOfficialFeedsSyncRequest,
    background_tasks: BackgroundTasks,
    context: IpRegistrySyncer,
    session: DbSession,
) -> AsyncAiJobRecord:
    job, deduplicated = enqueue_async_ai_job(
        session,
        context=context,
        kind="ip_official_feeds_sync",
        resource_id="ip-official-feeds",
        payload={"request": payload.model_dump(mode="json")},
    )
    _dispatch_enqueued_ai_job(
        session=session,
        background_tasks=background_tasks,
        job_id=job.id,
        job_status=job.status,
        deduplicated=deduplicated,
    )
    return to_async_ai_job_record(job, deduplicated=deduplicated)


@router.post(
    "/statutes/legal-updates/sources/{source_key}/sync/async",
    response_model=AsyncAiJobRecord,
    status_code=status.HTTP_202_ACCEPTED,
    summary="Queue legal updates sync for a configured source",
)
def enqueue_legal_update_source_sync_job(
    source_key: str,
    background_tasks: BackgroundTasks,
    context: LegalUpdateAdmin,
    session: DbSession,
    limit: int = Query(default=25, ge=1, le=100),
) -> AsyncAiJobRecord:
    job, deduplicated = enqueue_async_ai_job(
        session,
        context=context,
        kind="legal_update_source_sync",
        resource_id=source_key,
        payload={"source_key": source_key, "limit": limit},
    )
    _dispatch_enqueued_ai_job(
        session=session,
        background_tasks=background_tasks,
        job_id=job.id,
        job_status=job.status,
        deduplicated=deduplicated,
    )
    return to_async_ai_job_record(job, deduplicated=deduplicated)


@router.post(
    "/case-tracking/bookmarks/{bookmark_id}/bulk-order-import/async",
    response_model=AsyncAiJobRecord,
    status_code=status.HTTP_202_ACCEPTED,
    summary="Queue bulk court order PDF import for a tracked case bookmark",
)
def enqueue_bulk_order_import_job(
    bookmark_id: str,
    background_tasks: BackgroundTasks,
    context: DocumentUploader,
    session: DbSession,
    payload: Annotated[BulkOrderImportStartRequest | None, Body()] = None,
    retry_job_id: str | None = Query(default=None),
) -> AsyncAiJobRecord:
    job, deduplicated = enqueue_async_ai_job(
        session,
        context=context,
        kind="bulk_order_import",
        resource_id=bookmark_id,
        payload={
            "bookmark_id": bookmark_id,
            "retry_job_id": retry_job_id,
            "request": payload.model_dump(mode="json") if payload is not None else None,
        },
    )
    _dispatch_enqueued_ai_job(
        session=session,
        background_tasks=background_tasks,
        job_id=job.id,
        job_status=job.status,
        deduplicated=deduplicated,
    )
    return to_async_ai_job_record(job, deduplicated=deduplicated)
