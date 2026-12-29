"""Bounded drain of queued research answers, intelligent reviews and audit exports.

The API queues these rows and returns 202. Production bills the API per
request, so work left running after the response gets CPU only while other
requests land on the same instance. The independent ``caseops-ai-jobs`` Cloud
Run job runs them instead: woken on create, with a per-minute scheduler as
the backstop. Every runner claims its row with an atomic compare-and-set, so
concurrent executions never run the same row twice.
"""

from __future__ import annotations

import time
from collections.abc import Callable
from datetime import UTC, datetime, timedelta

from sqlalchemy import and_, or_, select

from caseops_api.db.models import (
    AsyncAiJob,
    AuditExportJob,
    AuditExportJobStatus,
    Recommendation,
    ResearchAnswer,
)
from caseops_api.db.session import get_session_factory
from caseops_api.services import (
    async_ai_jobs,
    audit_exports,
    intelligent_reviews,
    research_answers,
)

MAX_BATCH = 10
# The job's task timeout is 600 s. New work is claimed only in the first
# 240 s, so a typical 50-105 s answer always finishes inside the execution.
CLAIM_WINDOW_SECONDS = 240.0
# Longer than the task timeout: a running review or export older than this
# has no live executor.
RUNNING_LEASE = timedelta(minutes=15)
QUEUED_STALE_AFTER = async_ai_jobs.QUEUED_STALE_AFTER

_SUCCESS = {
    "research_answer": {"answered", "abstained"},
    "intelligent_review": {"ready", "abstained"},
    "audit_export": {AuditExportJobStatus.COMPLETED},
    "async_ai_job": {"completed", "cancelled"},
}
_FAILED = {
    "research_answer": {"failed"},
    "intelligent_review": {"failed"},
    "audit_export": {AuditExportJobStatus.FAILED},
    "async_ai_job": {"failed"},
}


def _require_batch_limit(limit: int) -> None:
    if isinstance(limit, bool) or not isinstance(limit, int) or not 1 <= limit <= MAX_BATCH:
        raise ValueError(f"AI job batch size must be between 1 and {MAX_BATCH}.")


def _utc(value: datetime) -> datetime:
    return value.replace(tzinfo=UTC) if value.tzinfo is None else value.astimezone(UTC)


