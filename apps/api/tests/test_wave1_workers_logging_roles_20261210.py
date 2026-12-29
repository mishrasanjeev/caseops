"""Wave 1 Track 3 regression tests: worker reliability, DATA-GOV-15 logging,
Temporal activity threading, webhook body bounds, and CustomRole capability alignment.
"""

from __future__ import annotations

import asyncio
import inspect
import io
import json
import logging
import signal
import threading
from concurrent.futures import ThreadPoolExecutor
from datetime import date, timedelta
from types import SimpleNamespace
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import event, select

from caseops_api.api.routes import mailbox as mailbox_routes
from caseops_api.api.routes import notifications as notification_routes
from caseops_api.api.routes import payments as payment_routes
from caseops_api.core.observability import JsonLogFormatter
from caseops_api.db.models import (
    DocumentProcessingAction,
    DocumentProcessingJob,
    DocumentProcessingJobStatus,
    DocumentProcessingTargetType,
    Matter,
    MatterAttachment,
    MatterCourtSyncJob,
    MatterCourtSyncJobStatus,
    PrivateIndexProjection,
    utcnow,
)
from caseops_api.db.session import get_engine, get_session_factory
from caseops_api.schemas.companies import CompanyProfileUpdateRequest
from caseops_api.schemas.matter_billing import MatterBillingProfileCreateRequest
from caseops_api.schemas.matters import MatterCauseListSyncItem
from caseops_api.schemas.security import TenantSecurityPolicyUpdateRequest
from caseops_api.services import (
    court_sync_jobs,
    document_jobs,
    identity,
    matter_billing,
    private_retrieval_jobs,
    security,
)
from caseops_api.services.authority_sources import (
    ADAPTERS,
    AuthorityIngestResult,
    AuthoritySourceAdapter,
    AuthoritySourceDocument,
)
from caseops_api.services.embeddings import EmbeddingResult
from caseops_api.services.private_retrieval import PrivateProjectionInput, ProjectionScopeInput
from caseops_api.workers import _common as worker_common
from caseops_api.workers import document_processor, notification_workflows
from caseops_api.workflows.notification_intent_contracts import (
    NotificationDeliveryWorkflowInput,
)
from caseops_api.workflows.notification_intents import (
    notification_delivery_intent_activity,
    notification_intent_noop_activity,
    outlook_durable_sync_activity,
)
from tests.test_auth_company import auth_headers, bootstrap_company


class _SpyEmbeddingProvider:
    name = "mock"
    model = "spy-embed-v1"
    dimensions = 4

    def __init__(self) -> None:
        self.calls: list[tuple[str, list[str]]] = []

    def embed(
        self,
        texts: list[str],
        *,
        input_type: str = "document",
    ) -> EmbeddingResult:
        self.calls.append((input_type, list(texts)))
        vectors = [
            [float((idx + 1) % 7) / 10.0, 0.25, 0.5, 0.75]
            for idx, _text in enumerate(texts)
        ]
        return EmbeddingResult(
            provider=self.name,
            model=self.model,
            dimensions=self.dimensions,
            vectors=vectors,
        )


def _create_matter(client: TestClient, token: str, code: str) -> dict[str, object]:
    resp = client.post(
        "/api/matters/",
        headers=auth_headers(token),
        json={
            "title": f"Wave 1 Track 3 matter {code}",
            "matter_code": code,
            "practice_area": "Litigation",
            "forum_level": "high_court",
            "status": "intake",
        },
    )
    assert resp.status_code == 200, resp.text
    return resp.json()


def _create_user(
    client: TestClient,
    token: str,
    *,
    email: str,
    role: str,
    full_name: str = "Test User",
) -> dict[str, object]:
    resp = client.post(
        "/api/companies/current/users",
        headers=auth_headers(token),
        json={
            "full_name": full_name,
            "email": email,
            "password": "MemberPass123!",
            "role": role,
        },
    )
    assert resp.status_code == 200, resp.text
    return resp.json()


def _login(client: TestClient, *, email: str, slug: str) -> str:
    resp = client.post(
        "/api/auth/login",
        json={
            "email": email,
            "password": "MemberPass123!",
            "company_slug": slug,
        },
    )
    assert resp.status_code == 200, resp.text
    return str(resp.json()["access_token"])


def _assign_custom_role(
    client: TestClient,
    owner_token: str,
    *,
    membership_id: str,
    name: str,
    permissions: list[str],
) -> dict[str, object]:
    role_resp = client.post(
        "/api/companies/current/roles",
        headers=auth_headers(owner_token),
        json={
            "name": name,
            "description": "Wave 1 Track 3 custom role test",
            "base_role": "member",
            "permissions": permissions,
        },
    )
    assert role_resp.status_code == 200, role_resp.text
    role = role_resp.json()
    assign_resp = client.post(
        f"/api/companies/current/employees/{membership_id}/role",
        headers=auth_headers(owner_token),
        json={"custom_role_id": role["id"]},
    )
    assert assign_resp.status_code == 200, assign_resp.text
    return role


# ---------------------------------------------------------------------------
# 1. Temporal sync activities & bounded ThreadPoolExecutor lifecycle
# ---------------------------------------------------------------------------


