"""Durable async AI & sync job architecture and timeout/lock resilience regressions (2026-12-26).

Covers:
- 202 Accepted enqueue + immediate Cloud Run Job wake (`caseops-ai-jobs`) with zero
  in-process execution in `cloud_run_job` mode (`--cpu-throttling` safety).
- In-flight deduplication (repeat clicks return the same job ID, distinct payloads create
  distinct jobs, terminal jobs allow fresh submission).
- Worker execution through `ai_jobs.process_pending_ai_jobs` & `run_async_ai_job` with
  live progress stages, atomic CAS claim, `no_paid_providers` restoration, cancellation,
  tenant isolation, and stale lease recovery (`recover_stale_ai_jobs` + settle-on-read).
- Exact error classification (`needs_grounding` 422, `quota_exhausted` 429, `conflict` 409,
  `provider_unavailable` 503, `timed_out` 504) so timeouts are never mislabeled as grounding.
- Sync backend hardening: 100 MB bulk attachment ZIP cap (413), zero-retry LLM budgets for
  `matter_file_qa` and `legal_update:summary`, stale bulk order import settlement on read,
  and static check that `api/routes/ai_jobs.py` dispatches exclusively via `dispatch_ai_job`.
"""

from __future__ import annotations

import ast
import datetime
from pathlib import Path
from types import SimpleNamespace

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient

from caseops_api.core.automated_test_context import paid_providers_blocked_for_request
from caseops_api.db.models import (
    AsyncAiJob,
    MatterAttachment,
    TrackedCase,
    TrackedCaseBookmark,
    TrackedCaseBulkImportItem,
    TrackedCaseBulkImportJob,
)
from caseops_api.db.session import get_session_factory
from caseops_api.services import ai_jobs, async_ai_jobs, document_dispatch
from caseops_api.services.llm import OpenAIProvider, build_provider
from tests.test_auth_company import auth_headers, bootstrap_company

NO_PAID = {"X-CaseOps-Automated-Test": "no-paid-providers"}
REPO_ROOT = Path(__file__).resolve().parents[3]


def _cloud_dispatch(monkeypatch: pytest.MonkeyPatch, *, accepted: bool = True) -> list[dict]:
    real = document_dispatch.get_settings()
    settings = SimpleNamespace(
        env=real.env,
        gcp_project_id="perfect-period-305406",
        ai_job_dispatch_mode="cloud_run_job",
        ai_job_run_region="asia-south1",
        ai_job_run_job="caseops-ai-jobs",
    )
    monkeypatch.setattr(document_dispatch, "get_settings", lambda: settings)
    wakes: list[dict] = []

    async def wake(**kwargs):
        wakes.append(kwargs)
        return accepted

    monkeypatch.setattr(document_dispatch, "_wake_cloud_run_queue", wake)
    return wakes


def _bootstrap_tenant(client: TestClient, *, slug: str, email: str) -> dict:
    client.cookies.clear()
    res = client.post(
        "/api/bootstrap/company",
        json={
            "company_name": f"{slug.title()} Legal LLP",
            "company_slug": slug,
            "company_type": "law_firm",
            "owner_full_name": "Workspace Owner",
            "owner_email": email,
            "owner_password": "FoundersPass123!",
        },
    )
    assert res.status_code == 200, res.text
    return res.json()


def _create_matter(client: TestClient, token: str, *, code: str = "ASYNC-2026-01") -> str:
    res = client.post(
        "/api/matters/",
        headers=auth_headers(token),
        json={
            "matter_code": code,
            "title": "Consumer matter - Async Forum Resilience",
            "client_name": "Trident Claimant",
            "opposing_party": "Trident Builders Pvt Ltd",
            "court_name": "NCDRC",
            "forum_level": "tribunal",
            "practice_area": "Consumer",
            "description": "Builder delayed possession by 3 years; claim Rs 2.2 crore.",
        },
    )
    assert res.status_code in {200, 201}, res.text
    return str(res.json()["id"])


