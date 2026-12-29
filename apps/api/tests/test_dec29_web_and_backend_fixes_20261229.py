"""Regression tests for Dec 29 2026 Web & Backend fixes (WEB-001, WEB-003, UDAY-5, UDAY-6)."""

from __future__ import annotations

import asyncio
import datetime
import json
from pathlib import Path
from types import SimpleNamespace

import httpx
import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from caseops_api.api.routes import ai_jobs as ai_jobs_route
from caseops_api.db.models import (
    AsyncAiJob,
    AuditExportJob,
    AuditExportJobStatus,
    CompanyMembership,
    CustomRole,
    MatterAttachment,
    MembershipRole,
    Recommendation,
    TrackedCase,
    TrackedCaseBookmark,
)
from caseops_api.db.session import get_session_factory
from caseops_api.schemas.case_tracking import CaseTrackingSearchRequest
from caseops_api.services import (
    ai_jobs,
    case_tracking,
    document_dispatch,
    private_retrieval,
    workspace_assistant,
)
from caseops_api.services.case_tracking_providers import (
    CaseSearchQuery,
    CaseTrackingProviderError,
    ProviderCaseSnapshot,
)
from caseops_api.services.llm_types import LLMCompletion, LLMMessage
from tests.test_auth_company import auth_headers, bootstrap_company
from tests.test_workspace_assistant_qa import _ask, _enable_assistant, _matter

REPO_ROOT = Path(__file__).resolve().parents[3]


# ---------------------------------------------------------------------------
# WEB-001: User Guide step-by-step answers & JSX fragment stripping
# ---------------------------------------------------------------------------


def test_web001_generated_guide_body_has_no_jsx_fragments_and_parses_subsections() -> None:
    body_path = (
        REPO_ROOT
        / "apps"
        / "api"
        / "src"
        / "caseops_api"
        / "product_guide"
        / "guide_body.generated.json"
    )
    raw = body_path.read_text(encoding="utf-8")
    assert "<>" not in raw
    assert "</>" not in raw

    doc = json.loads(raw)
    documents_sec = next(sec for sec in doc["sections"] if sec["id"] == "documents")
    assert documents_sec["steps"], "documents intro must contain upload steps"
    assert any("Matters" in step for step in documents_sec["steps"])
    assert any("Upload" in step for step in documents_sec["steps"])
    assert all("counterstatement" not in step.lower() for step in documents_sec["steps"])
    assert documents_sec["subsections"], "H3 subsections must be parsed separately"
    headings = {sub["heading"] for sub in documents_sec["subsections"]}
    assert "Applicant opposition docketing" in headings


