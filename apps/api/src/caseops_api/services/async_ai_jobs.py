"""Durable tenant-scoped async job ledger & executor for long-running AI and sync work.

Architecture:
    API route validates auth/capabilities/inputs, enqueues (or deduplicates) an
    ``AsyncAiJob`` row in PostgreSQL, commits, and calls ``dispatch_ai_job(...)``
    before returning ``202 Accepted`` in <500 ms.

    Production executes the row inside the independent ``caseops-ai-jobs`` Cloud
    Run Job (600 s task timeout, woken immediately on create with a scheduler
    backstop). Local/test runtimes run the same ``run_async_ai_job`` runner via
    FastAPI ``BackgroundTasks`` (strictly refused in non-local envs).

    Every execution uses an atomic compare-and-set claim (``status='queued' ->
    'running'``), restores the requester's ``no_paid_providers`` marker, reloads
    and re-authorizes the actor's ``SessionContext``, writes real progress
    heartbeats on short independent commits, checks for user cancellation, and
    settles stale leases both in ``recover_stale_ai_jobs`` and on read.
"""

from __future__ import annotations

import hashlib
import json
import logging
from collections.abc import Callable
from datetime import UTC, datetime, timedelta
from typing import Any

from fastapi import HTTPException, status
from sqlalchemy import and_, or_, select, update
from sqlalchemy.orm import Session

from caseops_api.core.automated_test_context import (
    paid_providers_blocked_for_request,
    restored_no_paid_marker,
)
from caseops_api.core.redaction import redact_provider_error
from caseops_api.db.models import (
    AsyncAiJob,
    Company,
    CompanyMembership,
    Matter,
    User,
)
from caseops_api.db.session import get_session_factory
from caseops_api.schemas.async_ai_jobs import (
    AsyncAiJobKind,
    AsyncAiJobListResponse,
    AsyncAiJobRecord,
)
from caseops_api.services.capabilities import membership_has_capability
from caseops_api.services.matter_access import assert_access, can_access
from caseops_api.services.session_context import SessionContext

logger = logging.getLogger(__name__)

SUPPORTED_ASYNC_JOB_KINDS: frozenset[str] = frozenset({
    "recommendation_generate",
    "draft_generate",
    "hearing_pack_generate",
    "matter_file_qa",
    "contract_clauses_extract",
    "contract_obligations_extract",
    "contract_playbook_compare",
    "brief_analysis",
    "matter_summary_regenerate",
    "official_cause_list_sync",
    "ip_official_feeds_sync",
    "legal_update_source_sync",
    "bulk_order_import",
})

ACTIVE_JOB_STATUSES: frozenset[str] = frozenset({"queued", "running"})
TERMINAL_JOB_STATUSES: frozenset[str] = frozenset({"completed", "failed", "cancelled"})

# Mirrors research_answers.py / ai_jobs.py lease semantics so an orphaned row
# can never trap a polling client indefinitely.
QUEUED_STALE_AFTER = timedelta(minutes=10)
RUNNING_LEASE = timedelta(minutes=15)

ProgressCallback = Callable[[str, int, str], None]

_DEFAULT_QUEUED_LABELS: dict[str, str] = {
    "recommendation_generate": "Queued for grounded legal recommendation",
    "draft_generate": "Queued for grounded draft generation",
    "hearing_pack_generate": "Queued for hearing pack assembly",
    "matter_file_qa": "Queued for matter file analysis",
    "contract_clauses_extract": "Queued for contract clause extraction",
    "contract_obligations_extract": "Queued for contract obligation extraction",
    "contract_playbook_compare": "Queued for playbook comparison",
    "brief_analysis": "Queued for opposing brief citation audit",
    "matter_summary_regenerate": "Queued for executive matter summary",
    "official_cause_list_sync": "Queued for official cause list sync",
    "ip_official_feeds_sync": "Queued for official IP India feed sync",
    "legal_update_source_sync": "Queued for legal update source sync",
    "bulk_order_import": "Queued for bulk court order PDF import",
}


def _utc(value: datetime) -> datetime:
    return value.replace(tzinfo=UTC) if value.tzinfo is None else value.astimezone(UTC)