def _age_job(job_id: str, *, minutes: int, status_value: str | None = None) -> None:
    with get_session_factory()() as session:
        row = session.get(AsyncAiJob, job_id)
        assert row is not None
        cutoff = datetime.datetime.now(datetime.UTC) - datetime.timedelta(minutes=minutes)
        row.created_at = cutoff
        row.updated_at = cutoff
        if status_value is not None:
            row.status = status_value
            if status_value == "running":
                row.started_at = cutoff
        session.commit()


# --------------------------------------------------------------------------- #
# 1. Static guard: dispatch exclusively via dispatch_ai_job
# --------------------------------------------------------------------------- #


def test_ai_jobs_routes_never_call_raw_background_tasks_add_task() -> None:
    route_file = REPO_ROOT / "apps/api/src/caseops_api/api/routes/ai_jobs.py"
    tree = ast.parse(route_file.read_text(encoding="utf-8"))
    for node in ast.walk(tree):
        if isinstance(node, ast.Attribute) and node.attr == "add_task":
            pytest.fail(f"Raw add_task forbidden in {route_file}: line {node.lineno}")


# --------------------------------------------------------------------------- #
# 2. Cloud Run Job dispatch + idempotent deduplication
# --------------------------------------------------------------------------- #


@pytest.mark.parametrize("accepted", [True, False])
def test_forum_recommendation_async_wakes_cloud_run_job_and_deduplicates(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
    accepted: bool,
) -> None:
    wakes = _cloud_dispatch(monkeypatch, accepted=accepted)
    token = bootstrap_company(client)["access_token"]
    matter_id = _create_matter(client, token, code="ASYNC-FORUM-1")

    first = client.post(
        f"/api/matters/{matter_id}/recommendations/async",
        headers=auth_headers(token),
        json={"type": "forum", "lawyer_thinking": "Check NCDRC vs State Commission"},
    )
    assert first.status_code == 202, first.text
    first_body = first.json()
    assert first_body["kind"] == "recommendation_generate"
    assert first_body["status"] == "queued"
    assert first_body["deduplicated"] is False
    assert first_body["matter_id"] == matter_id
    assert first_body["resource_id"] == f"{matter_id}:forum"
    assert wakes == [
        {"project": "perfect-period-305406", "region": "asia-south1", "job": "caseops-ai-jobs"}
    ]

    # Clicking "Forum" a second time while queued returns the exact same job without a second wake.
    second = client.post(
        f"/api/matters/{matter_id}/recommendations/async",
        headers=auth_headers(token),
        json={"type": "forum", "lawyer_thinking": "Check NCDRC vs State Commission"},
    )
    assert second.status_code == 202, second.text
    second_body = second.json()
    assert second_body["id"] == first_body["id"]
    assert second_body["deduplicated"] is True
    assert len(wakes) == 1

    # Different recommendation type creates a distinct job and wakes the queue again.
    authority = client.post(
        f"/api/matters/{matter_id}/recommendations/async",
        headers=auth_headers(token),
        json={"type": "authority"},
    )
    assert authority.status_code == 202, authority.text
    assert authority.json()["id"] != first_body["id"]
    assert len(wakes) == 2

    # Active-only list returns both queued jobs for this matter.
    listed = client.get(
        f"/api/ai-jobs?matter_id={matter_id}&active_only=true",
        headers=auth_headers(token),
    )
    assert listed.status_code == 200, listed.text
    ids = {row["id"] for row in listed.json()["jobs"]}
    assert ids == {first_body["id"], authority.json()["id"]}


# --------------------------------------------------------------------------- #
# 3. End-to-end execution via worker, progress stages, and no_paid_providers
# --------------------------------------------------------------------------- #


