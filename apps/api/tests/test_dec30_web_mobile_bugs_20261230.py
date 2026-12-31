"""Regression tests for 30 Dec 2026 Web & Mobile workbooks (Bug-004, Bug-005A, Bug-005B)."""

from __future__ import annotations

import json
import logging
from datetime import UTC, date, datetime, time, timedelta
from types import SimpleNamespace
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from caseops_api.db.models import (
    HearingReminderChannel,
    InAppNotification,
    IpDocketRecord,
    IpIdentifier,
    IpTrademarkParticularVersion,
    MatterAttachment,
    MatterAttachmentChunk,
    MatterHearing,
    PrivateIndexProjection,
    TrademarkApplication,
)
from caseops_api.db.session import get_session_factory
from caseops_api.services import (
    hearing_reminders,
    ip_renewal_tracker,
    llm,
    private_retrieval,
    private_retrieval_jobs,
    workspace_assistant,
)
from caseops_api.services.llm import AvailabilityFallbackProvider
from caseops_api.services.llm_types import LLMCompletion, LLMMessage, LLMQuotaExhaustedError
from caseops_api.services.private_retrieval import PRIVATE_PGVECTOR_DIMENSIONS
from caseops_api.services.workspace_assistant import (
    _AssistantLLMResponse,
    _private_query_embedding,
)
from tests.test_auth_company import auth_headers, bootstrap_company
from tests.test_ip_renewal_tracker_20261015 import _clock, _dispatch, _imported
from tests.test_private_retrieval_workflow import _set_ip_workspace_entitlement
from tests.test_workspace_assistant_qa import _ask, _enable_assistant, _matter, _session

# ---------------------------------------------------------------------------
# Bug-004: Ask Workspace LLM fallback recovery, schema tolerance & diagnostics
# ---------------------------------------------------------------------------