def _canonical_json(value: object) -> str:
    return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=True, default=str)


def _dedupe_key(
    *,
    company_id: str,
    kind: str,
    resource_id: str | None,
    payload: dict[str, Any],
) -> str:
    raw = _canonical_json({
        "company_id": company_id,
        "kind": kind,
        "resource_id": resource_id or "",
        "payload": payload,
    })
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


def stale_async_ai_job_filter(now: datetime) -> Any:
    """SQL predicate matching rows whose executor never claimed or lost its lease."""
    return or_(
        and_(
            AsyncAiJob.status == "queued",
            AsyncAiJob.created_at <= now - QUEUED_STALE_AFTER,
        ),
        and_(
            AsyncAiJob.status == "running",
            AsyncAiJob.updated_at <= now - RUNNING_LEASE,
        ),
    )


def _is_stale(job: AsyncAiJob, now: datetime) -> bool:
    if job.status == "queued":
        return _utc(job.created_at) <= now - QUEUED_STALE_AFTER
    if job.status == "running":
        return _utc(job.updated_at) <= now - RUNNING_LEASE
    return False


def settle_stale_async_ai_job(
    session: Session, job: AsyncAiJob, *, now: datetime | None = None
) -> None:
    ts = now or datetime.now(UTC)
    job.status = "failed"
    job.progress_stage = "failed"
    job.stage_label = "Background job timed out before completion"
    job.error_http_status = status.HTTP_504_GATEWAY_TIMEOUT
    job.error_code = "timed_out"
    job.error_problem_type = "job_timed_out"
    job.error_detail = (
        "This background operation did not finish within the worker time limit. "
        "No partial output was saved. Try running it again."
    )
    job.updated_at = ts
    job.completed_at = ts
    session.commit()


def _parse_result(raw: str | None) -> dict[str, Any] | None:
    if not raw:
        return None
    try:
        parsed = json.loads(raw)
    except (TypeError, json.JSONDecodeError):
        return None
    return parsed if isinstance(parsed, dict) else None


def to_async_ai_job_record(job: AsyncAiJob, *, deduplicated: bool = False) -> AsyncAiJobRecord:
    return AsyncAiJobRecord(
        id=job.id,
        company_id=job.company_id,
        matter_id=job.matter_id,
        created_by_membership_id=job.created_by_membership_id,
        kind=job.kind,  # type: ignore[arg-type]
        resource_id=job.resource_id,
        status=job.status,  # type: ignore[arg-type]
        progress_stage=job.progress_stage,
        progress_pct=job.progress_pct,
        stage_label=job.stage_label,
        result_resource_type=job.result_resource_type,
        result_resource_id=job.result_resource_id,
        result=_parse_result(job.result_json),
        error_http_status=job.error_http_status,
        error_code=job.error_code,
        error_problem_type=job.error_problem_type,
        error_detail=job.error_detail,
        attempt_count=job.attempt_count,
        deduplicated=deduplicated,
        created_at=job.created_at,
        started_at=job.started_at,
        updated_at=job.updated_at,
        completed_at=job.completed_at,
    )


def _load_context_for_worker(session: Session, membership_id: str) -> SessionContext:
    membership = session.get(CompanyMembership, membership_id)
    if membership is None or not membership.is_active:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Job requester membership is no longer active.",
        )
    company = session.get(Company, membership.company_id)
    user = session.get(User, membership.user_id)
    if company is None or user is None or not user.is_active:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Job requester account is no longer active.",
        )
    return SessionContext(company=company, membership=membership, user=user)


def _assert_job_visible(session: Session, *, context: SessionContext, job: AsyncAiJob) -> None:
    if job.company_id != context.company.id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="AI job not found.")
    if job.matter_id:
        matter = session.scalar(
            select(Matter).where(
                Matter.id == job.matter_id,
                Matter.company_id == context.company.id,
            )
        )
        if matter is not None:
            assert_access(session, context=context, matter=matter)