@pytest.mark.parametrize("marked_no_paid", [True, False])
def test_worker_runs_forum_job_restores_no_paid_marker_and_stores_result(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
    marked_no_paid: bool,
) -> None:
    _cloud_dispatch(monkeypatch, accepted=True)
    token = bootstrap_company(client)["access_token"]
    matter_id = _create_matter(client, token, code=f"ASYNC-EXEC-{int(marked_no_paid)}")

    observed_no_paid: list[bool] = []
    observed_stages: list[tuple[str, int, str]] = []

    def fake_execute(session, *, context, job, payload, report):
        del session, context, job
        observed_no_paid.append(paid_providers_blocked_for_request())
        report("gathering_sources", 35, "Retrieving verified authorities…")
        observed_stages.append(("gathering_sources", 35, "Retrieving verified authorities…"))
        report("generating", 68, "Generating grounded forum recommendation…")
        observed_stages.append(("generating", 68, "Generating grounded forum recommendation…"))
        assert payload["type"] == "forum"
        return (
            "recommendation",
            "rec-forum-123",
            {
                "id": "rec-forum-123",
                "type": "forum",
                "title": "Forum selection for Consumer matter",
                "summary": "File before State Commission / NCDRC depending on consideration paid.",
            },
        )

    monkeypatch.setattr(async_ai_jobs, "_execute_kind", fake_execute)

    headers = {**auth_headers(token), **(NO_PAID if marked_no_paid else {})}
    queued = client.post(
        f"/api/matters/{matter_id}/recommendations/async",
        headers=headers,
        json={"type": "forum"},
    )
    assert queued.status_code == 202, queued.text
    job_id = queued.json()["id"]

    # Process through the shared caseops-ai-jobs batch runner.
    outcomes: dict[str, int] = {}
    attempted = ai_jobs.drain_ai_jobs(limit=5, outcomes=outcomes)
    assert attempted >= 1
    assert outcomes.get("completed", 0) >= 1
    assert observed_no_paid == [marked_no_paid]
    assert len(observed_stages) == 2

    done = client.get(f"/api/ai-jobs/{job_id}", headers=auth_headers(token))
    assert done.status_code == 200, done.text
    body = done.json()
    assert body["status"] == "completed"
    assert body["progress_pct"] == 100
    assert body["result_resource_type"] == "recommendation"
    assert body["result_resource_id"] == "rec-forum-123"
    assert body["result"]["type"] == "forum"
    assert body["attempt_count"] == 1

    # Re-running the same completed job is a no-op (atomic CAS claim refuses).
    async_ai_jobs.run_async_ai_job(job_id)
    assert len(observed_no_paid) == 1


# --------------------------------------------------------------------------- #
# 4. Exact error classification (never mislabeling timeout/503 as grounding)
# --------------------------------------------------------------------------- #


@pytest.mark.parametrize(
    ("exc_factory", "expected_http", "expected_code"),
    [
        (
            lambda: HTTPException(
                status_code=422,
                detail="No verified authorities matched the matter facts.",
            ),
            422,
            "needs_grounding",
        ),
        (
            lambda: HTTPException(
                status_code=429,
                detail={
                    "detail": "AI provider monthly quota reached.",
                    "type": "llm_quota_exhausted",
                },
            ),
            429,
            "quota_exhausted",
        ),
        (
            lambda: HTTPException(status_code=409, detail="Matter is disposed."),
            409,
            "conflict",
        ),
        (
            lambda: HTTPException(
                status_code=503, detail="Upstream LLM provider temporarily unavailable."
            ),
            503,
            "provider_unavailable",
        ),
    ],
)
def test_worker_classifies_http_errors_accurately(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
    exc_factory,
    expected_http: int,
    expected_code: str,
) -> None:
    _cloud_dispatch(monkeypatch, accepted=True)
    token = bootstrap_company(client)["access_token"]
    matter_id = _create_matter(client, token, code=f"ASYNC-ERR-{expected_http}")

    def failing_execute(*args, **kwargs):
        del args, kwargs
        raise exc_factory()

    monkeypatch.setattr(async_ai_jobs, "_execute_kind", failing_execute)

    queued = client.post(
        f"/api/matters/{matter_id}/recommendations/async",
        headers=auth_headers(token),
        json={"type": "forum"},
    )
    assert queued.status_code == 202
    job_id = queued.json()["id"]

    async_ai_jobs.run_async_ai_job(job_id)

    read = client.get(f"/api/ai-jobs/{job_id}", headers=auth_headers(token))
    assert read.status_code == 200
    body = read.json()
    assert body["status"] == "failed"
    assert body["error_http_status"] == expected_http
    assert body["error_code"] == expected_code
    assert body["error_detail"]