def test_temporal_blocking_db_activities_are_sync_and_worker_uses_bounded_executor(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    assert not inspect.iscoroutinefunction(notification_delivery_intent_activity)
    assert not inspect.iscoroutinefunction(outlook_durable_sync_activity)
    assert inspect.iscoroutinefunction(notification_intent_noop_activity)

    # Execute sync activity through Temporal's ActivityEnvironment without asyncio event loop block.
    from temporalio.testing import ActivityEnvironment

    fake_result = SimpleNamespace(
        intent_id="intent-123",
        status="delivered",
        attempts=1,
        delivered=True,
        external_calls=0,
        retry_scheduled=False,
        dead_lettered=False,
        blocked=False,
    )
    monkeypatch.setattr(
        "caseops_api.services.notification_delivery.process_notification_delivery_intent_by_id",
        lambda intent_id, *, company_id: fake_result,
    )
    probe_input = NotificationDeliveryWorkflowInput(
        company_id="company-1",
        intent_id="intent-123",
        metadata={"source": "unit-test"},
    )
    activity_result = ActivityEnvironment().run(notification_delivery_intent_activity, probe_input)
    assert not inspect.isawaitable(activity_result)
    assert activity_result.delivered is True
    assert activity_result.intent_id == "intent-123"

    # Verify run_temporal_worker passes an explicit bounded ThreadPoolExecutor and shuts it down.
    captured: dict[str, object] = {}

    class _FakeWorker:
        def __init__(self, client, **kwargs):
            captured["client"] = client
            captured["kwargs"] = kwargs

        async def run(self) -> None:
            executor = captured["kwargs"]["activity_executor"]
            captured["shutdown_during_run"] = getattr(executor, "_shutdown", False)
            raise RuntimeError("simulated worker stop")

    async def _fake_client():
        return object()

    monkeypatch.setattr(
        notification_workflows,
        "durable_workflow_status",
        lambda: SimpleNamespace(available=True, reason="available"),
    )
    monkeypatch.setattr(notification_workflows, "create_temporal_client", _fake_client)
    monkeypatch.setattr(
        notification_workflows,
        "build_notification_temporal_worker_config",
        lambda: SimpleNamespace(task_queue="test-queue", graceful_shutdown_seconds=5),
    )
    monkeypatch.setattr("temporalio.worker.Worker", _FakeWorker)

    with pytest.raises(RuntimeError, match="simulated worker stop"):
        asyncio.run(notification_workflows.run_temporal_worker(max_activity_workers=6))

    executor = captured["kwargs"]["activity_executor"]
    assert isinstance(executor, ThreadPoolExecutor)
    assert executor._max_workers == 6
    assert captured["shutdown_during_run"] is False
    assert executor._shutdown is True


# ---------------------------------------------------------------------------
# 2. Poison-pill dead-lettering for document_jobs & court_sync_jobs
# ---------------------------------------------------------------------------


def test_document_jobs_dead_letter_after_max_attempts(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    bootstrap = bootstrap_company(client)
    token = str(bootstrap["access_token"])
    matter = _create_matter(client, token, "POISON-DOC-001")
    upload = client.post(
        f"/api/matters/{matter['id']}/attachments",
        headers=auth_headers(token),
        files={"file": ("poison.txt", b"Poison pill document content", "text/plain")},
    )
    assert upload.status_code == 200, upload.text
    attachment_id = str(upload.json()["id"])

    session_factory = get_session_factory()
    with session_factory() as session:
        attachment = session.get(MatterAttachment, attachment_id)
        assert attachment is not None
        job = DocumentProcessingJob(
            company_id=attachment.matter.company_id,
            requested_by_membership_id=attachment.uploaded_by_membership_id,
            target_type=DocumentProcessingTargetType.MATTER_ATTACHMENT,
            attachment_id=attachment.id,
            action=DocumentProcessingAction.RETRY,
            status=DocumentProcessingJobStatus.PROCESSING,
            attempt_count=1,
            queued_at=utcnow() - timedelta(minutes=60),
            started_at=utcnow() - timedelta(minutes=25),
        )
        session.add(job)
        session.commit()
        job_id = job.id

    assert document_jobs.MAX_DOCUMENT_JOB_ATTEMPTS == 3

    # Attempt 1 stalled -> requeued
    recovered_1 = document_jobs.recover_stale_document_processing_jobs(stale_after_minutes=15)
    assert recovered_1 == 1
    with session_factory() as session:
        row = session.get(DocumentProcessingJob, job_id)
        assert row is not None
        assert row.status == DocumentProcessingJobStatus.QUEUED
        row.status = DocumentProcessingJobStatus.PROCESSING
        row.attempt_count = 2
        row.started_at = utcnow() - timedelta(minutes=25)
        session.commit()

    # Attempt 2 stalled -> requeued
    recovered_2 = document_jobs.recover_stale_document_processing_jobs(stale_after_minutes=15)
    assert recovered_2 == 1
    with session_factory() as session:
        row = session.get(DocumentProcessingJob, job_id)
        assert row is not None
        assert row.status == DocumentProcessingJobStatus.QUEUED
        row.status = DocumentProcessingJobStatus.PROCESSING
        row.attempt_count = 3
        row.started_at = utcnow() - timedelta(minutes=25)
        session.commit()

    # Attempt 3 stalled -> dead-lettered (terminal FAILED)
    recovered_3 = document_jobs.recover_stale_document_processing_jobs(stale_after_minutes=15)
    assert recovered_3 == 1
    with session_factory() as session:
        row = session.get(DocumentProcessingJob, job_id)
        assert row is not None
        assert row.status == DocumentProcessingJobStatus.FAILED
        assert row.completed_at is not None
        assert "dead-lettered" in (row.error_message or "").lower()

    # No further reclaim or drain picks up the dead-lettered job.
    recovered_after = document_jobs.recover_stale_document_processing_jobs(stale_after_minutes=15)
    assert recovered_after == 0
    drained_after = document_jobs.drain_document_processing_jobs(limit=10)
    assert drained_after == 0

    # Direct claim guard: a queued job already at MAX_ATTEMPTS dead-letters without parsing.
    index_calls = []
    monkeypatch.setattr(
        document_jobs,
        "index_matter_attachment",
        lambda _att: index_calls.append("called"),
    )
    with session_factory() as session:
        attachment = session.get(MatterAttachment, attachment_id)
        assert attachment is not None
        exhausted = DocumentProcessingJob(
            company_id=attachment.matter.company_id,
            requested_by_membership_id=attachment.uploaded_by_membership_id,
            target_type=DocumentProcessingTargetType.MATTER_ATTACHMENT,
            attachment_id=attachment.id,
            action=DocumentProcessingAction.RETRY,
            status=DocumentProcessingJobStatus.QUEUED,
            attempt_count=document_jobs.MAX_DOCUMENT_JOB_ATTEMPTS,
            queued_at=utcnow(),
        )
        session.add(exhausted)
        session.commit()
        exhausted_id = exhausted.id

    claimed_exhausted = document_jobs.run_document_processing_job(exhausted_id)
    assert claimed_exhausted is True
    assert index_calls == []
    with session_factory() as session:
        row = session.get(DocumentProcessingJob, exhausted_id)
        assert row is not None
        assert row.status == DocumentProcessingJobStatus.FAILED
        assert "dead-lettered" in (row.error_message or "").lower()


def test_court_sync_jobs_dead_letter_after_max_attempts_and_clear_error_on_success(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    bootstrap = bootstrap_company(client)
    token = str(bootstrap["access_token"])
    company_id = str(bootstrap["company"]["id"])
    membership_id = str(bootstrap["membership"]["id"])
    matter = _create_matter(client, token, "POISON-COURT-001")
    matter_id = str(matter["id"])

    session_factory = get_session_factory()
    with session_factory() as session:
        job = MatterCourtSyncJob(
            company_id=company_id,
            matter_id=matter_id,
            requested_by_membership_id=membership_id,
            source="delhi_high_court_live",
            source_reference="Poison Court Sync",
            status=MatterCourtSyncJobStatus.PROCESSING,
            started_at=utcnow() - timedelta(minutes=25),
        )
        session.add(job)
        session.commit()
        job_id = job.id

    assert court_sync_jobs.MAX_COURT_SYNC_ATTEMPTS == 3

    # Stale recovery 1 -> requeued (attempt 1/3)
    court_rec_1 = court_sync_jobs.recover_stale_matter_court_sync_jobs(stale_after_minutes=15)
    assert court_rec_1 == 1
    with session_factory() as session:
        row = session.get(MatterCourtSyncJob, job_id)
        assert row is not None
        assert row.status == MatterCourtSyncJobStatus.QUEUED
        assert "attempt 1/3" in (row.error_message or "")
        # Simulate worker claiming and crashing again while preserving marker
        row.status = MatterCourtSyncJobStatus.PROCESSING
        row.started_at = utcnow() - timedelta(minutes=25)
        session.commit()

    # Stale recovery 2 -> requeued (attempt 2/3)
    court_rec_2 = court_sync_jobs.recover_stale_matter_court_sync_jobs(stale_after_minutes=15)
    assert court_rec_2 == 1
    with session_factory() as session:
        row = session.get(MatterCourtSyncJob, job_id)
        assert row is not None
        assert row.status == MatterCourtSyncJobStatus.QUEUED
        assert "attempt 2/3" in (row.error_message or "")
        row.status = MatterCourtSyncJobStatus.PROCESSING
        row.started_at = utcnow() - timedelta(minutes=25)
        session.commit()

    # Stale recovery 3 -> dead-lettered (terminal FAILED)
    court_rec_3 = court_sync_jobs.recover_stale_matter_court_sync_jobs(stale_after_minutes=15)
    assert court_rec_3 == 1
    with session_factory() as session:
        row = session.get(MatterCourtSyncJob, job_id)
        assert row is not None
        assert row.status == MatterCourtSyncJobStatus.FAILED
        assert row.completed_at is not None
        assert "dead-lettered" in (row.error_message or "").lower()

    # Neither reclaim nor drain loops on the dead-lettered job.
    court_rec_after = court_sync_jobs.recover_stale_matter_court_sync_jobs(stale_after_minutes=15)
    assert court_rec_after == 0
    court_drain_after = court_sync_jobs.drain_matter_court_sync_jobs(limit=5)
    assert court_drain_after == 0

    # A job recovered once that subsequently succeeds clears its recovery marker.
    with session_factory() as session:
        recoverable = MatterCourtSyncJob(
            company_id=company_id,
            matter_id=matter_id,
            requested_by_membership_id=membership_id,
            source="delhi_high_court_live",
            source_reference="Recoverable Court Sync",
            status=MatterCourtSyncJobStatus.PROCESSING,
            started_at=utcnow() - timedelta(minutes=25),
        )
        session.add(recoverable)
        session.commit()
        recoverable_id = recoverable.id

    recovered_ok = court_sync_jobs.recover_stale_matter_court_sync_jobs(stale_after_minutes=15)
    assert recovered_ok == 1
    monkeypatch.setattr(
        court_sync_jobs,
        "get_court_sync_adapter",
        lambda _source: SimpleNamespace(
            fetch=lambda **_kw: SimpleNamespace(
                adapter_name="test-adapter",
                summary="Recovered cleanly",
                cause_list_entries=[
                    MatterCauseListSyncItem(
                        listing_date=date(2026, 12, 15),
                        forum_name="Delhi High Court",
                    )
                ],
                orders=[],
            )
        ),
    )
    drained_ok = court_sync_jobs.drain_matter_court_sync_jobs(limit=5)
    assert drained_ok == 1
    with session_factory() as session:
        row = session.get(MatterCourtSyncJob, recoverable_id)
        assert row is not None
        assert row.status == MatterCourtSyncJobStatus.COMPLETED
        assert row.error_message is None


# ---------------------------------------------------------------------------
# 3. Private retrieval jobs: reuse skip, single executor shutdown, projected scan
# ---------------------------------------------------------------------------


def test_private_retrieval_skips_reused_embeddings_and_streams_projected_columns(
    client: TestClient,
) -> None:
    bootstrap = bootstrap_company(client)
    token = str(bootstrap["access_token"])
    company_id = str(bootstrap["company"]["id"])
    matter_a = _create_matter(client, token, "PRIV-REUSE-A")
    matter_b = _create_matter(client, token, "PRIV-REUSE-B")

    spy = _SpyEmbeddingProvider()
    with get_session_factory()() as session:
        first = private_retrieval_jobs.rebuild_private_index(
            session,
            company_id=company_id,
            provider=spy,
            allow_external_provider=True,
            activate=True,
        )
        session.commit()

    assert first.projection_count >= 2
    assert first.provider_text_count == first.projection_count
    assert first.provider_batch_count == 1
    assert len(spy.calls) == 1

    # Capture SQL on second rebuild (all unchanged) to verify projected reuse scan + zero embeds.
    spy.calls.clear()
    statements: list[str] = []

    def _capture(_conn, _cursor, statement, _params, _context, _executemany):
        statements.append(statement)

    engine = get_engine()
    event.listen(engine, "before_cursor_execute", _capture)
    try:
        with get_session_factory()() as session:
            second = private_retrieval_jobs.rebuild_private_index(
                session,
                company_id=company_id,
                provider=spy,
                allow_external_provider=True,
                activate=True,
            )
            session.commit()
    finally:
        event.remove(engine, "before_cursor_execute", _capture)

    assert second.projection_count == first.projection_count
    assert second.provider_batch_count == 0
    assert second.provider_text_count == 0
    assert spy.calls == []

    reuse_queries = [
        sql
        for sql in statements
        if "FROM private_index_projections" in sql
        and "embedding_json" in sql.split("FROM")[0]
        and "UPDATE" not in sql
    ]
    assert reuse_queries
    assert all("content_text" not in sql.split("FROM")[0] for sql in reuse_queries)
    assert all("label" not in sql.split("FROM")[0] for sql in reuse_queries)

    # Verify reused vectors actually persisted into the new active generation.
    with get_session_factory()() as session:
        new_rows = list(
            session.scalars(
                select(PrivateIndexProjection).where(
                    PrivateIndexProjection.company_id == company_id,
                    PrivateIndexProjection.generation_id == second.generation_id,
                    PrivateIndexProjection.is_tombstoned.is_(False),
                )
            )
        )
        assert len(new_rows) == second.projection_count
        assert all(row.embedding_json is not None for row in new_rows)

        # Modify ONLY matter_a -> only 1 payload should be re-embedded on the 3rd rebuild!
        row_a = session.get(Matter, str(matter_a["id"]))
        assert row_a is not None
        row_a.description = "Updated pleading summary triggering single-row re-embed."
        session.commit()

    spy.calls.clear()
    with get_session_factory()() as session:
        third = private_retrieval_jobs.rebuild_private_index(
            session,
            company_id=company_id,
            provider=spy,
            allow_external_provider=True,
            activate=True,
        )
        session.commit()

    assert third.projection_count == second.projection_count
    assert third.provider_text_count == 1
    assert third.provider_batch_count == 1
    assert len(spy.calls) == 1
    assert len(spy.calls[0][1]) == 1
    assert "Updated pleading summary" in spy.calls[0][1][0]
    assert str(matter_b["matter_code"]) not in spy.calls[0][1][0]


def test_private_retrieval_embed_uses_single_executor_with_clean_shutdown(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    created: list[tuple[ThreadPoolExecutor, list[tuple[bool, bool]]]] = []
    real_executor_cls = private_retrieval_jobs.ThreadPoolExecutor

    class _TrackingExecutor(real_executor_cls):
        def __init__(self, *args, **kwargs):
            super().__init__(*args, **kwargs)
            self._shutdown_calls: list[tuple[bool, bool]] = []
            created.append((self, self._shutdown_calls))

        def shutdown(self, wait: bool = True, *, cancel_futures: bool = False) -> None:
            self._shutdown_calls.append((wait, cancel_futures))
            super().shutdown(wait=wait, cancel_futures=cancel_futures)

    monkeypatch.setattr(private_retrieval_jobs, "ThreadPoolExecutor", _TrackingExecutor)
    payloads = [
        PrivateProjectionInput(
            source_type="matter",
            source_id=f"matter-{idx:03d}",
            source_version="v1",
            chunk_ordinal=0,
            label=f"Matter {idx}",
            content=f"Payload text {idx}",
            scopes=(
                ProjectionScopeInput(
                    scope_type="matter",
                    scope_id="m",
                    access_policy_version=1,
                ),
            ),
            # Pre-populate every 4th payload to also assert ordering preservation under mixed reuse.
            embedding=(0.1, 0.2, 0.3, 0.4) if idx % 4 == 0 else None,
            embedding_model="cached-model" if idx % 4 == 0 else None,
            embedding_version="mock:4" if idx % 4 == 0 else None,
        )
        for idx in range(48)
    ]
    spy = _SpyEmbeddingProvider()
    embedded, batches = private_retrieval_jobs._embed_private_payloads(
        payloads,
        provider=spy,
        allow_external_provider=True,
        provider_deadline_seconds=10.0,
    )

    # 48 total, 12 pre-reused -> 36 pending -> 2 batches (32 + 4), ONE executor cleanly joined!
    assert len(embedded) == 48
    assert batches == 2
    assert len(spy.calls) == 2
    assert [len(batch) for _kind, batch in spy.calls] == [32, 4]
    assert len(created) == 1
    assert created[0][1] == [(True, True)]
    assert [item.source_id for item in embedded] == [item.source_id for item in payloads]
    assert embedded[0].embedding == (0.1, 0.2, 0.3, 0.4)
    assert embedded[1].embedding_model == "spy-embed-v1"


# ---------------------------------------------------------------------------
# 4. Worker common bootstrap, DATA-GOV-15 logging, --stale-after-minutes, cron isolation
# ---------------------------------------------------------------------------


def test_worker_common_logging_and_signal_handlers(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("CASEOPS_LOG_FORMAT", "json")
    monkeypatch.setenv("CASEOPS_LOG_LEVEL", "INFO")
    worker_common.bootstrap_worker_logging()

    root = logging.getLogger()
    caseops_handlers = [h for h in root.handlers if getattr(h, "_caseops", False)]
    assert len(caseops_handlers) == 1
    formatter = caseops_handlers[0].formatter
    assert isinstance(formatter, JsonLogFormatter)
    assert root.level == logging.INFO

    # Verify DATA-GOV-15 redaction on formatted worker log output.
    stream = io.StringIO()
    handler = logging.StreamHandler(stream)
    handler.setFormatter(formatter)
    synthetic_bearer = "x" * 32
    record = logging.LogRecord(
        name="caseops.worker.test",
        level=logging.INFO,
        pathname=__file__,
        lineno=1,
        msg=f"Failed for client@example.com with Authorization: Bearer {synthetic_bearer}",
        args=(),
        exc_info=None,
    )
    rendered = json.loads(formatter.format(record))
    assert rendered["level"] == "INFO"
    assert "client@example.com" not in rendered["message"]
    assert synthetic_bearer not in rendered["message"]

    # Signal handler installs on main thread, triggers stop_event, and restores cleanly.
    stop_event = threading.Event()
    previous = worker_common.install_shutdown_signal_handlers(stop_event)
    try:
        assert int(signal.SIGINT) in previous
        installed = signal.getsignal(signal.SIGINT)
        assert callable(installed)
        installed(int(signal.SIGINT), None)
        assert stop_event.is_set()
    finally:
        for sig_num, prev_handler in previous.items():
            signal.signal(sig_num, prev_handler)

    # Non-main thread call is a safe no-op.
    thread_result: dict[str, object] = {}

    def _from_thread() -> None:
        thread_result["previous"] = worker_common.install_shutdown_signal_handlers(
            threading.Event()
        )

    worker_thread = threading.Thread(target=_from_thread)
    worker_thread.start()
    worker_thread.join(timeout=5)
    assert thread_result["previous"] == {}


def test_document_processor_documents_only_honors_stale_after_minutes_flag(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    settings = SimpleNamespace(
        env="local",
        auto_migrate=False,
        document_worker_batch_size=5,
        document_worker_poll_interval_seconds=10,
        document_processing_stale_after_minutes=15,
        document_retry_after_hours=24,
        document_reindex_after_hours=24,
        document_reprocessing_batch_size=5,
        court_sync_worker_batch_size=5,
        court_sync_stale_after_minutes=15,
        document_worker_admission_protocol_version=1,
        document_worker_admission_enabled=True,
    )
    monkeypatch.setattr(document_processor, "get_settings", lambda: settings)
    recover_calls: list[dict[str, int]] = []
    monkeypatch.setattr(
        document_jobs,
        "recover_stale_document_processing_jobs",
        lambda **kw: recover_calls.append(kw) or 0,
    )
    monkeypatch.setattr(document_jobs, "drain_document_processing_jobs", lambda **kw: 0)

    rc = document_processor.main(
        ["--documents-only", "--once", "--stale-after-minutes", "45", "--batch-size", "3"]
    )
    assert rc == 0
    assert recover_calls == [{"stale_after_minutes": 45, "limit": 3}]


def test_send_hearing_reminders_isolates_stage_failures_and_configures_logging(
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
) -> None:
    from caseops_api.scripts import send_hearing_reminders

    calls: list[str] = []

    class _DummySession:
        def __enter__(self):
            return self

        def __exit__(self, *_args):
            return None

    monkeypatch.setattr(
        send_hearing_reminders,
        "configure_logging",
        lambda: calls.append("configure_logging"),
    )
    monkeypatch.setattr(
        send_hearing_reminders,
        "get_session_factory",
        lambda: _DummySession,
    )
    monkeypatch.setattr(
        "caseops_api.services.ip_renewal_tracker.reconcile_renewal_series",
        lambda _session, *, limit: (_ for _ in ()).throw(RuntimeError("renewal stage boom")),
    )
    monkeypatch.setattr(
        send_hearing_reminders,
        "run_reminder_worker",
        lambda _session, *, mode, limit: calls.append("reminders") or {"mode": mode, "sent": 2},
    )
    monkeypatch.setattr(
        send_hearing_reminders,
        "reconcile_all_overdue_tasks",
        lambda _session, *, limit: calls.append("overdue_tasks") or 0,
    )
    monkeypatch.setattr(
        send_hearing_reminders,
        "sweep_critical_deadlines_and_notices",
        lambda _session, *, limit: calls.append("critical_deadlines_and_notices")
        or {"deadline_intents_enqueued": 1, "notice_intents_enqueued": 0},
    )
    monkeypatch.setattr(
        send_hearing_reminders,
        "drain_notification_delivery_intents",
        lambda _session, *, limit: calls.append("durable_intents") or {"examined": 3},
    )
    monkeypatch.setattr(
        send_hearing_reminders,
        "purge_expired_demo_leads",
        lambda *, limit: calls.append("demo_retention") or {"deleted": 0},
    )
    monkeypatch.setattr(
        send_hearing_reminders,
        "drain_demo_notifications",
        lambda *, limit: calls.append("demo_notifications") or {"selected": 0},
    )

    rc = send_hearing_reminders.run(mode="auto", limit=25)
    assert rc == 1
    assert calls == [
        "configure_logging",
        "reminders",
        "overdue_tasks",
        "critical_deadlines_and_notices",
        "durable_intents",
        "demo_retention",
        "demo_notifications",
    ]
    output = json.loads(capsys.readouterr().out.strip())
    assert output["stage_errors"] == ["portfolio_renewal_series"]
    assert output["portfolio_renewal_series"]["status"] == "failed"
    assert output["sent"] == 2
    assert output["critical_deadlines_and_notices"] == {
        "deadline_intents_enqueued": 1,
        "notice_intents_enqueued": 0,
    }
    assert output["durable_intents"] == {"examined": 3}


def test_run_ip_journal_watch_isolates_stage_failures_and_configures_logging(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from caseops_api.scripts import run_ip_journal_watch

    calls: list[str] = []

    class _DummySession:
        def __enter__(self):
            return self

        def __exit__(self, *_args):
            return None

    fake_feed = SimpleNamespace(
        status="ok",
        listing_checked=True,
        check_status="ok",
        check_reason="none",
        documents_discovered=0,
        documents_fetched=0,
        documents_failed=0,
        entries_stored=0,
        review_entries=0,
        external_requests=0,
        workspace_runs=0,
        hits_created=0,
        registry_sync=None,
    )
    fake_archive = SimpleNamespace(
        status="ok",
        listing_checked=True,
        check_status="ok",
        check_reason="none",
        documents_discovered=0,
        documents_fetched=0,
        documents_failed=0,
        notices_stored=0,
        review_notices=0,
        documents_pending=0,
        external_requests=0,
    )

    monkeypatch.setattr(
        run_ip_journal_watch,
        "configure_logging",
        lambda: calls.append("configure_logging"),
    )
    monkeypatch.setattr(run_ip_journal_watch, "get_session_factory", lambda: _DummySession)
    monkeypatch.setattr(
        run_ip_journal_watch,
        "run_journal_watch_scheduler",
        lambda _session: (_ for _ in ()).throw(RuntimeError("stage 1 boom")),
    )
    monkeypatch.setattr(
        run_ip_journal_watch,
        "run_ip_india_journal_feed",
        lambda _session: calls.append("feed") or fake_feed,
    )
    monkeypatch.setattr(
        run_ip_journal_watch,
        "run_patent_journal_archive",
        lambda _session: calls.append("archive") or fake_archive,
    )

    rc = run_ip_journal_watch.main()
    assert rc == 1
    assert calls == ["configure_logging", "feed", "archive"]


# ---------------------------------------------------------------------------
# 5. Webhook 413 oversized payload rejection across all webhook endpoints
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    "path,limit_module",
    [
        ("/api/webhooks/sendgrid/events", notification_routes),
        ("/api/webhooks/whatsapp", notification_routes),
        ("/api/mailbox/inbound/webhook", mailbox_routes),
        ("/api/mailbox/gmail/webhook", mailbox_routes),
        ("/api/payments/pine-labs/webhook", payment_routes),
    ],
)
def test_webhooks_reject_oversized_payloads_with_413(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
    path: str,
    limit_module: object,
) -> None:
    # Use a small cap via monkeypatch to test both Content-Length and streaming guards fast.
    small_limit = 512
    monkeypatch.setattr(limit_module, "MAX_WEBHOOK_BODY_BYTES", small_limit)
    # Also ensure default kwarg binding on _read_bounded_webhook_body uses small_limit if needed.
    orig_reader = limit_module._read_bounded_webhook_body

    async def _capped_reader(request, *, max_bytes: int = small_limit):
        return await orig_reader(request, max_bytes=small_limit)

    monkeypatch.setattr(limit_module, "_read_bounded_webhook_body", _capped_reader)

    oversized = b'{"padding":"' + (b"x" * (small_limit + 64)) + b'"}'
    resp = client.post(
        path,
        content=oversized,
        headers={"Content-Type": "application/json"},
    )
    assert resp.status_code == 413, resp.text


# ---------------------------------------------------------------------------
# 6. CustomRole capability delegation & restriction alignment
# ---------------------------------------------------------------------------


def test_custom_role_delegation_works_for_users_offboarding_notifications_counsel_authorities(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    boot = bootstrap_company(client)
    owner_token = str(boot["access_token"])
    slug = str(boot["company"]["slug"])

    delegate = _create_user(
        client,
        owner_token,
        email="delegate@asterlegal.in",
        role="member",
        full_name="Delegated Ops Lead",
    )
    target = _create_user(
        client,
        owner_token,
        email="departing@asterlegal.in",
        role="member",
        full_name="Departing Member",
    )
    replacement = _create_user(
        client,
        owner_token,
        email="replacement@asterlegal.in",
        role="member",
        full_name="Replacement Member",
    )

    _assign_custom_role(
        client,
        owner_token,
        membership_id=str(delegate["membership_id"]),
        name="Delegated Operations Manager",
        permissions=[
            "company:manage_users",
            "ip:approve",
            "notifications:manage",
            "outside_counsel:manage",
            "authorities:ingest",
            "invoices:send_payment_link",
            "payments:sync",
        ],
    )
    delegate_token = _login(client, email="delegate@asterlegal.in", slug=slug)

    # 1. identity.create_company_user: CustomRole with company:manage_users can create member,
    #    but still cannot escalate to admin.
    create_member_resp = client.post(
        "/api/companies/current/users",
        headers=auth_headers(delegate_token),
        json={
            "full_name": "New Member Via Custom Role",
            "email": "newmember@asterlegal.in",
            "password": "MemberPass123!",
            "role": "member",
        },
    )
    assert create_member_resp.status_code == 200, create_member_resp.text

    create_admin_resp = client.post(
        "/api/companies/current/users",
        headers=auth_headers(delegate_token),
        json={
            "full_name": "Blocked Admin Escalation",
            "email": "blocked-admin@asterlegal.in",
            "password": "MemberPass123!",
            "role": "admin",
        },
    )
    assert create_admin_resp.status_code == 403, create_admin_resp.text

    # 2. employees.commit_employee_offboarding: CustomRole with company:manage_users can commit.
    offboard_resp = client.post(
        f"/api/companies/current/employees/{target['membership_id']}/offboarding/commit",
        headers=auth_headers(delegate_token),
        json={
            "reassign_to_membership_id": str(replacement["membership_id"]),
            "deactivate": True,
            "revoke_sessions": True,
            "notes": "Delegated offboarding commit",
        },
    )
    assert offboard_resp.status_code == 200, offboard_resp.text

    # 3. notification_rules: CustomRole with notifications:manage can create a rule.
    rule_resp = client.post(
        "/api/notification-rules",
        headers=auth_headers(delegate_token),
        json={
            "scope_type": "company",
            "event_type": "hearing_upcoming",
            "channels": ["in_app"],
            "offset_minutes": 60,
            "enabled": True,
        },
    )
    assert rule_resp.status_code == 200, rule_resp.text

    # 4. outside_counsel: CustomRole with outside_counsel:manage can create a profile.
    counsel_resp = client.post(
        "/api/outside-counsel/profiles",
        headers=auth_headers(delegate_token),
        json={"name": "Delegated Panel Chambers"},
    )
    assert counsel_resp.status_code == 200, counsel_resp.text

    # 5. authorities: CustomRole with authorities:ingest can trigger ingestion.
    source_key = f"w1_custom_role_src_{uuid4().hex[:8]}"

    def _pull_docs(*, max_documents: int) -> AuthorityIngestResult:
        return AuthorityIngestResult(
            adapter_name="test-authority-adapter",
            summary="Delegated authority ingestion",
            documents=[
                AuthoritySourceDocument(
                    court_name="Supreme Court of India",
                    forum_level="supreme_court",
                    document_type="judgment",
                    title="Delegated Authority Judgment",
                    decision_date="2026-01-10",
                    case_reference="W1-2026-001",
                    bench_name="Division Bench",
                    neutral_citation=None,
                    source=source_key,
                    source_reference="w1-ref-001",
                    summary="Sample delegated summary.",
                    document_text="Sample authority body for custom role ingestion test.",
                )
            ][:max_documents],
        )

    monkeypatch.setitem(
        ADAPTERS,
        source_key,
        AuthoritySourceAdapter(
            source=source_key,
            adapter_name="test-authority-adapter",
            label="Test Authority Source",
            description="Wave 1 custom role test adapter",
            court_name="Supreme Court of India",
            forum_level="supreme_court",
            document_type="judgment",
            puller=_pull_docs,
        ),
    )
    ingest_resp = client.post(
        "/api/authorities/ingestions/pull",
        headers=auth_headers(delegate_token),
        json={"source": source_key, "max_documents": 1},
    )
    assert ingest_resp.status_code == 200, ingest_resp.text

    # 6. payments: CustomRole with invoices:send_payment_link & payments:sync passes
    #    both route AND service capability checks (reaches 404 missing invoice, not 403).
    missing_matter = str(uuid4())
    missing_invoice = str(uuid4())
    link_resp = client.post(
        f"/api/payments/matters/{missing_matter}/invoices/{missing_invoice}/pine-labs/link",
        headers=auth_headers(delegate_token),
        json={},
    )
    assert link_resp.status_code == 404, link_resp.text

    sync_resp = client.post(
        f"/api/payments/matters/{missing_matter}/invoices/{missing_invoice}/pine-labs/sync",
        headers=auth_headers(delegate_token),
    )
    assert sync_resp.status_code == 404, sync_resp.text


def test_restricted_admin_custom_role_loses_hardcoded_admin_privileges(
    client: TestClient,
) -> None:
    boot = bootstrap_company(client)
    owner_token = str(boot["access_token"])
    slug = str(boot["company"]["slug"])

    admin_user = _create_user(
        client,
        owner_token,
        email="restricted-admin@asterlegal.in",
        role="admin",
        full_name="Restricted Admin",
    )
    _assign_custom_role(
        client,
        owner_token,
        membership_id=str(admin_user["membership_id"]),
        name="View Only Custom Role",
        permissions=["clients:view"],
    )

    # Verify service-level checks reject this restricted ADMIN because capabilities are enforced.
    with get_session_factory()() as session:
        restricted_ctx = identity.get_session_context(session, str(admin_user["membership_id"]))

        with pytest.raises(Exception) as profile_exc:
            identity.update_company_profile(
                session,
                context=restricted_ctx,
                payload=CompanyProfileUpdateRequest(display_name="Should Not Apply"),
            )
        assert getattr(profile_exc.value, "status_code", None) == 403

        with pytest.raises(Exception) as billing_exc:
            matter_billing.create_billing_profile(
                session,
                context=restricted_ctx,
                payload=MatterBillingProfileCreateRequest(
                    name="Blocked Profile",
                    invoice_prefix="BLK",
                    currency="INR",
                ),
            )
        assert getattr(billing_exc.value, "status_code", None) == 403

        with pytest.raises(Exception) as security_exc:
            security.update_tenant_security_policy(
                session,
                context=restricted_ctx,
                payload=TenantSecurityPolicyUpdateRequest(
                    tenant_admin_mfa_required=True,
                    reason="Should be rejected for restricted admin",
                ),
            )
        assert getattr(security_exc.value, "status_code", None) == 403

    # Verify Owner-only check in update_company_user remains strictly OWNER-only even for admins.
    _create_user(
        client,
        owner_token,
        email="normal-admin@asterlegal.in",
        role="admin",
        full_name="Normal Admin",
    )
    normal_admin_token = _login(client, email="normal-admin@asterlegal.in", slug=slug)
    update_role_resp = client.patch(
        f"/api/companies/current/users/{admin_user['membership_id']}",
        headers=auth_headers(normal_admin_token),
        json={"role": "member"},
    )
    assert update_role_resp.status_code == 403, update_role_resp.text


def test_inbound_email_webhook_validation_error_strips_private_input(
    client: TestClient,
) -> None:
    resp = client.post(
        "/api/mailbox/inbound/webhook",
        content=json.dumps(
            {
                "recipient_alias": "alias@inbound.example.com",
                "sender_email": "counsel@example.com",
                "subject": "PRIVILEGED-SETTLEMENT-CONFIDENTIAL-9942",
                "body_text": "SECRET-CLIENT-OFFER-DO-NOT-ECHO",
            }
        ),
        headers={"Content-Type": "application/json"},
    )
    assert resp.status_code == 422
    assert "PRIVILEGED-SETTLEMENT-CONFIDENTIAL-9942" not in resp.text
    assert "SECRET-CLIENT-OFFER-DO-NOT-ECHO" not in resp.text
    payload = resp.json()
    errors = payload.get("errors") or payload.get("detail")
    assert isinstance(errors, list) and errors
    for entry in errors:
        assert "input" not in entry
        assert "ctx" not in entry
        assert set(entry).issubset({"loc", "msg", "type"})