def enqueue_async_ai_job(
    session: Session,
    *,
    context: SessionContext,
    kind: AsyncAiJobKind,
    payload: dict[str, Any],
    matter_id: str | None = None,
    resource_id: str | None = None,
    stage_label: str | None = None,
    dedupe: bool = True,
) -> tuple[AsyncAiJob, bool]:
    """Commit a durable queued ``AsyncAiJob`` (or return an existing active duplicate).

    Returns ``(job, deduplicated)``. Commits the transaction before returning so
    the caller can immediately wake ``caseops-ai-jobs`` via ``dispatch_ai_job``.
    """
    if kind not in SUPPORTED_ASYNC_JOB_KINDS:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Unsupported async AI job kind: {kind!r}.",
        )
    key = _dedupe_key(
        company_id=context.company.id,
        kind=kind,
        resource_id=resource_id or matter_id,
        payload=payload,
    )
    now = datetime.now(UTC)
    if dedupe:
        existing = session.scalar(
            select(AsyncAiJob)
            .where(
                AsyncAiJob.company_id == context.company.id,
                AsyncAiJob.dedupe_key == key,
                AsyncAiJob.status.in_(tuple(ACTIVE_JOB_STATUSES)),
            )
            .order_by(AsyncAiJob.created_at.desc())
        )
        if existing is not None:
            if _is_stale(existing, now):
                settle_stale_async_ai_job(session, existing, now=now)
            else:
                session.commit()
                return existing, True

    from caseops_api.services.paid_provider_safety import is_automated_qa_bot_company_slug

    job = AsyncAiJob(
        company_id=context.company.id,
        matter_id=matter_id,
        created_by_membership_id=context.membership.id,
        kind=kind,
        resource_id=resource_id or matter_id,
        dedupe_key=key,
        status="queued",
        progress_stage="queued",
        progress_pct=5,
        stage_label=(stage_label or _DEFAULT_QUEUED_LABELS.get(kind, "Queued"))[:240],
        request_payload_json=_canonical_json(payload),
        no_paid_providers=(
            paid_providers_blocked_for_request()
            or is_automated_qa_bot_company_slug(context.company.slug)
        ),
        attempt_count=0,
        created_at=now,
        updated_at=now,
    )
    session.add(job)
    session.commit()
    session.refresh(job)
    return job, False


def get_async_ai_job(
    session: Session,
    *,
    context: SessionContext,
    job_id: str,
) -> AsyncAiJobRecord:
    job = session.scalar(
        select(AsyncAiJob).where(
            AsyncAiJob.id == job_id,
            AsyncAiJob.company_id == context.company.id,
        )
    )
    if job is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="AI job not found.")
    _assert_job_visible(session, context=context, job=job)
    now = datetime.now(UTC)
    if _is_stale(job, now):
        locked = session.scalar(
            select(AsyncAiJob)
            .where(AsyncAiJob.id == job.id, stale_async_ai_job_filter(now))
            .with_for_update(skip_locked=True)
        )
        if locked is not None:
            settle_stale_async_ai_job(session, locked, now=now)
            job = locked
        else:
            session.rollback()
            refreshed = session.get(AsyncAiJob, job_id)
            if refreshed is not None:
                job = refreshed
    return to_async_ai_job_record(job)