# --------------------------------------------------------------------------- #
# 5. Cancellation, tenant isolation, and stale lease recovery
# --------------------------------------------------------------------------- #


def test_cancel_tenant_isolation_and_stale_lease_recovery(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _cloud_dispatch(monkeypatch, accepted=True)
    token_a = _bootstrap_tenant(client, slug="async-firm-a", email="a@firma.in")["access_token"]
    token_b = _bootstrap_tenant(client, slug="async-firm-b", email="b@firmb.in")["access_token"]
    matter_id = _create_matter(client, token_a, code="ASYNC-ISO-1")

    queued = client.post(
        f"/api/matters/{matter_id}/recommendations/async",
        headers=auth_headers(token_a),
        json={"type": "remedy"},
    )
    assert queued.status_code == 202
    job_id = queued.json()["id"]

    # Firm B cannot read or cancel Firm A's job.
    assert client.get(f"/api/ai-jobs/{job_id}", headers=auth_headers(token_b)).status_code == 404
    assert (
        client.post(f"/api/ai-jobs/{job_id}/cancel", headers=auth_headers(token_b)).status_code
        == 404
    )

    # Firm A cancels the queued job cleanly; subsequent worker run skips it.
    cancelled = client.post(f"/api/ai-jobs/{job_id}/cancel", headers=auth_headers(token_a))
    assert cancelled.status_code == 200, cancelled.text
    assert cancelled.json()["status"] == "cancelled"

    called: list[str] = []
    monkeypatch.setattr(async_ai_jobs, "_execute_kind", lambda *a, **kw: called.append("ran"))
    async_ai_jobs.run_async_ai_job(job_id)
    assert called == []

    # After cancellation, a fresh identical request creates a new job.
    requeued = client.post(
        f"/api/matters/{matter_id}/recommendations/async",
        headers=auth_headers(token_a),
        json={"type": "remedy"},
    )
    assert requeued.status_code == 202
    stale_job_id = requeued.json()["id"]
    assert stale_job_id != job_id

    # Simulate a crashed worker whose running lease is > 15 minutes old -> settle on read.
    _age_job(stale_job_id, minutes=20, status_value="running")
    settled = client.get(f"/api/ai-jobs/{stale_job_id}", headers=auth_headers(token_a))
    assert settled.status_code == 200
    assert settled.json()["status"] == "failed"
    assert settled.json()["error_code"] == "timed_out"
    assert settled.json()["error_http_status"] == 504

    # Also verify shared recover_stale_ai_jobs catches expired queued jobs.
    queued2 = client.post(
        f"/api/matters/{matter_id}/recommendations/async",
        headers=auth_headers(token_a),
        json={"type": "next_best_action"},
    )
    stale_queued_id = queued2.json()["id"]
    _age_job(stale_queued_id, minutes=25, status_value="queued")
    recovered = ai_jobs.recover_stale_ai_jobs(limit=10)
    assert recovered >= 1
    with get_session_factory()() as session:
        row = session.get(AsyncAiJob, stale_queued_id)
        assert row is not None and row.status == "failed" and row.error_code == "timed_out"


# --------------------------------------------------------------------------- #
# 6. Additional async enqueue endpoints smoke (202 Accepted)
# --------------------------------------------------------------------------- #


def test_additional_async_endpoints_enqueue_cleanly(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _cloud_dispatch(monkeypatch, accepted=True)
    token = bootstrap_company(client)["access_token"]
    matter_id = _create_matter(client, token, code="ASYNC-ENDPOINTS-1")

    brief_res = client.post(
        "/api/research/brief-analysis/analyze/async",
        headers=auth_headers(token),
        json={
            "title": "Sample Appeal Brief",
            "brief_text": (
                "The appellant challenges the order of the State Consumer Commission "
                "under Section 51 of the Consumer Protection Act, 2019 seeking refund "
                "with interest for delayed handover of residential flat."
            ),
        },
    )
    assert brief_res.status_code == 202, brief_res.text
    assert brief_res.json()["kind"] == "brief_analysis"

    summary_res = client.post(
        f"/api/matters/{matter_id}/summary/regenerate/async",
        headers=auth_headers(token),
    )
    assert summary_res.status_code == 202, summary_res.text
    assert summary_res.json()["kind"] == "matter_summary_regenerate"

    cause_res = client.post(
        "/api/cause-lists/official/auto-sync/async",
        headers=auth_headers(token),
        json={"listing_date": "2026-12-26"},
    )
    assert cause_res.status_code == 202, cause_res.text
    assert cause_res.json()["kind"] == "official_cause_list_sync"

    ip_res = client.post(
        "/api/ip/registry/sync-official-feeds/async",
        headers=auth_headers(token),
        json={"feeds": ["well_known_tm"]},
    )
    assert ip_res.status_code == 202, ip_res.text
    assert ip_res.json()["kind"] == "ip_official_feeds_sync"

    lu_res = client.post(
        "/api/statutes/legal-updates/sources/prs_acts_parliament/sync/async?limit=10",
        headers=auth_headers(token),
    )
    assert lu_res.status_code == 202, lu_res.text
    assert lu_res.json()["kind"] == "legal_update_source_sync"

    # Single-court official cause list sync async endpoint
    single_cause_res = client.post(
        "/api/cause-lists/official/sync/async",
        headers=auth_headers(token),
        json={
            "court_name": "Delhi High Court",
            "listing_date": "2026-12-26",
            "list_type": "daily",
        },
    )
    assert single_cause_res.status_code == 202, single_cause_res.text
    assert single_cause_res.json()["kind"] == "official_cause_list_sync"

    # Matter file Q&A async endpoint
    qa_res = client.post(
        f"/api/ai/matters/{matter_id}/file-qa/async",
        headers=auth_headers(token),
        json={"question": "What is the handover deadline stated in the agreement?"},
    )
    assert qa_res.status_code == 202, qa_res.text
    assert qa_res.json()["kind"] == "matter_file_qa"
    assert qa_res.json()["matter_id"] == matter_id


def test_remaining_async_routes_and_all_executor_lazy_imports(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    import importlib

    from caseops_api.db.models import Contract, Draft, MatterHearing

    # Guard against stale/broken lazy imports inside _execute_kind.
    service_file = REPO_ROOT / "apps/api/src/caseops_api/services/async_ai_jobs.py"
    tree = ast.parse(service_file.read_text(encoding="utf-8"))
    for node in ast.walk(tree):
        if isinstance(node, ast.ImportFrom) and node.module:
            mod = importlib.import_module(node.module)
            for alias in node.names:
                assert hasattr(mod, alias.name), (
                    f"Broken lazy import in async_ai_jobs.py:{node.lineno}: "
                    f"from {node.module} import {alias.name}"
                )

    _cloud_dispatch(monkeypatch, accepted=True)
    boot = bootstrap_company(client)
    token = boot["access_token"]
    company_id = boot["company"]["id"]
    membership_id = boot["membership"]["id"]
    matter_id = _create_matter(client, token, code="ASYNC-ALL-ROUTES")

    with get_session_factory()() as session:
        draft = Draft(
            company_id=company_id,
            matter_id=matter_id,
            title="Consumer Complaint Draft",
        )
        hearing = MatterHearing(
            matter_id=matter_id,
            hearing_on=datetime.date(2026, 12, 30),
            forum_name="NCDRC",
            purpose="Final arguments",
        )
        contract = Contract(
            company_id=company_id,
            linked_matter_id=matter_id,
            contract_code="CTR-ASYNC-01",
            title="Flat Buyer Agreement",
            contract_type="commercial",
        )
        tc = TrackedCase(
            company_id=company_id,
            provider="ecourtsindia",
            identity_key="cnr:DLHC010008882026",
            cnr_number="DLHC010008882026",
            court_name="Delhi High Court",
            case_title="Async Bulk Order Test Case",
        )
        session.add_all([draft, hearing, contract, tc])
        session.flush()
        bm = TrackedCaseBookmark(
            company_id=company_id,
            tracked_case_id=tc.id,
            matter_id=matter_id,
            created_by_membership_id=membership_id,
            scope_key=f"matter:{matter_id}",
            active_scope_key=f"matter:{matter_id}",
        )
        session.add(bm)
        session.commit()
        draft_id = draft.id
        hearing_id = hearing.id
        contract_id = contract.id
        bookmark_id = bm.id

    draft_res = client.post(
        f"/api/matters/{matter_id}/drafts/{draft_id}/generate/async",
        headers=auth_headers(token),
        json={"focus_note": "Focus on limitation and refund interest"},
    )
    assert draft_res.status_code == 202, draft_res.text
    assert draft_res.json()["kind"] == "draft_generate"
    assert draft_res.json()["resource_id"] == draft_id

    pack_res = client.post(
        f"/api/matters/{matter_id}/hearings/{hearing_id}/pack/async",
        headers=auth_headers(token),
    )
    assert pack_res.status_code == 202, pack_res.text
    assert pack_res.json()["kind"] == "hearing_pack_generate"
    assert pack_res.json()["resource_id"] == hearing_id

    clauses_default_res = client.post(
        f"/api/ai/contracts/{contract_id}/clauses/extract/async",
        headers=auth_headers(token),
    )
    assert clauses_default_res.status_code == 202, clauses_default_res.text
    assert clauses_default_res.json()["kind"] == "contract_clauses_extract"

    # Also verify non-null PartyClauseExtractionRequest body serializes cleanly (no AttributeError).
    clauses_party_res = client.post(
        f"/api/ai/contracts/{contract_id}/clauses/extract/async",
        headers=auth_headers(token),
        json={
            "first_party_name": "Trident Claimant",
            "second_party_name": "Trident Builders Pvt Ltd",
            "represented_party": "first",
        },
    )
    assert clauses_party_res.status_code == 202, clauses_party_res.text
    assert clauses_party_res.json()["kind"] == "contract_clauses_extract"
    assert clauses_party_res.json()["id"] != clauses_default_res.json()["id"]

    obligations_res = client.post(
        f"/api/ai/contracts/{contract_id}/obligations/extract/async",
        headers=auth_headers(token),
    )
    assert obligations_res.status_code == 202, obligations_res.text
    assert obligations_res.json()["kind"] == "contract_obligations_extract"

    playbook_res = client.post(
        f"/api/ai/contracts/{contract_id}/playbook/compare/async",
        headers=auth_headers(token),
    )
    assert playbook_res.status_code == 202, playbook_res.text
    assert playbook_res.json()["kind"] == "contract_playbook_compare"

    bulk_res = client.post(
        f"/api/case-tracking/bookmarks/{bookmark_id}/bulk-order-import/async",
        headers=auth_headers(token),
        json={"update_ids": ["ord-1"]},
    )
    assert bulk_res.status_code == 202, bulk_res.text
    assert bulk_res.json()["kind"] == "bulk_order_import"
    assert bulk_res.json()["resource_id"] == bookmark_id

    # Cross-resource 404 guards still fail closed before queueing.
    missing_contract = client.post(
        "/api/ai/contracts/00000000-0000-0000-0000-000000000000/playbook/compare/async",
        headers=auth_headers(token),
    )
    assert missing_contract.status_code == 404

    missing_draft = client.post(
        f"/api/matters/{matter_id}/drafts/00000000-0000-0000-0000-000000000000/generate/async",
        headers=auth_headers(token),
        json={},
    )
    assert missing_draft.status_code == 404


def test_contract_async_jobs_execute_and_persist_without_deadlock(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Prove real unmocked execution of contract async jobs persists rows cleanly.

    Guards against the nested-session SQLite deadlock and uncommitted flush rollback
    when `extract_clauses` / `extract_obligations` / `compare_playbook` run inside
    `run_async_ai_job`.
    """
    from caseops_api.db.models import ContractAttachment, ContractPlaybookRule

    _cloud_dispatch(monkeypatch, accepted=True)
    boot = bootstrap_company(client)
    token = boot["access_token"]
    membership_id = boot["membership"]["id"]
    headers = {**auth_headers(token), **NO_PAID}

    created = client.post(
        "/api/contracts/",
        headers=headers,
        json={
            "title": "Async Contract Persistence QA",
            "contract_code": "CTR-PERSIST-01",
            "contract_type": "agreement",
            "status": "under_review",
        },
    )
    assert created.status_code == 200, created.text
    contract_id = created.json()["id"]

    with get_session_factory()() as session:
        session.add(
            ContractAttachment(
                contract_id=contract_id,
                uploaded_by_membership_id=membership_id,
                original_filename="contract-source.txt",
                content_type="text/plain",
                size_bytes=128,
                sha256_hex="a" * 64,
                storage_key="fake/contract-source.txt",
                processing_status="indexed",
                extracted_text="Acme India shall pay Supplier India by 20 October 2026.\n" * 4,
            )
        )
        session.add(
            ContractPlaybookRule(
                contract_id=contract_id,
                rule_name="Payment deadline rule",
                clause_type="payment",
                expected_position="Acme India shall pay Supplier India by 20 October 2026.",
                severity="medium",
            )
        )
        session.commit()

    # 1. Clauses extract async -> real unmocked run_async_ai_job -> persisted in workspace.
    q1 = client.post(f"/api/ai/contracts/{contract_id}/clauses/extract/async", headers=headers)
    assert q1.status_code == 202, q1.text
    assert async_ai_jobs.run_async_ai_job(q1.json()["id"]) is True
    r1 = client.get(f"/api/ai-jobs/{q1.json()['id']}", headers=headers)
    assert r1.status_code == 200 and r1.json()["status"] == "completed", r1.text
    assert r1.json()["result"]["provider"] == "mock"
    assert r1.json()["result"]["inserted"] == 1

    # 2. Obligations extract async -> real unmocked run_async_ai_job -> persisted in workspace.
    q2 = client.post(f"/api/ai/contracts/{contract_id}/obligations/extract/async", headers=headers)
    assert q2.status_code == 202, q2.text
    assert async_ai_jobs.run_async_ai_job(q2.json()["id"]) is True
    r2 = client.get(f"/api/ai-jobs/{q2.json()['id']}", headers=headers)
    assert r2.status_code == 200 and r2.json()["status"] == "completed", r2.text
    assert r2.json()["result"]["provider"] == "mock"
    assert r2.json()["result"]["inserted"] == 1

    # 3. Playbook compare async -> real unmocked run_async_ai_job -> findings returned.
    q3 = client.post(f"/api/ai/contracts/{contract_id}/playbook/compare/async", headers=headers)
    assert q3.status_code == 202, q3.text
    assert async_ai_jobs.run_async_ai_job(q3.json()["id"]) is True
    r3 = client.get(f"/api/ai-jobs/{q3.json()['id']}", headers=headers)
    assert r3.status_code == 200 and r3.json()["status"] == "completed", r3.text
    assert r3.json()["result"]["provider"] == "mock"
    assert len(r3.json()["result"]["findings"]) == 1

    # 4. Verify extracted rows actually survived commit in a fresh workspace read.
    ws = client.get(f"/api/contracts/{contract_id}/workspace", headers=headers)
    assert ws.status_code == 200, ws.text
    assert len(ws.json()["clauses"]) == 1
    assert len(ws.json()["obligations"]) == 1



# --------------------------------------------------------------------------- #
# 7. Sync backend hardening regressions
# --------------------------------------------------------------------------- #


def test_llm_purpose_budgets_and_bulk_download_oom_cap_and_stale_bulk_import(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # Explicit bounded budgets with zero retries on latency-sensitive purposes.
    monkeypatch.setenv("CASEOPS_LLM_PROVIDER", "openai")
    monkeypatch.setenv("CASEOPS_LLM_API_KEY", "unit-test-placeholder-key")
    from caseops_api.core.settings import get_settings

    get_settings.cache_clear()
    try:
        qa_provider = build_provider(purpose="matter_file_qa", availability_fallback=False)
        lu_provider = build_provider(purpose="legal_update:summary", availability_fallback=False)
        assert isinstance(qa_provider, OpenAIProvider)
        assert qa_provider.timeout_seconds == 60.0
        assert qa_provider._budget_retry_count == 0
        assert isinstance(lu_provider, OpenAIProvider)
        assert lu_provider.timeout_seconds == 30.0
        assert lu_provider._budget_retry_count == 0
    finally:
        monkeypatch.delenv("CASEOPS_LLM_PROVIDER", raising=False)
        monkeypatch.delenv("CASEOPS_LLM_API_KEY", raising=False)
        get_settings.cache_clear()

    boot = bootstrap_company(client)
    token = boot["access_token"]
    company_id = boot["company"]["id"]
    membership_id = boot["membership"]["id"]
    matter_id = _create_matter(client, token, code="ASYNC-SYNC-CAP")

    # Insert an oversized attachment metadata row (> 100 MB) and verify bulk ZIP returns 413.
    with get_session_factory()() as session:
        att = MatterAttachment(
            matter_id=matter_id,
            uploaded_by_membership_id=membership_id,
            original_filename="huge-record.pdf",
            content_type="application/pdf",
            size_bytes=105 * 1024 * 1024,
            sha256_hex="0" * 64,
            storage_key="fake/huge-record.pdf",
            processing_status="ready",
        )
        session.add(att)
        session.flush()
        att_id = att.id

        # Also seed a stale running bulk order import job (> 15 min old) to prove settle-on-read.
        tc = TrackedCase(
            company_id=company_id,
            provider="ecourtsindia",
            identity_key="cnr:DLHC010009992026",
            cnr_number="DLHC010009992026",
            court_name="Delhi High Court",
            case_title="Stale Import Case",
        )
        session.add(tc)
        session.flush()
        bm = TrackedCaseBookmark(
            company_id=company_id,
            tracked_case_id=tc.id,
            matter_id=matter_id,
            created_by_membership_id=membership_id,
            scope_key=f"matter:{matter_id}",
            active_scope_key=f"matter:{matter_id}",
        )
        session.add(bm)
        session.flush()
        old_ts = datetime.datetime.now(datetime.UTC) - datetime.timedelta(minutes=20)
        bulk_job = TrackedCaseBulkImportJob(
            company_id=company_id,
            bookmark_id=bm.id,
            tracked_case_id=tc.id,
            matter_id=matter_id,
            initiated_by_membership_id=membership_id,
            status="running",
            total_files=1,
            started_at=old_ts,
            updated_at=old_ts,
        )
        session.add(bulk_job)
        session.flush()
        bulk_item = TrackedCaseBulkImportItem(
            company_id=company_id,
            job_id=bulk_job.id,
            matter_id=matter_id,
            source_record_key="ord-1",
            dedup_key="dedup-1",
            provider_name="ecourtsindia",
            source_order_id="ord-1",
            source_title="Interim Order",
            status="pending",
        )
        session.add(bulk_item)
        session.commit()
        bm_id = bm.id
        bulk_job_id = bulk_job.id

    cap_res = client.get(
        f"/api/matters/{matter_id}/attachments/bulk-download?attachment_ids={att_id}",
        headers=auth_headers(token),
    )
    assert cap_res.status_code == 413, cap_res.text
    assert "100 MB" in cap_res.text

    settled_bulk = client.get(
        f"/api/case-tracking/bookmarks/{bm_id}/bulk-order-import/{bulk_job_id}",
        headers=auth_headers(token),
    )
    assert settled_bulk.status_code == 200, settled_bulk.text
    assert settled_bulk.json()["status"] == "failed"
    assert settled_bulk.json()["failed_files"] == 1
