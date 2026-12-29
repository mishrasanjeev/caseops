"""Wake the durable document queue without doing production work after a response."""

from __future__ import annotations

import asyncio
import functools
import logging
import re
from collections.abc import Callable

import anyio
import httpx
from fastapi import BackgroundTasks
from sqlalchemy.orm import Session

from caseops_api.core.settings import Settings, get_settings, is_non_local_env
from caseops_api.services.document_jobs import run_document_processing_job
from caseops_api.services.gcp_metadata import fetch_gcp_metadata_access_token
from caseops_api.services.matter_write_fence import require_read_only_upload_session

logger = logging.getLogger(__name__)
DISPATCH_BUDGET_SECONDS = 8.0
PROJECT_ID = re.compile(r"[a-z][a-z0-9-]{4,61}[a-z0-9]")


def ensure_local_rendition_processors_registered() -> None:
    """Register in-process OCR/translation processors for local runtimes only."""
    from caseops_api.services.document_rendition_pipeline import (
        register_rendition_processors,
    )

    register_rendition_processors()


async def _wake_cloud_run_queue(*, project: str, region: str, job: str) -> bool:
    try:
        # The deadline covers metadata and headers without SDK backoff or
        # detached transport continuing after returning to the caller.
        async with asyncio.timeout(DISPATCH_BUDGET_SECONDS):
            async with httpx.AsyncClient(
                timeout=DISPATCH_BUDGET_SECONDS, follow_redirects=False, trust_env=False,
            ) as transport:
                token = await fetch_gcp_metadata_access_token(transport)
                if token is None:
                    logger.warning(
                        "CASEOPS_DOCUMENT_DISPATCH metadata_token_unavailable "
                        "job=%s region=%s",
                        job,
                        region,
                    )
                    return False
                async with transport.stream(
                    "POST",
                    f"https://run.googleapis.com/v2/projects/{project}/locations/{region}"
                    f"/jobs/{job}:run",
                    headers={"Authorization": f"Bearer {token}"}, json={},
                ) as response:
                    # No overrides, polling, response body or mutation retry.
                    if response.status_code in {200, 202}:
                        return True
                    logger.warning(
                        "CASEOPS_DOCUMENT_DISPATCH wake_rejected job=%s region=%s "
                        "status_code=%s",
                        job,
                        region,
                        response.status_code,
                    )
                    return False
    except Exception as exc:
        # Admission is already durable. The bounded scheduled drain also wakes
        # this queue after a timeout, denied kick, or process crash.
        logger.warning(
            "CASEOPS_DOCUMENT_DISPATCH wake_failed job=%s region=%s error_type=%s",
            job,
            region,
            type(exc).__name__,
        )
        return False


def dispatch_document_processing_job(
    *,
    session: Session,
    background_tasks: BackgroundTasks,
    job_id: str,
) -> None:
    settings = get_settings()
    _dispatch_processing_job(
        session=session, background_tasks=background_tasks, job_id=job_id, settings=settings,
        mode=settings.document_processing_dispatch_mode,
        region=settings.document_processing_run_region, job=settings.document_processing_run_job,
        runner=run_document_processing_job,
    )


def dispatch_court_sync_processing_job(
    *, session: Session, background_tasks: BackgroundTasks, job_id: str,
) -> None:
    from caseops_api.services.court_sync_jobs import run_matter_court_sync_job

    settings = get_settings()
    _dispatch_processing_job(
        session=session, background_tasks=background_tasks, job_id=job_id, settings=settings,
        mode=settings.court_sync_dispatch_mode,
        region=settings.court_sync_run_region, job=settings.court_sync_run_job,
        runner=run_matter_court_sync_job,
    )


def dispatch_ai_job(
    *, session: Session, background_tasks: BackgroundTasks, job_id: str,
    runner: Callable[[str], object],
) -> None:
    """Research answers, intelligent reviews and audit exports share one AI job.

    The route passes its own runner so local runs keep the in-process path;
    production refuses that path and wakes ``caseops-ai-jobs`` instead.
    """
    settings = get_settings()
    _dispatch_processing_job(
        session=session, background_tasks=background_tasks, job_id=job_id, settings=settings,
        mode=settings.ai_job_dispatch_mode,
        region=settings.ai_job_run_region, job=settings.ai_job_run_job,
        runner=runner,
    )


def _dispatch_processing_job(
    *, session: Session, background_tasks: BackgroundTasks, job_id: str,
    settings: Settings, mode: str, region: str, job: str, runner: Callable[[str], object],
) -> None:
    require_read_only_upload_session(
        session, detail="Processing admission must be committed before dispatch.",
    )
    session.rollback()
    if mode == "local_background":
        if is_non_local_env(settings.env):
            logger.error("CASEOPS_DOCUMENT_DISPATCH mode_unavailable; work remains queued")
            return
        ensure_local_rendition_processors_registered()
        background_tasks.add_task(runner, job_id)
        return
    project = settings.gcp_project_id or ""
    if not PROJECT_ID.fullmatch(project):
        logger.error("CASEOPS_DOCUMENT_DISPATCH invalid_project; work remains queued")
        return
    wake = functools.partial(
        _wake_cloud_run_queue,
        project=project,
        region=region,
        job=job,
    )
    try:
        woke = anyio.from_thread.run(wake)
    except RuntimeError:
        woke = asyncio.run(wake())
    if not woke:
        logger.warning("CASEOPS_DOCUMENT_DISPATCH wake_unavailable; work remains queued")