def list_async_ai_jobs(
    session: Session,
    *,
    context: SessionContext,
    matter_id: str | None = None,
    kind: str | None = None,
    resource_id: str | None = None,
    active_only: bool = False,
    limit: int = 20,
) -> AsyncAiJobListResponse:
    clamped = max(1, min(limit, 50))
    if matter_id:
        matter = session.scalar(
            select(Matter).where(
                Matter.id == matter_id,
                Matter.company_id == context.company.id,
            )
        )
        if matter is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Matter not found.")
        assert_access(session, context=context, matter=matter)

    stmt = select(AsyncAiJob).where(AsyncAiJob.company_id == context.company.id)
    if matter_id:
        stmt = stmt.where(AsyncAiJob.matter_id == matter_id)
    if kind:
        stmt = stmt.where(AsyncAiJob.kind == kind)
    if resource_id:
        stmt = stmt.where(AsyncAiJob.resource_id == resource_id)
    if active_only:
        stmt = stmt.where(AsyncAiJob.status.in_(tuple(ACTIVE_JOB_STATUSES)))
    stmt = stmt.order_by(AsyncAiJob.created_at.desc(), AsyncAiJob.id.desc()).limit(clamped)
    rows = list(session.scalars(stmt))

    now = datetime.now(UTC)
    visible: list[AsyncAiJobRecord] = []
    matter_cache: dict[str, bool] = {}
    for row in rows:
        if row.matter_id and not matter_id:
            allowed = matter_cache.get(row.matter_id)
            if allowed is None:
                matter_obj = session.get(Matter, row.matter_id)
                allowed = (
                    matter_obj is None
                    or matter_obj.company_id == context.company.id
                    and can_access(session, context=context, matter=matter_obj)
                )
                matter_cache[row.matter_id] = allowed
            if not allowed:
                continue
        if _is_stale(row, now):
            settle_stale_async_ai_job(session, row, now=now)
            if active_only:
                continue
        visible.append(to_async_ai_job_record(row))
    return AsyncAiJobListResponse(jobs=visible)


def cancel_async_ai_job(
    session: Session,
    *,
    context: SessionContext,
    job_id: str,
) -> AsyncAiJobRecord:
    job = session.scalar(
        select(AsyncAiJob)
        .where(AsyncAiJob.id == job_id, AsyncAiJob.company_id == context.company.id)
        .with_for_update()
    )
    if job is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="AI job not found.")
    _assert_job_visible(session, context=context, job=job)
    is_admin_or_partner = context.membership.role in {"owner", "admin", "partner"}
    if job.created_by_membership_id != context.membership.id and not is_admin_or_partner:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only the job requester or a firm admin/partner can cancel this job.",
        )
    if job.status in ACTIVE_JOB_STATUSES:
        now = datetime.now(UTC)
        job.status = "cancelled"
        job.progress_stage = "cancelled"
        job.stage_label = "Cancelled by user"
        job.error_code = "cancelled"
        job.error_detail = "Cancelled before completion."
        job.updated_at = now
        job.completed_at = now
        session.commit()
        session.refresh(job)
    return to_async_ai_job_record(job)


def _update_progress(job_id: str, stage: str, pct: int, label: str) -> None:
    """Write a short heartbeat/progress update without touching the caller's session."""
    clamped_pct = max(0, min(100, int(pct)))
    now = datetime.now(UTC)
    try:
        with get_session_factory()() as progress_session:
            progress_session.execute(
                update(AsyncAiJob)
                .where(AsyncAiJob.id == job_id, AsyncAiJob.status == "running")
                .values(
                    progress_stage=stage[:48],
                    progress_pct=clamped_pct,
                    stage_label=label[:240],
                    updated_at=now,
                )
            )
            progress_session.commit()
    except Exception:  # noqa: BLE001
        logger.debug("async_ai_jobs progress update skipped for job=%s", job_id)


def _is_cancelled(job_id: str) -> bool:
    with get_session_factory()() as check_session:
        current = check_session.scalar(
            select(AsyncAiJob.status).where(AsyncAiJob.id == job_id)
        )
        return current == "cancelled"


def _classify_http_exception(exc: HTTPException) -> tuple[int, str, str | None, str]:
    status_code = exc.status_code
    problem_type: str | None = None
    raw_detail = exc.detail
    if isinstance(raw_detail, dict):
        problem_type = (
            str(raw_detail.get("problem_type") or raw_detail.get("type") or "") or None
        )
        message = str(
            raw_detail.get("detail")
            or raw_detail.get("message")
            or raw_detail.get("title")
            or "The background operation could not be completed."
        )
    else:
        message = str(raw_detail or "The background operation could not be completed.")
    lower = message.lower()
    if problem_type == "llm_quota_exhausted" or "quota" in lower or status_code == 429:
        problem_type = problem_type or "llm_quota_exhausted"
        code = "quota_exhausted" if "quota" in lower else "rate_limited"
    elif status_code == 422:
        code = "unsafe_output" if "unsupported wording" in lower else "needs_grounding"
    elif status_code == 409:
        code = "conflict"
    elif status_code in (401, 403):
        code = "access_revoked"
    elif status_code == 404:
        code = "not_found"
    elif status_code == 504:
        code = "timed_out"
    elif status_code in (502, 503):
        code = "provider_unavailable"
    elif status_code == 400:
        code = "validation_error"
    else:
        code = "internal_error"
    safe_detail = redact_provider_error(message)[:2000]
    return status_code, code, problem_type, safe_detail