def test_web001_product_guide_ask_returns_crisp_ordered_steps_for_document_upload(
    client: TestClient,
) -> None:
    boot = bootstrap_company(client)
    token = str(boot["access_token"])
    headers = auth_headers(token)

    resp = client.post(
        "/api/product-guide/ask",
        headers=headers,
        json={"question": "How do I upload a document to a matter?"},
    )
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["status"] == "answered"
    assert "<>" not in body["answer"]
    assert "Step-by-step:" not in body["answer"]
    assert body["permission"] is None
    assert len(body["steps"]) == 5
    steps_joined = " ".join(body["steps"]).lower()
    assert "matters" in steps_joined
    assert "documents" in steps_joined
    assert "upload" in steps_joined
    assert "counterstatement" not in steps_joined
    assert "trademark" not in steps_joined
    assert all("<>" not in step for step in body["steps"])
    assert body["sources"][0]["href"] == "/app/guide#documents"
    action_hrefs = [action["href"] for action in body["quick_actions"]]
    assert "/app/matters" in action_hrefs

    # Court monitoring pin card workflow returns /app/court-reports quick action
    pin_resp = client.post(
        "/api/product-guide/ask",
        headers=headers,
        json={"question": "How do I pin a court card?"},
    )
    assert pin_resp.status_code == 200, pin_resp.text
    pin_body = pin_resp.json()
    assert pin_body["status"] == "answered"
    assert any("Pin card" in step for step in pin_body["steps"])
    assert any(action["href"] == "/app/court-reports" for action in pin_body["quick_actions"])

    # H3 subsection queries stay isolated from general document uploads
    opp_resp = client.post(
        "/api/product-guide/ask",
        headers=headers,
        json={"question": "How do I docket an applicant opposition counterstatement?"},
    )
    assert opp_resp.status_code == 200, opp_resp.text
    opp_body = opp_resp.json()
    assert opp_body["status"] == "answered"
    assert any("counterstatement" in step.lower() for step in opp_body["steps"])
    assert all("<>" not in step for step in opp_body["steps"])

    # Capability gating hides admin routes for restricted viewers
    company_id = str(boot["company"]["id"])
    membership_id = str(boot["membership"]["id"])
    with get_session_factory()() as db:
        role = CustomRole(
            company_id=company_id,
            name="Guide Viewer Only",
            slug="guide-viewer-only-dec29",
            base_role=MembershipRole.VIEWER,
            permissions_json=[],
            is_system=False,
            is_active=True,
        )
        db.add(role)
        db.flush()
        membership = db.get(CompanyMembership, membership_id)
        assert membership is not None
        membership.role = MembershipRole.VIEWER
        membership.custom_role_id = role.id
        db.commit()

    admin_resp = client.post(
        "/api/product-guide/ask",
        headers=headers,
        json={"question": "How do I invite colleagues and manage teams?"},
    )
    assert admin_resp.status_code == 200, admin_resp.text
    admin_body = admin_resp.json()
    assert all("/app/admin" not in act["href"] for act in admin_body["quick_actions"])


# ---------------------------------------------------------------------------
# WEB-003: Case Tracking flexible search & Ready to search bookmark state
# ---------------------------------------------------------------------------


def test_web003_search_request_accepts_court_name_state_filing_number_and_year() -> None:
    req_court = CaseTrackingSearchRequest(court_name="Delhi High Court")
    assert req_court.court_name == "Delhi High Court"

    req_state = CaseTrackingSearchRequest(state="Maharashtra")
    assert req_state.state == "Maharashtra"

    req_filing = CaseTrackingSearchRequest(filing_number="FIL/2026/104", year=2026)
    assert req_filing.filing_number == "FIL/2026/104"
    assert req_filing.year == 2026

    with pytest.raises(ValidationError):
        CaseTrackingSearchRequest()