def recover_stale_ai_jobs(*, limit: int) -> int:
    """Settle rows whose executor is gone; each kind keeps its own semantics.

    Research answers use the same 10-minute rule as settle-on-read (failed,
    ``timed_out``). Reviews use the existing terminal-failure path. Exports
    become failed, which an explicit rerun may claim again. Durable async AI
    jobs settle as failed/``timed_out``.
    """
    _require_batch_limit(limit)
    now = datetime.now(UTC)
    recovered = 0
    # Queued rows by request time, running rows by claim time (RUN_LEASE).
    stale_answer = (research_answers._stale_research_filter(now),)
    with get_session_factory()() as session:
        answer_ids = list(
            session.scalars(
                select(ResearchAnswer.id)
                .where(*stale_answer)
                .order_by(ResearchAnswer.created_at.asc(), ResearchAnswer.id.asc())
                .limit(limit)
            )
        )
        session.rollback()
        for answer_id in answer_ids:
            answer = session.scalar(
                select(ResearchAnswer)
                .where(ResearchAnswer.id == answer_id, *stale_answer)
                .with_for_update(skip_locked=True)
            )
            if answer is None:
                session.rollback()
                continue
            # The same rule as settle-on-read: failed, timed_out.
            research_answers._settle_stale(session, answer)
            recovered += 1

        stale_review_filter = (
            Recommendation.type == "intelligent_review",
            or_(
                and_(
                    Recommendation.review_state == "running",
                    Recommendation.updated_at <= now - RUNNING_LEASE,
                ),
                and_(
                    Recommendation.review_state == "queued",
                    Recommendation.created_at <= now - QUEUED_STALE_AFTER,
                ),
            ),
        )
        review_ids = list(
            session.scalars(
                select(Recommendation.id)
                .where(*stale_review_filter)
                .order_by(Recommendation.updated_at.asc(), Recommendation.id.asc())
                .limit(limit)
            )
        )
        session.rollback()
        for review_id in review_ids:
            review = session.scalar(
                select(Recommendation)
                .where(
                    Recommendation.id == review_id,
                    *stale_review_filter,
                )
                .with_for_update(skip_locked=True)
            )
            if review is None:
                session.rollback()
                continue
            intelligent_reviews._mark_terminal_failure(
                session,
                review_id=review_id,
                state="failed",
                code="timed_out",
                detail="The review did not finish in time. No generated analysis was saved.",
            )
            recovered += 1

        stale_export_filter = (
            or_(
                and_(
                    AuditExportJob.status == AuditExportJobStatus.RUNNING,
                    AuditExportJob.started_at.is_not(None),
                    AuditExportJob.started_at <= now - RUNNING_LEASE,
                ),
                and_(
                    AuditExportJob.status == AuditExportJobStatus.PENDING,
                    AuditExportJob.created_at <= now - QUEUED_STALE_AFTER,
                ),
            ),
        )
        exports = list(
            session.scalars(
                select(AuditExportJob)
                .where(*stale_export_filter)
                .order_by(AuditExportJob.created_at.asc(), AuditExportJob.id.asc())
                .limit(limit)
                .with_for_update(skip_locked=True)
            )
        )
        for job in exports:
            job.status = AuditExportJobStatus.FAILED
            job.error = "The export did not finish in time."
            job.completed_at = now
        session.commit()
        recovered += len(exports)

        stale_async = (async_ai_jobs.stale_async_ai_job_filter(now),)
        async_ids = list(
            session.scalars(
                select(AsyncAiJob.id)
                .where(*stale_async)
                .order_by(AsyncAiJob.created_at.asc(), AsyncAiJob.id.asc())
                .limit(limit)
            )
        )
        session.rollback()
        for async_job_id in async_ids:
            async_job = session.scalar(
                select(AsyncAiJob)
                .where(AsyncAiJob.id == async_job_id, *stale_async)
                .with_for_update(skip_locked=True)
            )
            if async_job is None:
                session.rollback()
                continue
            async_ai_jobs.settle_stale_async_ai_job(session, async_job, now=now)
            recovered += 1
    return recovered