def _require_worker_capability(
    session: Session,
    context: SessionContext,
    capability: str,
) -> None:
    if not membership_has_capability(session, context.membership, capability):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"Current permissions no longer include {capability!r}.",
        )


def _execute_kind(
    session: Session,
    *,
    context: SessionContext,
    job: AsyncAiJob,
    payload: dict[str, Any],
    report: ProgressCallback,
) -> tuple[str | None, str | None, dict[str, Any]]:
    kind = job.kind

    if kind == "recommendation_generate":
        from caseops_api.api.routes.recommendations import _recommendation_record
        from caseops_api.services.recommendations import generate_recommendation

        _require_worker_capability(session, context, "recommendations:generate")
        rec_type = str(payload["type"])
        if rec_type == "litigation_strategy":
            _require_worker_capability(session, context, "strategy:generate")
        matter_id = str(payload["matter_id"])
        report("gathering_sources", 30, "Retrieving verified authorities and matter context…")
        recommendation = generate_recommendation(
            session,
            context=context,
            matter_id=matter_id,
            rec_type=rec_type,
            recommendation_context=payload.get("recommendation_context"),
            custom_goal=payload.get("custom_goal"),
            lawyer_thinking=payload.get("lawyer_thinking"),
            progress_callback=report,
        )
        record = _recommendation_record(recommendation)
        return (
            "recommendation",
            recommendation.id,
            record.model_dump(mode="json"),
        )

    if kind == "draft_generate":
        from caseops_api.schemas.drafts import DraftRecord
        from caseops_api.services.drafting import generate_draft_version, load_draft_record

        _require_worker_capability(session, context, "drafts:generate")
        report("gathering_sources", 30, "Gathering matter facts and grounding authorities…")
        draft = generate_draft_version(
            session,
            context=context,
            matter_id=str(payload["matter_id"]),
            draft_id=str(payload["draft_id"]),
            focus_note=payload.get("focus_note"),
            template_key=payload.get("template_key"),
            court_profile_key=payload.get("court_profile"),
        )
        report("saving", 90, "Finalizing generated draft version…")
        record = DraftRecord.model_validate(load_draft_record(draft))
        return ("draft", draft.id, record.model_dump(mode="json"))

    if kind == "hearing_pack_generate":
        from caseops_api.schemas.hearing_packs import HearingPackRecord
        from caseops_api.services.hearing_packs import generate_hearing_pack

        _require_worker_capability(session, context, "hearing_packs:generate")
        report("gathering_sources", 35, "Assembling hearing orders, authorities and brief notes…")
        pack = generate_hearing_pack(
            session,
            context=context,
            matter_id=str(payload["matter_id"]),
            hearing_id=payload.get("hearing_id"),
        )
        record = HearingPackRecord.model_validate(pack)
        return ("hearing_pack", pack.id, record.model_dump(mode="json"))

    if kind == "matter_file_qa":
        from caseops_api.schemas.matter_file_qa import MatterFileQARequest
        from caseops_api.services.matter_file_qa import ask_matter_file_question

        _require_worker_capability(session, context, "ai:generate")
        report("gathering_sources", 35, "Indexing permitted matter documents and chunks…")
        req = MatterFileQARequest.model_validate(payload["request"])
        response = ask_matter_file_question(
            session,
            context=context,
            matter_id=str(payload["matter_id"]),
            payload=req,
        )
        return ("matter_file_qa", None, response.model_dump(mode="json"))

    if kind == "contract_clauses_extract":
        from caseops_api.schemas.contracts import (
            ClauseExtractionResponse,
            PartyClauseExtractionRequest,
        )
        from caseops_api.services.contract_ai_phase import run_contract_ai_operation
        from caseops_api.services.contract_intelligence import (
            extract_clauses,
            extract_party_clauses,
        )

        contract_id = str(payload["contract_id"])
        party_request = payload.get("party_request")
        worker_member_id = context.membership.id
        report("generating", 45, "Extracting and classifying contract clauses…")
        if isinstance(party_request, dict):
            _require_worker_capability(session, context, "ai:generate")
            party_payload = PartyClauseExtractionRequest.model_validate(party_request)
            party_result = run_contract_ai_operation(
                session,
                context=context,
                contract_id=contract_id,
                capability="ai:generate",
                authenticate=lambda auth_session: _load_context_for_worker(
                    auth_session, worker_member_id
                ),
                operation=extract_party_clauses,
                arguments={"payload": party_payload},
            )
            return ("contract_party_clauses", contract_id, party_result.model_dump(mode="json"))
        _require_worker_capability(session, context, "contracts:edit")
        result = run_contract_ai_operation(
            session,
            context=context,
            contract_id=contract_id,
            capability="contracts:edit",
            authenticate=lambda auth_session: _load_context_for_worker(
                auth_session, worker_member_id
            ),
            operation=extract_clauses,
        )
        response = ClauseExtractionResponse(
            contract_id=result.contract_id,
            inserted=result.inserted,
            removed=result.removed,
            provider=result.provider,
            model=result.model,
        )
        return ("contract_clauses", contract_id, response.model_dump(mode="json"))

    if kind == "contract_obligations_extract":
        from caseops_api.schemas.contracts import ObligationExtractionResponse
        from caseops_api.services.contract_ai_phase import run_contract_ai_operation
        from caseops_api.services.contract_intelligence import extract_obligations

        _require_worker_capability(session, context, "contracts:edit")
        contract_id = str(payload["contract_id"])
        worker_member_id = context.membership.id
        report("generating", 45, "Extracting contract obligations and deadlines…")
        result = run_contract_ai_operation(
            session,
            context=context,
            contract_id=contract_id,
            capability="contracts:edit",
            authenticate=lambda auth_session: _load_context_for_worker(
                auth_session, worker_member_id
            ),
            operation=extract_obligations,
        )
        response = ObligationExtractionResponse(
            contract_id=result.contract_id,
            inserted=result.inserted,
            removed=result.removed,
            provider=result.provider,
            model=result.model,
        )
        return ("contract_obligations", contract_id, response.model_dump(mode="json"))

    if kind == "contract_playbook_compare":
        from caseops_api.schemas.contracts import (
            PlaybookComparisonFindingRecord,
            PlaybookComparisonResponse,
        )
        from caseops_api.services.contract_ai_phase import run_contract_ai_operation
        from caseops_api.services.contract_intelligence import compare_playbook

        _require_worker_capability(session, context, "ai:generate")
        contract_id = str(payload["contract_id"])
        worker_member_id = context.membership.id
        report("generating", 45, "Comparing contract clauses against playbook rules…")
        result = run_contract_ai_operation(
            session,
            context=context,
            contract_id=contract_id,
            capability="ai:generate",
            authenticate=lambda auth_session: _load_context_for_worker(
                auth_session, worker_member_id
            ),
            operation=compare_playbook,
        )
        response = PlaybookComparisonResponse(
            contract_id=result.contract_id,
            findings=[
                PlaybookComparisonFindingRecord(**finding.model_dump())
                for finding in result.findings
            ],
            provider=result.provider,
            model=result.model,
        )
        return ("contract_playbook_compare", contract_id, response.model_dump(mode="json"))

    if kind == "brief_analysis":
        from caseops_api.schemas.brief_analysis import BriefAnalysisRequest
        from caseops_api.services.brief_analysis import analyze_opposing_brief

        _require_worker_capability(session, context, "authorities:search")
        report("gathering_sources", 35, "Auditing brief citations and counter-authorities…")
        req = BriefAnalysisRequest.model_validate(payload["request"])
        response = analyze_opposing_brief(session, context=context, payload=req)
        return ("brief_analysis", None, response.model_dump(mode="json"))

    if kind == "matter_summary_regenerate":
        from caseops_api.services.matter_summary import generate_matter_summary

        _require_worker_capability(session, context, "ai:generate")
        matter_id = str(payload["matter_id"])
        report("generating", 45, "Generating executive summary from matter record…")
        summary = generate_matter_summary(
            session,
            context=context,
            matter_id=matter_id,
            force_refresh=True,
        )
        return ("matter_summary", matter_id, summary.model_dump(mode="json"))

    if kind == "official_cause_list_sync":
        from caseops_api.schemas.cause_lists import (
            OfficialCauseListAutoSyncRequest,
            OfficialCauseListSyncRequest,
        )
        from caseops_api.services.official_cause_lists import (
            auto_sync_official_cause_lists,
            sync_official_cause_list,
        )

        _require_worker_capability(session, context, "matters:write")
        mode = str(payload.get("mode") or "auto_sync")
        report("gathering_sources", 40, "Fetching official court cause lists…")
        if mode == "single":
            req = OfficialCauseListSyncRequest.model_validate(payload["request"])
            record = sync_official_cause_list(session, context=context, payload=req)
            return ("official_cause_list_snapshot", record.id, record.model_dump(mode="json"))
        req = OfficialCauseListAutoSyncRequest.model_validate(payload["request"])
        response = auto_sync_official_cause_lists(session, context=context, payload=req)
        return ("official_cause_list_auto_sync", None, response.model_dump(mode="json"))

    if kind == "ip_official_feeds_sync":
        from caseops_api.schemas.ip_registry import IpOfficialFeedsSyncRequest
        from caseops_api.services.all_india_ip_registry import sync_official_ip_india_feeds

        _require_worker_capability(session, context, "ip:registry_sync")
        report("gathering_sources", 40, "Syncing official IP India registers and journals…")
        req = IpOfficialFeedsSyncRequest.model_validate(payload["request"])
        response = sync_official_ip_india_feeds(session, context=context, payload=req)
        return ("ip_official_feeds_sync", None, response.model_dump(mode="json"))

    if kind == "legal_update_source_sync":
        from caseops_api.services.statutes_catalog import sync_legal_update_source

        _require_worker_capability(session, context, "notifications:manage")
        source_key = str(payload["source_key"])
        limit = int(payload.get("limit", 25))
        report("gathering_sources", 40, f"Syncing legal updates from {source_key}…")
        record = sync_legal_update_source(
            session,
            source_key=source_key,
            limit=limit,
            context=context,
        )
        return ("legal_update_source_run", record.id, record.model_dump(mode="json"))

    if kind == "bulk_order_import":
        from caseops_api.schemas.case_tracking import BulkOrderImportStartRequest
        from caseops_api.services.bulk_order_imports import (
            retry_failed_bulk_order_import,
            start_bulk_order_import,
        )

        _require_worker_capability(session, context, "documents:upload")
        bookmark_id = str(payload["bookmark_id"])
        retry_job_id = payload.get("retry_job_id")
        report("gathering_sources", 40, "Downloading and scanning court orders…")
        if retry_job_id:
            record = retry_failed_bulk_order_import(
                session,
                context=context,
                bookmark_id=bookmark_id,
                job_id=str(retry_job_id),
            )
        else:
            req_data = payload.get("request")
            req = (
                BulkOrderImportStartRequest.model_validate(req_data)
                if isinstance(req_data, dict)
                else None
            )
            record = start_bulk_order_import(
                session,
                context=context,
                bookmark_id=bookmark_id,
                payload=req,
            )
        return ("bulk_order_import_job", record.id, record.model_dump(mode="json"))

    raise HTTPException(
        status_code=status.HTTP_400_BAD_REQUEST,
        detail=f"Unsupported async AI job kind: {kind!r}.",
    )


