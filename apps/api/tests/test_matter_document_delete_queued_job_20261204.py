"""Deleting a document whose processing is still queued must work on PostgreSQL.

Aishwarya 2026-12-03 row 6 (documents:delete), production prod-verify
47336609928 on release 7414aad96: DELETE answered 503 for a document uploaded
seconds earlier. Production queues processing for the worker cadence, so the
job was still queued; the delete path wrote ``status='failed'`` on that job
outside the document execution protocol, and the PostgreSQL trigger
``caseops_document_execution_protocol`` raised "Document execution context is
required." SQLite has no trigger, so every SQLite test passed.

The delete now leaves the queued job to the worker: the claimed job finds the
document hidden and fails it inside the protocol, before any provider work.
"""

from __future__ import annotations

import pytest
from sqlalchemy import select

from caseops_api.db.models import DocumentProcessingJob, MatterAttachment, MatterAttachmentChunk
from caseops_api.db.session import get_session_factory
from caseops_api.services import document_dispatch
from caseops_api.services.document_jobs import run_document_processing_job
from tests.test_auth_company import auth_headers, bootstrap_company
from tests.test_ethical_walls import _create_matter
from tests.test_matter_document_delete_20261203 import _delete, _listed_ids, _upload


@pytest.fixture(params=[
    pytest.param("client", id="sqlite"),
    pytest.param("isolated_postgres_client", id="postgres", marks=pytest.mark.postgres),
])
def document_client(request, monkeypatch):
    client = request.getfixturevalue(request.param)
    client.headers["X-CaseOps-Automated-Test"] = "no-paid-providers"
    # Production dispatches to the worker cadence; the job stays queued until
    # the worker claims it. Keep it queued here instead of running it inline.
    dispatched: list[str] = []
    monkeypatch.setattr(document_dispatch, "run_document_processing_job", dispatched.append)
    client.dispatched_jobs = dispatched
    return client


def test_delete_with_queued_processing_succeeds_and_the_worker_retires_the_job(
    document_client,
) -> None:
    boot = bootstrap_company(document_client)
    token = str(boot["access_token"])
    owner = auth_headers(token)
    matter_id = _create_matter(document_client, token, "DEL-QUEUED-1")
    document_id = _upload(document_client, owner, matter_id, "wrong-matter-upload.txt")

    with get_session_factory()() as session:
        job = session.scalar(
            select(DocumentProcessingJob).where(DocumentProcessingJob.attachment_id == document_id)
        )
        assert job is not None
        job_id = job.id
        assert job.status == "queued"
    assert job_id in document_client.dispatched_jobs

    response = _delete(document_client, owner, matter_id, document_id)
    assert response.status_code == 200, response.text
    assert response.json()["already_deleted"] is False
    assert document_id not in _listed_ids(document_client, owner, matter_id)

    # The worker claims the job, finds the document hidden and fails it under
    # the execution protocol; nothing is indexed.
    assert run_document_processing_job(job_id) is True
    with get_session_factory()() as session:
        job = session.get(DocumentProcessingJob, job_id)
        assert job.status == "failed"
        assert job.error_message == "The document was deleted before processing started."
        assert job.completed_at is not None
        chunks = select(MatterAttachmentChunk.id).where(
            MatterAttachmentChunk.attachment_id == document_id
        )
        assert not session.scalars(chunks).all()
        retained = session.scalar(
            select(MatterAttachment)
            .where(MatterAttachment.id == document_id)
            .execution_options(include_removed_matter_documents=True)
        )
        assert retained is not None and retained.removed_at is not None

    # Deleting again is still the idempotent no-op.
    again = _delete(document_client, owner, matter_id, document_id, fingerprint="0" * 64)
    assert again.status_code == 200, again.text
    assert again.json()["already_deleted"] is True