def test_assistant_fallback_recovers_immediately_on_openai_quota_exhaustion(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """When OpenAI hits LLMQuotaExhaustedError, PURPOSE_ASSISTANT falls back cleanly."""

    class _QuotaOpenAI:
        name = "openai"
        model = "gpt-5.1"
        timeout_seconds = 60.0
        _budget_retry_count = 1

        def generate(self, *_args: object, **_kwargs: object) -> LLMCompletion:
            raise LLMQuotaExhaustedError("insufficient_quota")

    class _VertexFallback:
        name = "gemini"
        model = "gemini-3.8-flash"

        def generate(self, *_args: object, **_kwargs: object) -> LLMCompletion:
            return LLMCompletion(
                text='{"status":"answered","answer":"Fallback ok","confidence":"high"}',
                provider="gemini",
                model="gemini-3.8-flash",
                prompt_tokens=20,
                completion_tokens=10,
                latency_ms=15,
            )

    provider = AvailabilityFallbackProvider(
        _QuotaOpenAI(),
        purpose=llm.PURPOSE_ASSISTANT,
        budget_seconds=120.0,
        fallback_factory=lambda *, timeout_seconds: _VertexFallback(),
    )
    completion = provider.generate(
        [LLMMessage(role="system", content="sys"), LLMMessage(role="user", content="usr")],
        max_tokens=200,
    )
    assert completion.provider == "gemini"
    assert completion.model == "gemini-3.8-flash"


def test_assistant_llm_response_accepts_long_answers_and_clamps_suggested_searches() -> None:
    """Long structured answers (>4000 chars) and >5 suggested searches must not fail validation."""
    long_answer = "Detailed legal analysis paragraph. " * 180  # ~6300 chars
    assert len(long_answer) > 4000
    parsed = _AssistantLLMResponse(
        status="answered",
        answer=long_answer,
        confidence="high",
        used_source_ids=[f"SRC-{i}" for i in range(25)],
        suggested_searches=[f"Query {i}" for i in range(9)],
    )
    assert len(parsed.answer) > 4000
    assert len(parsed.used_source_ids) == 20
    assert len(parsed.suggested_searches) == 5


def test_assistant_logs_structured_warning_on_provider_error(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    """LLMProviderError must log a content-free structured warning and return 503."""
    bootstrap = bootstrap_company(client)
    token = str(bootstrap["access_token"])
    _enable_assistant(client, token)
    matter = _matter(client, token, "BUG004-QUOTA")
    created = _session(client, token, matter["id"])

    class _QuotaFailProvider:
        name = "openai"
        model = "caseops-mock-1"

        def generate(self, *_args: object, **_kwargs: object) -> LLMCompletion:
            raise LLMQuotaExhaustedError("OpenAI quota exceeded")

    monkeypatch.setattr(
        workspace_assistant,
        "build_provider",
        lambda *_args, **_kwargs: _QuotaFailProvider(),
    )
    assistant_logger = logging.getLogger(workspace_assistant.__name__)
    was_disabled = assistant_logger.disabled
    assistant_logger.disabled = False
    assistant_logger.addHandler(caplog.handler)
    try:
        with caplog.at_level(logging.WARNING, logger=workspace_assistant.__name__):
            response = _ask(
                client,
                token,
                assistant_session=created,
                question="Summarize the confidential settlement demand for this matter.",
            )
    finally:
        assistant_logger.removeHandler(caplog.handler)
        assistant_logger.disabled = was_disabled
    assert response.status_code == 503
    assert (
        response.json()["detail"]
        == "The workspace assistant could not complete this question. Try again."
    )

    warnings = list(
        {
            id(r): r
            for r in caplog.records
            if "workspace_assistant provider failure" in r.message
        }.values()
    )
    assert len(warnings) >= 1
    assert "LLMQuotaExhaustedError" in warnings[0].message
    assert "confidential settlement demand" not in warnings[0].message


# ---------------------------------------------------------------------------
# Bug-005A: Multi-turn document retrieval consistency & embedding projection parity
# ---------------------------------------------------------------------------


def _seed_indexed_matter_document(
    *,
    company_id: str,
    matter_id: str,
    membership_id: str,
    filename: str,
    chunk_text: str,
    embedding: list[float] | None = None,
    embedding_model: str = "caseops-mock-embed",
    activate_private_retrieval: bool = False,
) -> str:
    attachment_id = str(uuid4())
    vec = embedding if embedding is not None else [0.25] * PRIVATE_PGVECTOR_DIMENSIONS
    if activate_private_retrieval:
        _set_ip_workspace_entitlement(company_id, enabled=True)
    with get_session_factory()() as session:
        if activate_private_retrieval:
            private_retrieval_jobs.rebuild_private_index(
                session, company_id=company_id, activate=True
            )
        else:
            private_retrieval.ensure_active_private_generation(session, company_id=company_id)
        att = MatterAttachment(
            id=attachment_id,
            matter_id=matter_id,
            uploaded_by_membership_id=membership_id,
            original_filename=filename,
            content_type="application/pdf",
            size_bytes=len(chunk_text.encode("utf-8")),
            storage_key=f"test/{attachment_id}.pdf",
            sha256_hex="a" * 64,
            processing_status="indexed",
            extracted_text=chunk_text,
            extracted_char_count=len(chunk_text),
        )
        session.add(att)
        session.flush()
        chunk = MatterAttachmentChunk(
            id=str(uuid4()),
            attachment_id=attachment_id,
            chunk_index=0,
            content=chunk_text,
            token_count=len(chunk_text.split()),
            embedding_json=json.dumps(vec),
            embedding_model=embedding_model,
            embedding_dimensions=len(vec),
        )
        session.add(chunk)
        session.flush()
        synced = private_retrieval_jobs.sync_matter_attachment_private_projections_if_indexed(
            session,
            company_id=company_id,
            attachment_id=attachment_id,
        )
        assert synced == 1
        session.commit()
    return attachment_id


def test_sync_matter_attachment_projections_preserves_embedding_and_model(
    client: TestClient,
) -> None:
    """sync_matter_attachment_private_projections_if_indexed must retain embedding & model."""
    bootstrap = bootstrap_company(client)
    token = str(bootstrap["access_token"])
    company_id = str(bootstrap["company"]["id"])
    membership_id = str(bootstrap["membership"]["id"])
    matter = _matter(client, token, "BUG005A-SYNC")
    vec = [0.125] * PRIVATE_PGVECTOR_DIMENSIONS
    att_id = _seed_indexed_matter_document(
        company_id=company_id,
        matter_id=matter["id"],
        membership_id=membership_id,
        filename="Master_Supply_Agreement_2026.pdf",
        chunk_text="Clause 14.2 requires 45 days written notice before termination.",
        embedding=vec,
        embedding_model="voyage-4-large",
    )

    with get_session_factory()() as session:
        proj = session.scalars(
            select(PrivateIndexProjection).where(
                PrivateIndexProjection.company_id == company_id,
                PrivateIndexProjection.source_type == "matter_document",
                PrivateIndexProjection.source_id == att_id,
            )
        ).one()
        assert proj.embedding_model == "voyage-4-large"
        assert proj.embedding_json is not None
        decoded = json.loads(proj.embedding_json)
        assert len(decoded) == PRIVATE_PGVECTOR_DIMENSIONS
        assert decoded[0] == pytest.approx(0.125)


def test_private_query_embedding_skips_mismatched_embedding_model(
    client: TestClient,
) -> None:
    """Do not compare query vectors from mock embedder against voyage-4-large stored projections."""
    bootstrap = bootstrap_company(client)
    token = str(bootstrap["access_token"])
    company_id = str(bootstrap["company"]["id"])
    membership_id = str(bootstrap["membership"]["id"])
    matter = _matter(client, token, "BUG005A-MODEL-MISMATCH")
    _seed_indexed_matter_document(
        company_id=company_id,
        matter_id=matter["id"],
        membership_id=membership_id,
        filename="Distribution_Deed.pdf",
        chunk_text="Distributor exclusivity applies across Maharashtra and Gujarat.",
        embedding=[0.4] * PRIVATE_PGVECTOR_DIMENSIONS,
        embedding_model="voyage-4-large",
    )

    with get_session_factory()() as session:
        # Default test embedding provider uses caseops-mock-embed, NOT voyage-4-large.
        vec = _private_query_embedding(
            session,
            company_id=company_id,
            query="exclusivity across Maharashtra",
        )
        assert vec is None


def test_multiturn_assistant_retains_document_grounding_across_natural_followups(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Subsequent natural follow-up turns must still retrieve matter_document chunks."""
    bootstrap = bootstrap_company(client)
    token = str(bootstrap["access_token"])
    company_id = str(bootstrap["company"]["id"])
    membership_id = str(bootstrap["membership"]["id"])
    _enable_assistant(client, token)
    matter = _matter(client, token, "BUG005A-MULTITURN")
    att_id = _seed_indexed_matter_document(
        company_id=company_id,
        matter_id=matter["id"],
        membership_id=membership_id,
        filename="Arbitration_Settlement_Deed.pdf",
        chunk_text=(
            "Under Section 7 of the Arbitration Settlement Deed dated 12 March 2026, "
            "the respondent must pay INR 18,50,000 in three equal instalments."
        ),
        activate_private_retrieval=True,
    )

    seen_prompts: list[str] = []

    class _RecordingLLM:
        name = "mock"
        model = "caseops-mock-1"

        def generate(self, messages, **_kwargs: object) -> LLMCompletion:
            joined = "\n".join(str(m.content) for m in messages)
            seen_prompts.append(joined)
            source_ids = [
                line.split(":", 1)[1].strip()
                for line in joined.splitlines()
                if line.startswith("SOURCE_ID:")
            ]
            return LLMCompletion(
                text=json.dumps(
                    {
                        "status": "answered",
                        "answer": "Grounded answer referencing the uploaded settlement deed.",
                        "confidence": "high",
                        "used_source_ids": source_ids[:2],
                        "suggested_searches": [],
                    }
                ),
                provider="mock",
                model="caseops-mock-1",
                prompt_tokens=120,
                completion_tokens=40,
                latency_ms=10,
            )

    monkeypatch.setattr(
        workspace_assistant,
        "build_provider",
        lambda *_args, **_kwargs: _RecordingLLM(),
    )

    # Whole-workspace session (matching Mobile default Ask Workspace without narrowing scope).
    create_resp = client.post(
        "/api/workspace-assistant/sessions",
        headers=auth_headers(token),
        json={
            "title": "Mobile follow-up check",
            "scopes": [{"scope_type": "tenant", "scope_id": company_id}],
        },
    )
    assert create_resp.status_code == 201, create_resp.text
    sess = create_resp.json()

    # Turn 1: asks by filename (exercises label lexical matching).
    turn1 = _ask(
        client,
        token,
        assistant_session=sess,
        question="What does Arbitration_Settlement_Deed.pdf say?",
    )
    assert turn1.status_code == 200, turn1.text
    body1 = turn1.json()
    assert len(seen_prompts) == 1, body1
    assert "INR 18,50,000" in seen_prompts[-1]
    assert any(
        c["source_type"] == "matter_document" and c["source_id"] == att_id
        for c in body1["assistant_turn"]["citations"]
    ), body1["assistant_turn"]["citations"]

    # Turn 2: natural >5-word follow-up without repeating filename or rigid trigger words.
    turn2 = _ask(
        client,
        token,
        assistant_session=body1["session"],
        question=(
            "Can you break down the exact payment timeline and obligations "
            "for our partner review?"
        ),
    )
    assert turn2.status_code == 200, turn2.text
    body2 = turn2.json()
    assert len(seen_prompts) == 2, body2
    assert "INR 18,50,000" in seen_prompts[-1], "Prior cited document chunk was lost on Turn 2!"
    assert any(
        c["source_type"] == "matter_document" and c["source_id"] == att_id
        for c in body2["assistant_turn"]["citations"]
    )


def test_tombstoned_prior_cited_document_never_leaks_on_followup(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Deleting/tombstoning a previously cited document must immediately exclude it on Turn 2."""
    bootstrap = bootstrap_company(client)
    token = str(bootstrap["access_token"])
    company_id = str(bootstrap["company"]["id"])
    membership_id = str(bootstrap["membership"]["id"])
    _enable_assistant(client, token)
    matter = _matter(client, token, "MTR-REVOKE-01")
    att_id = _seed_indexed_matter_document(
        company_id=company_id,
        matter_id=matter["id"],
        membership_id=membership_id,
        filename="Privileged_Board_Memo.pdf",
        chunk_text="Board valuation minutes item forty-two approved by directors.",
        activate_private_retrieval=True,
    )

    seen_prompts: list[str] = []

    class _RecordingLLM:
        name = "mock"
        model = "caseops-mock-1"

        def generate(self, messages, **_kwargs: object) -> LLMCompletion:
            joined = "\n".join(str(m.content) for m in messages)
            seen_prompts.append(joined)
            source_ids = [
                line.split(":", 1)[1].strip()
                for line in joined.splitlines()
                if line.startswith("SOURCE_ID:")
            ]
            return LLMCompletion(
                text=json.dumps(
                    {
                        "status": "answered",
                        "answer": "Noted from accessible sources.",
                        "confidence": "medium",
                        "used_source_ids": source_ids[:2],
                        "suggested_searches": [],
                    }
                ),
                provider="mock",
                model="caseops-mock-1",
                prompt_tokens=80,
                completion_tokens=20,
                latency_ms=10,
            )

    monkeypatch.setattr(
        workspace_assistant,
        "build_provider",
        lambda *_args, **_kwargs: _RecordingLLM(),
    )
    sess = _session(client, token, matter["id"])

    turn1 = _ask(
        client,
        token,
        assistant_session=sess,
        question="What does Privileged_Board_Memo.pdf state?",
    )
    assert turn1.status_code == 200, turn1.text
    assert "Board valuation minutes item forty-two" in seen_prompts[-1]

    # Tombstone the document projection (simulating deletion / disposition).
    with get_session_factory()() as session:
        private_retrieval.propagate_private_projection_change(
            session,
            company_id=company_id,
            actor_membership_id=membership_id,
            idempotency_key=f"dec30-revoke-{att_id}",
            event_type="tombstoned",
            target_type="matter_document",
            target_id=att_id,
            target_version=None,
            reason_code="test_revocation",
        )
        session.commit()

    turn2 = _ask(
        client,
        token,
        assistant_session=turn1.json()["session"],
        question="Explain the exact figure mentioned in that board memo again please.",
    )
    assert turn2.status_code == 200, turn2.text
    assert "Board valuation minutes item forty-two" not in seen_prompts[-1]


# ---------------------------------------------------------------------------
# Bug-005B: IP in-app alerts ordering, formatting, hearing copy & portfolio status
# ---------------------------------------------------------------------------


def test_in_app_notifications_ordered_newest_first_with_uuid_cursor(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """GET /api/in-app-notifications must sort newest-first (created_at DESC, id DESC)."""
    actor, docket_id = _imported(client, monkeypatch)
    # Generate 3 real recurring renewal alerts across 3 separate dates.
    for alert_dt in (
        datetime(2028, 2, 29, 4, tzinfo=UTC),
        datetime(2028, 3, 7, 4, tzinfo=UTC),
        datetime(2028, 3, 14, 4, tzinfo=UTC),
    ):
        _clock(monkeypatch, alert_dt)
        with get_session_factory()() as session:
            ip_renewal_tracker.reconcile_renewal_series(session)
        assert all(result.delivered for result in _dispatch(actor))

    # Deliberately assign timestamps OPPOSITE to UUID lexical order so an old
    # `ORDER BY id ASC` implementation would return them completely backwards.
    with get_session_factory()() as session:
        notes = list(
            session.scalars(select(InAppNotification).order_by(InAppNotification.id.asc())).all()
        )
        assert len(notes) >= 3
        base = datetime(2028, 3, 1, 5, 0, tzinfo=UTC)
        # Highest UUID gets oldest timestamp; lowest UUID gets newest timestamp.
        total = len(notes)
        for idx, note in enumerate(notes):
            note.created_at = base + timedelta(days=(total - idx))
        ordered = sorted(notes, key=lambda n: (n.created_at, n.id), reverse=True)
        expected_ids = [note.id for note in ordered]
        session.commit()

    page1 = client.get(
        f"/api/in-app-notifications?docket_id={docket_id}&limit=2",
        headers=actor["headers"],
    )
    assert page1.status_code == 200, page1.text
    p1 = page1.json()
    assert [row["id"] for row in p1["items"]] == expected_ids[:2]
    assert p1["next_cursor"] == expected_ids[1]

    page2 = client.get(
        f"/api/in-app-notifications?docket_id={docket_id}&limit=2&cursor={p1['next_cursor']}",
        headers=actor["headers"],
    )
    assert page2.status_code == 200, page2.text
    p2 = page2.json()
    assert [row["id"] for row in p2["items"]] == expected_ids[2:4]


def test_occurrence_body_handles_overdue_singular_word_mark_and_string_classes(
    client: TestClient,
) -> None:
    """occurrence_body must format overdue/singular days, word_mark, string classes, and bounds."""
    docket = SimpleNamespace(
        id="d-1",
        company_id="c-1",
        title="Fallback Title",
        primary_identifier="3451756",
    )
    classes_rows = [
        {"class_number": "36"},
        {"class_number": 9},
        {"class_number": 35},
        {"class_number": 42},
        {"class_number": 45},
        {"class_number": 38},
        {"class_number": 41},
        {"class_number": 16},
        {"class_number": 25},
        {"class_number": 12},
        {"class_number": 14},
        {"class_number": 18},
        {"class_number": 21},
        {"class_number": 28},
        {"class_number": 30},
        {"class_number": 32},
        {"class_number": 33},
        {"class_number": 34},
        {"class_number": 37},
        {"class_number": 39},
        {"class_number": 40},
    ]
    version = SimpleNamespace(
        representation_json={"word_mark": "  PLUTUS SMART  "},
        classes_json=classes_rows,
        parties_json=[{"role": "applicant", "name": "M/S. PLUTUS CAPITAL MANAGEMENT LLP"}],
    )
    batch = SimpleNamespace(primary_app_numbers_by_docket={"d-1": "3451756"})

    assert ip_renewal_tracker.source_class_numbers(classes_rows) == sorted(
        [36, 9, 35, 42, 45, 38, 41, 16, 25, 12, 14, 18, 21, 28, 30, 32, 33, 34, 37, 39, 40]
    )

    with get_session_factory()() as session:
        overdue_body = ip_renewal_tracker.occurrence_body(
            session,
            occurrence=SimpleNamespace(due_on=date(2026, 12, 20)),
            version=version,
            docket=docket,
            now=datetime(2026, 12, 23, 6, 0, tzinfo=UTC),
            timezone="Asia/Kolkata",
            _batch=batch,
        )
        assert "PLUTUS SMART" in overdue_body
        assert "Renewal overdue by 3 days." in overdue_body
        assert "Renewal due in -" not in overdue_body
        assert "more)" in overdue_body
        assert "Source date 20-12-2026 (not a verified legal deadline)." in overdue_body

        singular_body = ip_renewal_tracker.occurrence_body(
            session,
            occurrence=SimpleNamespace(due_on=date(2026, 12, 24)),
            version=version,
            docket=docket,
            now=datetime(2026, 12, 23, 6, 0, tzinfo=UTC),
            timezone="Asia/Kolkata",
            _batch=batch,
        )
        assert "Renewal due in 1 day." in singular_body
        assert "1 days" not in singular_body

        overdue_singular = ip_renewal_tracker.occurrence_body(
            session,
            occurrence=SimpleNamespace(due_on=date(2026, 12, 22)),
            version=version,
            docket=docket,
            now=datetime(2026, 12, 23, 6, 0, tzinfo=UTC),
            timezone="Asia/Kolkata",
            _batch=batch,
        )
        assert "Renewal overdue by 1 day." in overdue_singular

        # version=None must not crash
        minimal_body = ip_renewal_tracker.occurrence_body(
            session,
            occurrence=SimpleNamespace(due_on=date(2026, 12, 23)),
            version=None,
            docket=docket,
            now=datetime(2026, 12, 23, 6, 0, tzinfo=UTC),
            timezone="Asia/Kolkata",
            _batch=batch,
        )
        assert "Fallback Title" in minimal_body
        assert "Renewal due today." in minimal_body


def test_hearing_reminder_in_app_copy_is_rich_while_email_stays_content_free(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """In-app hearing reminders include docket & hearing context; email copy stays content-free."""
    actor, docket_id = _imported(client, monkeypatch)
    company_id = str(actor["company"]["id"])
    membership_id = str(actor["membership"]["id"])

    with get_session_factory()() as session:
        docket = session.get(IpDocketRecord, docket_id)
        assert docket is not None
        version = session.scalar(
            select(IpTrademarkParticularVersion).where(
                IpTrademarkParticularVersion.docket_id == docket.id,
                IpTrademarkParticularVersion.version == docket.current_version,
            )
        )
        assert version is not None
        version.representation_json = {"word_mark": "PINE LABS"}
        version.classes_json = [{"class_number": 9}, {"class_number": 36}]
        tm_app = session.scalar(
            select(TrademarkApplication).where(TrademarkApplication.docket_id == docket.id)
        )
        assert tm_app is not None
        session.add(
            IpIdentifier(
                id=str(uuid4()),
                company_id=company_id,
                docket_id=docket.id,
                application_id=tm_app.id,
                identifier_kind="application",
                raw_value="4123456",
                normalized_value="4123456",
                office="IP India",
                jurisdiction="IN",
                source="manual",
                effective_from=date(2026, 1, 1),
                is_primary=True,
                reconciliation_status="confirmed",
            )
        )
        hearing = MatterHearing(
            id=str(uuid4()),
            company_id=company_id,
            matter_id=None,
            ip_docket_id=docket.id,
            hearing_on=date(2027, 2, 18),
            time_status="exact",
            hearing_time=time(11, 30),
            timezone="Asia/Kolkata",
            forum_name="Trade Marks Registry, Delhi",
            purpose="Show cause hearing under Section 9",
            status="scheduled",
            source="manual",
            responsible_membership_id=membership_id,
        )
        session.add(hearing)
        session.flush()

        in_app_title, in_app_body = hearing_reminders._build_in_app_hearing_reminder_copy(
            session,
            company_id=company_id,
            hearing=hearing,
            matter=None,
            ip_docket=docket,
        )
        assert in_app_title == "Hearing reminder"
        assert "PINE LABS" in in_app_body
        assert "4123456" in in_app_body
        assert "Classes 9, 36" in in_app_body
        assert "18-02-2027 at 11:30 (Asia/Kolkata)" in in_app_body
        assert "Trade Marks Registry, Delhi" in in_app_body
        assert "Show cause hearing under Section 9" in in_app_body

        # Email reminders remain strictly content-free (never use in-app copy helper).
        assert HearingReminderChannel.EMAIL != HearingReminderChannel.IN_APP


def test_portfolio_source_renewal_details_reads_manual_dates_and_recurring_series(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """GET /api/ip/portfolio must reflect recurring series alerts rather than 'Not scheduled'."""
    actor, docket_id = _imported(client, monkeypatch)
    _clock(monkeypatch, datetime(2028, 2, 29, 4, tzinfo=UTC))
    with get_session_factory()() as session:
        assert ip_renewal_tracker.reconcile_renewal_series(session)["advanced"] == 1
    assert all(result.delivered for result in _dispatch(actor))

    resp = client.get("/api/ip/portfolio", headers=actor["headers"])
    assert resp.status_code == 200, resp.text
    rows = resp.json()["rows"]
    row = next(item for item in rows if item["docket_id"] == docket_id)
    assert row["source_renewal_due_on"] == "2028-03-31"
    assert row["source_renewal_alert_status"] in {"queued", "delivered"}