def run_async_ai_job(job_id: str) -> bool:
    """Atomically claim and execute one queued ``AsyncAiJob`` outside HTTP timeouts."""
    now = datetime.now(UTC)
    with get_session_factory()() as claim_session:
        claimed = claim_session.execute(
            update(AsyncAiJob)
            .where(AsyncAiJob.id == job_id, AsyncAiJob.status == "queued")
            .values(
                status="running",
                progress_stage="validating",
                progress_pct=15,
                stage_label="Starting background processing…",
                started_at=now,
                updated_at=now,
                attempt_count=AsyncAiJob.attempt_count + 1,
            )
        )
        claim_session.commit()
        if (claimed.rowcount or 0) != 1:
            return False

    outcome: tuple[str | None, str | None, dict[str, Any]] | None = None
    failure: tuple[int, str, str | None, str] | None = None

    with get_session_factory()() as session:
        job = session.get(AsyncAiJob, job_id)
        if job is None or job.status != "running":
            return False
        from caseops_api.services.paid_provider_safety import is_automated_qa_bot_company_id

        job_kind = job.kind
        membership_id = job.created_by_membership_id
        no_paid_marker = bool(job.no_paid_providers) or is_automated_qa_bot_company_id(
            session, job.company_id
        )
        try:
            payload = json.loads(job.request_payload_json or "{}")
            if not isinstance(payload, dict):
                payload = {}
        except json.JSONDecodeError:
            payload = {}

        def _report(stage: str, pct: int, label: str) -> None:
            _update_progress(job_id, stage, pct, label)

        try:
            if not membership_id:
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="Job requester membership is missing.",
                )
            with restored_no_paid_marker(no_paid_marker):
                context = _load_context_for_worker(session, membership_id)
                outcome = _execute_kind(
                    session,
                    context=context,
                    job=job,
                    payload=payload,
                    report=_report,
                )
            session.commit()
        except HTTPException as exc:
            session.rollback()
            failure = _classify_http_exception(exc)
        except Exception as exc:  # noqa: BLE001
            session.rollback()
            logger.exception("async_ai_jobs unexpected error job_id=%s kind=%s", job_id, job_kind)
            safe_detail = redact_provider_error(
                f"Background processing failed unexpectedly ({type(exc).__name__}). Try again."
            )[:2000]
            failure = (
                status.HTTP_500_INTERNAL_SERVER_ERROR,
                "internal_error",
                "internal_error",
                safe_detail,
            )

    if failure is not None:
        if _is_cancelled(job_id):
            return True
        http_status, err_code, problem_type, detail = failure
        finished = datetime.now(UTC)
        with get_session_factory()() as err_session:
            err_session.execute(
                update(AsyncAiJob)
                .where(AsyncAiJob.id == job_id, AsyncAiJob.status == "running")
                .values(
                    status="failed",
                    progress_stage="failed",
                    stage_label="Background job failed",
                    error_http_status=http_status,
                    error_code=err_code,
                    error_problem_type=problem_type,
                    error_detail=detail,
                    updated_at=finished,
                    completed_at=finished,
                )
            )
            err_session.commit()
        return True

    assert outcome is not None
    resource_type, resource_id, result_dict = outcome
    finished = datetime.now(UTC)
    serialized_result = json.dumps(result_dict, default=str)
    with get_session_factory()() as finish_session:
        finish_session.execute(
            update(AsyncAiJob)
            .where(AsyncAiJob.id == job_id, AsyncAiJob.status == "running")
            .values(
                status="completed",
                progress_stage="completed",
                progress_pct=100,
                stage_label="Completed",
                result_resource_type=resource_type,
                result_resource_id=resource_id,
                result_json=serialized_result,
                error_http_status=None,
                error_code=None,
                error_problem_type=None,
                error_detail=None,
                updated_at=finished,
                completed_at=finished,
            )
        )
        finish_session.commit()
    return True


__all__ = [
    "ACTIVE_JOB_STATUSES",
    "QUEUED_STALE_AFTER",
    "RUNNING_LEASE",
    "SUPPORTED_ASYNC_JOB_KINDS",
    "TERMINAL_JOB_STATUSES",
    "ProgressCallback",
    "cancel_async_ai_job",
    "enqueue_async_ai_job",
    "get_async_ai_job",
    "list_async_ai_jobs",
    "run_async_ai_job",
    "settle_stale_async_ai_job",
    "stale_async_ai_job_filter",
    "to_async_ai_job_record",
]