def test_web003_partial_search_returns_empty_200_and_preserves_fail_closed_refresh(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    boot = bootstrap_company(client)
    token = str(boot["access_token"])
    headers = auth_headers(token)
    company_id = str(boot["company"]["id"])
    membership_id = str(boot["membership"]["id"])

    monkeypatch.setattr(
        case_tracking,
        "provider_status",
        lambda: (True, "ecourtsindia", True, None),
    )

    class NotFoundProvider:
        provider_key = "ecourtsindia"
        transport = object()

        def __init__(self) -> None:
            self.queries: list[CaseSearchQuery] = []

        def search_cases(self, *, query: CaseSearchQuery) -> list[ProviderCaseSnapshot]:
            self.queries.append(query)
            raise CaseTrackingProviderError(
                "No case found.",
                response_class="case_not_found",
                http_status_code=404,
            )

        def get_case_by_cnr(self, *, cnr: str) -> ProviderCaseSnapshot:
            raise AssertionError(f"unexpected cnr call {cnr}")

        def refresh_cases(self, *, cnrs: list[str]):
            raise AssertionError(f"unexpected bulk refresh {cnrs}")

    provider = NotFoundProvider()
    monkeypatch.setattr(case_tracking, "get_case_tracking_provider", lambda: provider)

    # Partial search by court_name and state returns 200 with empty list, not 422 or 502.
    res = client.post(
        "/api/case-tracking/search",
        headers=headers,
        json={"court_name": "Delhi High Court", "state": "Delhi"},
    )
    assert res.status_code == 200, res.text
    assert res.json()["results"] == []
    assert len(provider.queries) == 1
    assert provider.queries[0].court_name == "Delhi High Court"
    assert provider.queries[0].state == "Delhi"

    # Incomplete bookmark (missing court_code, CNR, and readable year) stays fail-closed
    # on manual refresh (409) while exposing can_search_with_available_details & ready_to_search.
    with get_session_factory()() as db:
        tc = TrackedCase(
            company_id=company_id,
            provider="ecourtsindia",
            identity_key="incomplete:dec29-1",
            cnr_number=None,
            case_number="402",
            court_code=None,
            court_name="Delhi High Court",
            case_title="Acme Infra v. State of Delhi",
            party_names_json=["Acme Infra", "State of Delhi"],
        )
        db.add(tc)
        db.flush()
        bm = TrackedCaseBookmark(
            company_id=company_id,
            tracked_case_id=tc.id,
            matter_id=None,
            created_by_membership_id=membership_id,
            scope_key=f"personal:{membership_id}:{tc.id}",
            active_scope_key=f"personal:{membership_id}:{tc.id}",
        )
        db.add(bm)
        db.commit()
        bookmark_id = bm.id

    listed = client.get("/api/case-tracking/bookmarks", headers=headers)
    assert listed.status_code == 200, listed.text
    row = next(item for item in listed.json()["bookmarks"] if item["id"] == bookmark_id)
    tc_dto = row["tracked_case"]
    assert tc_dto["manual_refresh_allowed"] is False
    assert tc_dto["can_search_with_available_details"] is True
    assert tc_dto["metadata"]["can_search_with_available_details"] is True
    assert tc_dto["metadata"]["lookup_readiness"] == "ready_to_search"

    # Direct refresh remains fail-closed (409).
    ref = client.post(
        f"/api/case-tracking/bookmarks/{bookmark_id}/refresh",
        headers=headers,
    )
    assert ref.status_code == 409, ref.text


# ---------------------------------------------------------------------------
# UDAY-5: AsyncAiJob starvation, stale queued recovery, dispatch & poll re-wake
# ---------------------------------------------------------------------------


def test_uday5_stale_recovery_expires_queued_reviews_and_pending_exports(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from tests.test_intelligent_reviews import _setup

    monkeypatch.setattr(
        "caseops_api.api.routes.intelligent_reviews.run_intelligent_review_job",
        lambda _id: None,
    )
    monkeypatch.setattr("caseops_api.api.routes.admin.run_export_job", lambda _id: None)
    boot, matter_id, report_id, authority_ids, _ = _setup(client)
    token = str(boot["access_token"])

    review_id = client.post(
        "/api/research/reviews",
        headers=auth_headers(token),
        json={
            "matter_id": matter_id,
            "source_research_report_id": report_id,
            "issue": "Does prior use support opposition?",
            "facts": [{"label": "First use", "value": "2018", "source_ref": "note"}],
            "document_refs": ["note-v1"],
            "included_authority_ids": authority_ids,
        },
    ).json()["id"]
    export_id = client.post(
        "/api/admin/audit/export/async",
        headers=auth_headers(token),
        json={"format": "jsonl"},
    ).json()["id"]

    # Fresh queued/pending rows are NOT touched.
    assert ai_jobs.recover_stale_ai_jobs(limit=5) == 0

    # Age both queued review and pending audit export past QUEUED_STALE_AFTER.
    stale_ts = datetime.datetime.now(datetime.UTC) - datetime.timedelta(minutes=12)
    with get_session_factory()() as db:
        rev = db.get(Recommendation, review_id)
        exp = db.get(AuditExportJob, export_id)
        assert rev is not None and exp is not None
        rev.created_at = stale_ts
        exp.created_at = stale_ts
        db.commit()

    recovered = ai_jobs.recover_stale_ai_jobs(limit=5)
    assert recovered == 2
    with get_session_factory()() as db:
        rev = db.get(Recommendation, review_id)
        exp = db.get(AuditExportJob, export_id)
        assert rev is not None and rev.review_state == "failed"
        assert rev.review_error_code == "timed_out"
        assert exp is not None and exp.status == AuditExportJobStatus.FAILED


def test_uday5_drain_fair_interleaves_async_ai_jobs_and_skips_noop_claims(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr("caseops_api.api.routes.admin.run_export_job", lambda _id: None)
    real = document_dispatch.get_settings()
    monkeypatch.setattr(
        document_dispatch,
        "get_settings",
        lambda: SimpleNamespace(
            env=real.env,
            gcp_project_id="perfect-period-305406",
            ai_job_dispatch_mode="cloud_run_job",
            ai_job_run_region="asia-south1",
            ai_job_run_job="caseops-ai-jobs",
        ),
    )

    async def _noop_wake(**_kwargs):
        return True

    monkeypatch.setattr(document_dispatch, "_wake_cloud_run_queue", _noop_wake)

    boot = bootstrap_company(client)
    token = str(boot["access_token"])
    matter = _matter(client, token, "UDAY5-FAIR-1")

    # Queue 4 older audit exports first so a naive oldest-first sort with limit=3
    # would completely starve the newer AsyncAiJob.
    export_ids = [
        client.post(
            "/api/admin/audit/export/async",
            headers=auth_headers(token),
            json={"format": "jsonl"},
        ).json()["id"]
        for _ in range(4)
    ]
    async_job_id = client.post(
        f"/api/matters/{matter['id']}/summary/regenerate/async",
        headers=auth_headers(token),
    ).json()["id"]

    # Make audit exports explicitly older than the AsyncAiJob.
    base = datetime.datetime.now(datetime.UTC) - datetime.timedelta(minutes=5)
    with get_session_factory()() as db:
        for idx, exp_id in enumerate(export_ids):
            exp = db.get(AuditExportJob, exp_id)
            assert exp is not None
            exp.created_at = base + datetime.timedelta(seconds=idx)
        job = db.get(AsyncAiJob, async_job_id)
        assert job is not None
        job.created_at = base + datetime.timedelta(minutes=2)
        db.commit()

    ran: list[tuple[str, str]] = []

    def fake_export_runner(row_id: str) -> bool:
        # Simulate first export being a no-op claim (already claimed elsewhere).
        if row_id == export_ids[0]:
            return False
        ran.append(("audit_export", row_id))
        with get_session_factory()() as db:
            row = db.get(AuditExportJob, row_id)
            assert row is not None
            row.status = AuditExportJobStatus.COMPLETED
            db.commit()
        return True

    def fake_async_runner(row_id: str) -> bool:
        ran.append(("async_ai_job", row_id))
        with get_session_factory()() as db:
            row = db.get(AsyncAiJob, row_id)
            assert row is not None
            row.status = "completed"
            row.progress_pct = 100
            db.commit()
        return True

    monkeypatch.setattr(
        ai_jobs,
        "_runners",
        lambda: {
            "research_answer": lambda _id: False,
            "intelligent_review": lambda _id: False,
            "audit_export": fake_export_runner,
            "async_ai_job": fake_async_runner,
        },
    )

    outcomes: dict[str, int] = {}
    attempted = ai_jobs.drain_ai_jobs(limit=3, outcomes=outcomes)
    assert attempted == 3
    assert outcomes == {"completed": 3}
    assert ("async_ai_job", async_job_id) in ran


def test_uday5_dispatch_budget_warning_logs_and_poll_rewake_cooldown(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    assert document_dispatch.DISPATCH_BUDGET_SECONDS == 8.0

    # Verify structured warning log on rejected wake without leaking token.
    async def fake_token(_transport):
        return "super-secret-token"

    monkeypatch.setattr(document_dispatch, "fetch_gcp_metadata_access_token", fake_token)
    real_async_client = document_dispatch.httpx.AsyncClient

    def failing_client(**kwargs):
        return real_async_client(
            transport=httpx.MockTransport(lambda _req: httpx.Response(503)),
            **kwargs,
        )

    monkeypatch.setattr(document_dispatch.httpx, "AsyncClient", failing_client)
    logged_warnings: list[str] = []
    monkeypatch.setattr(
        document_dispatch.logger,
        "warning",
        lambda msg, *args, **_kw: logged_warnings.append(msg % args if args else str(msg)),
    )
    woke = asyncio.run(
        document_dispatch._wake_cloud_run_queue(
            project="perfect-period-305406",
            region="asia-south1",
            job="caseops-ai-jobs",
        )
    )
    assert woke is False
    combined_warnings = "\n".join(logged_warnings)
    assert "wake_rejected" in combined_warnings
    assert "super-secret-token" not in combined_warnings

    # Verify GET /api/ai-jobs/{id} re-wakes a job stuck queued for >20s (with cooldown)
    # and deduplicated enqueue also re-wakes after cooldown expires.
    real_settings = document_dispatch.get_settings()
    monkeypatch.setattr(
        document_dispatch,
        "get_settings",
        lambda: SimpleNamespace(
            env=real_settings.env,
            gcp_project_id="perfect-period-305406",
            ai_job_dispatch_mode="cloud_run_job",
            ai_job_run_region="asia-south1",
            ai_job_run_job="caseops-ai-jobs",
        ),
    )
    wakes: list[dict] = []

    async def record_wake(**kwargs):
        wakes.append(kwargs)
        return True

    monkeypatch.setattr(document_dispatch, "_wake_cloud_run_queue", record_wake)
    ai_jobs_route._LAST_WAKE_BY_JOB_ID.clear()

    boot = bootstrap_company(client)
    token = str(boot["access_token"])
    matter = _matter(client, token, "UDAY5-REWAKE-1")

    queued = client.post(
        f"/api/matters/{matter['id']}/summary/regenerate/async",
        headers=auth_headers(token),
    )
    assert queued.status_code == 202, queued.text
    job_id = queued.json()["id"]
    assert len(wakes) == 1

    # Immediate poll (<20s) does not spam a second wake.
    poll1 = client.get(f"/api/ai-jobs/{job_id}", headers=auth_headers(token))
    assert poll1.status_code == 200
    assert len(wakes) == 1

    # Age job created_at by 30s and expire in-process cooldown -> poll self-heals via re-wake.
    with get_session_factory()() as db:
        row = db.get(AsyncAiJob, job_id)
        assert row is not None
        row.created_at = datetime.datetime.now(datetime.UTC) - datetime.timedelta(seconds=30)
        db.commit()
    ai_jobs_route._LAST_WAKE_BY_JOB_ID.clear()

    poll2 = client.get(f"/api/ai-jobs/{job_id}", headers=auth_headers(token))
    assert poll2.status_code == 200
    assert len(wakes) == 2

    # Back-to-back poll inside 20s cooldown does not spam another wake.
    poll3 = client.get(f"/api/ai-jobs/{job_id}", headers=auth_headers(token))
    assert poll3.status_code == 200
    assert len(wakes) == 2

    # After cooldown expires, a deduplicated enqueue on the still-queued job also re-wakes.
    ai_jobs_route._LAST_WAKE_BY_JOB_ID.clear()
    dedup = client.post(
        f"/api/matters/{matter['id']}/summary/regenerate/async",
        headers=auth_headers(token),
    )
    assert dedup.status_code == 202
    assert dedup.json()["id"] == job_id
    assert dedup.json()["deduplicated"] is True
    assert len(wakes) == 3


# ---------------------------------------------------------------------------
# UDAY-6: Ask Workspace retrieval stopwords, scope priority, history, abstention
# ---------------------------------------------------------------------------


def test_uday6_private_retrieval_filters_stopwords_and_raises_term_cap() -> None:
    assert private_retrieval.MAX_QUERY_TERMS == 16
    assert workspace_assistant.MAX_SOURCE_TEXT_CHARS == 3200

    terms = private_retrieval._query_terms(
        "Please summarise the case summary to selected matter regarding arbitration award delay"
    )
    assert "summarise" not in terms
    assert "the" not in terms
    assert "selected" not in terms
    assert "case" in terms
    assert "summary" in terms
    assert "matter" in terms
    assert "arbitration" in terms
    assert "award" in terms
    assert "delay" in terms

    # All-stopword query falls back cleanly instead of returning empty.
    fallback_terms = private_retrieval._query_terms("what is this for")
    assert fallback_terms == ("what", "is", "this", "for")


def test_uday6_scope_priority_history_continuity_and_document_grounded_queries(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    client.headers["X-CaseOps-Automated-Test"] = "no-paid-providers"
    boot = bootstrap_company(client)
    session_auth = str(boot["access_token"])
    company_id = str(boot["company"]["id"])
    membership_id = str(boot["membership"]["id"])
    client.cookies.clear()
    _enable_assistant(client, session_auth)

    matter = _matter(client, session_auth, "MAT-SCOPE-01")
    matter_id = str(matter["id"])
    other_matter = _matter(client, session_auth, "MAT-SCOPE-02")

    # Seed an indexed MatterAttachment and project it into the active private generation.
    with get_session_factory()() as db:
        attachment = MatterAttachment(
            matter_id=matter_id,
            uploaded_by_membership_id=membership_id,
            original_filename="trial-judgment-summary.pdf",
            content_type="application/pdf",
            size_bytes=512,
            sha256_hex="b" * 64,
            storage_key="fake/trial-judgment-summary.pdf",
            processing_status="indexed",
            extracted_text=(
                "District Court judgment dated 14 March 2026 under Section 138 cheque dishonour "
                "directed the respondent to pay Rs 18,50,000 compensation within 60 days."
            ),
        )
        db.add(attachment)
        db.flush()
        attachment_id = attachment.id

        gen = private_retrieval.ensure_active_private_generation(db, company_id=company_id)
        matter_row = db.get(
            __import__("caseops_api.db.models", fromlist=["Matter"]).Matter, matter_id
        )
        assert matter_row is not None
        private_retrieval.upsert_private_projection(
            db,
            company_id=company_id,
            generation_id=gen.id,
            payload=private_retrieval.PrivateProjectionInput(
                source_type="matter_document",
                source_id=attachment_id,
                source_version="b" * 64,
                chunk_ordinal=0,
                label="trial-judgment-summary.pdf",
                content=(
                    "Case summary: District Court judgment dated 14 March 2026 under Section 138 "
                    "cheque dishonour directed respondent to pay Rs 18,50,000 compensation."
                ),
                scopes=(
                    private_retrieval.ProjectionScopeInput(
                        scope_type="matter",
                        scope_id=matter_id,
                        access_policy_version=int(matter_row.access_policy_version or 0),
                    ),
                ),
                source_state="indexed",
            ),
            expected_access_policy_generation=gen.access_policy_generation,
            expected_tombstone_generation=gen.tombstone_generation,
        )
        db.commit()

    # Enable private retrieval activation & align source version check for this unit test.
    monkeypatch.setattr(
        private_retrieval,
        "private_retrieval_activation",
        lambda _s, **_kw: private_retrieval.PrivateRetrievalActivation(
            available=True,
            reason="active",
            feature=SimpleNamespace(available=True, reason="active"),  # type: ignore[arg-type]
        ),
    )
    monkeypatch.setattr(
        private_retrieval,
        "_source_versions_still_current",
        lambda _s, *, context, projections: {row.id for row in projections},
    )

    observed_filters: list[dict[str, object] | None] = []
    observed_embeddings: list[object] = []
    real_retrieve = private_retrieval.retrieve_private_content

    def spy_retrieve(*args, **kwargs):
        observed_filters.append(kwargs.get("filters"))
        observed_embeddings.append(kwargs.get("query_embedding"))
        return real_retrieve(*args, **kwargs)

    monkeypatch.setattr(private_retrieval, "retrieve_private_content", spy_retrieve)

    # Create a session scoped with BOTH tenant AND the explicit matter (mobile/web pattern).
    created = client.post(
        "/api/workspace-assistant/sessions",
        headers=auth_headers(session_auth),
        json={
            "title": "Tenant + Matter Scope",
            "scopes": [
                {"scope_type": "tenant", "scope_id": company_id},
                {"scope_type": "matter", "scope_id": matter_id},
            ],
        },
    )
    assert created.status_code == 201, created.text
    conv = created.json()

    captured_prompts: list[str] = []

    class GroundedDocProvider:
        name = "mock"
        model = "caseops-mock-1"

        def generate(self, messages: list[LLMMessage], *, temperature=0.0, max_tokens=1024):
            del temperature, max_tokens
            prompt = "\n".join(msg.content for msg in messages)
            captured_prompts.append(prompt)
            doc_source_id = f"matter_document:{attachment_id}"
            chosen_id = doc_source_id if doc_source_id in prompt else f"matter:{matter_id}"
            return LLMCompletion(
                text=json.dumps(
                    {
                        "status": "answered",
                        "answer": (
                            "The uploaded judgment dated 14 March 2026 directed the respondent "
                            "to pay Rs 18,50,000 compensation."
                        ),
                        "confidence": "high",
                        "used_source_ids": [chosen_id],
                        "suggested_searches": [],
                    }
                ),
                provider=self.name,
                model=self.model,
                prompt_tokens=20,
                completion_tokens=20,
                latency_ms=1,
            )

    monkeypatch.setattr(workspace_assistant, "build_provider", lambda **_kw: GroundedDocProvider())

    # Turn 1: mentions "judgment" and "Section 138" in the uploaded matter document —
    # must NOT false-positive abstain, and MUST filter private retrieval to the explicit matter!
    turn1 = _ask(
        client,
        session_auth,
        assistant_session=conv,
        question=(
            "Summarize the judgment and section 138 compensation recorded in the uploaded file."
        ),
        no_paid_providers=True,
    )
    assert turn1.status_code == 200, turn1.text
    t1_body = turn1.json()
    assert t1_body["assistant_turn"]["status"] == "completed"
    assert "18,50,000" in t1_body["assistant_turn"]["content"]
    assert observed_filters[-1] == {"scope_ids": {"matter": [matter_id]}}
    assert f"matter:{other_matter['id']}" not in captured_prompts[-1]
    assert f"matter_document:{attachment_id}" in captured_prompts[-1]

    # Turn 2: follow-up query with stopwords + pronoun must include prior visible
    # CONVERSATION_HISTORY in the prompt and remain grounded without abstaining.
    conv_v2 = t1_body["session"]
    turn2 = _ask(
        client,
        session_auth,
        assistant_session=conv_v2,
        question="Summarise the case summary to selected matter",
        no_paid_providers=True,
    )
    assert turn2.status_code == 200, turn2.text
    t2_body = turn2.json()
    assert t2_body["assistant_turn"]["status"] == "completed"
    assert "CONVERSATION_HISTORY" in captured_prompts[-1]
    assert f"matter_document:{attachment_id}" in captured_prompts[-1]

    # Turn 3: ungrounded external legal advice MUST still fail closed (abstain before LLM).
    prompts_before = len(captured_prompts)
    conv_v3 = t2_body["session"]
    turn3 = _ask(
        client,
        session_auth,
        assistant_session=conv_v3,
        question="Is this conduct legal and which judgment controls this matter?",
        no_paid_providers=True,
    )
    assert turn3.status_code == 200, turn3.text
    assert turn3.json()["assistant_turn"]["status"] == "abstained"
    assert len(captured_prompts) == prompts_before

    # When embeddings are present on active projections, query_embedding is passed cleanly.
    with get_session_factory()() as db:
        proj = db.scalar(
            __import__("sqlalchemy", fromlist=["select"])
            .select(
                __import__(
                    "caseops_api.db.models", fromlist=["PrivateIndexProjection"]
                ).PrivateIndexProjection
            )
            .where(
                __import__(
                    "caseops_api.db.models", fromlist=["PrivateIndexProjection"]
                ).PrivateIndexProjection.source_id
                == attachment_id
            )
        )
        assert proj is not None
        proj.embedding_model = "voyage-4-large"
        db.commit()

    monkeypatch.setattr(
        workspace_assistant,
        "_private_query_embedding",
        lambda _s, *, company_id, query: [0.1, 0.2, 0.3],
    )
    conv_v4 = turn3.json()["session"]
    turn4 = _ask(
        client,
        session_auth,
        assistant_session=conv_v4,
        question="What compensation amount was ordered in the case summary?",
        no_paid_providers=True,
    )
    assert turn4.status_code == 200, turn4.text
    assert turn4.json()["assistant_turn"]["status"] == "completed"
    assert observed_embeddings[-1] == [0.1, 0.2, 0.3]