def _candidates(*, limit: int) -> list[tuple[datetime, str, str]]:
    """Collect runnable queued rows across all job kinds and fair-interleave them.

    Round-robin interleaving across job kinds prevents a backlog of older
    ``intelligent_review`` or ``audit_export`` rows from starving interactive
    ``async_ai_job`` work when ``--batch-size`` is small, while preserving
    oldest-first FIFO ordering within each kind.
    """
    now = datetime.now(UTC)
    per_kind_limit = max(limit, MAX_BATCH)
    with get_session_factory()() as session:
        buckets: list[list[tuple[datetime, str, str]]] = [
            [
                (_utc(created), "async_ai_job", row_id)
                for row_id, created in session.execute(
                    select(AsyncAiJob.id, AsyncAiJob.created_at)
                    .where(
                        AsyncAiJob.status == "queued",
                        AsyncAiJob.created_at > now - async_ai_jobs.QUEUED_STALE_AFTER,
                    )
                    .order_by(AsyncAiJob.created_at.asc(), AsyncAiJob.id.asc())
                    .limit(per_kind_limit)
                )
            ],
            [
                (_utc(created), "research_answer", row_id)
                for row_id, created in session.execute(
                    select(ResearchAnswer.id, ResearchAnswer.created_at)
                    .where(
                        ResearchAnswer.status == "queued",
                        ResearchAnswer.created_at > now - research_answers.STALE_AFTER,
                    )
                    .order_by(ResearchAnswer.created_at.asc(), ResearchAnswer.id.asc())
                    .limit(per_kind_limit)
                )
            ],
            [
                (_utc(created), "intelligent_review", row_id)
                for row_id, created in session.execute(
                    select(Recommendation.id, Recommendation.created_at)
                    .where(
                        Recommendation.type == "intelligent_review",
                        Recommendation.review_state == "queued",
                        Recommendation.created_at > now - QUEUED_STALE_AFTER,
                    )
                    .order_by(Recommendation.created_at.asc(), Recommendation.id.asc())
                    .limit(per_kind_limit)
                )
            ],
            [
                (_utc(created), "audit_export", row_id)
                for row_id, created in session.execute(
                    select(AuditExportJob.id, AuditExportJob.created_at)
                    .where(
                        AuditExportJob.status == AuditExportJobStatus.PENDING,
                        AuditExportJob.created_at > now - QUEUED_STALE_AFTER,
                    )
                    .order_by(AuditExportJob.created_at.asc(), AuditExportJob.id.asc())
                    .limit(per_kind_limit)
                )
            ],
        ]
    active_buckets = [bucket for bucket in buckets if bucket]
    # Order active buckets by each bucket's oldest pending job so oldest-first
    # fairness holds globally while every active kind still receives turns.
    active_buckets.sort(key=lambda bucket: (bucket[0][0], bucket[0][1], bucket[0][2]))
    interleaved: list[tuple[datetime, str, str]] = []
    index = 0
    while active_buckets:
        next_round: list[list[tuple[datetime, str, str]]] = []
        for bucket in active_buckets:
            if index < len(bucket):
                interleaved.append(bucket[index])
                if index + 1 < len(bucket):
                    next_round.append(bucket)
        active_buckets = next_round
        index += 1
    return interleaved


def _state(kind: str, row_id: str) -> str | None:
    with get_session_factory()() as session:
        if kind == "research_answer":
            return session.scalar(select(ResearchAnswer.status).where(ResearchAnswer.id == row_id))
        if kind == "intelligent_review":
            return session.scalar(
                select(Recommendation.review_state).where(Recommendation.id == row_id)
            )
        if kind == "async_ai_job":
            return session.scalar(select(AsyncAiJob.status).where(AsyncAiJob.id == row_id))
        return session.scalar(select(AuditExportJob.status).where(AuditExportJob.id == row_id))


def _runners() -> dict[str, Callable[[str], bool]]:
    return {
        "research_answer": research_answers.run_research_answer_job,
        "intelligent_review": intelligent_reviews.run_intelligent_review_job,
        "audit_export": audit_exports.run_export_job,
        "async_ai_job": async_ai_jobs.run_async_ai_job,
    }


def drain_ai_jobs(
    *,
    limit: int,
    outcomes: dict[str, int] | None = None,
    clock: Callable[[], float] = time.monotonic,
) -> int:
    """Run up to ``limit`` queued rows, fair-interleaved across job kinds."""
    _require_batch_limit(limit)
    started = clock()
    runners = _runners()
    attempted = 0
    for _created, kind, row_id in _candidates(limit=limit):
        if attempted >= limit:
            break
        if clock() - started >= CLAIM_WINDOW_SECONDS:
            break
        if not runners[kind](row_id):
            continue
        attempted += 1
        if outcomes is not None:
            state = _state(kind, row_id)
            key = (
                "completed" if state in _SUCCESS[kind]
                else "failed" if state in _FAILED[kind]
                else "unfinalized"
            )
            outcomes[key] = outcomes.get(key, 0) + 1
    return attempted


__all__ = [
    "CLAIM_WINDOW_SECONDS",
    "QUEUED_STALE_AFTER",
    "RUNNING_LEASE",
    "drain_ai_jobs",
    "recover_stale_ai_jobs",
]
